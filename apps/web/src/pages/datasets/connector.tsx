import { ApiOutlined, CloudDownloadOutlined, DeleteOutlined, EditOutlined, ExperimentOutlined, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Collapse,
  Descriptions,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { ScrollBox } from '@/components/Scroll';
import { LoadError, Loading, NoData } from '@/components/States';
import { invalidate, useApi } from '@/hooks/useApi';
import { ApiError, errorText, http } from '@/lib/api';
import { dateTime, fromNow, num } from '@/lib/format';
import type {
  ConnectorAuth,
  ConnectorDetail,
  ConnectorKind,
  ConnectorPreview,
  ConnectorRun,
  ConnectorRunStatus,
  ConnectorRunTrigger,
  DatasetColumn,
  DatasetConnector,
} from '@/types/domain';
import { cellText, useRecomputedNotice, type Recomputed } from './shared';

// Nguồn kết nối của bảng dữ liệu: khai báo, chạy thử, lấy và ghi, lịch lấy theo chu kỳ, nhật ký kết nối.

export const KIND_LABEL: Record<ConnectorKind, string> = { LGSP: 'LGSP', API: 'API trực tiếp', FILE: 'Tệp' };
export const TRIGGER_LABEL: Record<ConnectorRunTrigger, string> = { SCHEDULED: 'Theo lịch', MANUAL: 'Chạy tay', PREVIEW: 'Chạy thử' };
const STATUS_TAG: Record<ConnectorRunStatus, { label: string; color: string }> = {
  SUCCEEDED: { label: 'Thành công', color: 'success' },
  FAILED: { label: 'Lỗi', color: 'error' },
  RUNNING: { label: 'Đang chạy', color: 'processing' },
};
const ERROR_LABEL: Record<string, string> = {
  CONFIG: 'Cấu hình',
  HOST_NOT_ALLOWED: 'Máy chủ chưa được phép',
  NETWORK: 'Không kết nối được',
  TIMEOUT: 'Quá thời gian chờ',
  TOO_LARGE: 'Dữ liệu quá lớn',
  TOKEN_FAILED: 'Không lấy được token',
  UNAUTHORIZED: 'Từ chối xác thực',
  FORBIDDEN: 'Chưa được cấp quyền',
  NOT_FOUND: 'Không có dịch vụ',
  RATE_LIMITED: 'Vượt hạn mức gọi',
  SOURCE_ERROR: 'Máy chủ nguồn lỗi',
  REQUEST_REJECTED: 'Yêu cầu bị từ chối',
  REDIRECT: 'Bị chuyển hướng',
  BAD_FORMAT: 'Sai định dạng',
  MAPPING: 'Ánh xạ',
  TOO_MANY_PAGES: 'Quá số trang',
  MISSING_COLUMNS: 'Thiếu cột',
  TOO_MANY_ROWS: 'Quá số dòng',
  ROW_ERRORS: 'Có bản ghi lỗi',
  DATASET_FULL: 'Bảng đã đầy',
  CONFLICT: 'Ghi đồng thời',
  WRITE_FAILED: 'Ghi không thành công',
  INTERNAL: 'Lỗi hệ thống',
  INTERRUPTED: 'Bị gián đoạn',
};
const TEMPLATE_HINT = 'Dùng được {{nam}}, {{thang}}, {{hom_nay}}, {{dau_thang}}, {{dau_nam}}, {{lan_truoc}}; thêm :vn để có dạng dd/mm/yyyy, :so để có dạng yyyymmdd.';

type RunReport = { busy: false; run: ConnectorRun; preview?: ConnectorPreview; outcome?: { created: number; updated: number; unchanged: number; removed: number; adopted: number }; recomputed?: Recomputed[] };

/** Kết quả ghi của một lượt: thêm, cập nhật, giữ nguyên, thay thế, dòng nhập tay nhận về nguồn. */
function writeSummary(detail: ConnectorRun['detail']): string | null {
  if (!detail || detail.created === undefined) return null;
  const parts = [`thêm ${num(detail.created)}`, `cập nhật ${num(detail.updated ?? 0)}`, `giữ nguyên ${num(detail.unchanged ?? 0)}`];
  if (detail.removed) parts.push(`thay ${num(detail.removed)} dòng cũ`);
  const adopted = detail.adopted ? `; ${num(detail.adopted)} dòng nhập tay cùng khoá chuyển sang lấy từ nguồn` : '';
  const recomputed = detail.recomputed ? `; tính lại ${num(detail.recomputed)} chỉ tiêu` : '';
  return `Ghi: ${parts.join(', ')}${adopted}${recomputed}.`;
}

export function RunStatusTag({ status }: { status?: ConnectorRunStatus | null }) {
  if (!status) return <span className="muted">Chưa chạy</span>;
  const tag = STATUS_TAG[status];
  return <Tag color={tag.color}>{tag.label}</Tag>;
}

function ErrorCell({ run }: { run: ConnectorRun }) {
  if (!run.errorCode) return <span className="muted">—</span>;
  const tip = [run.errorMessage, run.httpStatus ? `HTTP ${run.httpStatus}` : null, run.errorCode].filter(Boolean).join(' · ');
  return (
    <Tooltip title={tip}>
      <Typography.Text type="danger">{ERROR_LABEL[run.errorCode] ?? run.errorCode}</Typography.Text>
    </Tooltip>
  );
}

/** Nhật ký kết nối: mỗi lượt một dòng; bấm mở rộng xem bản ghi lỗi. */
export function RunsTable({ runs, loading, withDataset, pagination }: { runs: ConnectorRun[]; loading?: boolean; withDataset?: boolean; pagination?: false | { current: number; pageSize: number; total: number; onChange: (page: number) => void } }) {
  const columns: ColumnsType<ConnectorRun> = [
    {
      title: 'Thời điểm',
      key: 'startedAt',
      width: 150,
      render: (_, run) => (
        <Tooltip title={run.finishedAt ? `Xong lúc ${dateTime(run.finishedAt)}` : undefined}>
          <span>{dateTime(run.startedAt)}</span>
        </Tooltip>
      ),
    },
    ...(withDataset
      ? [{ title: 'Bảng dữ liệu', key: 'dataset', width: 220, render: (_: unknown, run: ConnectorRun) => run.dataset?.name ?? <span className="muted">—</span> }]
      : []),
    { title: 'Cách chạy', dataIndex: 'trigger', width: 100, render: (value: ConnectorRunTrigger) => TRIGGER_LABEL[value] },
    { title: 'Kết quả', dataIndex: 'status', width: 110, render: (value: ConnectorRunStatus) => <RunStatusTag status={value} /> },
    { title: 'Nhận', dataIndex: 'receivedCount', width: 80, align: 'right', render: (value: number) => <span className="num">{num(value)}</span> },
    { title: 'Ghi', dataIndex: 'writtenCount', width: 80, align: 'right', render: (value: number) => <span className="num">{num(value)}</span> },
    { title: 'Lỗi', dataIndex: 'errorCount', width: 70, align: 'right', render: (value: number) => <span className="num">{value ? num(value) : '—'}</span> },
    { title: 'Mã lỗi', key: 'error', width: 170, render: (_, run) => <ErrorCell run={run} /> },
    { title: 'Người chạy', key: 'actor', width: 160, render: (_, run) => run.actorName ?? <span className="muted">Hệ thống</span> },
  ];
  return (
    <Table
      rowKey="id"
      size="small"
      loading={loading}
      dataSource={runs}
      columns={columns}
      scroll={{ x: withDataset ? 1140 : 920 }}
      pagination={pagination ?? false}
      locale={{ emptyText: 'Chưa có lượt lấy dữ liệu' }}
      expandable={{
        rowExpandable: run => Boolean(run.detail?.rowErrors?.length) || Boolean(run.source),
        expandedRowRender: run => (
          <Flex vertical gap={6}>
            <span className="muted">Nguồn: {run.source}</span>
            {writeSummary(run.detail) && <span className="muted">{writeSummary(run.detail)}</span>}
            {run.detail?.signed && <span className="muted">Dữ liệu có khối chữ ký số (chưa xác minh chữ ký).</span>}
            {run.detail?.rowErrors?.length ? (
              <ul className="plain-list">
                {run.detail.rowErrors.map(item => (
                  <li key={item.line}>
                    Bản ghi {item.line}: {item.errors.join(' ')}
                  </li>
                ))}
              </ul>
            ) : null}
          </Flex>
        ),
      }}
    />
  );
}

/** Thao tác ghi của nguồn kết nối; 409 thì báo và tải lại để thấy cấu hình mới nhất. */
function useConnectorWrite<TInput, TResult>(run: (input: TInput) => Promise<TResult>, reload: () => unknown, options: { success?: string; onDone?: (result: TResult) => void } = {}) {
  const client = useQueryClient();
  const { message } = App.useApp();
  return useMutation({
    mutationFn: run,
    onSuccess: async result => {
      await invalidate(client, ['/datasets', '/connectors', '/connector-runs', '/targets', '/ioc']);
      if (options.success) message.success(options.success);
      options.onDone?.(result);
    },
    onError: async error => {
      if (error instanceof ApiError && error.status === 409) {
        message.warning(errorText(error));
        await reload();
      } else message.error(errorText(error));
    },
  });
}

function secretNames(kind: ConnectorKind, authType: string, grant: string, key?: string) {
  const name = (key ?? '').trim().toUpperCase() || '<MÃ>';
  const fields =
    kind === 'LGSP'
      ? grant === 'client_credentials'
        ? ['CLIENT_ID', 'CLIENT_SECRET']
        : grant === 'password'
          ? ['USERNAME', 'PASSWORD', 'CLIENT_ID', 'CLIENT_SECRET']
          : ['USERNAME', 'PASSWORD']
      : authType === 'bearer'
        ? ['TOKEN']
        : authType === 'header' || authType === 'query'
          ? ['API_KEY']
          : authType === 'basic'
            ? ['USERNAME', 'PASSWORD']
            : [];
  return fields.map(field => `CONNECTOR_${name}_${field}`);
}

function authText(connector: DatasetConnector) {
  const auth = connector.auth ?? { type: 'none' };
  switch (auth.type) {
    case 'lgsp':
      return `Access token LGSP (${auth.grant === 'client_credentials' ? 'mã ứng dụng' : auth.grant === 'password' ? 'tài khoản kết nối' : 'đăng nhập JSON'})`;
    case 'bearer':
      return 'Token cố định';
    case 'header':
      return `Khoá trong tiêu đề ${auth.header}`;
    case 'query':
      return `Khoá trên địa chỉ (${auth.param})`;
    case 'basic':
      return 'Tài khoản, mật khẩu';
    default:
      return 'Không';
  }
}

/** Gợi ý bảng mã theo danh mục của cột, ví dụ "1=Đúng hạn; 2=Trễ hạn"; cột số, ngày không gợi ý. */
function codeExample(column: DatasetColumn): string | undefined {
  if (column.type === 'enum' && column.options?.length) return column.options.slice(0, 2).map((option, index) => `${index + 1}=${option}`).join('; ');
  if (column.type === 'boolean') return '1=Có; 0=Không';
  return undefined;
}

function mappingText(connector: DatasetConnector, columns: DatasetColumn[]) {
  const label = (key: string) => columns.find(column => column.key === key)?.label ?? key;
  const fields = connector.mapping.fields.length ? `${connector.mapping.fields.length} cột ánh xạ` : 'Tự khớp tên cột';
  const keys = (connector.mapping.keyColumns ?? []).map(label).join(', ');
  const mode = connector.mapping.mode === 'upsert' ? `Cập nhật theo khoá: ${keys}` : `Thay toàn bộ dữ liệu đã lấy${keys ? ` · khoá: ${keys}` : ''}`;
  return `${fields} · ${mode}`;
}

// ───────────────────────────── Biểu mẫu khai báo ─────────────────────────────

type FieldDraft = { column: string; how: 'source' | 'value' | 'skip'; source?: string; value?: string; map?: string };
type FormValues = {
  kind: ConnectorKind;
  endpoint: string;
  format: DatasetConnector['format'];
  method: 'GET' | 'POST';
  bodyType: 'json' | 'xml' | 'form';
  body?: string;
  timeoutSeconds: number;
  headers: { name?: string; value?: string }[];
  paged: boolean;
  pageParam?: string;
  pageStart: number;
  sizeParam?: string;
  pageSize?: number;
  maxPages: number;
  authType: 'none' | 'bearer' | 'header' | 'query' | 'basic';
  authHeader?: string;
  authParam?: string;
  tokenUrl?: string;
  grant: 'client_credentials' | 'password' | 'json';
  clientAuth: 'basic' | 'body';
  scope?: string;
  tokenPath?: string;
  expiresPath?: string;
  usernameField?: string;
  passwordField?: string;
  tokenHeader?: string;
  tokenPrefix?: string;
  credentialKey?: string;
  recordsPath?: string;
  sheet?: string;
  mode: 'replace' | 'upsert';
  keyColumns: string[];
  autoMap: boolean;
  fields: FieldDraft[];
};

function mapText(map?: Record<string, unknown>) {
  return map ? Object.entries(map).map(([from, to]) => `${from}=${to ?? ''}`).join('; ') : undefined;
}

function parseMap(text?: string): Record<string, string> | undefined {
  if (!text?.trim()) return undefined;
  const map: Record<string, string> = {};
  for (const part of text.split(/[;\n]/)) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    map[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return Object.keys(map).length ? map : undefined;
}

function initialValues(connector: DatasetConnector | null, columns: DatasetColumn[]): FormValues {
  const request = connector?.request;
  const auth: ConnectorAuth = connector?.auth ?? { type: 'none' };
  const fields = connector?.mapping.fields ?? [];
  return {
    kind: connector?.kind ?? 'LGSP',
    endpoint: connector?.endpoint ?? '',
    format: connector?.format ?? 'auto',
    method: request?.method ?? 'GET',
    bodyType: request?.bodyType ?? 'json',
    body: request?.body,
    timeoutSeconds: request?.timeoutSeconds ?? 30,
    headers: Object.entries(request?.headers ?? {}).map(([name, value]) => ({ name, value })),
    paged: Boolean(request?.pagination),
    pageParam: request?.pagination?.param ?? 'page',
    pageStart: request?.pagination?.start ?? 1,
    sizeParam: request?.pagination?.sizeParam,
    pageSize: request?.pagination?.size,
    maxPages: request?.pagination?.maxPages ?? 20,
    authType: auth.type === 'lgsp' ? 'none' : auth.type,
    authHeader: auth.type === 'header' ? auth.header : 'X-API-Key',
    authParam: auth.type === 'query' ? auth.param : 'apikey',
    tokenUrl: auth.tokenUrl,
    grant: auth.grant ?? 'client_credentials',
    clientAuth: auth.clientAuth ?? 'basic',
    scope: auth.scope,
    tokenPath: auth.tokenPath ?? 'access_token',
    expiresPath: auth.expiresPath ?? 'expires_in',
    usernameField: auth.usernameField ?? 'username',
    passwordField: auth.passwordField ?? 'password',
    tokenHeader: auth.type === 'lgsp' ? auth.header ?? 'Authorization' : 'Authorization',
    tokenPrefix: auth.type === 'lgsp' ? auth.prefix ?? 'Bearer ' : 'Bearer ',
    credentialKey: connector?.credentialKey ?? undefined,
    recordsPath: connector?.mapping.recordsPath,
    sheet: connector?.mapping.sheet,
    mode: connector?.mapping.mode ?? 'replace',
    keyColumns: connector?.mapping.keyColumns ?? [],
    autoMap: Boolean(connector) && fields.length === 0,
    fields: columns.map(column => {
      const field = fields.find(item => item.column === column.key);
      if (!field) return { column: column.key, how: connector ? 'skip' : 'source' };
      if (field.source !== undefined) return { column: column.key, how: 'source', source: field.source, map: mapText(field.map) };
      return { column: column.key, how: 'value', value: String(field.value ?? ''), map: mapText(field.map) };
    }),
  };
}

function requestBody(values: FormValues, expectedVersion?: number) {
  const optional = (value?: string) => (value?.trim() ? value.trim() : undefined);
  const needsKey = values.kind === 'LGSP' || (values.kind === 'API' && values.authType !== 'none');
  const request =
    values.kind === 'FILE'
      ? undefined
      : {
          method: values.method,
          headers: Object.fromEntries(values.headers.filter(item => item.name?.trim()).map(item => [item.name!.trim(), item.value ?? ''])),
          timeoutSeconds: values.timeoutSeconds,
          ...(values.method === 'POST' && values.body?.trim() ? { body: values.body, bodyType: values.bodyType } : {}),
          ...(values.paged
            ? {
                pagination: {
                  param: values.pageParam?.trim(),
                  start: values.pageStart,
                  ...(optional(values.sizeParam) ? { sizeParam: values.sizeParam!.trim() } : {}),
                  ...(values.pageSize ? { size: values.pageSize } : {}),
                  maxPages: values.maxPages,
                },
              }
            : {}),
        };
  const auth =
    values.kind === 'LGSP'
      ? {
          type: 'lgsp',
          tokenUrl: values.tokenUrl?.trim(),
          grant: values.grant,
          clientAuth: values.clientAuth,
          ...(optional(values.scope) ? { scope: values.scope!.trim() } : {}),
          tokenPath: optional(values.tokenPath),
          expiresPath: optional(values.expiresPath),
          usernameField: optional(values.usernameField),
          passwordField: optional(values.passwordField),
          header: optional(values.tokenHeader),
          prefix: values.tokenPrefix ?? 'Bearer ',
        }
      : values.kind === 'API'
        ? values.authType === 'header'
          ? { type: 'header', header: values.authHeader?.trim() }
          : values.authType === 'query'
            ? { type: 'query', param: values.authParam?.trim() }
            : { type: values.authType }
        : undefined;
  const fields = values.autoMap
    ? []
    : values.fields
        .filter(item => item.how !== 'skip')
        .map(item => ({
          column: item.column,
          ...(item.how === 'source' ? { source: item.source?.trim() } : { value: item.value ?? '' }),
          ...(parseMap(item.map) ? { map: parseMap(item.map) } : {}),
        }));
  return {
    ...(expectedVersion ? { expectedVersion } : {}),
    kind: values.kind,
    endpoint: values.endpoint.trim(),
    format: values.format,
    ...(request ? { request } : {}),
    ...(auth ? { auth } : {}),
    ...(needsKey && optional(values.credentialKey) ? { credentialKey: values.credentialKey!.trim().toUpperCase() } : {}),
    mapping: {
      ...(optional(values.recordsPath) && values.format !== 'xlsx' ? { recordsPath: values.recordsPath!.trim() } : {}),
      ...(optional(values.sheet) ? { sheet: values.sheet!.trim() } : {}),
      mode: values.mode,
      ...(values.keyColumns?.length ? { keyColumns: values.keyColumns } : {}),
      fields,
    },
  };
}

function ConnectorForm({ detail, open, onClose, reload }: { detail: ConnectorDetail; open: boolean; onClose: () => void; reload: () => unknown }) {
  const [form] = Form.useForm<FormValues>();
  const columns = detail.dataset.columns;
  const connector = detail.connector;
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(initialValues(connector, columns));
  }, [open, connector, columns, form]);
  const save = useConnectorWrite(
    (values: FormValues) => http.put<ConnectorDetail>(`/datasets/${encodeURIComponent(detail.dataset.code)}/connector`, requestBody(values, connector?.version)),
    reload,
    { success: connector ? 'Đã lưu nguồn kết nối' : 'Đã khai báo nguồn kết nối', onDone: onClose },
  );
  const kind = Form.useWatch('kind', form) ?? 'LGSP';
  const method = Form.useWatch('method', form);
  const paged = Form.useWatch('paged', form);
  const authType = Form.useWatch('authType', form) ?? 'none';
  const grant = Form.useWatch('grant', form) ?? 'client_credentials';
  const credentialKey = Form.useWatch('credentialKey', form);
  const format = Form.useWatch('format', form);
  const mode = Form.useWatch('mode', form);
  const autoMap = Form.useWatch('autoMap', form);
  const needsKey = kind === 'LGSP' || (kind === 'API' && authType !== 'none');
  const endpointLabel = kind === 'LGSP' ? 'Địa chỉ API đại diện' : kind === 'API' ? 'Địa chỉ API' : 'Tệp nguồn';

  return (
    <Modal
      title={connector ? 'Sửa nguồn kết nối' : 'Khai báo nguồn kết nối'}
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
      width={920}
      destroyOnHidden
      mask={{ closable: false }}
    >
      <Form form={form} layout="vertical" onFinish={values => save.mutate(values)}>
        <Form.Item name="kind" label="Loại nguồn">
          <Segmented options={(['LGSP', 'API', 'FILE'] as ConnectorKind[]).map(value => ({ value, label: KIND_LABEL[value] }))} />
        </Form.Item>
        <div className="form-grid">
          <Form.Item
            name="endpoint"
            label={endpointLabel}
            tooltip={kind === 'FILE' ? `Đường dẫn trong thư mục CONNECTOR_FILE_DIR, hoặc địa chỉ https. ${TEMPLATE_HINT}` : TEMPLATE_HINT}
            className="span-2"
            rules={[{ required: true, message: 'Nhập địa chỉ nguồn' }]}
          >
            <Input placeholder={kind === 'FILE' ? 'mot-cua/ho-so-{{nam}}-{{thang}}.xlsx' : 'https://lgsp.tphcm.gov.vn/…'} maxLength={2048} />
          </Form.Item>
          <Form.Item name="format" label="Định dạng">
            <Select
              options={[
                { value: 'auto', label: 'Tự nhận' },
                { value: 'json', label: 'JSON' },
                { value: 'xml', label: 'XML' },
                { value: 'xlsx', label: 'Excel (.xlsx)' },
              ]}
            />
          </Form.Item>
          {kind !== 'FILE' && (
            <Form.Item name="timeoutSeconds" label="Thời gian chờ (giây)">
              <InputNumber min={5} max={120} style={{ width: '100%' }} />
            </Form.Item>
          )}
        </div>

        {kind === 'LGSP' && (
          <div className="form-grid">
            <Form.Item name="tokenUrl" label="Địa chỉ cấp token" className="span-2" rules={[{ required: true, message: 'Nhập địa chỉ cấp token' }]}>
              <Input placeholder="https://lgsp.tphcm.gov.vn/…/token" maxLength={2048} />
            </Form.Item>
            <Form.Item name="grant" label="Cách lấy token">
              <Select
                options={[
                  { value: 'client_credentials', label: 'Mã ứng dụng (client credentials)' },
                  { value: 'password', label: 'Tài khoản kết nối (password)' },
                  { value: 'json', label: 'Đăng nhập JSON' },
                ]}
              />
            </Form.Item>
            <Form.Item name="clientAuth" label="Gửi mã ứng dụng">
              <Select options={[{ value: 'basic', label: 'Tiêu đề Basic' }, { value: 'body', label: 'Trong thân yêu cầu' }]} disabled={grant === 'json'} />
            </Form.Item>
            <Collapse
              className="span-2"
              size="small"
              items={[
                {
                  key: 'advanced',
                  label: 'Tuỳ chỉnh theo đặc tả dịch vụ',
                  children: (
                    <div className="form-grid">
                      <Form.Item name="scope" label="Phạm vi (scope)">
                        <Input maxLength={200} />
                      </Form.Item>
                      <Form.Item name="tokenPath" label="Trường token trong phản hồi">
                        <Input />
                      </Form.Item>
                      <Form.Item name="expiresPath" label="Trường thời hạn (giây)">
                        <Input />
                      </Form.Item>
                      <Form.Item name="tokenHeader" label="Tiêu đề gửi token">
                        <Input />
                      </Form.Item>
                      <Form.Item name="tokenPrefix" label="Tiền tố token">
                        <Input />
                      </Form.Item>
                      <Form.Item name="usernameField" label="Trường tài khoản (đăng nhập JSON)">
                        <Input disabled={grant !== 'json'} />
                      </Form.Item>
                      <Form.Item name="passwordField" label="Trường mật khẩu (đăng nhập JSON)">
                        <Input disabled={grant !== 'json'} />
                      </Form.Item>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        )}

        {kind === 'API' && (
          <div className="form-grid">
            <Form.Item name="authType" label="Xác thực">
              <Select
                options={[
                  { value: 'none', label: 'Không' },
                  { value: 'bearer', label: 'Token cố định' },
                  { value: 'header', label: 'Khoá trong tiêu đề' },
                  { value: 'query', label: 'Khoá trên địa chỉ' },
                  { value: 'basic', label: 'Tài khoản, mật khẩu' },
                ]}
              />
            </Form.Item>
            {authType === 'header' && (
              <Form.Item name="authHeader" label="Tên tiêu đề" rules={[{ required: true, message: 'Nhập tên tiêu đề' }]}>
                <Input />
              </Form.Item>
            )}
            {authType === 'query' && (
              <Form.Item name="authParam" label="Tên tham số" rules={[{ required: true, message: 'Nhập tên tham số' }]}>
                <Input />
              </Form.Item>
            )}
          </div>
        )}

        {needsKey && (
          <Form.Item
            name="credentialKey"
            label="Mã tài khoản kết nối"
            tooltip="Mật khẩu, khoá đặt trong biến môi trường của máy chủ, không nhập ở đây."
            rules={[{ required: true, pattern: /^[A-Za-z][A-Za-z0-9_]{1,40}$/, message: 'Chữ không dấu, số, gạch dưới; ví dụ LGSP_HCM' }]}
            extra={<span className="muted">Biến môi trường: {secretNames(kind, authType, grant, credentialKey).join(', ')}</span>}
          >
            <Input placeholder="LGSP_HCM" maxLength={41} style={{ textTransform: 'uppercase' }} />
          </Form.Item>
        )}

        {kind !== 'FILE' && (
          <Collapse
            size="small"
            style={{ marginBottom: 16 }}
            items={[
              {
                key: 'request',
                label: 'Yêu cầu gửi đi',
                children: (
                  <>
                    <div className="form-grid">
                      <Form.Item name="method" label="Phương thức">
                        <Radio.Group options={[{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }]} />
                      </Form.Item>
                      {method === 'POST' && (
                        <Form.Item name="bodyType" label="Kiểu thân yêu cầu">
                          <Radio.Group options={[{ value: 'json', label: 'JSON' }, { value: 'xml', label: 'XML' }, { value: 'form', label: 'Form' }]} />
                        </Form.Item>
                      )}
                      {method === 'POST' && (
                        <Form.Item name="body" label="Thân yêu cầu" tooltip={TEMPLATE_HINT} className="span-2">
                          <Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={20000} className="mono" />
                        </Form.Item>
                      )}
                    </div>
                    <Form.List name="headers">
                      {(items, { add, remove }) => (
                        <Flex vertical gap={8} style={{ marginBottom: 16 }}>
                          <Typography.Text type="secondary">Tiêu đề bổ sung (không chứa khoá, token)</Typography.Text>
                          {items.map(item => (
                            <Space.Compact key={item.key} block>
                              <Form.Item name={[item.name, 'name']} noStyle>
                                <Input placeholder="Tên" style={{ width: '40%' }} />
                              </Form.Item>
                              <Form.Item name={[item.name, 'value']} noStyle>
                                <Input placeholder="Giá trị" />
                              </Form.Item>
                              <Button icon={<MinusCircleOutlined />} onClick={() => remove(item.name)} aria-label="Bỏ tiêu đề" />
                            </Space.Compact>
                          ))}
                          <Button icon={<PlusOutlined />} onClick={() => add({ name: '', value: '' })} disabled={items.length >= 10} style={{ alignSelf: 'flex-start' }}>
                            Thêm tiêu đề
                          </Button>
                        </Flex>
                      )}
                    </Form.List>
                    <Form.Item name="paged" valuePropName="checked">
                      <Checkbox>Lấy theo trang</Checkbox>
                    </Form.Item>
                    {paged && (
                      <div className="form-grid">
                        <Form.Item name="pageParam" label="Tham số số trang" rules={[{ required: true, message: 'Nhập tên tham số' }]}>
                          <Input />
                        </Form.Item>
                        <Form.Item name="pageStart" label="Trang đầu">
                          <Radio.Group options={[{ value: 0, label: '0' }, { value: 1, label: '1' }]} />
                        </Form.Item>
                        <Form.Item name="sizeParam" label="Tham số cỡ trang">
                          <Input />
                        </Form.Item>
                        <Form.Item name="pageSize" label="Cỡ trang">
                          <InputNumber min={1} max={2000} style={{ width: '100%' }} />
                        </Form.Item>
                        <Form.Item name="maxPages" label="Số trang tối đa">
                          <InputNumber min={1} max={100} style={{ width: '100%' }} />
                        </Form.Item>
                      </div>
                    )}
                  </>
                ),
              },
            ]}
          />
        )}

        <Typography.Title level={5}>Ánh xạ vào bảng</Typography.Title>
        <div className="form-grid">
          {format === 'xlsx' ? (
            <Form.Item name="sheet" label="Trang tính" tooltip="Để trống lấy trang đầu.">
              <Input maxLength={100} />
            </Form.Item>
          ) : (
            <Form.Item name="recordsPath" label="Đường dẫn danh sách bản ghi" tooltip="Ví dụ data.items hoặc KetQua.DanhSach.HoSo; để trống khi dữ liệu là một danh sách.">
              <Input maxLength={200} />
            </Form.Item>
          )}
          <Form.Item name="mode" label="Cách ghi">
            <Radio.Group
              options={[
                { value: 'replace', label: 'Thay toàn bộ' },
                { value: 'upsert', label: 'Cập nhật theo khoá' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="keyColumns"
            label="Cột khoá"
            tooltip="Giá trị các cột này xác định một dòng, ví dụ tháng. Dòng nhập tay cùng khoá chuyển sang lấy từ nguồn, không thêm dòng trùng."
            rules={[{ required: mode === 'upsert', type: 'array', min: mode === 'upsert' ? 1 : 0, max: 3, message: 'Chọn 1–3 cột' }]}
          >
            <Select mode="multiple" allowClear maxCount={3} placeholder={mode === 'upsert' ? undefined : 'Không bắt buộc'} options={columns.map(column => ({ value: column.key, label: column.label }))} />
          </Form.Item>
        </div>
        <Form.Item name="autoMap" valuePropName="checked">
          <Checkbox>Tự khớp tên trường với nhãn hoặc mã cột</Checkbox>
        </Form.Item>
        {!autoMap && (
          <Form.List name="fields">
            {items => (
              <div className="mapping-editor">
                <div className="mapping-head">
                  <span>Cột</span>
                  <span>Lấy từ</span>
                  <span>Trường nguồn / giá trị</span>
                  <span>Bảng mã</span>
                </div>
                {items.map(item => {
                  const column = columns[item.name];
                  return (
                    <div className="mapping-row" key={item.key}>
                      <span className="mapping-label">
                        {column.label}
                        {column.required && <Typography.Text type="danger"> *</Typography.Text>}
                      </span>
                      <Form.Item name={[item.name, 'how']} noStyle>
                        <Select
                          options={[
                            { value: 'source', label: 'Trường nguồn' },
                            { value: 'value', label: 'Giá trị cố định' },
                            { value: 'skip', label: 'Bỏ trống' },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item noStyle shouldUpdate>
                        {({ getFieldValue }) => {
                          const how = getFieldValue(['fields', item.name, 'how']);
                          if (how === 'skip') return <span className="muted">—</span>;
                          return (
                            <Form.Item name={[item.name, how === 'value' ? 'value' : 'source']} noStyle rules={[{ required: true, message: 'Nhập' }]}>
                              <Input placeholder={how === 'value' ? 'Giá trị' : 'MaHoSo, data.ma, @ma'} />
                            </Form.Item>
                          );
                        }}
                      </Form.Item>
                      <Form.Item name={[item.name, 'map']} noStyle>
                        <Input placeholder={codeExample(column)} />
                      </Form.Item>
                    </div>
                  );
                })}
              </div>
            )}
          </Form.List>
        )}
      </Form>
    </Modal>
  );
}

// ───────────────────────────── Kết quả chạy thử ─────────────────────────────

function PreviewModal({ report, columns, onClose }: { report: RunReport | null; columns: DatasetColumn[]; onClose: () => void }) {
  const preview = report?.preview;
  const run = report?.run;
  const failed = run?.status === 'FAILED' && run.errorCode !== 'ROW_ERRORS';
  return (
    <Modal title="Kết quả chạy thử" open={Boolean(report)} onCancel={onClose} footer={<Button onClick={onClose}>Đóng</Button>} width={760} destroyOnHidden>
      {run && (
        <Flex vertical gap={16}>
          {failed ? (
            <Alert type="error" showIcon title={ERROR_LABEL[run.errorCode ?? ''] ?? 'Không lấy được dữ liệu'} description={run.errorMessage} />
          ) : (
            preview && (
              <Alert
                type={preview.errors.length ? 'warning' : 'success'}
                showIcon
                title={`${num(preview.valid)}/${num(preview.total)} bản ghi hợp lệ${preview.total - preview.valid ? ` · ${num(preview.total - preview.valid)} bản ghi lỗi` : ''}`}
                description={
                  preview.errors.length > 0 && (
                    <ScrollBox maxHeight={200}>
                      <ul className="plain-list">
                        {preview.errors.map(item => (
                          <li key={item.line}>
                            Bản ghi {item.line}: {item.errors.join(' ')}
                          </li>
                        ))}
                      </ul>
                    </ScrollBox>
                  )
                }
              />
            )
          )}
          {preview && preview.manualMatches > 0 && (
            <Alert type="info" showIcon title={`${num(preview.manualMatches)} dòng nhập tay cùng khoá sẽ được thay bằng số liệu nguồn khi lấy và ghi`} />
          )}
          {preview?.signed && (
            <Tooltip title="Hệ thống đọc dữ liệu, chưa kiểm tra chữ ký số.">
              <Tag style={{ alignSelf: 'flex-start' }}>Có khối chữ ký số</Tag>
            </Tooltip>
          )}
          {preview && preview.sample.length > 0 && (
            <Table
              size="small"
              rowKey="__line"
              pagination={false}
              scroll={{ x: true }}
              dataSource={preview.sample.slice(0, 5).map((row, index) => ({ ...row, __line: index }))}
              columns={columns.slice(0, 6).map(column => ({ title: column.label, key: column.key, render: (_: unknown, row: Record<string, unknown>) => cellText(column, row[column.key]) }))}
            />
          )}
          {preview && preview.fields.length > 0 && (
            <div>
              <Typography.Text type="secondary">Trường của bản ghi đầu tiên</Typography.Text>
              <Flex gap={4} wrap style={{ marginTop: 6 }}>
                {preview.fields.map(field => (
                  <Tag key={field} className="mono">
                    {field}
                  </Tag>
                ))}
              </Flex>
            </div>
          )}
        </Flex>
      )}
    </Modal>
  );
}

// ───────────────────────────── Thẻ Kết nối ─────────────────────────────

export function ConnectorTab({ code }: { code: string }) {
  const { message } = App.useApp();
  const notify = useRecomputedNotice();
  const path = `/datasets/${encodeURIComponent(code)}/connector`;
  const detail = useApi<ConnectorDetail>(path, { refetchInterval: 30_000 });
  const [editing, setEditing] = useState(false);
  const [report, setReport] = useState<RunReport | null>(null);
  const reload = () => detail.refetch();
  const connector = detail.data?.connector ?? null;
  const preview = useConnectorWrite(() => http.post<RunReport>(`${path}/preview`), reload, { onDone: setReport });
  const runNow = useConnectorWrite(() => http.post<RunReport>(`${path}/run`), reload, {
    onDone: result => {
      if (result.run.status === 'SUCCEEDED') {
        message.success(`Đã lấy ${num(result.run.receivedCount)} bản ghi, ghi ${num(result.run.writtenCount)} dòng`);
        notify(result.recomputed);
      } else message.error(`${ERROR_LABEL[result.run.errorCode ?? ''] ?? 'Lỗi'}: ${result.run.errorMessage ?? ''}`);
    },
  });
  const schedule = useConnectorWrite((enabled: boolean) => http.post<ConnectorDetail>(`${path}/schedule`, { enabled, expectedVersion: connector?.version }), reload);
  const remove = useConnectorWrite(() => http.delete(`${path}?expectedVersion=${connector?.version ?? 0}`), reload, { success: 'Đã gỡ nguồn kết nối' });

  if (detail.error && !detail.data) return <LoadError error={detail.error} retry={() => void detail.refetch()} />;
  if (!detail.data) return <Loading />;
  const data = detail.data;
  const columns = data.dataset.columns;
  const busy = preview.isPending || runNow.isPending || Boolean(connector?.running);

  return (
    <div className="tab-body">
      {!connector ? (
        <NoData text="Chưa gắn nguồn kết nối">
          <Button type="primary" icon={<ApiOutlined />} onClick={() => setEditing(true)}>
            Khai báo nguồn
          </Button>
        </NoData>
      ) : (
        <Flex vertical gap={16}>
          <Flex gap={8} wrap>
            <Button icon={<ExperimentOutlined />} loading={preview.isPending} disabled={busy && !preview.isPending} onClick={() => preview.mutate(undefined)}>
              Chạy thử
            </Button>
            <Popconfirm title="Lấy dữ liệu từ nguồn và ghi vào bảng?" okText="Lấy và ghi" onConfirm={() => runNow.mutateAsync(undefined)}>
              <Button icon={<CloudDownloadOutlined />} loading={runNow.isPending || connector.running} disabled={busy && !runNow.isPending}>
                Lấy và ghi
              </Button>
            </Popconfirm>
            <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>
              Sửa nguồn
            </Button>
            <Popconfirm title="Gỡ nguồn kết nối?" description="Dữ liệu đã lấy được giữ lại và sửa được như nhập tay." okText="Gỡ" okButtonProps={{ danger: true }} onConfirm={() => remove.mutateAsync(undefined)}>
              <Button danger icon={<DeleteOutlined />}>
                Gỡ nguồn
              </Button>
            </Popconfirm>
          </Flex>
          <Descriptions
            className="connector-info"
            bordered
            size="small"
            column={{ xs: 1, md: 2 }}
            items={[
              { label: 'Loại nguồn', children: KIND_LABEL[connector.kind] },
              { label: 'Định dạng', children: connector.format === 'auto' ? 'Tự nhận' : connector.format.toUpperCase() },
              { label: 'Địa chỉ', span: { xs: 1, md: 2 }, children: <Typography.Text className="mono break-all">{connector.endpoint}</Typography.Text> },
              { label: 'Xác thực', children: authText(connector) },
              {
                label: 'Tài khoản kết nối',
                children: connector.credentialKey ? (
                  <Flex gap={4} wrap>
                    {connector.secrets.map(secret => (
                      <Tooltip key={secret.name} title={secret.present ? 'Đã đặt trên máy chủ' : 'Chưa đặt trên máy chủ'}>
                        <Tag color={secret.present ? 'success' : secret.required ? 'error' : 'default'} className="mono">
                          {secret.name}
                        </Tag>
                      </Tooltip>
                    ))}
                  </Flex>
                ) : (
                  <span className="muted">Không cần</span>
                ),
              },
              { label: 'Ánh xạ', span: { xs: 1, md: 2 }, children: mappingText(connector, columns) },
              {
                label: 'Lấy theo lịch',
                children: (
                  <Flex gap={8} align="center" wrap>
                    <Switch checked={connector.scheduleEnabled} loading={schedule.isPending} disabled={!data.cycle && !connector.scheduleEnabled} onChange={value => schedule.mutate(value)} />
                    {data.cycle ? <span>{data.cycle}</span> : <Tooltip title="Sửa chu kỳ cập nhật của bảng, ví dụ «Hằng tháng, ngày 20»."><span className="muted">Chu kỳ «{data.dataset.updateCycle || 'chưa khai báo'}» chỉ chạy tay</span></Tooltip>}
                  </Flex>
                ),
              },
              { label: 'Lần tới', children: connector.scheduleEnabled && connector.nextRunAt ? dateTime(connector.nextRunAt) : <span className="muted">—</span> },
              {
                label: 'Lần gần nhất',
                children: (
                  <Flex gap={8} align="center" wrap>
                    <RunStatusTag status={connector.running ? 'RUNNING' : connector.lastStatus} />
                    {connector.lastRunAt && <span title={dateTime(connector.lastRunAt)}>{fromNow(connector.lastRunAt)}</span>}
                    {connector.failureCount > 1 && <Typography.Text type="danger">{connector.failureCount} lần lỗi liên tiếp</Typography.Text>}
                  </Flex>
                ),
              },
              { label: 'Thành công gần nhất', children: connector.lastSuccessAt ? dateTime(connector.lastSuccessAt) : <span className="muted">Chưa có</span> },
            ]}
          />
          <div>
            <Typography.Title level={5}>Nhật ký kết nối</Typography.Title>
            <RunsTable runs={data.runs} loading={detail.isFetching && !data.runs.length} />
          </div>
        </Flex>
      )}
      <ConnectorForm detail={data} open={editing} onClose={() => setEditing(false)} reload={reload} />
      <PreviewModal report={report} columns={columns} onClose={() => setReport(null)} />
    </div>
  );
}
