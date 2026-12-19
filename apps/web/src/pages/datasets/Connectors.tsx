import { Button, Card, Select, Table, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { TitleCell } from '@/components/Data';
import { FilterBar, Page } from '@/components/Page';
import { LoadError, NoData } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { query } from '@/lib/api';
import { dateTime, fromNow, num } from '@/lib/format';
import type { ConnectorListItem, ConnectorRun, ConnectorRunStatus, ConnectorRunTrigger } from '@/types/domain';
import { KIND_LABEL, RunStatusTag, RunsTable, TRIGGER_LABEL } from './connector';

// Kết nối dữ liệu (DL-06): mọi nguồn kết nối của các bảng dữ liệu và nhật ký lấy dữ liệu chung.

const PAGE = 30;

export default function Connectors() {
  const list = useApi<ConnectorListItem[]>('/connectors', { refetchInterval: 60_000 });
  const [dataset, setDataset] = useState<string>();
  const [status, setStatus] = useState<ConnectorRunStatus>();
  const [trigger, setTrigger] = useState<ConnectorRunTrigger>();
  const [page, setPage] = useState(1);
  const runs = useApi<{ total: number; items: ConnectorRun[] }>(`/connector-runs${query({ dataset, status, trigger, take: PAGE, skip: (page - 1) * PAGE })}`, { keepPrevious: true, refetchInterval: 60_000 });
  const items = list.data ?? [];
  const failing = items.filter(item => item.lastStatus === 'FAILED').length;

  return (
    <Page
      title="Kết nối dữ liệu"
      meta={
        list.data && (
          <>
            <span>{num(items.length)} nguồn</span>
            <span>{num(items.filter(item => item.scheduleEnabled).length)} lấy theo lịch</span>
            {failing > 0 && <Typography.Text type="danger">{num(failing)} nguồn lỗi ở lần gần nhất</Typography.Text>}
          </>
        )
      }
      wide
    >
      <Card className="card-flush" style={{ marginBottom: 16 }}>
        {list.error && !list.data ? (
          <LoadError error={list.error} retry={() => void list.refetch()} />
        ) : !list.isLoading && !items.length ? (
          <NoData text="Chưa có nguồn kết nối">
            <Link to="/admin/kho-du-lieu">
              <Button>Mở kho dữ liệu</Button>
            </Link>
          </NoData>
        ) : (
          <Table<ConnectorListItem>
            rowKey="id"
            size="middle"
            loading={list.isLoading}
            dataSource={items}
            pagination={false}
            scroll={{ x: 1080 }}
            columns={[
              { title: 'Bảng dữ liệu', key: 'dataset', render: (_, item) => <TitleCell title={item.dataset.name} sub={KIND_LABEL[item.kind]} to={`/admin/kho-du-lieu/${item.dataset.code}?tab=ket-noi`} /> },
              {
                title: 'Nguồn',
                dataIndex: 'source',
                width: 300,
                render: (value: string) => (
                  <Tooltip title={value}>
                    <Typography.Text className="mono" ellipsis style={{ maxWidth: 280 }}>
                      {value}
                    </Typography.Text>
                  </Tooltip>
                ),
              },
              {
                title: 'Lịch',
                key: 'schedule',
                width: 210,
                render: (_, item) => (item.scheduleEnabled ? item.cycle ?? item.updateCycle : <span className="muted">Chạy tay</span>),
              },
              { title: 'Lần tới', key: 'next', width: 150, render: (_, item) => (item.scheduleEnabled && item.nextRunAt ? dateTime(item.nextRunAt) : <span className="muted">—</span>) },
              {
                title: 'Lần gần nhất',
                key: 'last',
                width: 190,
                render: (_, item) => (
                  <span>
                    <RunStatusTag status={item.lastStatus} />
                    {item.lastRunAt && <span title={dateTime(item.lastRunAt)}>{fromNow(item.lastRunAt)}</span>}
                  </span>
                ),
              },
              {
                title: 'Tài khoản',
                key: 'secrets',
                width: 120,
                render: (_, item) => (item.secretsReady ? <Tag color="success">Đủ</Tag> : <Tooltip title="Chưa đặt đủ biến môi trường trên máy chủ"><Tag color="error">Thiếu</Tag></Tooltip>),
              },
            ]}
          />
        )}
      </Card>
      <Card className="card-flush" title="Nhật ký kết nối">
        <FilterBar
          active={[dataset, status, trigger].filter(Boolean).length}
          filters={
            <>
              <Select
                allowClear
                placeholder="Bảng dữ liệu"
                style={{ minWidth: 220 }}
                value={dataset}
                onChange={value => {
                  setDataset(value);
                  setPage(1);
                }}
                options={items.map(item => ({ value: item.dataset.code, label: item.dataset.name }))}
              />
              <Select
                allowClear
                placeholder="Kết quả"
                style={{ minWidth: 140 }}
                value={status}
                onChange={value => {
                  setStatus(value);
                  setPage(1);
                }}
                options={[
                  { value: 'SUCCEEDED', label: 'Thành công' },
                  { value: 'FAILED', label: 'Lỗi' },
                  { value: 'RUNNING', label: 'Đang chạy' },
                ]}
              />
              <Select
                allowClear
                placeholder="Cách chạy"
                style={{ minWidth: 140 }}
                value={trigger}
                onChange={value => {
                  setTrigger(value);
                  setPage(1);
                }}
                options={(Object.keys(TRIGGER_LABEL) as ConnectorRunTrigger[]).map(value => ({ value, label: TRIGGER_LABEL[value] }))}
              />
            </>
          }
        />
        {runs.error && !runs.data ? (
          <LoadError error={runs.error} retry={() => void runs.refetch()} />
        ) : (
          <RunsTable
            withDataset
            runs={runs.data?.items ?? []}
            loading={runs.isLoading || runs.isFetching}
            pagination={{ current: page, pageSize: PAGE, total: runs.data?.total ?? 0, onChange: setPage }}
          />
        )}
      </Card>
    </Page>
  );
}
