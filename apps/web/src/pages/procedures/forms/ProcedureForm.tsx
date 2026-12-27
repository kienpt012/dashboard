import { Alert, Button, Checkbox, Input, Modal } from 'antd';
import { Download, ExternalLink, FileCheck2, LockKeyhole, Printer, Trash2, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { idleLimit } from '../Desk';
import { IdentityScan } from '../identity';
import { FormError } from './declarations';
import { declaredEditor, mappedEditor, type Editor } from './editor';
import type { Declaration } from './schema';
import { checkUpload, downloadFile } from './localFiles';
import { addressFields, formId, insertResidence, sharedRole, today, type Values } from './model';
import { MonthYear, Note, PartialDate } from './PartialDate';
import { dateWords } from './word';
import './form.css';

type Props = {
  code: string; title: string; sourceUrl: string; onClose: () => void;
  declaration?: Declaration;
  /** Lý do mẫu ngừng dùng. Nội dung đã điền vẫn xem, sửa và lưu được, không tạo tệp Word. */
  locked?: string;
  recheck: () => void;
  initial?: Values; groupName?: string; summaryText?: string; others?: File[];
  backup?: (values: Values) => void;
  saveDraft?: (values: Values) => void;
  attach?: (values: Values, file: File) => void;
  discard: () => void;
};

type Shown = ReturnType<Editor['view']>['sections'][number]['fields'][number];
type BoxProps = { field: Shown; value: string; issue?: string; put: (key: string, value: string) => void };
const same = (a: Shown, b: Shown) => (Object.keys({ ...a, ...b }) as (keyof Shown)[]).every(k => a[k] === b[k] ||
  k === 'choices' && a.choices?.length === b.choices?.length && !!a.choices?.every((c, i) => c === b.choices![i]));

/** Mỗi lần gõ chỉ vẽ lại ô đang gõ; tờ khai dài có hơn trăm ô. */
const FieldBox = memo(function FieldBox({ field: f, value, issue, put }: BoxProps) {
  const { key, label, choices, kind, hint } = f;
  if (f.fixed) return <div className={'pf-fixed' + (f.wide ? ' pf-wide' : '')}>
    <span>{label}</span><b data-field={key} tabIndex={-1}>{f.fixed}</b>
  </div>;
  if (f.partial || kind === 'month') {
    const Box = f.partial ? PartialDate : MonthYear;
    return <Box field={f} value={value} issue={issue} onChange={next => put(key, next)} />;
  }
  const common = {
    value, 'data-field': key, 'aria-invalid': !!issue, 'aria-label': label, 'aria-required': f.needed,
    'aria-describedby': issue || hint ? 'pf-note-' + key : undefined, autoComplete: 'off',
    onChange: (e: { target: { value: string } }) => put(key, e.target.value),
  };
  const numeric = kind === 'id' || kind === 'count' || kind === 'money' || kind === 'year';
  return <label className={f.wide ? 'pf-wide' : undefined}>
    <span>{label}</span>
    {choices ? <select {...common}>
      <option value="">Chọn</option>
      {choices.map(c => <option key={c}>{c}</option>)}
    </select> : kind === 'long' ? <Input.TextArea {...common} rows={3} maxLength={1000} spellCheck={false} /> :
      <Input {...common} spellCheck={false}
        type={kind === 'date' || kind === 'time' ? kind : 'text'} max={kind === 'date' && !f.allowFuture ? today() : undefined}
        inputMode={numeric ? 'numeric' : kind === 'phone' || key === 'phone' ? 'tel' : kind === 'email' || key === 'email' ? 'email' : 'text'}
        maxLength={kind === 'id' ? 12 : kind === 'year' ? 4 : 600} />}
    <Note id={key} issue={issue} hint={hint}/>
  </label>;
}, (a, b) => a.value === b.value && a.issue === b.issue && a.put === b.put && same(a.field, b.field));

export function ProcedureForm(props: Props) {
  const [session, setSession] = useState(0);
  const [message, setMessage] = useState('');
  const quiet = useCallback(() => setMessage(''), []);
  return <div className="procedure-form">
    {message && <div role="status">{message}</div>}
    <FormSession {...props} key={session} initial={session ? undefined : props.initial}
      onClear={() => { props.discard(); setSession(n => n + 1); setMessage('Đã xóa dữ liệu tờ khai.'); }}
      onEdit={quiet} />
  </div>;
}

function FormSession({ declaration, locked, recheck, code, title, sourceUrl, initial, groupName, summaryText, others, saveDraft, backup, attach, onClose, onClear, onEdit }: Props & { onClear: () => void; onEdit: () => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [replacement, setReplacement] = useState<{ title: string; values: Values }>();
  const [v, setValues] = useState<Values>(initial ?? {});
  const id = declaration ? undefined : formId(code, title);
  const editor = useMemo(() => declaration ? declaredEditor(declaration, code) : mappedEditor(code, title, groupName),
    [declaration, code, title, groupName]);
  const { name, source } = editor;
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [tried, setTried] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);

  const view = editor.view(v);
  const { sections } = view;
  const fields = sections.flatMap(s => s.fields);
  const bad = fields.find(view.error);
  const issues = attach ? view.issues : [];
  const edited = !!summaryText || fields.some(f => v[f.key]?.trim());
  const changed = [...new Set([...Object.keys(initial ?? {}), ...Object.keys(v)])].some(key =>
    (initial?.[key] ?? '') !== (v[key] ?? ''));
  const focusField = (key: string) => {
    const input = container.current?.querySelector<HTMLElement>('[data-field="' + key + '"]');
    const folded = input?.closest('details');
    if (folded) folded.open = true;
    return input;
  };
  const jump = (key: string) => {
    setTried(true);
    setReview(false);
    window.setTimeout(() => {
      const input = focusField(key);
      input?.scrollIntoView({ block: 'center' });
      input?.focus({ preventScroll: true });
    }, 250);
  };
  const self = id === undefined ? undefined : sharedRole(id, v);

  useEffect(() => {
    const top = container.current;
    window.scrollTo({ top: 0, behavior: 'instant' });
    top?.focus({ preventScroll: true });
    return () => {
      request.current?.abort();
    };
  }, []);

  function change(values: Values) {
    setConfirmed(false);
    setValues(values);
    onEdit();
    setNotice('');
  }

  const put = useCallback((key: string, value: string) => {
    setConfirmed(false);
    setValues(old => editor.change(old, key, value));
    onEdit();
    setNotice('');
  }, [editor, onEdit]);

  function openReview() {
    setTried(true);
    if (bad && !locked) {
      focusField(bad.key)?.focus();
      return;
    }
    setReview(true);
    setNotice('');
  }

  async function download(add = false) {
    if (locked || add && (!confirmed || issues.length || !attach)) return;
    setBusy(true);
    setNotice('');
    const controller = new AbortController();
    request.current = controller;
    try {
      const data = await editor.word(v, controller.signal);
      if (controller.signal.aborted) return;
      const documentFile = new File([data], 'To-khai-' + editor.file + '.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      if (add) {
        try { await checkUpload(documentFile, others ?? []); }
        catch (err) {
          if (!controller.signal.aborted) setNotice(err instanceof Error ? err.message : 'Không thể gắn tệp.');
          return;
        }
        if (!controller.signal.aborted) attach?.(v, documentFile);
        return;
      }
      downloadFile(documentFile);
      setNotice('Đã tạo bản nháp trên thiết bị. Hãy kiểm tra và bổ sung các mục còn thiếu. Bản nháp chưa được gắn vào hồ sơ.');
    } catch (err) {
      if (controller.signal.aborted) return;
      setNotice(err instanceof FormError ? err.message : 'Không tải được mẫu Word. Hãy thử lại hoặc mở mẫu gốc.');
      if (err instanceof FormError && err.closed) recheck();
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const summary = <article className="pf-summary">
    <strong>{title}</strong>
    {sections.filter(section => section.note || section.fields.some(f => v[f.key]?.trim() || f.fixed)).map(section => <section key={section.id}>
      <h4>{section.title}</h4>
      {section.note && <p>{section.note}</p>}
      <dl>
        {section.fields.map(({ key, kind, label, fixed }) => {
          const value = v[key]?.trim() || fixed || (key === 'childWords' ? dateWords(self === 'child' ? v.applicantDate : v.childDate) : '');
          if (!value) return null;
          return <div key={key}><dt>{label}</dt><dd>{kind === 'date' || kind === 'month' ? value.split('-').reverse().join('/') : value}</dd></div>;
        })}
      </dl>
    </section>)}
    {!!summaryText && <div style={{ whiteSpace: 'pre-line' }}>{summaryText}</div>}
  </article>;

  function cardInfo(prefix: string) {
    const address = v[prefix + 'QrAddress'];
    if (address === undefined) return null;
    const places = sections.find(s => s.person?.key === prefix)?.person?.addresses;
    const birth = v[prefix + 'QrBirth'];
    const issued = v[prefix + 'QrIssued'];
    const gender = v[prefix + 'QrGender'];
    const oldId = v[prefix + 'QrOldId'];
    const canUse = id === 'ct01' && prefix === 'applicant' && !!address;
    const insert = () => {
      const other = /gia hạn|xóa đăng ký|tách hộ|điều chỉnh/i.test(groupName || '');
      change(insertResidence(other ? '' : code, v));
      container.current?.querySelector<HTMLElement>('[data-field="request"]')?.focus();
    };
    return <div className="pf-card-data" aria-label="Thông tin đọc từ căn cước">
      <strong>Nơi cư trú trên căn cước</strong>
      <div>{address || 'Không nhận được địa chỉ. Kiểm tra mã trên thẻ hoặc lựa chọn gửi từ điện thoại.'}</div>
      <div className="pf-card-dates">{[
        gender, birth && 'Sinh ngày ' + birth.split('-').reverse().join('/'),
        issued && 'Cấp ngày ' + issued.split('-').reverse().join('/'),
        oldId && 'Số cũ •••• ' + oldId,
      ].filter(Boolean).join(' · ')}</div>
      {canUse && <>
        <p>Địa chỉ đăng ký có thể khác nơi cư trú trên thẻ. Chỉ dùng nếu đúng với nội dung đề nghị.</p>
        <Button size="small" disabled={v.request?.includes(address)} onClick={insert}>
          {v.request?.includes(address) ? 'Đã thêm vào nội dung đề nghị' : 'Dùng địa chỉ này trong đề nghị'}
        </Button>
      </>}
      {id === 'tk01' && address && <>
        <p>Địa chỉ trên thẻ ứng với nơi nào? Chọn từng ô phù hợp. Các ô đã điền được giữ nguyên.</p>
        <div className="cid-actions">
          {addressFields.map(field => <Button size="small" key={field.key} disabled={!!v[field.key]}
            onClick={() => change({ ...v, [field.key]: address })}>
            {v[field.key] === address ? 'Đã điền · ' : ''}{field.label}
          </Button>)}
        </div>
      </>}
      {declaration && address && !!places?.length && <div className="cid-actions">
        {places.map(place => <Button size="small" key={place.key} disabled={!!v[place.key]}
          onClick={() => change(editor.change(v, place.key, address))}>
          {v[place.key] === address ? 'Đã điền · ' : ''}{place.label}
        </Button>)}
      </div>}
      {typeof id === 'number' && !!id && <p>Thông tin đối chiếu chỉ được ghi vào tờ khai khi phù hợp với chú thích của mẫu.</p>}
    </div>;
  }

  function field(f: Shown) {
    const value = v[f.key] ?? (f.key === 'childWords' ? dateWords(self === 'child' ? v.applicantDate : v.childDate) : '');
    return <FieldBox key={f.key} field={f} value={value} put={put}
      issue={f.fixed ? undefined : view.error(f) || (tried ? view.missing(f) : undefined)}/>;
  }

  return <div ref={container} tabIndex={-1} className="pf-session">
    <div className="pf-head">
      <h3>{name}</h3>
      <Button type="text" icon={<X size={18} />} onClick={() => changed ? setLeaving(true) : onClose()}>Đóng không lưu</Button>
    </div>
    {groupName && <p className="ds-current">{groupName}</p>}
    {locked && <Alert type="warning" showIcon title="Mẫu này đang ngừng dùng" description={locked +
      ' Trang này chưa tạo được tệp Word. Nội dung đã điền vẫn còn để bạn xem hoặc chép lại.'}/>}
    {source ? <p>
      <a href={source.url} target="_blank" rel="noreferrer">{source.label} <ExternalLink size={13} /></a>
      {source.note && ' ' + source.note}
    </p> : <p>Thủ tục này chưa hỗ trợ điền trực tiếp tờ khai. Phiếu dưới đây chỉ để đối chiếu khi chuẩn bị giấy tờ.</p>}
    <p>{(!declaration || !!declaration.people.length) && 'Quét thẻ hoặc nhập tay. '}Thông tin trên biểu mẫu tự xóa sau {idleLimit() / 60_000} phút không thao tác. Hãy xóa trước khi đổi người.</p>
    {attach && <div className="ds-form-tip">
      <b>{issues.length ? 'Còn ' + issues.length + ' mục chính cần kiểm tra' : 'Đã điền các mục chính'}</b>
      <span>Kiểm tra và gắn tờ khai để cập nhật danh sách hồ sơ. Bạn có thể lưu nháp và điền tiếp trong phiên này.</span>
      {!!issues.length && <button onClick={() => jump(issues[0].key)}>Đến mục tiếp theo · {issues[0].label}</button>}
    </div>}
    {sections.map(section => {
      const { id: key, title: sectionTitle, note, fields: list, person } = section;
      const scan = person && <IdentityScan scope={person.scope}
        onApply={card => {
          const next = editor.scan(v, person.key, card);
          if (fields.some(f => v[f.key]?.trim() && v[f.key] !== next[f.key])) {
            setReplacement({ title: sectionTitle, values: next });
          } else change(next);
        }} />;
      const content = <>
        {person && cardInfo(person.key)}
        {note && <p>{note}</p>}
        {list.length > 0 && <div className="pf-fields">{list.map(field)}</div>}
      </>;
      if (section.collapsed) return <details className="pf-section pf-more" key={key}
        open={section.fields.some(f => initial?.[f.key]?.trim())}>
        <summary>{sectionTitle}</summary>{scan}{content}
      </details>;
      return <section className="pf-section" key={key} aria-label={sectionTitle}>
        <div className="pf-head"><h4>{sectionTitle}</h4>{scan}</div>
        {content}
      </section>;
    })}
    {tried && bad && <div className="pf-error" role="alert">Vui lòng sửa các ô được đánh dấu.</div>}
    <div className="pf-actions">
      <Button type="primary" size="large" disabled={!edited} icon={<FileCheck2 size={18} />} onClick={openReview}>
        {locked ? 'Xem nội dung đã điền' : source ? 'Kiểm tra và tải Word' : 'Kiểm tra và in phiếu'}
      </Button>
      {backup && <Button disabled={!edited} icon={<LockKeyhole size={16}/>} onClick={() => backup(v)}>Lưu hồ sơ có mật khẩu</Button>}
      {saveDraft && <Button disabled={!edited} onClick={() => saveDraft(v)}>Lưu nháp và quay lại</Button>}
      <Button icon={<Trash2 size={16} />} onClick={() => setClearing(true)}>Xóa thông tin</Button>
    </div>
    <Modal title="Đóng và bỏ thay đổi?" open={leaving} cancelText="Tiếp tục điền" okText="Bỏ thay đổi"
      okButtonProps={{ danger: true }} onCancel={() => setLeaving(false)} onOk={onClose}>
      <p>Những thay đổi vừa nhập chưa được gắn vào hồ sơ. Đóng bây giờ sẽ bỏ các thay đổi này.</p>
      {saveDraft && edited && <Button onClick={() => { setLeaving(false); saveDraft(v); }}>Lưu nháp trong phiên</Button>}
    </Modal>
    {replacement && <Modal open title="Thay thông tin đã điền?" cancelText="Giữ thông tin cũ" okText="Thay thông tin"
      okButtonProps={{ danger: true }} onCancel={() => setReplacement(undefined)}
      onOk={() => { change(replacement.values); setReplacement(undefined); }}>
      <p><b>{replacement.title}</b></p>
      <p>Thông tin trên thẻ sẽ thay thế các ô đã điền. Khi đổi người khai chính, nội dung đã nhập của tờ khai có thể bị xóa. Nếu đang làm hồ sơ cho người khác, hãy xóa hồ sơ hiện tại trước.</p>
    </Modal>}
    <Modal title="Xóa thông tin tờ khai?" open={clearing} onCancel={() => setClearing(false)} onOk={onClear} cancelText="Giữ lại"
      okText="Xóa tờ khai" okButtonProps={{ danger: true }}>
      <p>Dữ liệu đang điền, bản nháp và tờ khai đã gắn cho mục này sẽ được xóa. Các giấy tờ khác được giữ nguyên.</p>
    </Modal>
    {review && <Modal open width={740} centered title={locked ? 'Nội dung đã điền' : source ? 'Đối chiếu thông tin trước khi tải' : name}
      onCancel={() => { request.current?.abort(); setReview(false); setBusy(false); }} footer={null} mask={{ closable: false }}>
      <div className="pf-review">
        {!locked && <p>{source ? 'Chỉ hiển thị các mục đã điền. Các mục còn thiếu có thể bổ sung trong tệp Word. Tệp tải về vẫn còn trên thiết bị sau khi xóa biểu mẫu.' :
          'Phiếu đối chiếu cá nhân này không thay thế tờ khai của cơ quan tiếp nhận.'} Hệ thống chưa gửi hồ sơ.</p>}
        <div className="pf-summary-scroll">{summary}</div>
        {locked && <p role="status">Mẫu này đang ngừng dùng nên chưa tạo được tệp Word. {locked}</p>}
        {attach && !locked && (issues.length ? <div className="ds-issues">
          <strong>Chưa thể gắn tờ khai. Kiểm tra {issues.length} mục sau</strong>
          <div>{issues.map(issue => <button key={issue.key} onClick={() => jump(issue.key)}>{issue.label}</button>)}</div>
        </div> : <Checkbox checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)}>
          Tôi đã đối chiếu thông tin và chọn đúng mẫu cho trường hợp này. Tôi sẽ bổ sung chữ ký và các xác nhận cần thiết.
        </Checkbox>)}
        {notice && !locked && <p role="status">{notice}</p>}
        <div className="pf-actions">
          {attach && !locked && <Button type="primary" icon={<FileCheck2 size={16}/>} disabled={!!issues.length || !confirmed}
            loading={busy} onClick={() => void download(true)}>Tạo và gắn vào hồ sơ</Button>}
          {locked ? null : source ? <Button type={attach ? 'default' : 'primary'} icon={<Download size={16} />} disabled={busy} onClick={() => void download()}>Tải bản nháp Word</Button> :
            <Button type="primary" icon={<Printer size={16} />} onClick={() => window.print()}>In phiếu</Button>}
          <Button disabled={busy} onClick={() => setReview(false)}>Sửa thông tin</Button>

        </div>
      </div>
    </Modal>}
    {!source && review && createPortal(<div className="pf-print">
      <h2>{name}</h2><p>Phiếu dùng để đối chiếu cá nhân, không thay thế tờ khai của cơ quan tiếp nhận.</p>
      {summary}<p>Mã thủ tục {code}</p><p>{sourceUrl}</p>
    </div>, document.body)}
  </div>;
}
