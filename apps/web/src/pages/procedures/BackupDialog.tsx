import { Alert, Button, Input, Modal } from 'antd';
import { FolderOpen, LockKeyhole, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BASE, type Procedure } from './types';
import { apiBaseUrl } from '@/lib/api';
import { openBackup, saveBackup, type Restored, type Snapshot } from './forms/backup';
import { downloadFile } from './forms/localFiles';

interface Props {
  snapshot?: Snapshot;
  onOpen?: (candidate: Restored) => void;
  close: () => void;
}

export function BackupDialog({ snapshot, close, onOpen }: Props) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [file, setFile] = useState<File>();
  const [candidate, setCandidate] = useState<Restored>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const task = useRef<AbortController | undefined>(undefined);
  const onClose = useRef(close);
  onClose.current = close;
  useEffect(() => {
    const cancel = () => { task.current?.abort(); onClose.current(); };
    const timer = window.setTimeout(cancel, 180000);
    window.addEventListener('pagehide', cancel);
    return () => {
      task.current?.abort();
      clearTimeout(timer);
      window.removeEventListener('pagehide', cancel);
    };
  }, []);
  const submit = async () => {
    if (busy) return;
    if (candidate) { onOpen?.(candidate); return; }
    setError('');
    if (!snapshot && !file) return setError('Chọn tệp .hoso đã lưu trước đó.');
    if (snapshot && (Array.from(password.trim().normalize('NFC')).length < 12 || password !== repeat)) {
      return setError(password !== repeat ? 'Hai lần nhập mật khẩu chưa khớp.' : 'Dùng mật khẩu dài ít nhất 12 ký tự.');
    }
    setBusy(true);
    const controller = new AbortController();
    task.current = controller;
    try {
      if (snapshot) {
        const saved = await saveBackup(snapshot, password);
        if (controller.signal.aborted) return;
        downloadFile(saved);
        close();
      } else if (file) {
        const opened = await openBackup(file, password, async code => {
          const response = await fetch(apiBaseUrl + BASE + '/' + encodeURIComponent(code), {
            credentials: 'omit', signal: controller.signal, referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
          });
          if (!response.ok) throw new Error('Chưa đối chiếu được thủ tục hiện tại. Kiểm tra kết nối và mở lại tệp.');
          return await response.json() as Procedure;
        });
        if (controller.signal.aborted) return;
        setPassword(''); setCandidate(opened); setFile(undefined);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Không đọc được tệp.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const input = useRef<HTMLInputElement>(null);
  return <Modal open title={<div className="ds-resume-title">{snapshot ? <LockKeyhole size={19}/> : <FolderOpen size={19}/>}
    {snapshot ? 'Lưu hồ sơ có mật khẩu' : 'Mở hồ sơ đã lưu'}</div>}
    mask={{ closable: false }} onCancel={() => { task.current?.abort(); close(); }}
    okText={snapshot ? 'Tải tệp có mật khẩu' : candidate ? 'Tiếp tục hồ sơ' : 'Mở và kiểm tra'} cancelText="Hủy"
    onOk={() => void submit()} confirmLoading={busy}>
    <div className="ds-resume">
      {candidate ? <>
        <strong>{candidate.item.name}</strong>
        {candidate.selection && <span>{candidate.selection}</span>}
        <span>Mã {candidate.item.code} · Lưu lúc {new Date(candidate.savedAt).toLocaleString('vi-VN')}</span>
        <span>{Object.keys(candidate.dossier).length} mục đã lưu · {Object.values(candidate.dossier).reduce((n, entry) => n + entry.files.length, 0)} tệp đính kèm</span>
        {candidate.closed && <Alert type="warning" showIcon title={candidate.closed.length + ' tờ khai chưa mở được vì mẫu đang ngừng dùng'}
          description={<>{candidate.closed.map(({ label, reason }) => <p key={label}>{label} {reason}</p>)}
            <p>Nội dung đã điền vẫn nằm trong tệp .hoso này. Giữ tệp để mở lại khi mẫu được dùng tiếp.</p></>}/>}
        <Alert type="info" showIcon title="Đã đối chiếu danh sách giấy tờ với thủ tục hiện tại."
          description="Thông tin tờ khai được mở lại dưới dạng nháp. Kiểm tra và xác nhận lại các tệp, bản giấy hoặc mục bỏ qua trước khi hoàn thành."/>
      </> : <>
        {snapshot ? <>
          <p>Lưu tờ khai đang điền, tệp đính kèm và ghi chú thành một tệp .hoso trên thiết bị. Dùng mục <b>Mở hồ sơ đã lưu</b> trên trang tra cứu để làm tiếp.</p>
          <Alert type="warning" showIcon title="Hãy nhớ mật khẩu riêng của tệp." description="Không thể lấy lại mật khẩu. Tránh dùng số căn cước, ngày sinh hoặc mật khẩu đăng nhập."/>
        </> : <>
          <p>Chọn tệp .hoso của bạn. Trang sẽ giải mã trên thiết bị và tra cứu thủ tục theo mã để kiểm tra phiên bản hồ sơ.</p>
          <Button icon={<Upload size={16}/>} disabled={busy} onClick={() => input.current?.click()}>Chọn tệp .hoso</Button>
          <input type="file" accept=".hoso" ref={input} hidden onChange={e => {
            setFile(e.target.files?.[0]); setError(''); setPassword(''); e.target.value = '';
          }}/>
          {file && <span>{file.name}</span>}
        </>}
        <label>Mật khẩu của tệp
          <Input.Password value={password} disabled={busy} autoComplete="new-password" maxLength={250}
            placeholder={snapshot ? 'Từ 12 ký tự' : 'Nhập mật khẩu đã đặt'} onChange={event => setPassword(event.target.value)}
            onPressEnter={() => { if (!snapshot) void submit(); }}/>
        </label>
        {snapshot && <label>Nhập lại mật khẩu
          <Input.Password value={repeat} disabled={busy} autoComplete="new-password" maxLength={250}
            onChange={event => setRepeat(event.target.value)} onPressEnter={() => void submit()}/>
        </label>}
        <small>Tệp và mật khẩu không gửi đến máy chủ. Cửa sổ này tự đóng sau 3 phút.</small>
      </>}
      {error && <Alert type="error" showIcon title={error}/>}
    </div>
  </Modal>;
}
