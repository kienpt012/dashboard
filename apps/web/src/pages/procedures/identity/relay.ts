import { apiBaseUrl } from '@/lib/api';
import type { SealedCard } from './pairing';

interface Ticket { id: string; token: string }
interface Methods {
  start: { request: object; response: { id: string; upload: string; receive: string; ttlMs: number } };
  check: { request: Ticket; response: { ttlMs: number } };
  send: { request: Ticket & SealedCard; response: { sent: true } };
  take: { request: Ticket; response: { card: SealedCard | null } };
  cancel: { request: Ticket; response: { cancelled: true } };
}

export class RelayError extends Error {}

export async function relay<T extends keyof Methods>(operation: T, body: Methods[T]['request']): Promise<Methods[T]['response']> {
  // Không đi qua bộ đệm truy vấn hoặc tự gắn phiên đăng nhập của cán bộ.
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(apiBaseUrl + '/public/identity-relay/' + operation, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', keepalive: operation === 'cancel',
    });
    if (response.status === 410) throw new RelayError('Phiên đã kết thúc. Hãy tạo mã QR mới trên thiết bị nhận.');
    if (response.status === 429) throw new RelayError('Quá nhiều lượt quét. Hãy thử lại sau một phút.');
    if (!response.ok) throw new Error();
    return await response.json();
  } catch (error) {
    if (error instanceof RelayError) throw error;
    throw new RelayError('Không kết nối được với máy chủ. Hãy kiểm tra mạng và thử lại.');
  } finally {
    clearTimeout(timeout);
  }
}

export function pairingProblem() {
  const api = new URL(apiBaseUrl, location.href);
  const local = /^(?:localhost|127\..*|0\.0\.0\.0|\[::1\])$/;
  if (location.protocol !== 'https:' || !window.isSecureContext || !crypto.subtle
    || local.test(location.hostname) || api.protocol !== 'https:' || local.test(api.hostname)) {
    return 'Để ghép điện thoại, hãy mở cổng bằng địa chỉ HTTPS mà cả hai thiết bị truy cập được. Địa chỉ localhost chỉ dùng được trên máy này.';
  }
  return null;
}
