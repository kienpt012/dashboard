import { Button, Grid, Table } from 'antd';
import { Link } from 'react-router-dom';
import { serialColumn } from '@/components/Data';
import { dateTime } from '@/lib/format';
import type { MyWork } from '@/types/domain';

export function RevisionWork({ items }: { items: NonNullable<MyWork['revisionRequests']> }) {
  const mobile = !Grid.useBreakpoint().md;
  return <Table rowKey="id" dataSource={items} pagination={false} scroll={mobile ? undefined : { x: 760 }} locale={{ emptyText: 'Không có yêu cầu cập nhật lại' }} columns={[
    serialColumn<NonNullable<MyWork['revisionRequests']>[number]>(),
    { title: 'Chỉ tiêu', key: 'target', render: (_, item) => <div className="cell-title"><Link to={`/admin/targets/${item.target.id}`}>{item.target.title}</Link><span>{mobile ? item.periodLabel || item.periodKey : `Cập nhật lại số liệu kỳ ${item.periodLabel || item.periodKey}`}</span>{mobile && <span>{item.reason}</span>}</div> },
    { title: 'Lý do', hidden: mobile, dataIndex: 'reason' },
    { title: 'Yêu cầu lúc', hidden: mobile, dataIndex: 'requestedAt', width: 160, render: value => dateTime(value) },
    { key: 'action', width: 120, fixed: mobile ? undefined : 'right', render: (_, item) => <Link to={`/admin/targets/${item.target.id}?bao-cao=${encodeURIComponent(item.periodKey || '1')}`}><Button type="primary" size="small">Cập nhật lại</Button></Link> },
  ]} />;
}
