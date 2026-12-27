import { Button } from 'antd';
import { UserRoundCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Answer, date, where, type Procedure } from './types';
import './desk.css';

const KEY = 'ioc_tai_quay';
/** Thời gian không thao tác trước khi xóa hồ sơ: máy dùng chung tại quầy và máy riêng của người dân. */
const IDLE = { desk: 3 * 60_000, own: 30 * 60_000 };

/** Chế độ tại quầy bật bằng /thu-tuc?quay=1, giữ trong thẻ trình duyệt đang mở cho tới khi thoát. */
export function readDesk() {
  const asked = new URLSearchParams(location.search).get('quay');
  try {
    if (asked === '1') sessionStorage.setItem(KEY, '1');
    if (asked === '0') sessionStorage.removeItem(KEY);
    return sessionStorage.getItem(KEY) === '1';
  } catch { return asked === '1'; }
}

export const idleLimit = () => readDesk() ? IDLE.desk : IDLE.own;

let over = false;
export const sessionOver = () => over;
/** Tải lại trang để bỏ mọi dữ liệu đang giữ trong bộ nhớ, xóa cả phần các trang khác giữ trong thẻ trình duyệt, không hỏi lại. */
function endSession(target = '/thu-tuc') {
  over = true;
  try {
    sessionStorage.clear();
    sessionStorage.setItem(KEY, '1');
  } catch { /* Trình duyệt chặn bộ nhớ thì không có gì được giữ lại. */ }
  location.replace(target);
}

export function DeskBar() {
  useEffect(() => {
    let last = Date.now(), used = false;
    const renew = () => { last = Date.now(); used = true; };
    const timer = window.setInterval(() => { if (used && Date.now() - last >= IDLE.desk) endSession(); }, 1000);
    const events = ['keydown', 'pointerdown', 'input', 'wheel', 'touchmove'];
    events.forEach(event => window.addEventListener(event, renew, true));
    return () => { clearInterval(timer); events.forEach(event => window.removeEventListener(event, renew, true)); };
  }, []);
  return <div className="dk-bar" role="region" aria-label="Chế độ tại quầy">
    <b>Chế độ tại quầy</b>
    <span>Tự xóa sau {IDLE.desk / 60_000} phút không thao tác.</span>
    <Button type="text" icon={<X size={16}/>} onClick={() => endSession('/thu-tuc?quay=0')}>Thoát</Button>
    <Button type="primary" size="large" icon={<UserRoundCheck size={18}/>} onClick={() => endSession()}>Xong, người tiếp theo</Button>
  </div>;
}

const line = (answer?: Answer) => answer?.rows.map(row => row.value + (row.label ? ' (' + row.label + ')' : '')).join('; ');
const sentences = (...parts: (string | false | undefined)[]) => parts.filter(p => typeof p === 'string' && p).map(p => String(p).replace(/\.$/, '')).join('. ');
export type Paper = { text: string; sometimes: boolean };

function PaperList({ title, papers }: { title: string; papers: Paper[] }) {
  return papers.length ? <><h3>{title}</h3><ul>{papers.map((paper, i) => <li key={i}>{paper.text}</li>)}</ul></> : null;
}

/** Phiếu một trang để người dân mang về: nơi nộp, giấy tờ, mã QR về trang thủ tục. Không có dữ liệu cá nhân. */
export function GuideSheet({ item, selection, papers, close }: { item: Procedure; selection?: string; papers?: Paper[]; close: () => void }) {
  const [qr, setQr] = useState<string>();
  const link = location.origin + '/thu-tuc?ho-so=' + encodeURIComponent(item.code);
  useEffect(() => {
    let current = true;
    void import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(link, { width: 260, margin: 1 })).catch(() => '')
      .then(url => { if (current) setQr(url); });
    return () => { current = false; };
  }, [link]);
  useEffect(() => {
    if (qr === undefined) return;
    window.addEventListener('afterprint', close);
    const timer = window.setTimeout(() => window.print(), 50);
    return () => { clearTimeout(timer); window.removeEventListener('afterprint', close); };
  }, [qr]); // eslint-disable-line react-hooks/exhaustive-deps
  const { summary, placeNote, updating = [] } = item;
  const { due, time, fee } = summary ?? {};
  const facts: [string, string | undefined][] = [
    ['Nộp ở đâu', sentences(where(item), placeNote)],
    ['Khi nào làm', sentences(line(due), due?.note)],
    ['Thời hạn trả kết quả', sentences(line(time) || 'Hỏi khi nộp hồ sơ', time?.rows.some(r => /\d+ ngày/.test(r.value)) && 'Tính từ khi nhận đủ hồ sơ', time?.note)],
    ['Lệ phí', sentences(line(fee) || 'Hỏi khi nộp hồ sơ', fee?.note)],
  ];
  return createPortal(<div className="dk-print">
    <header>
      <div>
        <h1>Phiếu hướng dẫn thủ tục</h1>
        <h2>{item.short ?? item.name}</h2>
        <p>{item.short && item.name.replace(/[.\s]+$/, '') + '. '}Mã thủ tục {item.code}.</p>
        {selection && <p>{selection}</p>}
      </div>
      {qr && <figure><img src={qr} alt=""/><figcaption>Quét để xem lại và điền tờ khai</figcaption></figure>}
    </header>
    {!!updating.length && <p><b>Một phần nội dung đang được cập nhật.</b> Hãy hỏi nơi tiếp nhận trước khi đi nộp.</p>}
    <dl>{facts.map(([title, value]) => value && <div key={title}><dt>{title}</dt><dd>{value}</dd></div>)}</dl>
    {papers ? <>
      <PaperList title="Giấy tờ cần chuẩn bị" papers={papers.filter(p => !p.sometimes)}/>
      <PaperList title="Chỉ cần trong một số trường hợp" papers={papers.filter(p => p.sometimes)}/>
    </> : <><h3>Giấy tờ cần chuẩn bị</h3><p>Tùy trường hợp. Quét mã ở đầu phiếu và chọn đúng trường hợp để xem danh sách.</p></>}
    <p className="dk-foot">{link}<br/>In ngày {new Date().toLocaleDateString('vi-VN')}{item.detail && ', nội dung cập nhật ngày ' + date(item.detail.fetchedAt)}.</p>
  </div>, document.body);
}
