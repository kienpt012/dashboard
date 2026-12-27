import { useCallback, useEffect, useState } from 'react';
import { Button, Modal, Spin } from 'antd';
import { ScanQrCode, Smartphone } from 'lucide-react';
import type { CardScope, CitizenIdentity } from './card';
import { comparisonCode, deviceKeys, fragment, openCard } from './pairing';
import { pairingProblem, relay, RelayError } from './relay';
import { Reader, Review } from './Reader';
import './identity.css';

type Apply = (person: CitizenIdentity) => void;
interface Display { image: string; code: string }

function ReceivePhone({ onResult, scope }: { onResult: Apply; scope: CardScope }) {
  const [display, setDisplay] = useState<Display>();
  const [failure, setFailure] = useState(pairingProblem);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (failure) return;
    let cancelled = false;
    let ticket: { id: string; token: string } | undefined;
    let timer: number;
    let clock: number;

    function discard() {
      if (ticket) {
        void relay('cancel', ticket).catch(() => undefined);
        ticket = undefined;
      }
    }
    function stop() {
      cancelled = true;
      clearTimeout(timer);
      clearInterval(clock);
      discard();
    }
    function fail(error: unknown) {
      if (cancelled) return;
      stop();
      setDisplay(undefined);
      setFailure(error instanceof RelayError ? error.message : 'Không mở được dữ liệu. Hãy ghép thiết bị lại.');
    }

    async function start() {
      try {
        const [{ default: QRCode }, keys] = await Promise.all([import('qrcode'), deviceKeys()]);
        if (cancelled) return;
        const now = Date.now();
        const { id, upload, receive, ttlMs } = await relay('start', {});
        ticket = { id, token: receive };
        if (cancelled) { discard(); return; }
        const invite = { id, token: upload, key: keys.key, scope };
        const until = now + ttlMs;
        const [code, image] = await Promise.all([
          comparisonCode(invite),
          QRCode.toDataURL(location.origin + '/quet-can-cuoc' + fragment(invite), { width: 480, margin: 4 }),
        ]);
        if (cancelled) return;
        function tick() {
          const seconds = Math.ceil((until - Date.now()) / 1000);
          if (seconds <= 0) fail(new RelayError('Mã đã hết hạn. Vui lòng tạo mã mới.'));
          else setRemaining(seconds);
        }
        async function poll() {
          if (cancelled || !ticket) return;
          try {
            const { card } = await relay('take', ticket);
            if (cancelled) return;
            if (!card) {
              timer = window.setTimeout(poll, 2000);
              return;
            }
            ticket = undefined;
            const person = await openCard(invite, keys.privateKey, card);
            if (!cancelled) { stop(); onResult(person); }
          } catch (error) { fail(error); }
        }
        setDisplay({ code, image });
        clock = window.setInterval(tick, 1000);
        tick();
        timer = window.setTimeout(poll, 2000);
      } catch (error) { fail(error); }
    }
    const startup = window.setTimeout(start, 0);
    return () => { clearTimeout(startup); stop(); };
  }, [onResult, failure, scope]);

  if (failure) return <>
    <p role="alert">{failure}</p>
    {!pairingProblem() && <Button onClick={() => setFailure(null)}>Tạo mã mới</Button>}
  </>;
  if (!display) return <Spin aria-label="Đang tạo mã ghép thiết bị" />;
  return <>
    <p>Dùng camera điện thoại quét mã dưới đây, rồi mở liên kết và đối chiếu mã sáu chữ số trên hai thiết bị.</p>
    <img className="cid-qr" src={display.image} alt="Mã QR kết nối điện thoại" />
    <div className="cid-code">Mã đối chiếu <strong>{display.code}</strong></div>
    <p className="cid-timer">Còn {remaining} giây</p>
    <p>Quét thẻ trên điện thoại và xác nhận gửi. Mã chỉ dùng một lần. Không chia sẻ ảnh màn hình này.</p>
  </>;
}

function ScanSession({ phone, onApply, close, scope }: { phone: boolean; onApply: Apply; close: () => void; scope: CardScope }) {
  const [person, setPerson] = useState<CitizenIdentity>();
  const [local, setLocal] = useState(!phone);
  useEffect(() => {
    const timer = window.setTimeout(close, person ? 120_000 : 240_000);
    window.addEventListener('pagehide', close);
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', close); };
  }, [person, close]);

  return <div className="cid-content">
    {!window.isSecureContext ? <p role="alert">Hãy mở cổng qua HTTPS hoặc localhost để đọc căn cước an toàn.</p> : person ? <>
      <Review person={person} />
      <div className="cid-actions">
        <Button type="primary" onClick={() => { onApply(person); close(); }}>Đồng ý điền thông tin</Button>
        <Button onClick={() => setPerson(undefined)}>Quét lại</Button>
        <Button type="text" onClick={close}>Huỷ và xoá</Button>
      </div>
    </> : local ? <Reader onResult={setPerson} /> : <>
      <ReceivePhone onResult={setPerson} scope={scope} />
      <Button onClick={() => setLocal(true)}>Quét trên thiết bị này</Button>
    </>}
  </div>;
}

export function IdentityScan({ onApply, scope = 'all' }: { onApply: Apply; scope?: CardScope }) {
  const [mode, setMode] = useState<'local' | 'phone'>();
  const close = useCallback(() => setMode(undefined), []);
  return <>
    <div className="cid-actions">
      <Button icon={<ScanQrCode size={18} />} onClick={() => setMode('local')}>Quét QR căn cước</Button>
      <Button icon={<Smartphone size={18} />} onClick={() => setMode('phone')}>Dùng điện thoại</Button>
    </div>
    <Modal open={!!mode} title={mode === 'phone' ? 'Kết nối điện thoại' : 'Quét QR căn cước'}
      footer={null} width={510} onCancel={close} destroyOnHidden>
      {mode && <ScanSession key={scope} onApply={onApply} phone={mode === 'phone'} close={close} scope={scope} />}
    </Modal>
  </>;
}
