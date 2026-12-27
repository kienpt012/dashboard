import { Grid, Pagination, Select, Table, Typography } from 'antd';
import { useState } from 'react';
import { TitleCell } from '@/components/Data';
import { FilterBar } from '@/components/Page';
import { LoadError, Loading, NoData } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { query } from '@/lib/api';
import { dateTime, num } from '@/lib/format';
import { ADMIN, options, RUN_ERROR, SOURCE, type GapList, type Paged, type Run, type Source } from './model';
import { Badge, pager, useFilters, useList } from './shared';

const RUN_STATUS = {
  SUCCEEDED: { label: 'Thành công', color: 'success' }, FAILED: { label: 'Lỗi', color: 'error' }, RUNNING: { label: 'Đang chạy', color: 'processing' },
};
const errorName = (code: string) => RUN_ERROR[code] ?? (code.startsWith('HTTP_') ? 'Nguồn trả lỗi ' + code.slice(5) : 'Lỗi hệ thống (' + code + ')');

function Numbers({ year, kind }: { year: number; kind: string }) {
  const [page, setPage] = useState(1);
  const list = useApi<GapList>(ADMIN + '/gaps' + query({ year, kind, page, pageSize: 100 }), { keepPrevious: true });
  if (list.error && !list.data) return <LoadError error={list.error} retry={() => void list.refetch()}/>;
  if (!list.data) return <Loading/>;
  return <>
    <p className="rv-numbers">{list.data.items.map(gap => <span key={gap.number} title={gap.note || undefined}>{gap.number}/{gap.year}/{gap.kind}{gap.note && ' (' + gap.note + ')'}</span>)}</p>
    <Pagination size="small" hideOnSinglePage current={page} pageSize={100} total={list.data.total} onChange={setPage} showSizeChanger={false}/>
  </>;
}

export function Sources() {
  const mobile = !Grid.useBreakpoint().md;
  const [filter, set] = useFilters<{ source?: Source }>({});
  const runs = useList<Paged<Run>>('/runs', { ...filter, pageSize: 20 });
  const gaps = useApi<GapList>(ADMIN + '/gaps?pageSize=1');
  const count = (value: number, row: Run) => row.status === 'RUNNING' && !value ? <span className="muted">—</span> : num(value);
  return <>
    <div className="rv-filter">
      <Typography.Title level={5}>Các lần cập nhật</Typography.Title>
      <FilterBar active={filter.source ? 1 : 0} onClear={() => set({ source: undefined })}
        filters={<Select allowClear placeholder="Nguồn" value={filter.source} onChange={source => set({ source })} options={options(SOURCE)} style={{ width: 230 }}/>}/>
    </div>
    {runs.error && !runs.data ? <LoadError error={runs.error} retry={() => void runs.refetch()}/> : <Table<Run>
      rowKey="id" size="middle" loading={runs.isLoading || runs.isPlaceholderData} dataSource={runs.data?.items ?? []}
      scroll={mobile ? undefined : { x: 900 }} pagination={pager(runs.data, filter.page, 'lần', set)}
      locale={{ emptyText: runs.isLoading ? ' ' : <NoData text="Chưa có lần cập nhật nào"/> }}
      columns={[
        { title: 'Nguồn', key: 'source', render: (_, row) => <TitleCell title={SOURCE[row.source]} sub={dateTime(row.startedAt)}/> },
        { title: 'Kết quả', key: 'status', width: mobile ? 130 : 220, render: (_, row) => <><Badge of={RUN_STATUS[row.status]}/>
          {row.errorCode && <p className="secondary" style={{ margin: '4px 0 0' }}>{errorName(row.errorCode)}</p>}</> },
        { title: 'Kiểm tra', key: 'listed', width: 100, align: 'right', hidden: mobile, render: (_, row) => count(row.listed, row) },
        { title: 'Đã tải', key: 'downloaded', width: 90, align: 'right', hidden: mobile, render: (_, row) => count(row.downloaded, row) },
        { title: 'Thay đổi', key: 'changed', width: 100, align: 'right', hidden: mobile, render: (_, row) => count(row.changed, row) },
        { title: 'Bù số thiếu', key: 'filled', width: 120, align: 'right', hidden: mobile, render: (_, row) => count(row.filled, row) },
        { title: 'Lỗi', key: 'errors', width: 70, align: 'right', hidden: mobile, render: (_, row) => count(row.errors, row) },
      ]}
    />}
    <div className="rv-filter">
      <Typography.Title level={5}>Số văn bản chưa thấy ở nguồn nào</Typography.Title>
    </div>
    {gaps.error && !gaps.data ? <LoadError error={gaps.error} retry={() => void gaps.refetch()}/> : <Table
      rowKey={row => row.year + row.kind} size="middle" loading={gaps.isLoading} dataSource={gaps.data?.summary ?? []}
      pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
      locale={{ emptyText: gaps.isLoading ? ' ' : <NoData text="Chưa ghi nhận số văn bản còn thiếu"/> }}
      expandable={{ expandRowByClick: true, expandedRowRender: row => <Numbers year={row.year} kind={row.kind}/> }}
      columns={[
        { title: 'Ký hiệu', dataIndex: 'kind', key: 'kind' },
        { title: 'Năm', dataIndex: 'year', key: 'year', width: 90 },
        { title: 'Số còn thiếu', dataIndex: 'missing', key: 'missing', width: 130, align: 'right', render: (value: number) => num(value) },
      ]}
    />}
  </>;
}
