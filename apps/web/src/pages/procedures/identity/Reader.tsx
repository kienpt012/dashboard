import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { Camera, Eye, EyeOff, ImagePlus, ScanBarcode } from 'lucide-react';
import { readLocalCard, type CitizenIdentity } from './card';

type ReadCard = (person: CitizenIdentity) => void;
const wrongQr = 'Mã QR không đúng định dạng căn cước được hỗ trợ. Hãy thử lại hoặc điền tay.';

async function decode(image: ImageBitmap | HTMLVideoElement, maxSide: number) {
  const { default: jsQR } = await import('jsqr');
  const width = image instanceof HTMLVideoElement ? image.videoWidth : image.width;
  const height = image instanceof HTMLVideoElement ? image.videoHeight : image.height;
  if (!width || !height) return null;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error();
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function CameraReader({ onResult, onClose }: { onResult: ReadCard; onClose: (message?: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [notice, setNotice] = useState('Cho phép sử dụng camera khi trình duyệt hỏi.');

  useEffect(() => {
    const player = video.current!;
    let stream: MediaStream | undefined;
    let stopped = false;
    let nextFrame: number;
    const stop = () => {
      stopped = true;
      clearTimeout(nextFrame);
      stream?.getTracks().forEach(track => track.stop());
      player.srcObject = null;
    };
    const pause = () => {
      if (document.hidden) { stop(); onClose('Camera đã tắt khi bạn chuyển ứng dụng.'); }
    };
    async function read() {
      if (stopped) return;
      try {
        if (player.readyState >= 2) {
          const qr = await decode(player, 960);
          if (stopped) return;
          if (qr) {
            const person = readLocalCard(qr.data);
            if (person) { stop(); onResult(person); return; }
            setNotice(wrongQr);
          }
        }
        nextFrame = window.setTimeout(read, 180);
      } catch {
        if (!stopped) onClose('Không đọc được hình từ camera. Hãy chọn ảnh có mã QR.');
      }
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        });
        if (stopped) { stop(); return; }
        player.srcObject = stream;
        await player.play();
        if (stopped) return;
        setNotice('Đưa mã QR vào giữa khung hình. Giữ thẻ thẳng, tránh ánh sáng phản chiếu.');
        void read();
      } catch (error) {
        if (!stopped) onClose(error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Quyền camera đang bị chặn. Hãy cấp quyền trong trình duyệt hoặc chọn ảnh có mã QR.'
          : 'Không mở được camera. Hãy đóng ứng dụng đang dùng camera hoặc chọn ảnh có mã QR.');
      }
    }
    const startTimer = window.setTimeout(start, 0);
    const deadline = window.setTimeout(() => { stop(); onClose('Đã tắt camera sau hai phút. Bạn có thể quét lại.'); }, 120_000);
    document.addEventListener('visibilitychange', pause);
    return () => {
      stop();
      clearTimeout(startTimer);
      clearTimeout(deadline);
      document.removeEventListener('visibilitychange', pause);
    };
  }, [onResult, onClose]);

  return <>
    <video ref={video} className="cid-camera" muted playsInline aria-label="Camera quét căn cước" />
    <p role="status">{notice}</p>
    <Button onClick={() => onClose()}>Tắt camera</Button>
  </>;
}

export function Reader({ onResult }: { onResult: ReadCard }) {
  const [mode, setMode] = useState<'idle' | 'camera' | 'usb'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const usb = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const select = useCallback((person: CitizenIdentity) => {
    if (active.current) onResult(person);
  }, [onResult]);
  const closeCamera = useCallback((message?: string) => {
    setMode('idle');
    setError(message ?? '');
  }, []);
  function scanUsb() {
    const input = usb.current!;
    const person = readLocalCard(input.value);
    input.value = '';
    if (person) select(person);
    else setError(wrongQr);
  }
  async function readFile(image: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type) || image.size > 12 * 1024 * 1024) {
      setError('Chọn ảnh JPEG, PNG hoặc WebP tối đa 12 MB.');
      return;
    }
    setBusy(true);
    setError('');
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(image);
      const qr = await decode(bitmap, 1920);
      const person = qr && readLocalCard(qr.data);
      if (person) select(person);
      else setError(qr ? wrongQr : 'Không thấy mã QR. Hãy chụp gần hơn, giữ trọn bốn góc của mã.');
    } catch {
      setError('Không đọc được ảnh. Hãy chọn ảnh khác hoặc mở camera.');
    } finally {
      bitmap?.close();
      setBusy(false);
    }
  }

  if (mode === 'camera') return <CameraReader onResult={select} onClose={closeCamera} />;
  return <>
    <p>Dùng mã QR ở mặt trước CCCD hoặc mặt sau thẻ căn cước. Ảnh chỉ được đọc trên thiết bị này.</p>
    <div className="cid-actions">
      <Button type="primary" icon={<Camera size={18} />} disabled={busy} onClick={() => {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
          setError('Cần HTTPS hoặc localhost và trình duyệt hỗ trợ camera. Bạn có thể chọn ảnh mã QR.');
          return;
        }
        setMode('camera');
        setError('');
      }}>Mở camera</Button>
      <Button icon={<ImagePlus size={18} />} loading={busy} onClick={() => file.current?.click()}>Chọn ảnh QR</Button>
      <input ref={file} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
        const image = event.target.files?.[0];
        event.target.value = '';
        if (image) void readFile(image);
      }} />
      <Button icon={<ScanBarcode size={18} />} disabled={busy} onClick={() => { setMode('usb'); setError(''); usb.current?.focus(); }}>Máy quét USB</Button>
    </div>
    {mode === 'usb' && !busy && <>
      <label htmlFor="cid-usb">Đặt con trỏ vào ô dưới, quét mã rồi nhấn Enter.</label>
      <div className="cid-usb-row">
        <input ref={usb} id="cid-usb" type="text" autoFocus autoComplete="off" spellCheck={false}
          autoCorrect="off" autoCapitalize="off" maxLength={2048} placeholder="Chờ máy quét…"
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); scanUsb(); } }} />
        <Button onClick={scanUsb}>Đọc mã</Button>
      </div>
    </>}
    {error && <p className="cid-error" role="alert">{error}</p>}
  </>;
}

const localDate = (iso: string) => iso.split('-').reverse().join('/');

export function Review({ person }: { person: CitizenIdentity }) {
  const [visible, setVisible] = useState(false);
  const masked = (value: string) => visible ? value : '•••• ' + value.slice(-4);
  return <>
    <strong>Đối chiếu thông tin với thẻ</strong>
    <dl className="cid-data">
      <dt>Họ và tên</dt><dd>{person.fullName}</dd>
      <dt>Số căn cước</dt><dd>{masked(person.idNumber)}</dd>
      {person.oldIdNumber && <><dt>{person.oldIdNumber.length === 9 ? 'Số CMND cũ' : 'Số cũ trên QR'}</dt><dd>{masked(person.oldIdNumber)}</dd></>}
      {person.dateOfBirth && <><dt>Ngày sinh</dt><dd>{localDate(person.dateOfBirth)}</dd></>}
      {person.gender && <><dt>Giới tính</dt><dd>{person.gender}</dd></>}
      <dt>Nơi cư trú</dt><dd>{person.address || 'Chưa có dữ liệu trong mã hoặc gói nhận'}</dd>
      {person.issueDate && <><dt>Ngày cấp</dt><dd>{localDate(person.issueDate)}</dd></>}
    </dl>
    {!!person.additional?.length && <details>
      <summary>Thông tin bổ sung trong QR ({person.additional.length})</summary>
      <p>Chỉ đối chiếu trên thiết bị đọc. Các mục chưa rõ tên trường sẽ không được tự điền hoặc gửi đi.</p>
      {person.additional.map((entry, i) => <div key={i}>{i + 1}. {visible ? entry : '••••'}</div>)}
    </details>}
    <Button size="small" type="link" icon={visible ? <EyeOff size={16} /> : <Eye size={16} />}
      onClick={() => setVisible(!visible)}>{visible ? 'Ẩn số giấy tờ' : 'Xem đầy đủ số giấy tờ'}</Button>
    <p>Dữ liệu đọc từ mã QR chưa được xác thực.{person.address && ' Kiểm tra lại địa chỉ nếu bạn đã chuyển nơi ở.'}</p>
  </>;
}
