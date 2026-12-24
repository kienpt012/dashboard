import { Button, Grid, Input, Select, Table } from 'antd';
import { useState } from 'react';
import { fold } from '@/app/nav';
import { useMe } from '@/app/session';
import { TitleCell } from '@/components/Data';
import { FilterBar } from '@/components/Page';
import { ReasonModal } from '@/components/ReasonModal';
import { LoadError, NoData } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { http } from '@/lib/api';
import { dateTime, num } from '@/lib/format';
import { can } from '@/lib/roles';
import { ADMIN, day, FORM_STATUS, options, REVIEWERS, type FormState, type FormStatus } from './model';
import { Badge, Problem, useWrite } from './shared';

export function Forms() {
  const mobile = !Grid.useBreakpoint().md;
  const reviewer = can(useMe(), REVIEWERS);
  const list = useApi<FormState[]>(ADMIN + '/forms');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<FormStatus>();
  const [target, setTarget] = useState<FormState>();
  const close = () => setTarget(undefined);
  const opening = target?.status !== 'ACTIVE';
  const act = useWrite((reason: string) => http.post(ADMIN + '/forms/' + target!.id + '/state', { formVersion: target!.version, reason,
    status: opening ? 'ACTIVE' : 'LOCKED', expectedVersion: target!.stateVersion }),
  { success: opening ? 'Đã mở mẫu' : 'Đã khoá mẫu', done: close, failed: close });
  const words = fold(q).split(' ');
  const rows = (list.data ?? []).filter(row => (!status || row.status === status) &&
    words.every(word => fold([row.title, row.id, ...row.procedures].join(' ')).includes(word)));
  const action = (row: FormState) => row.blocked ? null : (
    <Button size="small" onClick={() => { act.clear(); setTarget(row); }}>{row.status === 'ACTIVE' ? 'Khoá' : 'Mở'}</Button>
  );
  const state = (row: FormState) => row.blocked ? <Badge of={{ label: 'Ngừng do tệp mẫu', color: 'error' }}/> : <Badge of={FORM_STATUS[row.status]}/>;
  return <>
    <div className="rv-filter">
      <Problem of={act}/>
      <FilterBar
        active={status ? 1 : 0} onClear={() => setStatus(undefined)}
        search={<Input allowClear placeholder="Tên mẫu hoặc mã thủ tục" value={q} onChange={event => setQ(event.target.value)} style={{ maxWidth: 280 }}/>}
        filters={<Select allowClear placeholder="Trạng thái" value={status} onChange={setStatus} options={options(FORM_STATUS)} style={{ width: 170 }}/>}
      />
    </div>
    {list.error && !list.data ? <LoadError error={list.error} retry={() => void list.refetch()}/> : <Table<FormState>
      rowKey="id" size="middle" loading={list.isLoading} dataSource={rows} scroll={mobile ? undefined : { x: 940 }}
      pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false, showTotal: total => num(total) + ' mẫu' }}
      locale={{ emptyText: list.isLoading ? ' ' : <NoData text={list.data?.length ? 'Không có mẫu phù hợp với bộ lọc' : 'Chưa có mẫu tờ khai'}/> }}
      columns={[
        { title: 'Mẫu tờ khai', key: 'title', render: (_, row) => <>
          <TitleCell title={row.title} sub={'Bản ' + day(row.version) + ' · ' + row.procedures.join(', ')}/>
          {mobile && <div className="rv-mobile">{state(row)}{(row.blocked || row.status !== 'ACTIVE') && <p className="secondary">{row.blocked ?? row.reason}</p>}</div>}
        </> },
        { title: 'Trạng thái', key: 'status', width: 150, hidden: mobile, render: (_, row) => state(row) },
        { title: 'Lý do', key: 'reason', width: 270, hidden: mobile, render: (_, row) => row.blocked ?? row.reason ?? <span className="muted">—</span> },
        { title: 'Đổi lúc', key: 'at', width: 150, hidden: mobile, render: (_, row) => row.updatedAt ? dateTime(row.updatedAt) : <span className="muted">—</span> },
        { title: '', key: 'action', width: 78, align: 'right', hidden: !reviewer, render: (_, row) => action(row) },
      ]}
    />}
    <ReasonModal open={!!target} title={opening ? 'Mở mẫu tờ khai' : 'Khoá mẫu tờ khai'} okText={opening ? 'Mở mẫu' : 'Khoá mẫu'} danger={!opening}
      label={opening ? 'Lý do' : 'Lý do (người dân thấy)'} max={200} loading={act.busy} onCancel={close} onSubmit={act.run}
      extra={<p>{target?.title}</p>}/>
  </>;
}
