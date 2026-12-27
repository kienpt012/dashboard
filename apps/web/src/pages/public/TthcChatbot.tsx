import { MessageOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons';
import { Button, Drawer, Flex, Input, Spin, Typography } from 'antd';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Link } from 'react-router-dom';
import { Markdown } from '@/components/Markdown';
import { formatAnswer } from './tthcAnswer';
import { ApiError, http } from '@/lib/api';
import './tthc-chatbot.css';

const ENDPOINT = '/public/tthc-chat';
const STORAGE_KEY = 'ioc.tthc-chat.v1';
const EXAMPLES = [
  'Đăng ký khai sinh cho con cần giấy tờ gì?',
  'Đăng ký kết hôn mất bao lâu?',
  'Chứng thực bản sao cần mang theo những gì?',
  'Tôi đăng ký thường trú ở đâu?',
  'Người thuê nhà đăng ký tạm trú thế nào?',
  'Xin cấp giấy phép xây dựng nhà ở cần hồ sơ gì?',
];

// state: trạng thái hội thoại của dịch vụ AI, giao diện chỉ giữ và gửi lại nguyên vẹn.
type Reply = { answer: string; suggestions?: string[]; state?: object | null; procedureCodes?: string[] };
type Turn = Reply & { question: string };

function loadTurns(): Turn[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) {
      return saved.filter(turn =>
        typeof turn?.question === 'string' && typeof turn.answer === 'string' &&
        (turn.suggestions == null || (Array.isArray(turn.suggestions) &&
          turn.suggestions.every((item: unknown) => typeof item === 'string')))
      ).slice(-10);
    }
  } catch {
    // Vẫn trò chuyện được khi trình duyệt chặn lưu trữ.
  }
  return [];
}

export function TthcChatbot() {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);
  const [turns, setTurns] = useState(loadTurns);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const input = useRef<ComponentRef<typeof Input.TextArea>>(null);
  const thread = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    http.get<{ ready: boolean }>(ENDPOINT + '/health', controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setReady(result.ready === true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setReady(false);
      });
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    try {
      if (turns.length) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(turns));
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Giữ lịch sử trong bộ nhớ nếu không thể ghi vào trình duyệt.
    }
  }, [turns]);

  useEffect(() => {
    if (open && ready) input.current?.focus();
  }, [open, ready]);

  useEffect(() => {
    if (!open || !thread.current) return;
    const box = thread.current;
    const answer = box.querySelector<HTMLElement>('article:last-of-type .tthc-answer');
    if (pending || error) box.scrollTop = box.scrollHeight;
    else box.scrollTop = answer?.offsetTop ?? 0;
  }, [open, ready, turns, pending, error]);

  function reset() {
    requestId.current++;
    setPending('');
    setDraft('');
    setTurns([]);
    setError('');
    input.current?.focus();
  }

  async function send(value: string) {
    const question = value.trim();
    if (!question || pending || !ready) return;
    const id = ++requestId.current;
    setPending(question);
    setDraft('');
    setError('');
    const history = turns.flatMap(turn => [
      { role: 'user', content: turn.question },
      { role: 'assistant', content: turn.answer.slice(0, 4000), state: turn.state },
    ]);
    try {
      const { answer, suggestions, state, procedureCodes } = await http.post<Reply>(ENDPOINT, { message: question, history });
      if (id !== requestId.current) return;
      if (!answer?.trim()) throw new Error();
      setTurns([...turns, { question, answer, suggestions, state, procedureCodes }].slice(-10));
    } catch (reason) {
      if (id !== requestId.current) return;
      setError(reason instanceof ApiError ? reason.message : 'Chưa tra cứu được thủ tục. Vui lòng thử lại.');
      setDraft(question);
    } finally {
      if (id === requestId.current) setPending('');
    }
  }

  const suggestions = turns.length ? turns[turns.length - 1].suggestions : EXAMPLES;

  return (
    <>
      <Button
        type="primary" shape="round" size="large" icon={<MessageOutlined />}
        className="tthc-launch" aria-label="Hỏi đáp thủ tục" aria-haspopup="dialog"
        onClick={() => { setReady(null); setOpen(true); }}
      >
        Hỏi đáp thủ tục
      </Button>
      <Drawer
        title="Hỏi đáp thủ tục" open={open} placement="right" size="var(--tthc-width)"
        rootClassName="tthc-drawer" onClose={() => setOpen(false)}
        afterOpenChange={visible => { if (visible) input.current?.focus(); }}
        extra={
          <Button type="text" size="small" icon={<PlusOutlined />} aria-label="Cuộc hỏi mới" onClick={reset}>
            Cuộc hỏi mới
          </Button>
        }
      >
        {ready === null ? (
          <Flex gap={8} role="status"><Spin size="small" />Đang kết nối…</Flex>
        ) : !ready ? (
          <div role="status">
            Hỏi đáp tạm thời chưa sẵn sàng.{' '}
            <Link reloadDocument to="/thu-tuc">Tra cứu thủ tục</Link> hoặc{' '}
            <Link to="/phan-anh" onClick={() => setOpen(false)}>gửi phản ánh</Link>.
          </div>
        ) : (
          <>
            <div className="tthc-thread" ref={thread} role="log" aria-label="Lịch sử hỏi đáp">
              {!turns.length && !pending && <p>Bạn cần hướng dẫn thủ tục nào? Chọn một câu hỏi hoặc nhập nội dung bên dưới.</p>}
              {turns.map((turn, index) => (
                <article key={index}>
                  <div className="tthc-question">{turn.question}</div>
                  <Markdown className="tthc-answer" text={formatAnswer(turn.answer)} />
                  {Array.isArray(turn.procedureCodes) && turn.procedureCodes.map(code =>
                    typeof code === 'string' && /^\d\.\d{6,9}(?:-Xoa)?$/.test(code) && (
                      <div key={code}>
                        <Link reloadDocument to={'/thu-tuc?ho-so=' + code}>Xem hồ sơ thủ tục {code}</Link>
                      </div>
                    )
                  )}
                </article>
              ))}
              {pending ? (
                <>
                  <div className="tthc-question">{pending}</div>
                  <Flex gap={8} role="status"><Spin size="small" />Đang tra cứu… Có thể mất 1–2 phút.</Flex>
                </>
              ) : (
                <Flex vertical gap={8}>
                  {suggestions?.map((item, index) => (
                    <Button key={index} className="tthc-suggestion" aria-label={item} onClick={() => void send(item)}>
                      {item}
                    </Button>
                  ))}
                </Flex>
              )}
              {error && <Typography.Text type="danger" role="alert">{error}</Typography.Text>}
            </div>
            <Flex gap={8} align="flex-end">
              <Input.TextArea
                ref={input} value={draft} readOnly={!!pending} maxLength={2000}
                autoSize={{ minRows: 1, maxRows: 4 }} aria-label="Câu hỏi về thủ tục"
                placeholder="Nhập câu hỏi…" onChange={event => setDraft(event.target.value)}
                onPressEnter={event => {
                  if (!event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void send(draft);
                  }
                }}
              />
              <Button type="primary" icon={<SendOutlined />} loading={!!pending} disabled={!draft.trim()}
                onClick={() => void send(draft)} aria-label="Gửi câu hỏi" />
            </Flex>
            <Typography.Text type="secondary" className="tthc-note">
              Thông tin mang tính tham khảo; vui lòng đối chiếu tại Bộ phận một cửa.
            </Typography.Text>
          </>
        )}
      </Drawer>
    </>
  );
}
