import { Alert, Button, Form, Input, Modal, Select } from 'antd';
import { MessageSquareWarning } from 'lucide-react';
import { useState } from 'react';
import { errorText, http } from '@/lib/api';
import { BASE } from './types';

const FIELDS = { PLACE: 'Nơi nộp', PAPERS: 'Giấy tờ cần nộp', TIME: 'Thời hạn', FEE: 'Lệ phí', FORM: 'Tờ khai', STEPS: 'Các bước thực hiện', OTHER: 'Mục khác' };
const REASONS = { WRONG: 'Sai so với thực tế', OUTDATED: 'Đã cũ', MISSING: 'Còn thiếu', UNCLEAR: 'Khó hiểu' };
const list = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

type Values = { field: string; reason: string; note?: string };

/** Người dân báo nội dung chưa đúng của một thủ tục. Không hỏi thông tin liên hệ. */
export function ReportError({ code }: { code: string }) {
  const [form] = Form.useForm<Values>();
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const close = () => { setOpen(false); setError(''); };
  const send = async (values: Values) => {
    setSending(true); setError('');
    try {
      const { message } = await http.post<{ message: string }>(BASE + '/reports', { code, ...values });
      setSent(message); close();
    } catch (reason) { setError(errorText(reason)); }
    setSending(false);
  };
  return <footer style={{ marginTop: 20 }}>
    {sent ? <Alert type="success" showIcon title={sent}/> :
      <Button icon={<MessageSquareWarning size={16}/>} onClick={() => setOpen(true)}>Báo nội dung chưa đúng</Button>}
    <Modal open={open} title="Báo nội dung chưa đúng" okText="Gửi" cancelText="Đóng" confirmLoading={sending} onCancel={close} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={send}>
        <Form.Item name="field" label="Mục chưa đúng" rules={[{ required: true, message: 'Chọn mục chưa đúng' }]}>
          <Select placeholder="Chọn mục" options={list(FIELDS)}/></Form.Item>
        <Form.Item name="reason" label="Vấn đề" rules={[{ required: true, message: 'Chọn vấn đề' }]}>
          <Select placeholder="Chọn vấn đề" options={list(REASONS)}/></Form.Item>
        <Form.Item name="note" label="Ghi chú (không bắt buộc)" extra="Không ghi họ tên, số giấy tờ, số điện thoại.">
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={500}/></Form.Item>
        {error && <Alert type="error" showIcon role="alert" title={error}/>}
      </Form>
    </Modal>
  </footer>;
}
