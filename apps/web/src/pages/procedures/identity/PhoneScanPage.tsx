import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Button, Checkbox, Radio, Spin } from 'antd';
import { ShieldCheck } from 'lucide-react';
import { forForm, type CitizenIdentity } from './card';
import { comparisonCode, parseInvitation, sealCard } from './pairing';
import { pairingProblem, relay, RelayError } from './relay';
import { Reader, Review } from './Reader';
import './identity.css';

export function PhoneScanPage() {
  // A scanner can reopen the same tab at a new fragment without reloading the page.
  // Start with a clean form, consent and timers for the next invitation.
  const [session, setSession] = useState(0);
  useEffect(() => {
    const restart = () => { if (location.hash) setSession(n => n + 1); };
    window.addEventListener('hashchange', restart);
    return () => window.removeEventListener('hashchange', restart);
  }, []);
  return <PhoneSession key={session} />;
}

function PhoneSession() {
  const [invitation, setInvitation] = useState(() => parseInvitation(location.hash));
  const [person, setPerson] = useState<CitizenIdentity>();
  const [code, setCode] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [includeReference, setIncludeReference] = useState<boolean>();
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(() => invitation
    ? pairingProblem() : 'Không có mã ghép hợp lệ. Hãy quét lại mã QR trên màn hình đang điền hồ sơ.');

  const finish = useCallback((message: string) => {
    setPerson(undefined);
    setInvitation(null);
    setResult(message);
  }, []);

  useLayoutEffect(() => {
    if (location.hash) history.replaceState(history.state, '', location.pathname);
  }, []);

  useEffect(() => {
    if (!invitation || result) return;
    let disposed = false;
    let timer: number;
    const close = () => finish('Đã đóng phiên và xoá thông tin trên trang này.');
    const { id, token } = invitation;
    const started = Date.now();
    const startup = window.setTimeout(async () => {
      try {
        const [{ ttlMs }, code] = await Promise.all([relay('check', { id, token }), comparisonCode(invitation)]);
        if (disposed) return;
        setCode(code);
        timer = window.setTimeout(() => finish('Đã hết thời gian quét. Hãy tạo mã ghép mới trên thiết bị nhận.'),
          Math.max(0, started + ttlMs - Date.now()));
      } catch (error) {
        if (!disposed) finish(error instanceof RelayError ? error.message : 'Không đọc được mã ghép thiết bị.');
      }
    }, 0);
    window.addEventListener('pagehide', close);
    return () => {
      disposed = true;
      clearTimeout(startup);
      clearTimeout(timer);
      window.removeEventListener('pagehide', close);
    };
  }, [invitation, finish, result]);

  async function send() {
    if (!invitation || !person || includeReference === undefined || !confirmed || sending) return;
    setSending(true);
    try {
      const { id, token } = invitation;
      const sealed = await sealCard(invitation, person, includeReference);
      await relay('send', { id, token, ...sealed });
      finish('Đã gửi gói thông tin mã hoá. Hãy kiểm tra và xác nhận trên thiết bị đang điền hồ sơ.');
    } catch (error) {
      finish(error instanceof RelayError ? error.message : 'Không thể gửi. Hãy tạo mã ghép mới trên thiết bị nhận.');
    }
  }

  const minimal = person && invitation && forForm(person, invitation.scope);
  const fields = (card: CitizenIdentity) => [
    'họ tên', 'số căn cước', card.dateOfBirth && 'ngày sinh', card.gender && 'giới tính',
    card.address && 'nơi cư trú', card.issueDate && 'ngày cấp', card.oldIdNumber && 'số giấy tờ cũ',
  ].filter(Boolean).join(', ');
  return <main className="cid-phone">
    <h1><ShieldCheck size={24} /> Quét căn cước</h1>
    <div className="cid-content">
      {result ? <p role="status">{result}</p> : !code ? <Spin aria-label="Đang kiểm tra mã ghép" /> : <>
        <div className="cid-code">Mã đối chiếu <strong>{code}</strong></div>
        {!person ? <>
          <p>Chỉ tiếp tục khi mã này trùng với mã trên thiết bị bạn đang dùng để điền hồ sơ. Không quét thẻ theo yêu cầu của người lạ.</p>
          <Reader onResult={setPerson} />
        </> : <>
          <Review person={person} />
          <strong>Chọn thông tin gửi đến máy nhận</strong>
          <Radio.Group className="cid-share" value={includeReference} disabled={sending}
            onChange={event => { setIncludeReference(event.target.value); setConfirmed(false); }}>
            <Radio value={true}><strong>Gửi để đối chiếu</strong><br />{fields(person)}</Radio>
            <Radio value={false}><strong>Chỉ gửi để điền mẫu</strong><br />{minimal && fields(minimal)}</Radio>
          </Radio.Group>
          <Checkbox checked={confirmed} disabled={sending || includeReference === undefined} onChange={event => setConfirmed(event.target.checked)}>
            Tôi đã đối chiếu mã {code} và đồng ý gửi thông tin đã chọn tới thiết bị đang điền hồ sơ.
          </Checkbox>
          <p>Dữ liệu được mã hoá trước khi gửi. Máy chủ chỉ giữ gói mã hoá đến khi nhận hoặc hết phiên, tối đa 3 phút.</p>
          <div className="cid-actions">
            <Button type="primary" disabled={!confirmed} loading={sending} onClick={send}>Gửi thông tin</Button>
            <Button disabled={sending} onClick={() => { setConfirmed(false); setIncludeReference(undefined); setPerson(undefined); }}>Quét lại</Button>
          </div>
        </>}
        <Button type="text" disabled={sending} onClick={() => finish('Đã huỷ quét và xoá dữ liệu trên trang này.')}>Huỷ và xoá</Button>
      </>}
    </div>
  </main>;
}
