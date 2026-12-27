import { Button, Descriptions, Drawer, Flex, Form, Grid, Input, Segmented, Select, Table, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { TitleCell } from '@/components/Data';
import { FilterBar } from '@/components/Page';
import { LoadError, NoData } from '@/components/States';
import { http } from '@/lib/api';
import { dateTime, fromNow } from '@/lib/format';
import { ADMIN, options, publicLink, REPORT_FIELD, REPORT_REASON, type Report, type ReportField, type ReportList } from './model';
import { Badge, pager, Problem, Repeated, useFilters, useList, useWrite } from './shared';

const STATUS = { OPEN: { label: 'Chờ xử lý', color: 'processing' }, RESOLVED: { label: 'Đã xử lý', color: 'success' } };

function ReportDrawer({ report, close, openWard }: { report: Report; close: () => void; openWard: (code: string) => void }) {
  const [form] = Form.useForm<{ note: string }>();
  const act = useWrite(({ note }: { note: string }) => http.post(ADMIN + '/reports/' + report.id + '/resolve', { expectedVersion: report.version, note: note.trim() }),
    { success: 'Đã ghi kết quả xử lý', done: close });
  const open = report.status === 'OPEN';
  return (
    <Drawer open onClose={close} size="min(620px, 100vw)" title={'Thủ tục ' + report.code} extra={<Badge of={STATUS[report.status]}/>}
      footer={open && <><Problem of={act} onReload={close}/>
        <Flex justify="flex-end"><Button type="primary" loading={act.busy} onClick={() => form.submit()}>Đã xử lý</Button></Flex></>}>
      <div className="rv">
        <Typography.Title level={4}>{report.name}</Typography.Title>
        <Descriptions size="small" column={1} items={[
          { key: 'field', label: 'Mục', children: REPORT_FIELD[report.field] },
          { key: 'reason', label: 'Vấn đề', children: REPORT_REASON[report.reason] },
          { key: 'note', label: 'Ghi chú', children: report.note ?? 'Không có' },
          { key: 'at', label: 'Gửi lúc', children: <>{dateTime(report.createdAt)}{report.repeated && <> <Repeated/></>}</> },
          ...(open ? [] : [{ key: 'who', label: 'Người xử lý', children: (report.handler?.fullName ?? 'Không rõ') + ', ' + dateTime(report.handledAt) },
            { key: 'result', label: 'Kết quả xử lý', children: report.resolution }]),
        ]}/>
        <Flex gap={8} wrap style={{ marginBlock: 16 }}>
          {report.procedureId && <Link to={publicLink(report.procedureId)} target="_blank"><Button>Mở trang thủ tục</Button></Link>}
          <Button onClick={() => openWard(report.code)}>Xem nội dung của phường</Button>
        </Flex>
        {open && <Form form={form} layout="vertical" requiredMark={false} onFinish={act.run}>
          <Form.Item name="note" label="Kết quả xử lý" rules={[{ required: true, whitespace: true, min: 5, message: 'Ít nhất 5 ký tự' }]}>
            <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={500} showCount/>
          </Form.Item>
        </Form>}
      </div>
    </Drawer>
  );
}

export function Reports({ openWard }: { openWard: (code: string) => void }) {
  const mobile = !Grid.useBreakpoint().md;
  const [filter, set] = useFilters<{ status: 'OPEN' | 'RESOLVED' | ''; field?: ReportField; q: string }>({ status: 'OPEN', q: '' });
  const [selected, setSelected] = useState<Report>();
  const list = useList<ReportList>('/reports', { ...filter, pageSize: 20 });
  return <>
    <div className="rv-filter">
      <FilterBar
        active={filter.field ? 1 : 0} onClear={() => set({ field: undefined })}
        search={<Input.Search allowClear placeholder="Tên hoặc mã thủ tục" onSearch={q => set({ q: q.trim() })} style={{ maxWidth: 280 }}/>}
        quick={<Segmented value={filter.status} onChange={status => set({ status })}
          options={[...(['OPEN', 'RESOLVED'] as const).map(value => ({ value, label: STATUS[value].label })), { value: '' as const, label: 'Tất cả' }]}/>}
        filters={<Select allowClear placeholder="Mục" value={filter.field} onChange={field => set({ field })} options={options(REPORT_FIELD)} style={{ width: 200 }}/>}
      />
    </div>
    {list.error && !list.data ? <LoadError error={list.error} retry={() => void list.refetch()}/> : <Table<Report>
      rowKey="id" size="middle" loading={list.isLoading || list.isPlaceholderData} dataSource={list.data?.items ?? []}
      scroll={mobile ? undefined : { x: 900 }} pagination={pager(list.data, filter.page, 'nội dung', set)}
      locale={{ emptyText: list.isLoading ? ' ' : <NoData text={filter.status === 'OPEN' && !filter.q && !filter.field ? 'Không có nội dung chờ xử lý' : 'Không có nội dung phù hợp với bộ lọc'}/> }}
      onRow={row => ({ className: 'link-row', onClick: () => setSelected(row) })}
      columns={[
        { title: 'Thủ tục', key: 'name', render: (_, row) => <TitleCell title={<button type="button" className="rv-open">{row.name}</button>}
          sub={mobile ? REPORT_FIELD[row.field] + ' · ' + REPORT_REASON[row.reason] : row.code}/> },
        { title: 'Mục', key: 'field', width: 170, hidden: mobile, render: (_, row) => <TitleCell title={REPORT_FIELD[row.field]} sub={REPORT_REASON[row.reason]}/> },
        { title: 'Ghi chú', key: 'note', width: 280, hidden: mobile, render: (_, row) => row.note ? <Typography.Text ellipsis={{ tooltip: false }} style={{ maxWidth: 260 }}>{row.note}</Typography.Text> : <span className="muted">—</span> },
        { title: 'Trạng thái', key: 'status', width: mobile ? 116 : 200, render: (_, row) => <Flex gap={4} wrap><Badge of={STATUS[row.status]}/>{row.repeated && <Repeated/>}</Flex> },
        { title: 'Gửi lúc', key: 'at', width: 130, hidden: mobile, render: (_, row) => <span title={dateTime(row.createdAt)}>{fromNow(row.createdAt)}</span> },
      ]}
    />}
    {selected && <ReportDrawer key={selected.id} report={selected} close={() => setSelected(undefined)} openWard={openWard}/>}
  </>;
}
