import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { isPublicAddress } from '../workspace-fetch';
import { ConnectorError } from './errors';

// Lớp gọi HTTP của nguồn kết nối. Máy chủ có tên trong CONNECTOR_ALLOWED_HOSTS (LGSP, máy chủ trong mạng truyền số liệu
// chuyên dùng) được gọi qua http hoặc https, kể cả địa chỉ nội bộ. Máy chủ khác phải là HTTPS cổng 443 trên Internet: phân
// giải tên miền một lần, mọi địa chỉ phải công khai, rồi ghim đúng địa chỉ đó khi kết nối (chống đổi DNS giữa chừng).
// Không theo chuyển hướng, giới hạn thời gian và dung lượng. Chứng chỉ của CA trong nước thêm bằng NODE_EXTRA_CA_CERTS,
// không bao giờ tắt kiểm tra chứng chỉ.

export const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

export interface HostPolicy {
  /** Tên máy chủ (hoặc '*.ten-mien' cho cả tên miền con) được phép gọi kể cả khi là địa chỉ nội bộ. */
  allowedHosts: string[];
}

export interface SourceRequest {
  url: URL;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface SourceResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export type Transport = (request: SourceRequest) => Promise<SourceResponse>;
export type Resolver = (hostname: string) => Promise<LookupAddress[]>;

export function hostPolicy(env: Record<string, string | undefined> = process.env): HostPolicy {
  const allowedHosts = (env.CONNECTOR_ALLOWED_HOSTS ?? '')
    .split(/[,;\s]+/)
    .map(item => item.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
  return { allowedHosts };
}

function bareHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
}

export function hostAllowed(policy: HostPolicy, hostname: string): boolean {
  const host = bareHost(hostname);
  return policy.allowedHosts.some(entry => (entry.startsWith('*.') ? host.endsWith(entry.slice(1)) && host.length > entry.length - 1 : host === entry));
}

/** Kiểm tra địa chỉ nguồn theo chính sách máy chủ; trả URL đã chuẩn hoá. */
export function checkSourceUrl(input: string, policy: HostPolicy): URL {
  if (typeof input !== 'string' || input.length > 2048 || /[\u0000-\u0020\\]/.test(input)) {
    throw new ConnectorError('CONFIG', 'Địa chỉ nguồn không hợp lệ');
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ConnectorError('CONFIG', 'Địa chỉ nguồn không hợp lệ');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ConnectorError('CONFIG', 'Địa chỉ nguồn phải bắt đầu bằng https:// hoặc http://');
  if (url.username || url.password) throw new ConnectorError('CONFIG', 'Không ghi tài khoản, mật khẩu trong địa chỉ nguồn; dùng mã tài khoản kết nối');
  if (url.hash) throw new ConnectorError('CONFIG', 'Địa chỉ nguồn không được có phần #');
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
  if (hostAllowed(policy, url.hostname)) return url;
  const host = bareHost(url.hostname);
  if (url.protocol !== 'https:' || (url.port && url.port !== '443')) {
    throw new ConnectorError('HOST_NOT_ALLOWED', `Máy chủ ${host} chưa có trong CONNECTOR_ALLOWED_HOSTS nên chỉ được gọi qua HTTPS cổng 443`);
  }
  if (!host || /(^|\.)(localhost|local|internal|invalid|test|onion|lan|home|corp)$/.test(host)
    || (!isIP(host) && !host.includes('.'))
    || (isIP(host) && !isPublicAddress(host))) {
    throw new ConnectorError('HOST_NOT_ALLOWED', `Máy chủ ${host} là địa chỉ nội bộ; thêm vào CONNECTOR_ALLOWED_HOSTS nếu đúng là máy chủ được cấp phép`);
  }
  return url;
}

/** Nhãn nguồn cho nhật ký: giao thức, máy chủ, đường dẫn; bỏ tham số truy vấn (có thể chứa khoá). */
export function sourceLabel(url: URL): string {
  return `${url.protocol}//${url.host}${url.pathname}`.slice(0, 500);
}

async function resolvePublic(hostname: string, resolver: Resolver): Promise<LookupAddress> {
  const host = bareHost(hostname);
  const family = isIP(host);
  if (family) return { address: host, family };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let addresses: LookupAddress[];
  try {
    addresses = await Promise.race([
      resolver(host),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ConnectorError('TIMEOUT', 'Hết thời gian phân giải tên miền nguồn')), 5000);
      }),
    ]);
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    throw new ConnectorError('NETWORK', `Không phân giải được tên miền ${host}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!addresses.length || addresses.some(entry => !isPublicAddress(entry.address) || isIP(entry.address) !== entry.family)) {
    throw new ConnectorError('HOST_NOT_ALLOWED', `Tên miền ${host} trỏ tới địa chỉ nội bộ; thêm vào CONNECTOR_ALLOWED_HOSTS nếu đúng là máy chủ được cấp phép`);
  }
  return addresses[0];
}

function decode(body: Buffer, encoding: string | undefined): Buffer {
  const kind = (encoding ?? 'identity').trim().toLowerCase();
  if (!kind || kind === 'identity') return body;
  try {
    if (kind === 'gzip' || kind === 'x-gzip') return gunzipSync(body, { maxOutputLength: MAX_RESPONSE_BYTES });
    if (kind === 'deflate') return inflateSync(body, { maxOutputLength: MAX_RESPONSE_BYTES });
    if (kind === 'br') return brotliDecompressSync(body, { maxOutputLength: MAX_RESPONSE_BYTES });
  } catch (error) {
    if (error instanceof RangeError) throw new ConnectorError('TOO_LARGE', 'Dữ liệu nguồn vượt quá 10 MB sau khi giải nén');
    throw new ConnectorError('BAD_FORMAT', 'Không giải nén được dữ liệu nguồn');
  }
  throw new ConnectorError('BAD_FORMAT', `Máy chủ nguồn dùng kiểu nén ${kind} không được hỗ trợ`);
}

function send(request: SourceRequest, pinned?: LookupAddress): Promise<SourceResponse> {
  const { url } = request;
  const call = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const headers: Record<string, string> = { 'Accept-Encoding': 'gzip, deflate', 'User-Agent': 'IOC-KetNoi/1.0', ...request.headers };
  const body = request.body === undefined ? undefined : Buffer.from(request.body, 'utf8');
  if (body) headers['Content-Length'] = String(body.length);
  return new Promise<SourceResponse>((resolve, reject) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (error?: Error, value?: SourceResponse) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value!);
    };
    const req = call(url, {
      method: request.method,
      agent: false,
      headers,
      ...(pinned
        ? {
            family: pinned.family,
            // Giữ tên máy chủ cho Host và kiểm tra chứng chỉ nhưng không phân giải lại.
            lookup: ((_host: string, options: { all?: boolean }, callback: (...args: any[]) => void) => {
              if (options?.all) callback(null, [pinned]);
              else callback(null, pinned.address, pinned.family);
            }) as any,
          }
        : {}),
    }, response => {
      const declared = Number(response.headers['content-length'] ?? 0);
      if (declared > MAX_RESPONSE_BYTES) {
        done(new ConnectorError('TOO_LARGE', 'Dữ liệu nguồn vượt quá 10 MB', response.statusCode));
        response.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        if (finished) return;
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          done(new ConnectorError('TOO_LARGE', 'Dữ liệu nguồn vượt quá 10 MB', response.statusCode));
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on('error', () => done(new ConnectorError('NETWORK', 'Kết nối tới máy chủ nguồn bị gián đoạn')));
      response.on('aborted', () => done(new ConnectorError('NETWORK', 'Kết nối tới máy chủ nguồn bị gián đoạn')));
      response.on('end', () => {
        if (finished) return;
        try {
          const raw = Buffer.concat(chunks);
          const encoding = response.headers['content-encoding'];
          done(undefined, { status: response.statusCode ?? 0, headers: response.headers, body: decode(raw, Array.isArray(encoding) ? encoding[0] : encoding) });
        } catch (error) {
          done(error instanceof Error ? error : new ConnectorError('BAD_FORMAT', 'Không đọc được dữ liệu nguồn'));
        }
      });
    });
    req.on('error', () => done(new ConnectorError('NETWORK', `Không kết nối được máy chủ ${url.host}`)));
    timer = setTimeout(() => {
      done(new ConnectorError('TIMEOUT', `Máy chủ nguồn không phản hồi trong ${Math.round(request.timeoutMs / 1000)} giây`));
      req.destroy();
    }, request.timeoutMs);
    if (body) req.write(body);
    req.end();
  });
}

export function createTransport(policy: HostPolicy, resolver: Resolver = hostname => lookup(hostname, { all: true, verbatim: true })): Transport {
  return async request => {
    const url = checkSourceUrl(request.url.href, policy);
    const pinned = hostAllowed(policy, url.hostname) ? undefined : await resolvePublic(url.hostname, resolver);
    return send({ ...request, url }, pinned);
  };
}

/** Số giây chờ theo tiêu đề Retry-After (số giây hoặc mốc thời gian HTTP). */
export function retryAfterSeconds(headers: IncomingHttpHeaders, now = Date.now()): number | undefined {
  const raw = headers['retry-after'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Math.min(Number(value.trim()), 86_400);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, Math.min(Math.round((at - now) / 1000), 86_400)) : undefined;
}

/** Đổi mã trạng thái HTTP không thành công thành lỗi có mã cho nhật ký. */
export function assertSuccess(response: SourceResponse, what = 'Máy chủ nguồn'): void {
  const status = response.status;
  if (status >= 200 && status < 300) return;
  if (status >= 300 && status < 400) throw new ConnectorError('REDIRECT', `${what} chuyển hướng (mã ${status}); khai báo trực tiếp địa chỉ cuối cùng`, status);
  if (status === 401) throw new ConnectorError('UNAUTHORIZED', `${what} từ chối xác thực (mã 401)`, status);
  if (status === 403) throw new ConnectorError('FORBIDDEN', `Tài khoản kết nối chưa được cấp quyền dùng dịch vụ (mã 403)`, status);
  if (status === 404) throw new ConnectorError('NOT_FOUND', `Không có dịch vụ tại địa chỉ đã khai báo (mã 404)`, status);
  if (status === 429) throw new ConnectorError('RATE_LIMITED', `${what} báo vượt hạn mức gọi (mã 429)`, status, retryAfterSeconds(response.headers));
  if (status >= 500) throw new ConnectorError('SOURCE_ERROR', `${what} gặp lỗi (mã ${status})`, status);
  throw new ConnectorError('REQUEST_REJECTED', `${what} từ chối yêu cầu (mã ${status})`, status);
}
