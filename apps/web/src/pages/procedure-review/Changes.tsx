import { Alert, Button, Descriptions, Drawer, Flex, Grid, Input, Modal, Segmented, Select, Table, Typography } from 'antd';
import { useState } from 'react';
import { useMe } from '@/app/session';
import { TitleCell } from '@/components/Data';
import { FilterBar } from '@/components/Page';
import { ReasonModal } from '@/components/ReasonModal';
import { LoadError, NoData, Query } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { http } from '@/lib/api';
import { date, dateTime, msUntil, until } from '@/lib/format';
import { can } from '@/lib/roles';
import { ACTION, ADMIN, CHANGE_STATUS, day, DETAIL_FIELD, FORM_STATUS, LEVEL, REPORT_FIELD, REPORT_REASON, REVIEWERS, SOURCE,
  type Change, type ChangeDetail, type ChangeList, type ChangeRow, type ChangeStatus, type Difference, type Level } from './model';
import { Badge, pager, Problem, Repeated, useFilters, useList, useWrite } from './shared';

/** Một mục của bản công bố thành các dòng chữ để so. */
function lines(value: unknown): string[] {
  if (value === null || value === undefined || value === '') return [];
  if (typeof value !== 'object') return String(value).split(/\n+/).map(line => line.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.flatMap(lines);
  const { documents, fees, name, code, original, copy, time, url: _url, ...rest } = value as Record<string, unknown>;
  const count = [original && original + ' bản chính', copy && copy + ' bản sao'].filter(Boolean).join(', ');
  const head = [code, name].filter(Boolean).join(' · ') + (count ? ' (' + count + ')' : '');
  return [...lines(head), ...lines(time).map(line => 'Thời hạn: ' + line), ...Object.values(rest).flatMap(lines), ...lines(fees).map(line => 'Lệ phí: ' + line), ...lines(documents)];
}

function Side({ title, rows, other, mark }: { title: string; rows: string[]; other: string[]; mark: 'del' | 'ins' }) {
  const changed = rows.filter(row => !other.includes(row)), same = rows.length - changed.length;
  return (
    <div className="rv-side">
      <b>{title}</b>
      {changed.map((row, i) => <p key={i} className={'rv-' + mark}>{row}</p>)}
      {!rows.length && <p className="muted">Không có nội dung</p>}
      {same > 0 && <p className="muted">{same} dòng giữ nguyên</p>}
    </div>
  );
}

function LegalDifference({ item }: { item: Difference }) {
  const { before, after, form } = item;
  return (
    <section className="rv-diff">
      <Flex justify="space-between" gap={8} wrap>
        <strong>{item.field === 'forms' ? 'Mẫu tờ khai' : 'Căn cứ pháp lý'}: {ACTION[item.action].toLowerCase()}</strong>
        <Badge of={LEVEL[item.level]}/>
      </Flex>
      {form && <p>{form.title ?? form.id}{form.status && <> · {FORM_STATUS[form.status].label}</>}</p>}
      <div className="rv-pair">
        <div className="rv-side"><b>Đang dùng</b><p className="rv-del">{before.code}</p>{before.name && <p>{before.name}</p>}</div>
        <div className="rv-side"><b>Văn bản mới</b>
          <p className="rv-ins"><a href={after.url} target="_blank" rel="noopener noreferrer">{after.code}</a></p>
          <p>{after.title}</p>
          <p className="secondary">{SOURCE[after.source]} · Ban hành {day(after.issued)} · {after.effective ? 'Hiệu lực ' + day(after.effective) : 'Chưa rõ ngày hiệu lực'}</p>
        </div>
      </div>
      {item.evidence && <blockquote>{item.evidence}</blockquote>}
    </section>
  );
}

function Reported({ of: { field, reports } }: { of: NonNullable<ChangeDetail['reported']> }) {
  return (
    <section className="rv-diff">
      <strong>Người dân báo chưa đúng: {REPORT_FIELD[field]}</strong>
      {reports.length ? <ul className="rv-reports">{reports.map(report => <li key={report.id}>
        <b>{REPORT_REASON[report.reason]}</b>{report.repeated && <> <Repeated/></>} <span className="secondary">{dateTime(report.createdAt)}</span>
        {report.note && <p>{report.note}</p>}
      </li>)}</ul> : <p className="secondary">Các lượt báo đã được xử lý riêng ở thẻ Báo từ người dân.</p>}
    </section>
  );
}

function ChangeDrawer({ id, close, openWard }: { id: string | null; close: () => void; openWard: (code: string) => void }) {
  const user = useMe();
  const detail = useApi<ChangeDetail>(id && ADMIN + '/changes/' + id);
  const [asking, setAsking] = useState<'approve' | 'reject'>();
  const [note, setNote] = useState('');
  const item = detail.data;
  const act = useWrite(({ action, text }: { action: 'approve' | 'reject'; text: string }) => http.post(ADMIN + '/changes/' + id + '/' + action,
    { expectedVersion: item!.version, ...(action === 'reject' ? { reason: text } : text && { conclusion: text }) }),
  { success: 'Đã ghi kết luận', done: () => setAsking(undefined), failed: () => setAsking(undefined) });
  const reviewer = can(user, REVIEWERS), open = item?.status === 'OPEN';
  const leave = () => { act.clear(); close(); };
  return (
    <Drawer
      open={!!id} onClose={leave} size="min(860px, 100vw)" title={item ? 'Thủ tục ' + item.code : 'Việc cần rà'}
      extra={item && <Badge of={CHANGE_STATUS[item.status]}/>}
      footer={item && open && <>
        <Problem of={act}/>
        <Flex justify="flex-end" align="center" gap={8} wrap>
          {reviewer ? <>
            <Button danger onClick={() => setAsking('reject')}>Từ chối</Button>
            <Button type="primary" onClick={() => { setNote(''); setAsking('approve'); }}>Duyệt</Button>
          </> : <span className="secondary">Trưởng phòng hoặc lãnh đạo kết luận.</span>}
        </Flex>
      </>}
    >
      <Query query={detail}>{row => <div className="rv">
        <Typography.Title level={4}>{row.name}</Typography.Title>
        <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
          { key: 'level', label: 'Mức', children: <Badge of={LEVEL[row.level]}/> },
          { key: 'due', label: 'Hạn', children: row.dueAt ? dateTime(row.dueAt) : 'Không đặt hạn' },
          { key: 'at', label: 'Phát hiện', children: dateTime(row.createdAt) },
          ...(row.assignee ? [{ key: 'who', label: 'Người kết luận', children: row.assignee.fullName }] : []),
          ...(row.conclusion ? [{ key: 'why', label: row.status === 'REJECTED' ? 'Lý do từ chối' : 'Kết luận', children: row.conclusion, span: 'filled' as const }] : []),
        ]}/>
        <Button style={{ marginBlock: 8 }} onClick={() => openWard(row.code)}>Xem nội dung của phường</Button>
        {row.reported && <Reported of={row.reported}/>}
        {row.differences.map((difference, i) => <LegalDifference key={i} item={difference}/>)}
        {row.versionDifferences.map(({ field, before, after }) => {
          const old = lines(before), next = lines(after);
          return <section className="rv-diff" key={field}>
            <strong>{DETAIL_FIELD[field] ?? field}</strong>
            <div className="rv-pair">
              <Side title="Bản trước" rows={old} other={next} mark="del"/>
              <Side title="Bản mới" rows={next} other={old} mark="ins"/>
            </div>
          </section>;
        })}
        {!row.reported && !row.differences.length && !row.versionDifferences.length && <NoData text="Không còn bản để so. Hãy đối chiếu trên trang thủ tục."/>}
        {open && row.differences.some(difference => difference.form) &&
          <Alert type="info" showIcon title="Kết luận không tự mở lại mẫu. Mở mẫu ở thẻ Tờ khai."/>}
        {open && !!row.reported?.reports.length &&
          <Alert type="info" showIcon title={'Kết luận sẽ đóng luôn ' + row.reported.reports.length + ' lượt báo ở trên.'}/>}
      </div>}</Query>
      <ReasonModal open={asking === 'reject'} title="Từ chối thay đổi" okText="Từ chối" danger min={10} max={1000} loading={act.busy}
        onCancel={() => setAsking(undefined)} onSubmit={text => act.run({ action: 'reject', text })}/>
      <Modal open={asking === 'approve'} title="Duyệt thay đổi" okText="Duyệt" confirmLoading={act.busy} destroyOnHidden
        onCancel={() => setAsking(undefined)} onOk={() => act.run({ action: 'approve', text: note.trim() })}>
        <label className="rv-label" htmlFor="rv-note">Kết luận (không bắt buộc)</label>
        <Input.TextArea id="rv-note" value={note} onChange={event => setNote(event.target.value)} maxLength={1000} showCount autoSize={{ minRows: 3, maxRows: 8 }}/>
      </Modal>
    </Drawer>
  );
}

const overdue = (row: Change) => row.status === 'OPEN' && msUntil(row.dueAt) < 0;

export function Changes({ id, select, openWard }: { id: string | null; select: (id: string | null) => void; openWard: (code: string) => void }) {
  const mobile = !Grid.useBreakpoint().md;
  const [filter, set] = useFilters<{ status: ChangeStatus | ''; level?: Level; q: string }>({ status: 'OPEN', q: '' });
  const list = useList<ChangeList>('/changes', { ...filter, pageSize: 20 });
  const open = list.data?.open ?? {};
  return <>
    <div className="rv-filter">
      <FilterBar
        active={filter.level ? 1 : 0} onClear={() => set({ level: undefined })}
        search={<Input.Search allowClear placeholder="Tên hoặc mã thủ tục" onSearch={q => set({ q: q.trim() })} style={{ maxWidth: 280 }}/>}
        quick={<Segmented value={filter.status} onChange={status => set({ status })}
          options={[...(['OPEN', 'APPROVED', 'REJECTED'] as const).map(value => ({ value, label: CHANGE_STATUS[value].label })), { value: '' as const, label: 'Tất cả' }]}/>}
        filters={<Select allowClear placeholder="Mức" value={filter.level} onChange={level => set({ level })} style={{ width: 190 }}
          options={(Object.keys(LEVEL) as Level[]).map(value => ({ value, label: LEVEL[value].label + (open[value] ? ' (' + open[value] + ' chờ rà)' : '') }))}/>}
      />
    </div>
    {list.error && !list.data ? <LoadError error={list.error} retry={() => void list.refetch()}/> : <Table<ChangeRow>
      rowKey="id" size="middle" loading={list.isLoading || list.isPlaceholderData} dataSource={list.data?.items ?? []}
      scroll={mobile ? undefined : { x: 900 }} pagination={pager(list.data, filter.page, 'việc', set)}
      locale={{ emptyText: list.isLoading ? ' ' : <NoData text={filter.status === 'OPEN' && !filter.q && !filter.level ? 'Không có việc cần rà' : 'Không có việc phù hợp với bộ lọc'}/> }}
      onRow={row => ({ className: 'link-row', onClick: () => select(row.id) })}
      columns={[
        { title: 'Thủ tục', key: 'name', render: (_, row) => <TitleCell title={<button type="button" className="rv-open">{row.name}</button>}
          sub={<>{row.code}{row.reported && <> · Người dân báo: {REPORT_FIELD[row.reported]}</>}{mobile && <> · {row.status !== 'OPEN' || !row.dueAt ? CHANGE_STATUS[row.status].label :
            <span className={overdue(row) ? 'tone-bad' : undefined}>{until(row.dueAt)}</span>}</>}</>}/> },
        { title: 'Mức', key: 'level', width: mobile ? 104 : 130, render: (_, row) => <Badge of={LEVEL[row.level]}/> },
        { title: 'Hạn', key: 'due', width: 150, hidden: mobile, render: (_, row) => row.status !== 'OPEN' || !row.dueAt ? <span className="muted">—</span> :
          <span className={overdue(row) ? 'tone-bad' : undefined} title={dateTime(row.dueAt)}>{until(row.dueAt)}</span> },
        { title: 'Trạng thái', key: 'status', width: 130, hidden: mobile, render: (_, row) => <Badge of={CHANGE_STATUS[row.status]}/> },
        { title: 'Người kết luận', key: 'who', width: 170, hidden: mobile, render: (_, row) => row.assignee?.fullName ?? <span className="muted">—</span> },
        { title: 'Phát hiện', key: 'at', width: 120, hidden: mobile, render: (_, row) => date(row.createdAt) },
      ]}
    />}
    <ChangeDrawer id={id} close={() => select(null)} openWard={openWard}/>
  </>;
}
