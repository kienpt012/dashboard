import { VerificationInbox } from './Verification';
import { CloudUploadOutlined, DashboardOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, FileSearchOutlined, InboxOutlined, MoreOutlined, SearchOutlined } from '@ant-design/icons';
import { App, Badge, Button, Card, DatePicker, Dropdown, Form, Grid, Input, InputNumber, Modal, Radio, Select, Switch, Table, Tag, Tooltip, Upload } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMe } from '@/app/session';
import { TitleCell } from '@/components/Data';
import { FilterBar, Page } from '@/components/Page';
import { LoadError } from '@/components/States';
import { useAction, useApi } from '@/hooks/useApi';
import { departmentOptions, useDepartments } from '@/hooks/useRefs';
import { errorText, http, query, saveBlob } from '@/lib/api';
import { currentYear, date, dateTime, fileSize, fromNow, num } from '@/lib/format';
import { ADMINS, can, WORKING } from '@/lib/roles';
import { documentTypeLabels, type DocumentStatus, type DocumentType, type SourceDocument } from '@/types/core';
import { QualityPanel } from './QualityPanel';
import './upload.css';

export const DOC_STATUS: Record<DocumentStatus, { label: string; badge: 'default' | 'processing' | 'success' | 'error' }> = {
  UPLOADED: { label: 'Chờ xử lý', badge: 'default' },
  PROCESSING: { label: 'Đang xử lý', badge: 'processing' },
  PROCESSED: { label: 'Đã xử lý', badge: 'success' },
  FAILED: { label: 'Lỗi xử lý', badge: 'error' },
};

// .doc/.xls (Office 97–2003), .odt/.ods/.rtf và TIFF đọc qua ocr-service; máy chủ chưa bật ocr-service thì từ chối kèm hướng dẫn.
const ACCEPT = '.pdf,.docx,.doc,.odt,.rtf,.xlsx,.xls,.ods,.png,.jpg,.jpeg,.webp,.tif,.tiff';
const MAX = 25 * 1024 * 1024;

/** Các trường thông tin văn bản dùng chung cho tải lên và sửa thông tin. */
function DocumentFields({ upload = false }: { upload?: boolean }) {
  const departments = useDepartments();
  const issuer = (
    <Form.Item name="issuedBy" label="Cơ quan ban hành">
      <Input maxLength={200} />
    </Form.Item>
  );
  const other = (
    <>
      <Form.Item name="departmentId" label="Phòng liên quan">
        <Select allowClear options={departmentOptions(departments.data)} />
      </Form.Item>
      <Form.Item name="description" label="Ghi chú" className="span-2">
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={1000} />
      </Form.Item>
    </>
  );
  return (
    <>
      <Form.Item name="title" label="Trích yếu" className="span-2" rules={[{ min: 3, max: 300, whitespace: true, message: 'Từ 3 đến 300 ký tự' }]}>
        <Input maxLength={300} placeholder={upload ? 'Tự điền từ tên tệp, có thể chỉnh sửa' : undefined} />
      </Form.Item>
      <Form.Item name="docType" label="Loại văn bản">
        <Select allowClear placeholder="Chưa phân loại" options={(Object.keys(documentTypeLabels) as DocumentType[]).map(key => ({ value: key, label: documentTypeLabels[key] }))} />
      </Form.Item>
      <Form.Item name="docNumber" label="Số hiệu">
        <Input maxLength={80} placeholder="125/KH-UBND" />
      </Form.Item>
      {!upload && issuer}
      <Form.Item name="issuedDate" label="Ngày ban hành">
        <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
      </Form.Item>
      <Form.Item name="year" label="Năm áp dụng">
        <InputNumber min={2000} max={2100} style={{ width: '100%' }} />
      </Form.Item>
      {upload ? (
        <details className="span-2 upload-more">
          <summary>Thông tin bổ sung <span>· Cơ quan ban hành, phòng liên quan, ghi chú</span></summary>
          <div className="form-grid">{issuer}{other}</div>
        </details>
      ) : other}
    </>
  );
}

type EditValues = { title?: string; docType?: DocumentType; docNumber?: string; issuedBy?: string; issuedDate?: Dayjs | null; year?: number; departmentId?: string; description?: string };

/** Ngày theo giờ Việt Nam ("YYYY-MM-DD") của mốc thời gian lưu trên máy chủ — không lệch ngày khi máy đặt múi giờ khác. */
function vietnamDate(iso?: string | null) {
  return iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(iso)) : '';
}

/** Sửa thông tin văn bản (trích yếu, số hiệu, cơ quan, ngày ban hành…) — không đổi tệp. Chỉ gửi trường đã đổi. */
function EditDocumentModal({ document, onClose }: { document: SourceDocument | null; onClose: () => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm<EditValues>();
  useEffect(() => {
    if (!document) return;
    form.resetFields();
    form.setFieldsValue({
      title: document.title,
      docType: document.docType,
      docNumber: document.docNumber ?? '',
      issuedBy: document.issuedBy ?? '',
      issuedDate: document.issuedDate ? dayjs(vietnamDate(document.issuedDate)) : null,
      year: document.year ?? undefined,
      departmentId: document.departmentId ?? undefined,
      description: document.description ?? '',
    });
  }, [document, form]);
  const save = useAction(
    (changes: Record<string, unknown>) => http.patch<SourceDocument>(`/documents/${document!.id}`, { expectedVersion: document!.version, ...changes }),
    { success: 'Đã cập nhật thông tin văn bản', refresh: ['/documents', '/frameworks', '/targets'], onDone: onClose },
  );
  function submit(values: EditValues) {
    const before: Record<string, unknown> = {
      title: document!.title, docType: document!.docType, docNumber: document!.docNumber ?? '', issuedBy: document!.issuedBy ?? '',
      issuedDate: vietnamDate(document!.issuedDate), year: document!.year ?? null, departmentId: document!.departmentId ?? '', description: document!.description ?? '',
    };
    const after: Record<string, unknown> = {
      title: values.title?.trim() ?? '', docType: values.docType ?? 'KHAC', docNumber: values.docNumber?.trim() ?? '', issuedBy: values.issuedBy?.trim() ?? '',
      issuedDate: values.issuedDate ? values.issuedDate.format('YYYY-MM-DD') : '', year: values.year ?? null, departmentId: values.departmentId ?? '', description: values.description?.trim() ?? '',
    };
    const changes = Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== before[key]));
    if (!Object.keys(changes).length) {
      message.info('Chưa có thay đổi');
      onClose();
      return;
    }
    save.mutate(changes);
  }
  return (
    <Modal
      title={document ? `Sửa thông tin ${document.code}` : 'Sửa thông tin văn bản'}
      open={Boolean(document)}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
      width={680}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={submit} className="form-grid">
        <DocumentFields />
      </Form>
    </Modal>
  );
}

function UploadModal({ open, onClose, docNumber }: { open: boolean; onClose: () => void; docNumber?: string }) {
  const user = useMe();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const titleEdited = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    if (open) {
      titleEdited.current = false;
      form.resetFields();
      form.setFieldsValue({ year: currentYear(), departmentId: user.departmentId ?? undefined, docNumber, autoExtract: true, verificationRequired: user.role === 'CLERK' });
      setFile(null);
    }
  }, [open, form, user.departmentId, user.role, docNumber]);

  const upload = useAction(
    (values: Record<string, unknown>) => {
      const body = new FormData();
      body.append('file', file!);
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined || value === null || value === '') continue;
        body.append(key, key === 'issuedDate' ? (value as { format: (pattern: string) => string }).format('YYYY-MM-DD') : String(value).trim());
      }
      return http.post<SourceDocument>('/documents', body);
    },
    {
      refresh: ['/documents'],
      onDone: created => {
        message.success(`Đã tải lên ${created.code}`);
        onClose();
        navigate(`/admin/documents/${created.id}`);
      },
    },
  );

  function chooseFile(next: File | null) {
    setFile(next);
    if (!titleEdited.current) {
      const name = next?.name.replace(/\.[^.]+$/, '').trim() ?? '';
      form.setFieldValue('title', name.length >= 3 ? name : '');
    }
  }

  const extract = Form.useWatch('autoExtract', form);
  const verify = Form.useWatch('verificationRequired', form);
  const pending = upload.isPending;
  return (
    <Modal
      title="Tải văn bản lên"
      open={open}
      centered
      className="document-upload"
      onCancel={onClose}
      onOk={() => form.submit()}
      cancelText="Hủy"
      okText={pending ? 'Đang tải…' : extract ? 'Tải và trích xuất' : 'Tải lên và lưu'}
      okButtonProps={{ disabled: !file, icon: <CloudUploadOutlined /> }}
      confirmLoading={pending}
      cancelButtonProps={{ disabled: pending }}
      closable={!pending}
      width={760}
      destroyOnHidden
      mask={{ closable: false }}
    >
      <Upload.Dragger
        accept={ACCEPT}
        maxCount={1}
        disabled={pending}
        showUploadList={false}
        beforeUpload={(value, files) => {
          if (files.length > 1 || !value.size || value.size > MAX) {
            if (value === files[0]) message.warning(files.length > 1 ? 'Mỗi lần chỉ chọn một tệp' :
              !value.size ? 'Tệp trống' : 'Tệp vượt quá 25 MB');
            chooseFile(null);
            return Upload.LIST_IGNORE;
          }
          chooseFile(value);
          return false;
        }}
      >
        <div className="upload-file">
          <InboxOutlined />
          <div>
            <strong>{file?.name ?? 'Kéo thả tệp vào đây hoặc bấm để chọn'}</strong>
            <div>{file ? `${fileSize(file.size)} · Bấm để thay tệp` : 'Một tệp PDF, Word, Excel, ODT, ODS, RTF hoặc ảnh · Tối đa 25 MB'}</div>
          </div>
        </div>
      </Upload.Dragger>
      <Form form={form} layout="vertical" disabled={pending} scrollToFirstError
        onValuesChange={changes => {
          if ('title' in changes) titleEdited.current = !!changes.title?.trim();
        }}
        onFinish={values => { if (file && !pending) upload.mutate(values); }}>
        <div className="upload-heading">
          <strong>Cách xử lý văn bản</strong>
          {file && <Button type="link" danger size="small" onClick={() => chooseFile(null)}>Bỏ tệp</Button>}
        </div>
        <div className="upload-options">
          <div className="upload-option">
            <div>
              <label htmlFor="autoExtract">Trích xuất chỉ tiêu</label>
              <div>{extract ? 'AI đề xuất chỉ tiêu để bạn rà soát.' : 'Chỉ đọc nội dung, không chạy AI.'}</div>
            </div>
            <Form.Item name="autoExtract" valuePropName="checked" noStyle>
              <Switch aria-label="Trích xuất chỉ tiêu" />
            </Form.Item>
          </div>
          {user.role === 'CLERK' && (
            <div className="upload-route">
              <Form.Item name="verificationRequired" noStyle>
                <Radio.Group aria-label="Quy trình kiểm tra">
                  <Radio value={true}>Qua Văn phòng</Radio>
                  <Radio value={false}>Gửi trực tiếp</Radio>
                </Radio.Group>
              </Form.Item>
              <div>{verify ? 'Trình Văn phòng phân công đối chiếu theo đơn vị.'
                : 'Kho chung · Chọn Lãnh đạo UBND hoặc Thủ trưởng đơn vị sau khi rà soát.'}</div>
            </div>
          )}
        </div>
        <div className="upload-heading"><strong>Thông tin văn bản</strong><span>Không bắt buộc</span></div>
        <div className="form-grid">
          <DocumentFields upload />
        </div>
      </Form>
    </Modal>
  );
}

export default function Documents() {
  const mobile = !Grid.useBreakpoint().md;
  const user = useMe();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState<string>();
  const [departmentId, setDepartmentId] = useState<string>();
  const [uploading, setUploading] = useState(params.get('tai-len') === '1');
  const [qualityOpen, setQualityOpen] = useState(false);
  const [editing, setEditing] = useState<SourceDocument | null>(null);
  const presetNumber = params.get('so') ?? undefined;
  const departments = useDepartments();

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(text.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [text]);

  const list = useApi<SourceDocument[]>(`/documents${query({ search, status, departmentId })}`, { keepPrevious: true });
  const busy = (list.data ?? []).some(item => item.status === 'PROCESSING' || item.status === 'UPLOADED');
  const live = useApi<SourceDocument[]>(busy ? `/documents${query({ search, status, departmentId })}` : null, { refetchInterval: 5000 });
  const rows = live.data ?? list.data ?? [];

  const remove = useAction((item: SourceDocument) => http.delete(`/documents/${item.id}`), { success: 'Đã xoá văn bản', refresh: ['/documents', '/candidates'] });

  async function download(item: SourceDocument) {
    try {
      saveBlob(await http.blob(`/documents/${item.id}/download`), item.originalName);
    } catch (error) {
      message.error(errorText(error, 'Không tải được tệp'));
    }
  }

  return (
    <Page
      title="Kho văn bản"
      tags={list.data && <span className="page-count">{num(list.data.length)}</span>}
      extra={
        <>
          <Button icon={<DashboardOutlined />} onClick={() => setQualityOpen(true)}>
            Chất lượng xử lý
          </Button>
          {can(user, WORKING) && (
            <Button type="primary" icon={<CloudUploadOutlined />} onClick={() => setUploading(true)}>
              Tải văn bản lên
            </Button>
          )}
        </>
      }
      wide
    >
      <QualityPanel open={qualityOpen} onClose={() => setQualityOpen(false)} />
      <VerificationInbox />
      <Card className="card-flush">
        <div className="table-filters">
          <FilterBar
            active={[status, departmentId].filter(Boolean).length}
            search={<Input allowClear prefix={<SearchOutlined />} placeholder="Tìm văn bản…" value={text} onChange={event => setText(event.target.value)} style={{ width: '100%', maxWidth: 300 }} />}
            filters={
              <>
                <Select allowClear placeholder="Trạng thái" value={status} onChange={setStatus} options={(Object.keys(DOC_STATUS) as DocumentStatus[]).map(key => ({ value: key, label: DOC_STATUS[key].label }))} style={{ width: 160 }} />
                <Select allowClear placeholder="Phòng liên quan" value={departmentId} onChange={setDepartmentId} options={departmentOptions(departments.data, false)} style={{ width: 220 }} popupMatchSelectWidth={false} />
              </>
            }
          />
        </div>
        {list.error && !list.data ? (
          <LoadError error={list.error} retry={() => void list.refetch()} />
        ) : (
          <Table
            rowKey="id"
            loading={list.isLoading}
            dataSource={rows}
            scroll={mobile ? undefined : { x: 1060 }}
            pagination={{ defaultPageSize: 20, showSizeChanger: true, showTotal: total => `${num(total)} văn bản` }}
            onRow={item => ({ onClick: () => navigate(`/admin/documents/${item.id}`), className: 'link-row' })}
            locale={{ emptyText: 'Chưa có văn bản' }}
            columns={[
              {
                title: 'Văn bản',
                key: 'title',
                sorter: (a, b) => a.title.localeCompare(b.title, 'vi'),
                render: (_, item) => <TitleCell title={item.title} sub={mobile ? <Badge status={DOC_STATUS[item.status].badge} text={DOC_STATUS[item.status].label} /> : item.docNumber && !item.title.includes(item.docNumber) ? item.docNumber : undefined} to={`/admin/documents/${item.id}`} />,
              },
              { title: 'Loại', hidden: mobile, dataIndex: 'docType', width: 120, sorter: (a, b) => (documentTypeLabels[a.docType] ?? '').localeCompare(documentTypeLabels[b.docType] ?? '', 'vi'), render: (value: DocumentType) => <Tag>{documentTypeLabels[value] ?? value}</Tag> },
              {
                title: 'Ban hành', hidden: mobile,
                key: 'issued',
                sorter: (a, b) => (a.issuedDate ?? '').localeCompare(b.issuedDate ?? '') || (a.issuedBy ?? '').localeCompare(b.issuedBy ?? '', 'vi'),
                width: 172,
                render: (_, item) => (
                  <div className="cell-title">
                    <span style={{ color: 'var(--ioc-color-text)', fontSize: 13 }}>{item.issuedBy || '—'}</span>
                    {item.issuedDate && <span>{date(item.issuedDate)}</span>}
                  </div>
                ),
              },
              {
                title: 'Trạng thái', hidden: mobile,
                dataIndex: 'status',
                sorter: (a, b) => ['FAILED', 'UPLOADED', 'PROCESSING', 'PROCESSED'].indexOf(a.status) - ['FAILED', 'UPLOADED', 'PROCESSING', 'PROCESSED'].indexOf(b.status),
                width: 150,
                render: (value: DocumentStatus, item) => (
                  <Tooltip title={item.processingError || undefined}>
                    <Badge status={DOC_STATUS[value].badge} text={DOC_STATUS[value].label} />
                  </Tooltip>
                ),
              },
              { title: 'Đề xuất', hidden: mobile, dataIndex: 'candidateCount', width: 108, align: 'center', sorter: (a, b) => a.candidateCount - b.candidateCount, sortDirections: ['descend', 'ascend'], render: value => (value ? <strong className="num">{value}</strong> : <span className="muted">0</span>) },
              {
                title: 'Tải lên', hidden: mobile,
                key: 'uploaded',
                sorter: (a, b) => a.createdAt.localeCompare(b.createdAt) || a.uploadedBy.fullName.localeCompare(b.uploadedBy.fullName, 'vi'),
                defaultSortOrder: 'descend',
                width: 142,
                render: (_, item) => (
                  <Tooltip title={`${item.originalName} · ${item.code} · ${dateTime(item.createdAt)} · ${fileSize(item.size)}`}>
                    <div className="cell-title">
                      <span style={{ color: 'var(--ioc-color-text)', fontSize: 13 }}>{item.uploadedBy.fullName}</span>
                      <span>{fromNow(item.createdAt)}</span>
                    </div>
                  </Tooltip>
                ),
              },
              {
                key: 'actions',
                width: 64,
                fixed: 'right',
                render: (_, item) => (
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        { key: 'open', icon: <FileSearchOutlined />, label: 'Xác minh trích xuất', onClick: () => navigate(`/admin/documents/${item.id}`) },
                        { key: 'download', icon: <DownloadOutlined />, label: 'Tải tệp gốc', onClick: () => void download(item) },
                        ...(can(user, WORKING) ? [{ key: 'edit', icon: <EditOutlined />, label: 'Sửa thông tin', onClick: () => setEditing(item) }] : []),
                        ...(can(user, ADMINS)
                          ? [
                              { type: 'divider' as const },
                              {
                                key: 'delete',
                                icon: <DeleteOutlined />,
                                danger: true,
                                label: 'Xoá văn bản',
                                onClick: () =>
                                  modal.confirm({
                                    title: `Xoá văn bản ${item.code}?`,
                                    content: 'Văn bản, nội dung đã đọc và các đề xuất chưa duyệt sẽ bị xoá.',
                                    okText: 'Xoá',
                                    okButtonProps: { danger: true },
                                    onOk: () => remove.mutateAsync(item),
                                  }),
                              },
                            ]
                          : []),
                      ],
                      onClick: info => info.domEvent.stopPropagation(),
                    }}
                  >
                    <Button type="text" icon={<MoreOutlined />} onClick={event => event.stopPropagation()} aria-label="Thao tác" />
                  </Dropdown>
                ),
              },
            ]}
          />
        )}
      </Card>
      <EditDocumentModal document={editing} onClose={() => setEditing(null)} />
      <UploadModal
        open={uploading}
        docNumber={presetNumber}
        onClose={() => {
          setUploading(false);
          if (params.has('tai-len')) setParams({}, { replace: true });
        }}
      />
    </Page>
  );
}
