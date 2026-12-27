import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Flex, Input, Table, Tag } from 'antd';
import { useState } from 'react';
import { useMe } from '@/app/session';
import { Page } from '@/components/Page';
import { LoadError } from '@/components/States';
import { useAction } from '@/hooks/useApi';
import { http } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { can, DATASET_ADMINS } from '@/lib/roles';

type Procedure = { code: string; title: string; category: string; hasDetail: boolean; url: string };
type Catalog = {
  items: Procedure[];
  update: {
    state: 'idle' | 'running' | 'completed' | 'failed';
    error: string | null;
    updatedAt: string | null;
    added: number;
    changed: number;
    removed: number;
    pdfNote: string;
    pdfErrors: number;
    reloadCodes: string[];
  };
};

const endpoint = '/tthc-data';
const searchable = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

export default function ProcedureCatalog() {
  const user = useMe();
  const [search, setSearch] = useState('');
  const catalog = useQuery({
    queryKey: [endpoint],
    queryFn: ({ signal }) => http.get<Catalog | { unavailable: true }>(endpoint + '?optional=1', signal),
    refetchInterval: query => query.state.data && 'update' in query.state.data && query.state.data.update.state === 'running' ? 3000 : false,
  });
  const sync = useAction(() => http.post(endpoint + '/update', {}), { refresh: [endpoint] });
  if (catalog.data && 'unavailable' in catalog.data) {
    return (
      <Page title="Kho thủ tục hành chính">
        <Alert showIcon type="warning" title="Kho thủ tục tạm thời chưa sẵn sàng."
          action={<Button loading={catalog.isFetching} onClick={() => void catalog.refetch()}>Thử lại</Button>} />
      </Page>
    );
  }
  const update = catalog.data?.update;
  const items = catalog.data?.items ?? [];
  const term = searchable(search.trim());
  const filtered = items.filter(row => searchable([row.code, row.title, row.category].join(' ')).includes(term));
  const reloadCodes = new Set(update?.reloadCodes ?? []);
  const withDetail = items.filter(row => row.hasDetail).length;

  return (
    <Page
      title="Kho thủ tục hành chính"
      meta={catalog.data && [
        items.length.toLocaleString('vi-VN') + ' thủ tục',
        withDetail.toLocaleString('vi-VN') + ' có chi tiết',
        update?.updatedAt ? 'Cập nhật ' + dateTime(update.updatedAt) : 'Chưa đồng bộ',
      ].join(' · ')}
      extra={can(user, DATASET_ADMINS) && (
        <Button type="primary" icon={<ReloadOutlined />} loading={sync.isPending || update?.state === 'running'}
          disabled={!catalog.data} onClick={() => sync.mutate()}>
          Cập nhật dữ liệu
        </Button>
      )}
    >
      <Flex vertical gap={16}>
        {catalog.isError && <LoadError error={catalog.error} retry={() => void catalog.refetch()} />}
        {update?.state === 'running' && (
          <Alert showIcon type="info" title="Đang cập nhật kho hỏi đáp." />
        )}
        {update?.state === 'failed' && <Alert showIcon type="error" title={update.error} />}
        {update?.state === 'completed' && (
          <Alert showIcon type="success" title="Đã cập nhật kho thủ tục"
            description={'Danh mục nguồn có ' + update.added + ' thủ tục mới, ' + update.changed + ' thay đổi và ' + update.removed + ' bị gỡ.'} />
        )}
        {(update?.pdfNote || !!update?.pdfErrors) && (
          <Alert showIcon type="warning" title="Tài liệu PDF cần xử lý"
            description={[update.pdfNote, update.pdfErrors ? update.pdfErrors + ' PDF chuyển đổi chưa thành công.' : ''].filter(Boolean).join(' ')} />
        )}
        <Card>
          <Flex vertical gap={16}>
            <Input aria-label="Tìm thủ tục" allowClear prefix={<SearchOutlined />} style={{ maxWidth: 420 }}
              placeholder="Tìm theo tên, mã hoặc lĩnh vực" value={search} onChange={event => setSearch(event.target.value)} />
            <Table<Procedure>
              rowKey="code"
              dataSource={filtered}
              loading={catalog.isPending}
              pagination={{ defaultPageSize: 20, showSizeChanger: true, showTotal: total => total + ' thủ tục' }}
              scroll={{ x: 760 }}
              columns={[
                { title: 'Mã thủ tục', dataIndex: 'code', width: 130 },
                { title: 'Tên thủ tục', dataIndex: 'title', render: (title, item) => /^https:\/\//i.test(item.url)
                  ? <a href={item.url} target="_blank" rel="noopener noreferrer">{title}</a> : title },
                { title: 'Lĩnh vực', dataIndex: 'category', width: 220, render: value => value || '—' },
                {
                  title: 'Tài liệu', key: 'detail', width: 170,
                  filters: [{ text: 'Có chi tiết', value: 'detail' }, { text: 'Chỉ có tóm tắt', value: 'summary' }, { text: 'Cần tải lại PDF', value: 'reload' }],
                  onFilter: (value, item) => value === 'reload' ? reloadCodes.has(item.code) : item.hasDetail === (value === 'detail'),
                  render: (_, item) => reloadCodes.has(item.code) ? <Tag color="orange">Cần tải lại PDF</Tag>
                    : item.hasDetail ? <Tag color="green">Có chi tiết</Tag> : <Tag>Chỉ có tóm tắt</Tag>,
                },
              ]}
            />
          </Flex>
        </Card>
      </Flex>
    </Page>
  );
}
