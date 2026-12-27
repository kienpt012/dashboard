import { Alert, Button, Drawer, Flex, Form, Grid, Input, Modal, Segmented, Select, Table, Tag, Typography } from 'antd';
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker } from 'react-router-dom';
import { useMe } from '@/app/session';
import { TitleCell } from '@/components/Data';
import { FilterBar } from '@/components/Page';
import { ReasonModal } from '@/components/ReasonModal';
import { LoadError, NoData, Query } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { http } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { can } from '@/lib/roles';
import { ADMIN, publicLink, REVIEWERS, WARD_FIELDS, WARD_LABEL, WARD_STATUS, type Paged, type Ward, type WardContent, type WardField, type WardRow, type WardStatus } from './model';
import { Badge, pager, Problem, ProcedurePicker, useFilters, useList, useWrite } from './shared';
import { WardForm, type WardValues } from './WardForm';
import { ContentValue } from './WardContentView';

const Outdated = () => <Tag color="orange">Cần rà lại</Tag>;

/** So theo nội dung; cơ sở dữ liệu xếp lại thứ tự khoá. */
const key = (value: unknown) => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ?
  Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item) ?? '';

/** Các mục khác nhau giữa bản đang dùng và bản nháp. */
function Compare({ ward }: { ward: Ward }) {
  const using = ward.live?.content ?? {}, draft = ward.draft!.content;
  const shown = (content: WardContent, field: WardField) => key(content[field] === undefined ? ward.base[field] : content[field]);
  const fields = WARD_FIELDS.filter(field => shown(using, field) !== shown(draft, field));
  const same = WARD_FIELDS.filter(field => draft[field] !== undefined && !fields.includes(field)).map(field => WARD_LABEL[field]);
  return <>{!!same.length && <p className="secondary">Không khác bản đang dùng: {same.join(', ')}.</p>}{fields.map(field => <section className="rv-diff" key={field}>
    <strong>{WARD_LABEL[field]}</strong>
    <div className="rv-pair">
      <div className="rv-side"><b>Đang dùng</b><ContentValue field={field} content={using[field] === undefined ? ward.base : using}/></div>
      <div className="rv-side"><b>Bản nháp</b><ContentValue field={field} content={draft[field] === undefined ? ward.base : draft}/></div>
    </div>
  </section>)}</>;
}

function Current({ ward }: { ward: Ward }) {
  const using = ward.live?.content ?? {};
  return <>{WARD_FIELDS.map(field => <section className="rv-diff" key={field}>
    <Flex gap={8} align="center" wrap><strong>{WARD_LABEL[field]}</strong>{using[field] !== undefined && <Tag color="blue">Phường sửa</Tag>}</Flex>
    <ContentValue field={field} content={using[field] === undefined ? ward.base : using}/>
  </section>)}</>;
}

function Versions({ ward, restore }: { ward: Ward; restore?: (number: number) => void }) {
  const live = ward.live?.number;
  if (!ward.versions.length) return <NoData text="Chưa công bố lần nào"/>;
  return <ul className="rv-versions">
    {ward.versions.map(version => <li key={version.number}>
      <div>
        <strong>Bản {version.number}</strong> {version.number === live && <Tag color="success">Đang dùng</Tag>}{version.outdated && version.content && <Outdated/>}
        <p className="secondary">{dateTime(version.publishedAt)} · {version.content ? 'Soạn: ' + (version.author?.fullName ?? 'không rõ') + ' · Duyệt: ' : 'Trả về dữ liệu gốc: '}{version.publisher?.fullName ?? 'không rõ'}</p>
        {version.restoredFrom !== null && <p>Quay lại từ {version.restoredFrom ? 'bản ' + version.restoredFrom : 'dữ liệu gốc'}{version.note && ': ' + version.note}</p>}
      </div>
      {restore && version.content && version.number !== live && <Button size="small" onClick={() => restore(version.number)}>Quay lại bản này</Button>}
    </li>)}
    {restore && live !== undefined && <li><div><strong>Dữ liệu gốc</strong><p className="secondary">Trước khi phường sửa lần đầu</p></div>
      <Button size="small" onClick={() => restore(0)}>Quay lại dữ liệu gốc</Button></li>}
  </ul>;
}

type View = 'draft' | 'current' | 'versions';
function WardPanel({ ward, close, openWard }: { ward: Ward; close: () => void; openWard: (code: string) => void }) {
  const user = useMe();
  const reviewer = can(user, REVIEWERS), { draft, live } = ward;
  const [form] = Form.useForm<WardValues>();
  const [editing, setEditing] = useState<{ content: WardContent; version: number }>();
  const [round, setRound] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [picked, setView] = useState<View>();
  const [target, setTarget] = useState<number>();
  const view = picked === 'draft' && !draft ? 'current' : picked ?? (draft ? 'draft' : 'current');
  // Đóng ngăn, đổi thẻ và nút quay lại của trình duyệt đều đổi địa chỉ.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty &&
    currentLocation.pathname + currentLocation.search !== nextLocation.pathname + nextLocation.search);
  const path = ADMIN + '/wards/' + encodeURIComponent(ward.code);
  const stop = () => { setEditing(undefined); setDirty(false); setLeaving(false); save.clear(); };
  const start = () => { setEditing({ content: draft?.content ?? live?.content ?? {}, version: ward.version }); setDirty(false); setRound(n => n + 1); };
  const save = useWrite((content: WardContent) => http.put<Ward>(path, { expectedVersion: editing!.version, content }),
    { success: 'Đã lưu bản nháp', done: () => { stop(); setView('draft'); } });
  const publish = useWrite(() => http.post<Ward>(path + '/publish', { expectedVersion: ward.version }), { success: 'Đã công bố', done: () => setView('current') });
  const restore = useWrite((reason: string) => http.post<Ward>(path + '/restore', { expectedVersion: ward.version, number: target, reason }),
    { success: target ? 'Đã quay lại bản ' + target : 'Đã quay lại dữ liệu gốc', done: () => { setTarget(undefined); setView('current'); }, failed: () => setTarget(undefined) });
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.closest('.ant-drawer-body')?.scrollTo(0, 0); }, [view, editing]);
  const own = draft?.author?.id === user.id;
  const wait = !draft ? '' : draft.outdated ? 'Bản công bố của thủ tục đã đổi. Rà và lưu lại bản nháp trước khi công bố.' :
    draft.superseded ? 'Bản đang dùng đã đổi sau khi soạn. Xem lại và lưu lại bản nháp trước khi công bố.' :
    !reviewer ? 'Chờ trưởng phòng hoặc lãnh đạo duyệt.' : own ? 'Bạn là người soạn. Cần một người khác duyệt.' : '';
  return (
    <Drawer
      open onClose={close} size="min(920px, 100vw)" title={'Thủ tục ' + ward.code} mask={{ closable: !dirty }}
      extra={ward.status && <Badge of={WARD_STATUS[ward.status]}/>}
      footer={<>
        <Problem of={save} onReload={() => dirty ? setLeaving(true) : stop()}/><Problem of={publish}/><Problem of={restore}/>
        <Flex justify="flex-end" align="center" gap={8} wrap>
          {editing ? <>
            <Button onClick={() => dirty ? setLeaving(true) : stop()}>Hủy</Button>
            <Button type="primary" loading={save.busy} onClick={() => form.submit()}>Lưu bản nháp</Button>
          </> : <>
            {wait && <span className="secondary" style={{ marginInlineEnd: 'auto' }}>{wait}</span>}
            <Button disabled={!!ward.replacedBy} onClick={start}>{draft ? 'Sửa bản nháp' : 'Sửa nội dung'}</Button>
            {draft && !wait && <Button type="primary" loading={publish.busy} onClick={() => publish.run(undefined)}>Duyệt và công bố</Button>}
          </>}
        </Flex>
      </>}
    >
      <div className="rv" ref={top}>
        <Typography.Title level={4}>{ward.name}</Typography.Title>
        <p><Link to={publicLink(ward.code)} target="_blank">Mở trang thủ tục <ExternalLink size={14}/></Link></p>
        {ward.replacedBy && <Alert type="warning" showIcon title={'Thành phố đã công bố thủ tục riêng, mã ' + ward.replacedBy + '.'}
          action={<Button size="small" onClick={() => openWard(ward.replacedBy!)}>Mở thủ tục đó</Button>}/>}
        {live?.outdated && !editing && <Alert type="warning" showIcon title="Bản công bố đã đổi sau lần duyệt gần nhất. Nơi nộp, thời hạn, lệ phí của phường đang tạm ẩn."/>}
        {editing ? <WardForm key={round} form={form} ward={ward} content={editing.content} onDirty={() => { setDirty(true); save.clear(); }} onSubmit={save.run}/> : <>
          <Segmented<View> value={view} onChange={setView} style={{ marginBlock: 8 }} options={[
            ...(draft ? [{ value: 'draft' as const, label: 'Bản nháp' }] : []), { value: 'current', label: 'Đang dùng' }, { value: 'versions', label: 'Các bản' }]}/>
          {view === 'draft' && <><p className="secondary">{draft!.author?.fullName ?? 'Không rõ người soạn'} · {dateTime(draft!.updatedAt)}</p><Compare ward={ward}/></>}
          {view === 'current' && <Current ward={ward}/>}
          {view === 'versions' && <Versions ward={ward} restore={reviewer ? setTarget : undefined}/>}
        </>}
      </div>
      <ReasonModal open={target !== undefined} title={target ? 'Quay lại bản ' + target : 'Quay lại dữ liệu gốc'} okText="Quay lại" min={10} max={500}
        loading={restore.busy} onCancel={() => setTarget(undefined)} onSubmit={restore.run}/>
      <Modal open={leaving || blocker.state === 'blocked'} title="Bỏ phần đang sửa?" okText="Bỏ phần đang sửa" cancelText="Tiếp tục sửa" okButtonProps={{ danger: true }}
        onCancel={() => { setLeaving(false); blocker.reset?.(); }} onOk={() => { stop(); blocker.proceed?.(); }}><p>Nội dung chưa lưu sẽ mất.</p></Modal>
    </Drawer>
  );
}

function WardDrawer({ code, close, openWard }: { code: string; close: () => void; openWard: (code: string) => void }) {
  const detail = useApi<Ward>(ADMIN + '/wards/' + encodeURIComponent(code));
  if (detail.data) return <WardPanel ward={detail.data} close={close} openWard={openWard}/>;
  return <Drawer open onClose={close} size="min(920px, 100vw)" title={'Thủ tục ' + code}><Query query={detail}>{() => null}</Query></Drawer>;
}

export function Wards({ code, select }: { code: string | null; select: (code: string | null) => void }) {
  const mobile = !Grid.useBreakpoint().md;
  const [filter, set] = useFilters<{ status?: WardStatus; q: string }>({ q: '' });
  const list = useList<Paged<WardRow>>('/wards', { ...filter, pageSize: 20 });
  return <>
    <div className="rv-filter">
      <div className="rv-pick"><ProcedurePicker label="Chọn thủ tục để sửa" placeholder="Chọn thủ tục để sửa: tên hoặc mã" onChange={select}/></div>
      <FilterBar
        active={filter.status ? 1 : 0} onClear={() => set({ status: undefined })}
        search={<Input.Search allowClear placeholder="Tìm trong danh sách đã sửa" onSearch={q => set({ q: q.trim() })} style={{ maxWidth: 280 }}/>}
        filters={<Select allowClear placeholder="Trạng thái" value={filter.status} onChange={status => set({ status })} style={{ width: 180 }}
          options={(Object.keys(WARD_STATUS) as WardStatus[]).map(value => ({ value, label: WARD_STATUS[value].label }))}/>}
      />
    </div>
    {list.error && !list.data ? <LoadError error={list.error} retry={() => void list.refetch()}/> : <Table<WardRow>
      rowKey="code" size="middle" loading={list.isLoading || list.isPlaceholderData} dataSource={list.data?.items ?? []}
      scroll={mobile ? undefined : { x: 900 }} pagination={pager(list.data, filter.page, 'thủ tục', set)}
      locale={{ emptyText: list.isLoading ? ' ' : <NoData text={filter.q || filter.status ? 'Không có thủ tục phù hợp với bộ lọc' : 'Phường chưa sửa thủ tục nào'}/> }}
      onRow={row => ({ className: 'link-row', onClick: () => select(row.code) })}
      columns={[
        { title: 'Thủ tục', key: 'name', render: (_, row) => <TitleCell title={<button type="button" className="rv-open">{row.name}</button>} sub={row.code}/> },
        { title: 'Trạng thái', key: 'status', width: mobile ? 124 : 210, render: (_, row) => <Flex gap={4} wrap><Badge of={WARD_STATUS[row.status]}/>{row.outdated && <Outdated/>}</Flex> },
        { title: 'Bản đang dùng', key: 'live', width: 140, hidden: mobile, render: (_, row) => row.live ? 'Bản ' + row.live : 'Dữ liệu gốc' },
        { title: 'Người soạn', key: 'author', width: 170, hidden: mobile, render: (_, row) => row.author?.fullName ?? <span className="muted">—</span> },
        { title: 'Cập nhật', key: 'at', width: 150, hidden: mobile, render: (_, row) => dateTime(row.updatedAt) },
      ]}
    />}
    {code && <WardDrawer key={code} code={code} close={() => select(null)} openWard={select}/>}
  </>;
}
