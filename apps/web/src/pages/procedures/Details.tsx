import { Alert, Button, Empty, Modal, Skeleton, Tabs } from 'antd';
import { ArrowUpRight, Download, ListChecks, Printer, Search, ShieldCheck } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useBlocker } from 'react-router-dom';
import { useApi } from '@/hooks/useApi';
import { errorText } from '@/lib/api';
import { BASE, date, external, type Detail, type Procedure } from './types';
import type { Restored, Snapshot } from './forms/backup';
import { statusTitle } from './forms/paperEvidence';
import { GuideSheet, idleLimit, sessionOver } from './Desk';
import { GroupPicker } from './GroupPicker';
import { ReportError } from './ReportError';
import { Summary } from './Summary';
import type { GroupSelection } from './forms/groupReview';
import { CaseChoice, Papers, ReviewPanel } from './Dossier';
import { amend, caseName, caseCount, listing, planFor, situational, type Dossier, type Channel, type Row, type RecordState } from './forms/dossier';
import { hasOfficialForm, type Values } from './forms/model';
import { useDeclarations } from './forms/useDeclarations';

const ProcedureForm = lazy(() => import('./forms').then(m => ({ default: m.ProcedureForm })));
const BackupDialog = lazy(() => import('./BackupDialog').then(m => ({ default: m.BackupDialog })));

function Steps({ detail }: { detail: Detail }) {
  return <>
    {detail.methods.map((item, i) => <div key={i} className="pc-method">
      <strong>{item.name}</strong> {item.time && ' · ' + item.time}
      {item.description && <p>{item.description}</p>}
      {item.fees.map((fee, index) => <p key={index}>{fee}</p>)}
    </div>)}
    {!detail.methods.some(m => m.time || m.fees.length) && <p className="pc-muted">Hãy kiểm tra thời hạn và lệ phí theo nơi tiếp nhận trên cổng dịch vụ công.</p>}
    {detail.steps.length > 0 && <h3>Trình tự thực hiện</h3>}
    {detail.steps.map((step, i) => <p key={i} className="pc-step">{step}</p>)}
    {!!detail.results.length && <><h3>Kết quả giải quyết</h3><p>{detail.results.join(', ')}</p></>}
  </>;
}

function Laws({ detail, code }: { detail: Detail; code: string }) {
  return <>
    <p className="pc-muted">Danh sách theo Cổng Dịch vụ công quốc gia. Chọn số hiệu để đối chiếu với kho văn bản.</p>
    {detail.legalBases.map((basis, i) => <div className="pc-method" key={i}>
      {basis.code && <Link to={'?' + new URLSearchParams({ 'ho-so': code, 'can-cu': basis.code })}>{basis.code} <Search size={14}/></Link>}
      <p>{basis.name}</p>
    </div>)}
    {!detail.legalBases.length && <Empty description="Chưa có căn cứ pháp lý trong bản dữ liệu."/>}
  </>;
}

function DetailError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Alert type="warning" showIcon title={errorText(error)} action={<Button onClick={retry}>Thử lại</Button>}/>;
}

export function ProcedureView({ id, restored, received, rename, search }: {
  id: string; search: string; restored?: Restored; received: () => void; rename: (item: Procedure) => void;
}) {
  const [seed] = useState(() => restored?.item);
  const [active, setActive] = useState(!!restored);
  const page = useApi<Procedure>(BASE + '/' + encodeURIComponent(id), { enabled: !seed && !active, staleTime: 300000 });
  const item = seed ?? page.data;
  // Đổi trước khi người dân kịp điền: liên kết trong hồ sơ mang mã, khác địa chỉ thì bị coi là rời hồ sơ.
  useEffect(() => { if (item && item.code !== id) rename(item); }, [item, id, rename]);
  const [opened] = useState(restored);
  useEffect(received, [received]);
  const [session, setSession] = useState(0);
  const [expired, setExpired] = useState(false);
  const [warning, setWarning] = useState(false);
  const [dirty, setDirty] = useState(!!restored);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty &&
    (currentLocation.pathname !== nextLocation.pathname || new URLSearchParams(nextLocation.search).get('ho-so') !== id));
  const last = useRef(Date.now());
  const [limit] = useState(idleLimit);
  useEffect(() => {
    if (!active) return;
    const clear = () => {
      setSession(i => i + 1);
      setExpired(true); setDirty(false);
      setWarning(false);
      setActive(false);
    };
    const check = () => {
      const elapsed = Date.now() - last.current;
      if (elapsed >= limit) clear();
      else setWarning(elapsed >= limit - 30_000);
    };
    const renew = () => {
      if (Date.now() - last.current >= limit) clear();
      last.current = Date.now();
      setWarning(false);
    };
    const timer = window.setInterval(check, 1000);
    const events = ['keydown', 'pointerdown', 'input', 'wheel', 'touchmove'];
    events.forEach(event => window.addEventListener(event, renew, true));
    window.addEventListener('pagehide', clear);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      events.forEach(event => window.removeEventListener(event, renew, true));
      window.removeEventListener('pagehide', clear);
      document.removeEventListener('visibilitychange', check);
    };
  }, [active, limit]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { if (sessionOver()) return; event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (!item) return page.error ? <DetailError error={page.error} retry={() => void page.refetch()}/> : <Skeleton active paragraph={{ rows: 8 }}/>;
  return <>
    {blocker.state === 'blocked' && <Modal open title="Rời hồ sơ đang chuẩn bị?"
      okText="Rời và xóa hồ sơ" cancelText="Tiếp tục chuẩn bị" okButtonProps={{ danger: true }}
      onOk={() => blocker.proceed()} onCancel={() => blocker.reset()}>
      <p>Tiến độ, bản nháp và các tệp trong phiên này sẽ bị xóa. Bạn có thể quay lại để tải tệp trước khi rời trang.</p>
    </Modal>}
    {expired && <Alert showIcon type="info" title="Đã xóa hồ sơ và tệp cục bộ của phiên trước."/>}
    <Workspace key={session} search={search} initial={session === 0 ? opened : undefined} item={item} onDirty={setDirty} activate={() => {
      setActive(true); setExpired(false); last.current = Date.now();
    }}/>
    {warning && <div className="pf-expiry" role="alert">Dữ liệu hồ sơ sắp tự xóa.
      <Button onClick={() => { last.current = Date.now(); setWarning(false); }}>Tiếp tục</Button></div>}
  </>;
}

function Workspace({ item, initial, activate, onDirty, search }: { item: Procedure; search: string; initial?: Restored; activate: () => void; onDirty: (dirty: boolean) => void }) {
  const [caseId, setCaseId] = useState<number | null>(initial?.caseId ?? null);
  const [groups, setGroups] = useState(initial?.groups);
  const [revising, setRevising] = useState(false);
  const [channel, setChannel] = useState<Channel>(initial?.channel ?? 'paper');
  const [dossier, setDossier] = useState<Dossier>(initial?.dossier ?? {});
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [editing, setEditing] = useState<Row | 'personal'>();
  useEffect(() => { onDirty(!!editing || !!groups || Object.keys(dossier).length > 0); }, [dossier, editing, groups, onDirty]);
  const [tab, setTab] = useState('papers');
  const [focusRow, setFocusRow] = useState<{ key: string }>();
  const [feedback, setFeedback] = useState(initial ? 'Đã mở bản lưu. Hãy kiểm tra lại tờ khai và xác nhận từng giấy tờ trước khi rà soát hồ sơ.' : '');
  const [confirm, setConfirm] = useState<{ message: string; apply: () => void }>();
  const [version, setVersion] = useState(0);
  const [printing, setPrinting] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  // Trên điện thoại danh sách nằm dưới phần tóm tắt; về đầu trang là người dùng phải tìm lại từ đầu.
  const toPapers = () => requestAnimationFrame(() => {
    panel.current?.scrollIntoView({ block: 'start' });
    panel.current?.focus({ preventScroll: true });
  });
  // Mở thủ tục từ danh sách: đường dẫn vừa bấm không còn, đưa tiêu điểm tới tên thủ tục để trình đọc màn hình đọc tiếp.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true }); }, []);
  const { rows: planned, groupOptions, channels, target, notes, attention, authorization, references, outdated, review, scope, evidence } = planFor(item, caseId, channel, groups);
  const { rows, reasons, failed, pick, reload } = useDeclarations(item, planned, outdated, dossier);
  const combining = review?.mode === 'combine' && (!scope || revising);
  const changing = (next: GroupSelection) => {
    const removed = Object.keys(dossier).filter(k => !next.included.includes(Number(k.split('-')[0])));
    const apply = () => {
      activate(); setGroups(next); setRevising(false);
      setDossier(Object.fromEntries(Object.entries(dossier).filter(([k]) => !removed.includes(k))));
      setFocusRow(undefined); setFeedback(''); setVersion(v => v + 1); toPapers();
    };
    if (removed.length) setConfirm({ message: 'Đổi nhóm sẽ xóa dữ liệu và tệp của ' + removed.length +
      ' mục đã loại. Các mục còn lại được giữ nguyên.', apply });
    else apply();
  };
  const choosing = caseId === null && groupOptions.length > 0;
  const option = groupOptions.find(o => o.index === caseId);
  const selection = scope?.title || option?.label ||
    (channels ? (channel === 'paper' ? 'Nộp trực tiếp hoặc qua bưu chính' : 'Kê khai trực tuyến') : '');
  const mapped = hasOfficialForm(item.code, item.name);
  const optional = rows.filter(situational).length;
  const cases = scope ? 0 : caseCount(rows);
  const detail = item.detail;
  const { code, name: title } = item;
  const change = (row: Row, entry: RecordState) => {
    activate();
    const changed = amend(dossier, row, entry, rows);
    const recheck = Object.keys(dossier).some(key => key !== row.key && dossier[key] !== changed[key]);
    setFeedback(recheck ? 'Tờ khai đã thay đổi. Vui lòng đối chiếu lại các mục đã xác nhận trước đó.' : '');
    setDossier(changed);
    return recheck;
  };
  const reset = (after?: () => void) => {
    const apply = () => {
      setVersion(n => n + 1);
      setFocusRow(undefined); setDossier({}); setFeedback(''); setEditing(undefined); setTab('papers');
      if (!after) { setGroups(undefined); setRevising(false); }
      after?.();
      if (after) toPapers(); else window.scrollTo(0, 0);
    };
    if (Object.keys(dossier).length) setConfirm({ message: after ?
      'Đổi trường hợp sẽ xóa các tệp, tờ khai và tiến độ của trường hợp đang mở.' :
      'Các tệp, tờ khai và tiến độ trong phiên này sẽ được xóa. Tệp đã tải xuống vẫn còn trên thiết bị.', apply });
    else apply();
  };
  const close = () => {
    setEditing(undefined);
    if (editing && editing !== 'personal') setFocusRow({ key: editing.key }); else toPapers();
  };
  const edit = (row: Row | 'personal') => {
    activate(); setEditing(row); setTab('papers'); setFeedback(''); window.scrollTo(0, 0);
    // Mẫu có thể vừa bị khoá trong lúc trang đang mở.
    if (row !== 'personal') reload();
  };
  const save = (row: Row, values: Values, file?: File) => {
    const recheck = change(row, { status: file ? 'generated' : 'draft', files: file ? [file] : [], values,
      ...(declaration ? { declaration } : {}) });
    if (!recheck) setFeedback(file ? 'Đã gắn ' + file.name + ' vào mục tờ khai. Hãy kiểm tra các giấy tờ còn lại.' :
      rows.find(r => r.key === row.key)?.locked ? 'Đã lưu nháp trong phiên này. Mẫu đang ngừng dùng, chọn Xem nội dung đã điền để xem lại.' :
        'Đã lưu nháp trong phiên này. Chọn Điền tiếp để hoàn thành tờ khai.');
    close();
  };
  const row = editing === 'personal' ? undefined : editing;
  const previous = row ? dossier[row.key] : undefined;
  const current = row && rows.find(r => r.key === row.key);
  // Mẫu đã ngừng thì không còn khai báo mới, dùng bản đang điền để người khai xem lại.
  const declaration = current?.declaration ?? row?.declaration ?? previous?.declaration;
  const fileLinks = detail?.forms.filter(f => /^https:\/\/(?:[a-z0-9-]+\.)+gov\.vn\//i.test(f.url)) ?? [];
  return <article className="pc-doc ds">
    <div className="pc-meta"><b>{item.categories.join(', ')}</b><span>Mã thủ tục {code}</span></div>
    <h1 ref={heading} tabIndex={-1}>{item.short ?? title}</h1>
    {item.short && <p className="ps-official">{title}</p>}
    {!editing && <Summary item={item} papers={combining || choosing ? <>
      <p><b>Tùy trường hợp</b></p><p className="ps-note">Chọn trường hợp ở mục Hồ sơ bên dưới để xem danh sách.</p>
    </> : cases > 1 ? <>
      <p><b>Tùy trường hợp</b></p><p className="ps-note">Nguồn chia {cases} nhóm giấy tờ. Xem nhóm đúng với bạn ở mục Hồ sơ bên dưới.</p>
    </> : rows.length ? <>
      <p><b>{optional === rows.length ? 'Tùy trường hợp' : optional ? 'Tối đa ' + rows.length + ' mục' : rows.length + ' mục cần chuẩn bị'}</b></p>
      <p className="ps-note">{optional > 0 && optional + ' mục chỉ cần trong một số trường hợp. '}{rows.some(r => r.form) ? 'Tờ khai điền được trên trang này.' : 'Danh sách ở mục Hồ sơ bên dưới.'}</p>
    </> : evidence ? <>
      <p><b>{option ? 'Không có mục cần chuẩn bị' : 'Chưa có danh sách giấy tờ'}</b></p><p className="ps-note">Xem kết quả đối chiếu ở mục Hồ sơ bên dưới.</p>
    </> : <p>Bản công bố không ghi danh sách giấy tờ.</p>}/>}
    {editing ? <Suspense fallback={<Skeleton active/>}>
      <ProcedureForm declaration={declaration} locked={current?.locked} recheck={reload} code={code} title={title} sourceUrl={item.url} initial={previous?.values} groupName={selection}
        others={rows.filter(r => r.key !== row?.key).flatMap(r => dossier[r.key]?.files ?? [])}
        onClose={close} discard={() => { if (row) change(row, { files: [], status: 'missing' }); }}
        summaryText={row ? undefined : listing(title, code, item.url, selection, rows, dossier, [...attention, ...scope?.detail ?? []])}
        backup={row ? values => setSnapshot({ item, caseId, channel, groups,
          dossier: { ...dossier, [row.key]: { status: 'draft', files: [], values, declaration } } }) : undefined}
        saveDraft={row ? values => {
          if (previous?.status === 'generated') setConfirm({ message: 'Lưu nháp sẽ thay thế tờ khai đã gắn và mở lại mục này.', apply: () => save(row, values) });
          else save(row, values);
        } : undefined}
        attach={row ? (values, file) => save(row, values, file) : undefined}/>
    </Suspense> : <div className="pc-layout pc-detail">
      <aside>
        {!combining && !choosing && !!rows.length && <ReviewPanel key={version} item={item} attention={attention} rows={rows} dossier={dossier}
          locate={row => { setTab('papers'); setFocusRow({ key: row.key }); }}
          selection={selection} groupDetail={scope?.detail} backup={() => setSnapshot({ item, caseId, channel, groups, dossier })} clear={() => reset()}/>}
        {combining && <div className="ds-overview pc-panel"><b>Phạm vi hồ sơ</b>
          <p>Đối chiếu {review.sections.length} nhóm trước khi lập danh sách. Bạn có thể điều chỉnh lại khi chuẩn bị giấy tờ.</p></div>}
        {evidence && !choosing && !rows.length && <div className="ds-overview pc-panel"><b>Đối chiếu thông tin</b>
          <Button onClick={() => setTab('steps')}>Xem cách thực hiện</Button>
          <Button onClick={() => setTab('laws')}>Đối chiếu căn cứ</Button></div>}
        {choosing && <div className="ds-overview pc-panel"><b>Chuẩn bị hồ sơ</b>
          <p>Chọn một trong {groupOptions.length} trường hợp để xem giấy tờ và tờ khai phù hợp.</p></div>}
        <details className="ds-details pc-panel" open={window.innerWidth > 850}>
          <summary>Thông tin thủ tục</summary>
          <div className="pc-sources">
            <strong>Cơ quan thực hiện</strong><span>{item.departments.join(', ') || 'Xem tại cổng dịch vụ công'}</span>
            <strong>Đối tượng</strong><span>{item.targets.join(', ') || 'Xem tại cổng dịch vụ công'}</span>
            <strong>Cơ quan công bố</strong><span>{item.issuer || 'Chưa có thông tin'}</span>
            {detail && <span>Cập nhật {date(detail.fetchedAt)}</span>}
          </div>
        </details>
        <Button block icon={<Printer size={16}/>} onClick={() => setPrinting(true)}>In phiếu hướng dẫn</Button>
        <a className="ds-source" href={item.url} {...external}>Mở Cổng Dịch vụ công <ArrowUpRight size={15}/></a>
      </aside>
      <div className="pc-panel pc-content" ref={panel} tabIndex={-1}>
        {detail ? <Tabs activeKey={tab} onChange={setTab} items={[
          { key: 'papers', label: 'Hồ sơ', children: <>
            {evidence && <div className="gs-evidence">
              <b>{statusTitle[evidence.status]}</b>
              <p>{evidence.note}</p>
              {evidence.status !== 'listed' && <p>Chưa thể xác nhận đã chuẩn bị đủ hồ sơ. Hãy kiểm tra với cơ quan tiếp nhận.</p>}
              <a href={evidence.source} {...external}>{evidence.location} <ArrowUpRight size={14}/></a>
            </div>}
            {combining ? <GroupPicker review={review} groups={detail.dossiers} activate={activate}
              initial={groups} apply={changing} cancel={() => setRevising(false)}/> : choosing ? <CaseChoice cases={groupOptions} authorization={authorization} search={search} pick={n => reset(() => setCaseId(n))}/> : <>
              {scope && <div className="ds-current">
                <div><b>{scope.title}</b><details className="gs-summary"><summary>Kiểm tra các nhóm đã chọn và loại</summary>
                  <ul>{scope.detail.map((line, i) => <li key={i}>{line}</li>)}</ul></details></div>
                <button onClick={() => setRevising(true)}>Đổi nhóm</button>
              </div>}
              {groupOptions.length > 0 && <div className="ds-current">
                <div><b>{option?.title || caseName(selection)}</b>
                  {option && option.title !== selection && <details><summary>Mô tả từ nguồn</summary><p>{selection}</p></details>}
                </div>
                <button onClick={() => reset(() => setCaseId(null))}>Đổi trường hợp</button></div>}
              {channels && <div className="ds-channel"><b>Hình thức nộp</b>
                <select value={channel} aria-label="Hình thức nộp" onChange={event => {
                  const method = event.target.value as Channel;
                  reset(() => setChannel(method));
                }}>
                  <option value="paper">Trực tiếp hoặc bưu chính</option>
                  <option value="online">Trực tuyến</option>
                </select>
              </div>}
              {feedback && <Alert type="success" showIcon title={feedback} closable={{ onClose: () => setFeedback('') }}/>}
              {!evidence && !!attention.length && <Alert type="warning" showIcon title="Cần đối chiếu thêm"
                description={<>{attention.map((text, i) => <p key={i}>{text}</p>)}<a href={item.url} {...external}>Đối chiếu tại nguồn</a></>}/>}
              {!!references.length && <details className="pc-block ds-references">
                <summary>Tra giấy tờ chứng minh quyền lợi theo nhóm đối tượng</summary>
                <p>Chỉ dùng giấy tờ phù hợp với trường hợp của bạn. Đối chiếu với mục chứng minh quyền lợi trong danh sách bên dưới.</p>
                {references.map((group, i) => <details key={i}>
                  <summary>{group.name.split('như:').pop()}</summary>
                  <ul>{group.documents.map((doc, j) => <li key={j}>{doc.name}</li>)}</ul>
                </details>)}
              </details>}
              {mapped && !target && !outdated && !rows.some(row => row.portal) && <p className="pc-muted">{channel === 'online' ?
                'Kê khai biểu mẫu điện tử trên Cổng Dịch vụ công. Tờ khai giấy chỉ dùng khi chọn hình thức nộp phù hợp.' :
                'Trường hợp này cần kiểm tra mẫu gốc. Nếu đăng ký theo danh sách, hãy chuẩn bị đủ tờ khai cho từng người.'}</p>}
              {reasons.map(text => <p className="pc-muted" key={text}>{text}</p>)}
              {failed && <Button size="small" onClick={reload}>Tải lại tờ khai</Button>}
              {evidence && !rows.length ? (option && <p className="pc-muted">Không có mục cần đánh dấu trong trường hợp này. Kiểm tra điều kiện miễn nộp tại nguồn.</p>) :
                <Papers key={version} focusRow={focusRow} procedureUrl={item.url} rows={rows} change={change} dossier={dossier} edit={edit} pick={pick}/>}
              {!mapped && !!rows.length && !rows.some(r => r.form) && <Button icon={<ListChecks size={16}/>} onClick={() => edit('personal')}>Lập phiếu chuẩn bị</Button>}
              {!!rows.length && <div className="ds-privacy"><ShieldCheck size={17}/><span>Hồ sơ trên trang tự xóa khi rời hồ sơ, tải lại hoặc sau {idleLimit() / 60_000} phút không thao tác. Để làm tiếp lần sau, hãy lưu tệp .hoso có mật khẩu. Các tệp tải xuống vẫn còn trên thiết bị. Chấp nhận PDF, Word (.docx), JPG và PNG, tối đa 15 MB mỗi tệp, tổng 50 MB.</span></div>}
            </>}
            {!!fileLinks.length && <details className="pc-block"><summary>Biểu mẫu gốc ({fileLinks.length})</summary>
              {fileLinks.map(f => <a className="pc-download" key={f.url} href={f.url} {...external}><Download size={16}/>{f.name}</a>)}
            </details>}
            {!!detail.requirements && <details className="pc-block"><summary>Điều kiện thực hiện</summary><p>{detail.requirements}</p></details>}
            {!!notes.length && <details className="pc-block"><summary>Hướng dẫn và lưu ý ({notes.length})</summary>
              {notes.map((note, i) => <p key={i}>{note}</p>)}</details>}
          </> },
          { key: 'steps', label: 'Cách thực hiện', children: <Steps detail={detail}/> },
          { key: 'laws', label: 'Căn cứ pháp lý', children: <Laws detail={detail} code={item.code}/> },
        ]}/> : <Alert type="warning" showIcon title="Chưa tải được chi tiết thủ tục" description={
          <a href={item.url} {...external}>Xem trực tiếp trên Cổng Dịch vụ công quốc gia</a>}/>}
      </div>
    </div>}
    {printing && <GuideSheet item={item} selection={choosing || combining ? undefined : selection} close={() => setPrinting(false)}
      papers={choosing || combining || !rows.length ? undefined : rows.map(r => ({ text: r.label.replace(/[;.,\s]+$/, '') + (r.counts ? ' (' + r.counts + ')' : '') + (r.audience ? '. ' + r.audience : ''), sometimes: situational(r) }))}/>}
    {!editing && <ReportError code={code}/>}
    {snapshot && <Suspense><BackupDialog snapshot={snapshot} close={() => setSnapshot(undefined)}/></Suspense>}
    {!!confirm && <Modal title="Xác nhận thay đổi" open okText="Tiếp tục" cancelText="Giữ nguyên" okButtonProps={{ danger: true }}
      onCancel={() => setConfirm(undefined)} onOk={() => { confirm.apply(); setConfirm(undefined); }}><p>{confirm.message}</p></Modal>}
  </article>;
}
