import { CheckOutlined, FileExcelOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Descriptions, Flex, Modal, Radio, Table, Tag, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useMe } from '@/app/session';
import { candidatePlan, date } from '@/lib/format';
import { invalidate } from '@/hooks/useApi';
import { ApiError, errorText, http, saveBlob } from '@/lib/api';
import { canEditSheetRow, missingCells, type SheetRow } from './SheetGrid';

type Issue = { row: number; message: string };
type SheetResult = {
  applied: boolean;
  updates: { row: number; id: string; name: string; fields: string[] }[];
  creates: { row: number; name: string }[];
  drops: { row: number; id: string; name: string }[];
  reordered: number;
  unchanged: number;
  notInFile: { id: string; name: string }[];
  errors: Issue[];
  warnings: Issue[];
  totalRows: number;
};

const FIELD_LABELS: Record<string, string> = {
  name: 'tên',
  ordinal: 'STT',
  parentName: 'chỉ tiêu cha',
  description: 'ghi chú',
  category: 'lĩnh vực',
  groupName: 'nhóm',
  unit: 'đơn vị tính',
  targetValue: 'giá trị kế hoạch',
  targetText: 'kế hoạch ghi bằng chữ',
  direction: 'chiều đánh giá',
  frequency: 'kỳ báo cáo',
  deadline: 'hạn',
  responsibleDepartmentId: 'phòng chủ trì',
};

function IssueList({ items, type }: { items: Issue[]; type: 'error' | 'warning' }) {
  if (!items.length) return null;
  return (
    <Alert
      type={type}
      showIcon
      title={type === 'error' ? `${items.length} lỗi cần sửa trong file trước khi cập nhật` : `${items.length} lưu ý`}
      description={
        <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 180, overflow: 'auto' }}>
          {items.map((item, index) => <li key={index}>Hàng {item.row}: {item.message}</li>)}
        </ul>
      }
    />
  );
}

function NameList({ title, items }: { title: string; items: { key: string; text: string }[] }) {
  if (!items.length) return null;
  return (
    <div>
      <Typography.Text strong>{title} ({items.length})</Typography.Text>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18, maxHeight: 160, overflow: 'auto' }}>
        {items.map(item => <li key={item.key}>{item.text}</li>)}
      </ul>
    </div>
  );
}

function incomplete(rows: SheetRow[]) {
  const count = rows.reduce((total, row) => total + missingCells(row).length, 0);
  const noYear = rows.find(row => !row.targetYear);
  return [
    count ? `Còn thiếu ${count} ô bắt buộc. Chọn số ô thiếu trong bảng để kiểm tra.` : '',
    noYear ? `Bổ sung năm kế hoạch cho “${noYear.name || 'Chỉ tiêu chưa có tên'}” trong mục Thẻ.` : '',
  ].filter(Boolean).join(' ');
}

type Review = { action: 'submit' | 'choose' | 'approve'; rows: SheetRow[] };

export function CandidateSheetActions({ documentId, documentCode, verification, candidates, submitted, busy, onApplied, onApproved }: {
  documentId: string;
  documentCode: string;
  verification?: boolean;
  candidates: SheetRow[];
  submitted: SheetRow[];
  busy: boolean;
  onApplied: () => void;
  onApproved: () => void;
}) {
  const user = useMe();
  const { message } = App.useApp();
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [downloading, setDownloading] = useState<'draft' | 'submitted' | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<SheetResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [recipient, setRecipient] = useState<'LEADER' | 'MANAGER'>('LEADER');
  const [sending, setSending] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [picked, setPicked] = useState<React.Key[]>([]);
  const drafts = candidates.filter(row => row.status === 'PROPOSED' && canEditSheetRow(row, user));
  const ready = drafts.filter(row => row.humanEdited);
  const approving = review?.action === 'approve';
  const selection = review?.rows.filter(row => !picked.length || picked.includes(row.id)) ?? [];
  const reason = incomplete(submitted.length ? submitted : drafts);
  const selectionIssue = incomplete(selection);
  const locked = busy || checking || applying || sending;
  const path = `/documents/${documentId}/candidate-sheet`;

  function confirmReview(action: Review['action'], rows: SheetRow[]) {
    setPicked([]);
    setRecipient('LEADER');
    setReview({ action, rows });
  }

  async function sendReview() {
    if (!review || !selection.length || locked || selectionIssue) return;
    setSending(true);
    const rows = selection.map(({ id, version }) => ({ id, version }));
    try {
      if (approving) {
        const result = await http.post<{ approved: number }>(`${path}/approve`, { rows });
        message.success(`Đã duyệt ${result.approved} chỉ tiêu.`);
      } else {
        const result = await http.post<{ submitted: number }>(`${path}/submit`, {
          recipient, rows, ...(review.action === 'submit' ? { confirmed: true } : {}),
        });
        message.success(`Đã gửi ${result.submitted} chỉ tiêu đến ${recipient === 'LEADER' ? 'Lãnh đạo UBND' : 'Thủ trưởng đơn vị'}.`);
      }
      await invalidate(client, ['/documents', '/candidates', '/my-work', '/workspace', '/notifications', ...(approving ? ['/targets', '/ioc'] : [])]);
      if (approving) onApproved();
      setReview(null);
    } catch (error) {
      message.error(errorText(error, approving ? 'Không duyệt được bảng' : 'Không gửi được bảng'));
      if (error instanceof ApiError && error.status === 409) {
        setReview(null);
        await invalidate(client, ['/candidates', '/documents']);
      }
    } finally {
      setSending(false);
    }
  }

  async function download(sent = false) {
    setDownloading(sent ? 'submitted' : 'draft');
    try {
      const blob = await http.blob(path + (sent ? '?status=SUBMITTED' : ''));
      saveBlob(blob, `${sent ? 'Bang_da_gui' : 'Phu_luc_chi_tieu'}_${documentCode}.xlsx`);
    } catch (error) {
      message.error(errorText(error, 'Không tạo được bảng chỉ tiêu'));
    } finally {
      setDownloading(null);
    }
  }

  async function send(chosen: File, apply: boolean) {
    const body = new FormData();
    body.append('file', chosen);
    return http.post<SheetResult>(`${path}?apply=${apply ? 1 : 0}`, body);
  }

  async function check(chosen: File) {
    setChecking(true);
    try {
      setFile(chosen);
      setPreview(await send(chosen, false));
    } catch (error) {
      message.error(errorText(error, 'Không đọc được bảng'));
    } finally {
      setChecking(false);
      if (input.current) input.current.value = '';
    }
  }

  async function apply() {
    if (!file) return;
    setApplying(true);
    try {
      const result = await send(file, true);
      setPreview(null);
      setFile(null);
      await invalidate(client, ['/candidates', '/my-work', '/documents']);
      const parts = [
        `${result.updates.length} chỉ tiêu được sửa`,
        `${result.creates.length} chỉ tiêu thêm mới`,
        `${result.drops.length} chỉ tiêu bị loại`,
      ];
      onApplied();
      message.success(`Đã cập nhật: ${parts.join(', ')}.`);
    } catch (error) {
      message.error(errorText(error, 'Không cập nhật được bảng'));
    } finally {
      setApplying(false);
    }
  }

  const blocked = Boolean(preview?.errors.length);
  return (
    <Card size="small" className="sheet-actions">
      <Flex wrap gap={8} align="center" justify="space-between">
        <Flex wrap gap={8}>
          <Button icon={<FileExcelOutlined />} disabled={busy || !!downloading} loading={downloading === 'draft'}
            onClick={() => void download()}>Tải phụ lục Excel</Button>
          <Button icon={<UploadOutlined />} disabled={locked} loading={checking} onClick={() => input.current?.click()}
            title="Chọn “Bỏ” ở cột Xử lý trong tệp Excel để loại dòng. Bạn sẽ được xem trước thay đổi.">
            Nhập Excel đã kiểm tra
          </Button>
        </Flex>
        {verification ? <Typography.Text type="secondary">Trình từng đơn vị ở mục Đối chiếu chỉ tiêu theo đơn vị.</Typography.Text>
          : submitted.length ? (
            <Flex wrap gap={8}>
              <Button icon={<FileExcelOutlined />} disabled={busy || !!downloading} loading={downloading === 'submitted'}
                onClick={() => void download(true)}>Tải Excel bảng đã gửi</Button>
              <Button type="primary" icon={<CheckOutlined />} disabled={locked || !!reason}
                onClick={() => confirmReview('approve', submitted)}>Duyệt toàn bảng ({submitted.length} chỉ tiêu)</Button>
            </Flex>
          ) : drafts.length > 0 && (
            <Flex wrap gap={8}>
              {ready.length > 0 && <Button disabled={locked} onClick={() => confirmReview('choose', ready)}>
                Gửi theo dòng ({ready.length})
              </Button>}
              <Button type="primary" icon={<SendOutlined />} disabled={locked || !!reason}
                onClick={() => confirmReview('submit', drafts)}>Hoàn thành và gửi Lãnh đạo UBND</Button>
            </Flex>
          )}
      </Flex>
      {!verification && reason && <div role="status" className="sheet-incomplete">
        {submitted.length ? 'Chưa thể duyệt.' : 'Chưa thể gửi toàn bảng.'} {reason}
      </div>}
      <Modal open={!!review} title={approving ? 'Duyệt toàn bảng chỉ tiêu' : 'Gửi chỉ tiêu kiểm tra'}
        width={review?.action === 'choose' ? 940 : 580} okText={approving ? 'Xác nhận duyệt' : 'Xác nhận gửi'} cancelText="Hủy"
        okButtonProps={{ disabled: locked || !selection.length || !!selectionIssue }}
        onCancel={() => !sending && setReview(null)} onOk={() => void sendReview()} confirmLoading={sending} destroyOnHidden>
        <Flex vertical gap={12}>
          {!approving && (
            <Radio.Group value={recipient} disabled={sending} onChange={event => setRecipient(event.target.value)}>
              <Radio value="LEADER">Lãnh đạo UBND</Radio>
              <Radio value="MANAGER">Thủ trưởng đơn vị</Radio>
            </Radio.Group>
          )}
          <strong>{approving ? `Xác nhận duyệt toàn bộ ${selection.length} chỉ tiêu đã gửi?` :
            `Xác nhận đã rà soát và gửi ${selection.length} chỉ tiêu đến ${recipient === 'LEADER' ? 'Lãnh đạo UBND' : 'Thủ trưởng đơn vị'}?`}</strong>
          {!approving && recipient === 'MANAGER' && <div>Mỗi Thủ trưởng nhận các dòng thuộc đơn vị chủ trì của mình.</div>}
          {review?.action === 'choose' ? (
            <>
              <Typography.Text type="secondary">Chọn từng dòng để gửi riêng. Để trống để gửi tất cả các dòng đã cập nhật.</Typography.Text>
              <Table<SheetRow> rowKey="id" size="small" dataSource={review.rows}
                rowSelection={{ selectedRowKeys: picked, onChange: keys => setPicked(keys), getCheckboxProps: () => ({ disabled: sending }) }}
                scroll={{ x: 860 }} pagination={{ defaultPageSize: 10, hideOnSinglePage: true }}
                columns={[
                  { title: 'STT', width: 60, render: (_, row) => row.ordinal || review.rows.indexOf(row) + 1 },
                  { title: 'Chỉ tiêu', dataIndex: 'name' },
                  { title: 'Kế hoạch', width: 140, render: (_, row) => candidatePlan(row) },
                  { title: 'Đơn vị chủ trì', width: 170, render: (_, row) => row.responsibleDepartment?.name ?? row.responsibleDepartmentName ?? '—' },
                  { title: 'Hạn', width: 110, render: (_, row) => row.deadline ? date(row.deadline) : '—' },
                  { title: 'Trang gốc', dataIndex: 'pageNumber', width: 90 },
                  { title: 'Trạng thái', width: 135, render: () => <Tag color="green">Đã cập nhật</Tag> },
                ]} />
              {selectionIssue && <Alert type="warning" showIcon title={selectionIssue} />}
            </>
          ) : (
            <ol style={{ margin: 0, maxHeight: 260, overflow: 'auto' }}>
              {selection.map(row => <li key={row.id}>{row.name} · {candidatePlan(row)} · {row.responsibleDepartment?.name ?? 'Chưa chọn đơn vị'}</li>)}
            </ol>
          )}
        </Flex>
      </Modal>
      <input
        ref={input}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={event => {
          const chosen = event.target.files?.[0];
          if (chosen) void check(chosen);
        }}
      />
      <Modal
        open={Boolean(preview)}
        title="Xem trước thay đổi từ bảng chỉ tiêu"
        width={720}
        onCancel={() => { if (applying) return; setPreview(null); setFile(null); }}
        okText="Xác nhận cập nhật bảng"
        okButtonProps={{ disabled: blocked || !preview?.totalRows, loading: applying }}
        onOk={() => void apply()}
        destroyOnHidden
      >
        {preview && (
          <Flex vertical gap={12}>
            <Descriptions
              size="small"
              column={2}
              items={[
                { label: 'Số hàng chỉ tiêu', children: preview.totalRows },
                { label: 'Không đổi', children: preview.unchanged },
                { label: 'Sửa', children: preview.updates.length },
                { label: 'Thêm mới', children: preview.creates.length },
                { label: 'Loại', children: preview.drops.length },
                { label: 'Đổi thứ tự', children: preview.reordered },
              ]}
            />
            <IssueList items={preview.errors} type="error" />
            <IssueList items={preview.warnings} type="warning" />
            <NameList
              title="Chỉ tiêu được sửa"
              items={preview.updates.map(item => ({ key: item.id, text: `Hàng ${item.row}: ${item.name} (${item.fields.map(field => FIELD_LABELS[field] ?? field).join(', ')})` }))}
            />
            <NameList title="Chỉ tiêu thêm mới" items={preview.creates.map(item => ({ key: `n${item.row}`, text: `Hàng ${item.row}: ${item.name}` }))} />
            <NameList title="Chỉ tiêu bị loại" items={preview.drops.map(item => ({ key: item.id, text: `Hàng ${item.row}: ${item.name}` }))} />
            {preview.notInFile.length > 0 && (
              <Alert
                type="info"
                showIcon
                title={`${preview.notInFile.length} đề xuất chưa duyệt không có trong file và được giữ nguyên`}
                description={'Muốn loại chỉ tiêu, hãy chọn "Bỏ" ở cột Xử lý thay vì xoá hàng.'}
              />
            )}
            <Typography.Text type="secondary">Các dòng xác nhận sẽ thay thế dữ liệu nháp tương ứng. Chưa gửi cho người duyệt.</Typography.Text>
          </Flex>
        )}
      </Modal>
    </Card>
  );
}
