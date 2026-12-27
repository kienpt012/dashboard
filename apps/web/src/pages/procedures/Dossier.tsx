import { Alert, Button, Checkbox, Input, Modal, Skeleton } from 'antd';
import { Check, CheckCircle2, ChevronRight, Circle, Download, Eye, FileCheck2, FilePenLine, FileText, LockKeyhole, Minus, Paperclip, Printer, Trash2, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { external, type Procedure } from './types';
import { normalizeCase, suggestedCase, type CaseChoice as CaseOption } from './forms/scenarios';
import { choiceLabel, validChoice, complete, emptyRow, labels, listing, progress, situational, type Dossier, type RecordState, type Row } from './forms/dossier';
import { checkUpload, downloadFile, makeBundle } from './forms/localFiles';
import { WordText } from './reader/WordText';
import './dossier.css';

const PdfReader = lazy(() => import('./reader/PdfReader').then(m => ({ default: m.PdfReader })));
type Action = 'portal' | 'confirm' | 'skip' | 'remove' | 'paper' | 'reset' | 'switch';
type Props = { pick: (row: Row, form: string) => void; focusRow?: { key: string }; procedureUrl: string; rows: Row[]; dossier: Dossier; change: (row: Row, state: RecordState) => void; edit: (row: Row) => void };
const size = (n: number) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB';

function LocalPreview({ file, close }: { file: File; close: () => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const local = URL.createObjectURL(file);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [file]);
  return <Modal title={file.name} width={980} open onCancel={close} footer={null} className="ds-preview" getContainer={false}>
    {url && (/\.docx$/i.test(file.name) ? <WordText source={file}/> : /\.pdf$/i.test(file.name) ? <Suspense fallback={<Skeleton active/>}>
      <PdfReader url={url} title={file.name} file={file}/></Suspense> : <img src={url} alt="Giấy tờ đã chọn"/>)}
  </Modal>;
}

export function Papers({ pick, focusRow, procedureUrl, rows, dossier, change, edit }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState<number | undefined>();
  const [filter, setFilter] = useState('');
  const [mode, setMode] = useState<'all' | 'pending'>('all');
  const [dialog, setDialog] = useState<{ row: Row; action: Action; file?: File; form?: string }>();
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<File>();
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const focused = useRef<typeof focusRow>(undefined);
  useLayoutEffect(() => {
    if (!focusRow || focused.current === focusRow) return;
    // Wait for the unfiltered list to commit before querying a previously hidden row.
    if (mode !== 'all' || group !== undefined || filter) {
      setMode('all'); setGroup(undefined); setFilter('');
      return;
    }
    const frame = requestAnimationFrame(() => {
      focused.current = focusRow;
      const target = root.current?.querySelector<HTMLElement>('[data-row="' + focusRow.key + '"]');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRow, mode, group, filter]);
  const status = progress(rows, dossier);
  const groups = new Map<number, string>();
  for (const row of rows) groups.set(row.group, row.groupName || (rows.every(r => r.group !== row.group || r.form) ? 'Tờ khai' : 'Giấy tờ chung'));
  const terms = normalizeCase(filter).split(' ').filter(Boolean);
  const visible = (mode === 'all' ? rows : status.pending).filter(row => {
    if (group !== undefined && row.group !== group) return false;
    if (!terms.length) return true;
    const text = normalizeCase([row.groupName, row.label, ...row.alternatives?.map(a => a.label) ?? []].join(' '));
    return terms.every(term => text.includes(term));
  });
  const filtering = group !== undefined || !!filter;
  const open = (row: Row, action: Action, file?: File) => {
    setConfirmed(false); setReason(action === 'skip' ? dossier[row.key]?.reason ?? '' : ''); setError(''); setDialog({ row, action, file });
  };
  const accept = () => {
    if (!dialog) return;
    const { row, action, file } = dialog;
    const old = dossier[row.key] ?? emptyRow;
    if (action === 'portal') change(row, { status: 'portal', choice: old.choice, files: [] });
    else if (action === 'skip') change(row, { status: 'skipped', reason: reason.trim(), files: [] });
    else if (action === 'paper') change(row, { status: 'paper', choice: old.choice, files: [] });
    else if (action === 'confirm') change(row, { ...old, status: 'verified' });
    else if (action === 'remove') {
      const remaining = old.files.filter(f => f !== file);
      change(row, remaining.length ? { status: 'attached', choice: old.choice, files: remaining } :
        validChoice(row, old.choice) ? { status: 'selected', files: [], choice: old.choice } : emptyRow);
    } else {
      change(row, emptyRow);
      if (dialog.form) pick(row, dialog.form);
    }
    setDialog(undefined);
  };
  const upload = async (row: Row, files: File[]) => {
    if (!files.length || lock.current || row.blocked || (row.alternatives && !validChoice(row, dossier[row.key]?.choice))) return;
    lock.current = true;
    setLoading(row.key);
    setError('');
    try {
      const all = Object.values(dossier).flatMap(entry => entry.files);
      for (const file of files) {
        await checkUpload(file, all);
        all.push(file);
      }
      if (!alive.current) return;
      change(row, { choice: dossier[row.key]?.choice, files: [...(dossier[row.key]?.files ?? []), ...files], status: 'attached' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không đọc được tệp đã chọn.');
    } finally { lock.current = false; setLoading(''); }
  };
  const action = dialog?.action;
  return <div ref={root} className="ds-papers">
    <div className="pc-check ds-filter">
      <b>Danh sách giấy tờ</b>
      <div role="group" aria-label="Lọc giấy tờ">
        <button aria-pressed={mode === 'all'} onClick={() => setMode('all')}>Tất cả ({rows.length})</button>
        <button aria-pressed={mode === 'pending'} onClick={() => setMode('pending')}>Còn thiếu ({status.pending.length})</button>
      </div>
    </div>
    {(groups.size > 1 || rows.length > 6) && <div className="ds-narrow">
      {groups.size > 1 && <select aria-label="Lọc theo nhóm giấy tờ" value={group ?? ''}
        onChange={e => setGroup(e.target.value === '' ? undefined : Number(e.target.value))}>
        <option value="">Tất cả {groups.size} nhóm giấy tờ</option>
        {[...groups].map(([number, label]) => {
          const pending = status.pending.filter(r => r.group === number).length;
          return <option key={number} value={number}>{pending ? 'Còn ' + pending : 'Đã xử lý'} · {label}</option>;
        })}
      </select>}
      {rows.length > 6 && <Input value={filter} autoComplete="off" allowClear maxLength={100}
        placeholder="Tìm trong danh sách giấy tờ" aria-label="Tìm giấy tờ" onChange={e => setFilter(e.target.value)}/>}
      {filtering && <div><span>Đang xem {visible.length}/{rows.length} mục · Tiến độ vẫn tính toàn bộ hồ sơ</span>
        <button type="button" onClick={() => { setGroup(undefined); setFilter(''); }}>Xóa bộ lọc</button>
      </div>}
    </div>}
    {error && <Alert type="error" showIcon title={error} closable={{ onClose: () => setError('') }}/>}
    {!visible.length && <p className="pc-muted">{filtering ? 'Không còn mục phù hợp với bộ lọc hiện tại.' : rows.length ? 'Không còn mục nào chờ chuẩn bị. Hãy kiểm tra các mục đã loại khỏi danh sách.' :
      'Nguồn chưa công bố danh sách giấy tờ cụ thể. Kiểm tra tại Cổng Dịch vụ công trước khi nộp.'}</p>}
    {visible.map((row, i) => {
      const entry = dossier[row.key] ?? emptyRow;
      const done = complete(row, entry);
      const skip = entry.status === 'skipped';
      const generated = entry.status === 'generated';
      const hasFiles = !!entry.files.length;
      const canEdit = row.form && (generated || !hasFiles && !skip && !done);
      // Mẫu ngừng khi đang điền dở: không điền tiếp được nhưng vẫn mở lại nội dung đã nhập.
      const kept = !!row.locked && !!entry.values && (generated || entry.status === 'draft');
      const disabled = !!loading;
      const chosen = !row.alternatives || validChoice(row, entry.choice);
      const heading = row.groupName && row.groupName !== visible[i - 1]?.groupName && groups.size > 1;
      return <div key={row.key}>
        {heading && <h4 className="ds-group">{row.groupName}</h4>}
        <section className="ds-paper" tabIndex={-1} data-row={row.key} data-state={entry.status}>
          <div className={'ds-check' + (done ? ' done' : skip ? ' skip' : '')} role="checkbox" aria-checked={done}
            aria-readonly="true" aria-label={labels[entry.status]}>{done ? <Check size={15}/> : skip ? <Minus size={14}/> : null}</div>
          <div className="ds-body">
            <div className="ds-row-head">
              <b>{row.portal ? 'Tờ khai trực tuyến' : row.form ? 'Tờ khai' : 'Giấy tờ ' + (rows.indexOf(row) + 1)}</b>
              {row.counts && <span>{row.counts}</span>}
              {situational(row) && <span>Tùy trường hợp</span>}
              <span className="ds-state">{labels[entry.status]}</span>
            </div>
            <div className="ds-name">{row.label.length > 360 ?
              <details><summary>{row.label.slice(0, 175).replace(/\s+\S*$/, '')}… <span>Đọc đầy đủ</span></summary>
                <p>{row.label}</p></details> : row.label}</div>
            {row.audience && <p className="pc-muted">{row.audience}</p>}
            {row.locked && <p className="pc-muted">Chưa điền trực tiếp được tờ khai này. {row.locked}</p>}
            {row.blocked && <a href={procedureUrl} {...external}>Đối chiếu mục này trên Cổng Dịch vụ công</a>}
            {row.options && canEdit && <fieldset className="ds-alternatives" disabled={disabled}>
              <legend>Chọn loại việc cần khai</legend>
              {row.options.map(({ id, label, locked }) => <label key={id}>
                <input type="radio" name={'form-' + row.key} disabled={!!locked} checked={row.declaration?.id === id}
                  onChange={() => entry.values ? setDialog({ row, action: 'switch', form: id }) : pick(row, id)}/>
                <span>{label}{locked && <small>Chưa điền trực tiếp được. {locked}</small>}</span>
              </label>)}
            </fieldset>}
            {row.alternatives && !skip && (hasFiles || done
              ? <p className="ds-chosen">{choiceLabel(row, entry)}</p>
              : <fieldset className="ds-alternatives" disabled={disabled}>
                <legend>{row.portal ? 'Chọn việc cần đăng ký' : 'Chọn giấy tờ bạn sẽ sử dụng'}</legend>
                {row.alternatives.map((opt, index) => <label key={index}>
                  <input type="radio" name={'choice-' + row.key} checked={entry.choice === index}
                    onChange={() => change(row, { status: 'selected', choice: index, files: [] })}/>
                  <span>{opt.label}{opt.counts && <small>{opt.counts}</small>}</span>
                </label>)}
              </fieldset>)}
            {entry.status === 'recheck' && !entry.reason && !row.portal && <p className="pc-muted">Bản lưu ghi nhận bạn có bản giấy. Hãy kiểm tra và xác nhận lại.</p>}
            {entry.reason && <p className="pc-muted">Lý do đã ghi nhận — {entry.reason}</p>}
            {entry.files.map((file, j) => <div className="ds-file" key={j}>
              <FileText size={18}/>
              <div><b>{file.name}</b><small>{size(file.size)}</small></div>
              {/\.(pdf|jpe?g|png|docx)$/i.test(file.name) && <button aria-label={'Xem ' + file.name} title="Xem tệp" onClick={() => setPreview(file)}><Eye/></button>}
              <button aria-label={'Tải ' + file.name} title="Tải về" onClick={() => downloadFile(file)}><Download/></button>
              <button disabled={disabled} aria-label={'Gỡ ' + file.name} title="Gỡ tệp" onClick={() => open(row, 'remove', file)}><X/></button>
            </div>)}
            {generated && <p className="pc-muted">{row.locked ? 'Tờ khai đã gắn được tạo trước khi mẫu ngừng dùng. Chỉ đối chiếu khi nơi tiếp nhận còn nhận mẫu này.' :
              'Tờ khai mới nằm trên trang này, chưa nộp cho cơ quan. Hãy tải về, in, ký và bổ sung xác nhận hoặc ảnh theo mẫu trước khi nộp.'}</p>}
            <div className="ds-actions">
              {row.portal && <>
                <Button href={procedureUrl} {...external}>Mở Cổng Dịch vụ công</Button>
                {!done && chosen && <Button disabled={disabled} onClick={() => open(row, 'portal')}>Đã kê khai trên cổng</Button>}
              </>}
              {canEdit && (!row.options || row.declaration) && <Button disabled={disabled} icon={<FilePenLine size={16}/>} type={generated ? 'default' : 'primary'} onClick={() => edit(row)}>
                {generated ? 'Sửa tờ khai' : entry.status === 'draft' ? 'Điền tiếp' : 'Điền tờ khai'}
              </Button>}
              {kept && <Button disabled={disabled} icon={<Eye size={16}/>} onClick={() => edit(row)}>Xem nội dung đã điền</Button>}
              {(entry.status === 'attached' || generated && row.locked) && <Button type="primary" disabled={disabled} icon={<FileCheck2 size={16}/>} onClick={() => open(row, 'confirm')}>Đối chiếu tệp</Button>}
              {!row.blocked && !row.portal && !done && !skip && entry.status !== 'draft' && <>
                {chosen && <label className="ds-upload">
                  <Paperclip size={15}/>{loading === row.key ? 'Đang kiểm tra…' : hasFiles ? 'Thêm tệp' : 'Gắn tệp'}
                  <input type="file" multiple disabled={disabled} aria-label={'Gắn tệp cho mục ' + (rows.indexOf(row) + 1)}
                    accept=".pdf,.png,.jpg,.jpeg,.docx" onChange={e => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      void upload(row, files);
                    }}/>
                </label>}
                {chosen && !hasFiles && <Button type="text" disabled={disabled} onClick={() => open(row, 'paper')}>Tôi có bản giấy</Button>}
                {!hasFiles && row.canSkip && <Button type="text" disabled={disabled} onClick={() => open(row, 'skip')}>Không áp dụng</Button>}
              </>}
              {(skip || entry.status === 'selected' || entry.status === 'portal' || entry.status === 'recheck' || entry.status === 'paper' || entry.status === 'draft') &&
                <Button disabled={disabled} onClick={() => open(row, 'reset')}>{skip ? 'Đưa vào lại' : entry.status === 'selected' ? 'Bỏ lựa chọn' : entry.status === 'draft' ? 'Xóa bản nháp' : 'Bỏ xác nhận và dữ liệu'}</Button>}
              {entry.status === 'verified' && <Button disabled={disabled} onClick={() => change(row, { ...entry, status: 'attached' })}>Đối chiếu lại</Button>}
            </div>
          </div>
        </section>
      </div>;
    })}
    {dialog && <Modal open title={action === 'portal' ? 'Xác nhận đã kê khai trực tuyến' : action === 'confirm' ? 'Xác nhận giấy tờ đã đối chiếu' : action === 'skip' ? 'Loại khỏi danh sách của bạn' :
      action === 'paper' ? 'Xác nhận đã có bản giấy' : action === 'remove' ? 'Gỡ tệp khỏi hồ sơ?' : action === 'switch' ? 'Đổi sang loại việc khác?' : 'Đặt lại mục này?'}
      cancelText={action === 'switch' ? 'Giữ tờ khai đang có' : 'Hủy'} onCancel={() => setDialog(undefined)} onOk={accept}
      okText={action === 'remove' ? 'Gỡ tệp' : action === 'reset' ? 'Đặt lại' : action === 'switch' ? 'Đổi mẫu' : 'Xác nhận'}
      okButtonProps={{ danger: action === 'remove' || action === 'reset' || action === 'switch', disabled: action === 'skip' ? !reason.trim() :
        action === 'paper' || action === 'portal' || action === 'confirm' ? !confirmed : false }}>
      <p className="ds-verify">{dialog.row.label}</p>
      {choiceLabel(dialog.row, dossier[dialog.row.key]) && <p><strong>{choiceLabel(dialog.row, dossier[dialog.row.key])}</strong></p>}
      {dialog.row.counts && <p>{dialog.row.counts}</p>}
      {action === 'portal' && <>
        <p>Đây là ghi chú cá nhân. Hệ thống chưa liên thông để xác nhận việc nộp hoặc tiếp nhận hồ sơ.</p>
        <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>
          Tôi đã kê khai biểu mẫu của thủ tục này cho đúng người trên Cổng Dịch vụ công.
        </Checkbox>
      </>}
      {action === 'skip' && <>
        <p>Chỉ loại khi đã kiểm tra điều kiện áp dụng. Đây là ghi chú cá nhân, không phải xác nhận miễn giấy tờ của cơ quan tiếp nhận.</p>
        <Input placeholder="Lý do không áp dụng" aria-label="Lý do không áp dụng" value={reason} autoComplete="off" maxLength={180} onChange={e => setReason(e.target.value)}/>
      </>}
      {action === 'remove' && <p>Gỡ {dialog.file?.name} sẽ mở lại mục này. Bản đã tải xuống vẫn còn trên thiết bị.</p>}
      {action === 'switch' && <p>Mỗi loại việc dùng một mẫu riêng. Nội dung đã điền theo mẫu {dialog.row.options?.find(o => o.id === dossier[dialog.row.key]?.declaration?.id)?.label} sẽ được xóa.</p>}
      {action === 'reset' && <p>Trạng thái và nội dung đã lưu cho mục này sẽ được xóa.</p>}
      {action === 'confirm' && dossier[dialog.row.key]?.files.map((f, i) => <p key={i}>{f.name}</p>)}
      {(action === 'confirm' || action === 'paper') && <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>
        Tôi đã kiểm tra đúng loại giấy tờ, người kê khai và số lượng cần chuẩn bị.
      </Checkbox>}
    </Modal>}
    {preview && <LocalPreview file={preview} close={() => setPreview(undefined)}/>}
  </div>;
}

export function ReviewPanel({ item, rows, dossier, selection, locate, backup, clear, attention, groupDetail }: {
  item: Procedure; groupDetail?: string[]; attention: string[]; rows: Row[]; dossier: Dossier; selection: string; locate: (row: Row) => void; backup: () => void; clear: () => void;
}) {
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = useRef(true);
  const [signedOff, setSignedOff] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  useEffect(() => { setSignedOff(false); setAcknowledged(false); }, [dossier]);
  useEffect(() => { current.current = true; return () => { current.current = false; }; }, []);
  const { count, done, ready, pending, skipped, onlyExtras } = progress(rows, dossier);
  const files = rows.flatMap(row => (dossier[row.key]?.files ?? []).map(file => ({ row: row.key, file })));
  const summary = listing(item.name, item.code, item.url, selection, rows, dossier, [...attention, ...groupDetail ?? []]);
  const incomplete = rows.some(row => row.incompleteSource);
  const finished = ready && signedOff;
  const exportAll = async () => {
    setBusy(true); setError('');
    try {
      const result = await makeBundle(item.code, summary, files);
      if (current.current) downloadFile(result);
    } catch { if (current.current) setError('Không tạo được tệp ZIP. Hãy tải riêng từng tệp.'); }
    finally { if (current.current) setBusy(false); }
  };
  return <section className="ds-overview pc-panel">
    <div className="ds-between"><b>Tiến độ chuẩn bị</b><b>{done}/{count}</b></div>
    <progress max={Math.max(1, count)} value={done} aria-label="Giấy tờ đã chuẩn bị"/>
    <div aria-live="polite" className="ds-caption">{!rows.length ? 'Chưa có danh sách' : !count ? 'Chưa chọn mục áp dụng' :
      onlyExtras ? 'Cần khôi phục giấy tờ chính' : incomplete ? 'Danh sách một phần · Chưa thể xác nhận đủ' : finished ? 'Đã tự rà soát · Chưa nộp' : ready && attention.length ? 'Cần đối chiếu lưu ý khi rà soát' : ready ? 'Đã chuẩn bị các mục áp dụng' : 'Còn ' + pending.length + ' mục cần xử lý'}
      {!!skipped && <span> · Bỏ qua {skipped}</span>}</div>
    <Button type={ready ? 'primary' : 'default'} icon={<FileCheck2 size={16}/>} disabled={!rows.length} onClick={() => setReview(true)}>
      {finished ? 'Xem lại hồ sơ' : 'Rà soát hồ sơ'}
    </Button>
    {!!Object.keys(dossier).length && <Button icon={<LockKeyhole size={16}/>} onClick={backup}>Lưu hồ sơ có mật khẩu</Button>}
    {!!files.length && <Button loading={busy} icon={<Download size={16}/>} onClick={() => void exportAll()}>Tải bộ hồ sơ ({files.length} tệp)</Button>}
    {!!files.length && <small className="ds-caption">Tệp .hoso dùng để làm tiếp. Bộ hồ sơ ZIP chứa giấy tờ chưa mã hóa.</small>}
    {error && <p role="alert">{error}</p>}
    {!!Object.keys(dossier).length && <Button className="ds-reset" type="text" icon={<Trash2 size={15}/>} onClick={clear}>Xóa dữ liệu hồ sơ</Button>}
    {review && <Modal open focusable={{ focusTriggerAfterClose: false }} title="Rà soát hồ sơ" width={720} onCancel={() => setReview(false)} footer={null}>
      <h3>{item.name}</h3><p>{selection}</p>
      <Alert type={ready ? 'info' : 'warning'} showIcon title={onlyExtras ? 'Chỉ còn giấy tờ kèm theo. Hãy kiểm tra lại các mục đã bỏ qua.' : incomplete ? 'Thiếu căn cứ để xác nhận đã đủ giấy tờ' : ready ? 'Kiểm tra lần cuối trước khi nộp' :
        !count ? 'Chưa có mục nào áp dụng' : 'Còn ' + pending.length + ' mục cần chuẩn bị'}
        description="Hãy kiểm tra các mục đã bỏ qua, bản chính, chữ ký và hình thức nộp. Việc rà soát này chỉ dùng để tự chuẩn bị."/>
      {groupDetail && <details className="gs-summary"><summary>Phạm vi và lý do loại nhóm</summary>
        <ul>{groupDetail.map((line, index) => <li key={index}>{line}</li>)}</ul></details>}
      {!!attention.length && <div className="ds-reminder">
        {attention.map((text, i) => <p key={i}>{text}</p>)}
        <Checkbox checked={acknowledged} onChange={event => {
          setAcknowledged(event.target.checked);
          if (!event.target.checked) setSignedOff(false);
        }}>
          Tôi đã đối chiếu các lưu ý trên với trường hợp của mình.
        </Checkbox>
      </div>}
      <div className="ds-audit">
        {rows.map((row, i) => <div key={row.key}>
          {complete(row, dossier[row.key]) ? <CheckCircle2 size={18}/> : <Circle size={18}/>}
          <div><b>{i + 1}. {labels[dossier[row.key]?.status ?? 'missing']}</b> {row.counts}
            <p>{row.label}</p>
            {choiceLabel(row, dossier[row.key]) && <p className="ds-chosen">{choiceLabel(row, dossier[row.key])}</p>}
            {dossier[row.key]?.reason && <em>{dossier[row.key].reason}</em>}
            {dossier[row.key]?.files.map((f, i) => <p key={i}>{f.name}</p>)}
            {(pending.includes(row) || dossier[row.key]?.status === 'skipped') &&
              <Button size="small" onClick={() => { setReview(false); locate(row); }}>
                {dossier[row.key]?.status === 'skipped' ? 'Xem lại mục đã bỏ qua' : 'Đến mục cần xử lý'} <ChevronRight size={14}/>
              </Button>}
          </div>
        </div>)}
      </div>
      <div className="ds-actions">
        <Button type="primary" disabled={!ready || !!attention.length && !acknowledged} onClick={() => { setSignedOff(true); setReview(false); }}>Đã rà soát</Button>
        <Button icon={<Printer size={16}/>} onClick={() => window.print()}>In danh sách</Button>
        <Button onClick={() => setReview(false)}>Quay lại</Button>
      </div>
      <p>Chưa gửi hồ sơ. Tệp khi tải về sẽ nằm trên thiết bị của bạn.</p>
      {createPortal(<div className="ds-print">{summary}</div>, document.body)}
    </Modal>}
  </section>;
}

export function CaseChoice({ cases, search, authorization, pick }: {
  cases: CaseOption[]; search: string; authorization: boolean; pick: (index: number) => void;
}) {
  const [filter, setFilter] = useState('');
  const terms = normalizeCase(filter).split(' ').filter(Boolean);
  const suggested = suggestedCase(cases, filter || search);
  const options = cases.filter(c => {
    const text = normalizeCase([c.title, c.label, ...c.aliases ?? []].join(' '));
    return terms.every(term => text.includes(term));
  }).sort((a, b) => Number(b.index === suggested) - Number(a.index === suggested));
  return <div className="ds-choice">
    <h2>{authorization ? 'Ai thực hiện thủ tục?' : 'Chọn trường hợp của bạn'}</h2>
    <p>{authorization ? 'Các giấy tờ chung vẫn được giữ khi bạn chọn người thực hiện.' :
      'Chọn một trường hợp để xem giấy tờ tương ứng. Bạn có thể đối chiếu mô tả gốc trước khi chọn.'}</p>
    {cases.length > 4 && <Input placeholder="Tìm trong các trường hợp" aria-label="Tìm trường hợp" allowClear value={filter}
      onChange={e => setFilter(e.target.value)} autoComplete="off"/>}
    {!options.length && <p>Không tìm thấy trường hợp phù hợp. Hãy thử từ khóa khác.</p>}
    {options.map(c => <div className={'ds-option' + (c.index === suggested ? ' is-suggested' : '')} key={c.index}>
      <button type="button" onClick={() => pick(c.index)}>
        <span>{String(cases.indexOf(c) + 1).padStart(2, '0')}</span>
        <b>{c.index === suggested && <small>Gợi ý theo từ khóa</small>}{c.title}
          {c.title !== c.label && c.label.length <= 140 && <span>{c.label}</span>}
        </b>
        <ChevronRight size={18}/>
      </button>
      {c.title !== c.label && c.label.length > 140 && <details><summary>Xem mô tả gốc</summary><p>{c.label}</p></details>}
    </div>)}
  </div>;
}
