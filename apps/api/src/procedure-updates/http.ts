import { setTimeout as delay } from 'node:timers/promises';
import { ConnectorError } from '../connectors/errors';
import { createTransport, MAX_RESPONSE_BYTES, retryAfterSeconds, type Transport } from '../connectors/http';

const hosts = new Set(['dichvucong.gov.vn', 'congbao.chinhphu.vn', 'congbao.hochiminhcity.gov.vn',
  'vanban.chinhphu.vn', 'datafiles.chinhphu.vn', 'congbaocdn.chinhphu.vn', 'g7.cdnchinhphu.vn']);

export function allowedUrl(url: string) {
  try {
    const parsed = new URL(url);
    return url.length <= 2048 && !/[\u0000-\u0020\\]/.test(url) && parsed.protocol === 'https:' && !parsed.port &&
      !parsed.username && !parsed.password && hosts.has(parsed.hostname);
  } catch { return false; }
}

export class SourceError extends Error {
  constructor(readonly code: string) { super(code); }
}

type Format = 'html' | 'xml' | 'json' | 'docx' | 'pdf' | 'doc';
function validate(data: Buffer, kind: Format) {
  if (data.length > MAX_RESPONSE_BYTES) throw new SourceError('TOO_LARGE');
  const start = data.subarray(0, 512).toString('utf8').trimStart();
  const valid = kind === 'json' ? /^[{[]/.test(start)
    : kind === 'xml' ? /^<(?:\?xml|rss|feed|rdf:)/i.test(start)
    : kind === 'html' ? /^</.test(start)
    : kind === 'pdf' ? start.startsWith('%PDF-')
    : kind === 'doc' ? data.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1'
    : start.startsWith('PK\x03\x04') && (data.includes('word/document.xml') || data.includes('word\\document.xml'));
  if (!valid) throw new SourceError('BAD_FORMAT');
}

let queue = Promise.resolve();
let next = 0;
function throttle() {
  queue = queue.then(async () => {
    await delay(Math.max(0, next - Date.now()));
    next = Date.now() + 550;
  });
  return queue;
}

export class SourceHttp {
  private readonly cookies = new Map<string, string>();
  constructor(private readonly transport: Transport = createTransport({ allowedHosts: [] }),
    private readonly wait = throttle) {}

  async read(input: string, kind: Format, body?: object): Promise<Buffer> {
    let url = input;
    let redirects = 0, attempts = 0;
    while (true) {
      if (!allowedUrl(url)) throw new SourceError('HOST_NOT_ALLOWED');
      const target = new URL(url);
      const headers: Record<string, string> = { 'User-Agent': 'Mozilla/5.0', Accept: kind === 'json' ? 'application/json' : '*/*' };
      if (body) headers['Content-Type'] = body instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json';
      const cookie = this.cookies.get(target.origin);
      if (cookie) headers.Cookie = cookie;
      await this.wait();
      try {
        const response = await this.transport({
          url: target, timeoutMs: 20_000, method: body ? 'POST' : 'GET', headers,
          body: body instanceof URLSearchParams ? body.toString() : JSON.stringify(body),
        });
        const { status } = response;
        const cookies = response.headers['set-cookie'];
        if (cookies) this.cookies.set(target.origin, cookies.map(v => v.split(';')[0]).join('; '));
        if ([301, 302, 303, 307, 308].includes(status)) {
          if (++redirects > 4 || !response.headers.location) throw new SourceError('REDIRECT');
          url = new URL(response.headers.location, target).href;
          if (status === 303 || status === 301 || status === 302) body = undefined;
          if (body && new URL(url).origin !== target.origin) throw new SourceError('HOST_NOT_ALLOWED');
          continue;
        }
        if (status === 429 || status >= 500) {
          const seconds = Math.max(retryAfterSeconds(response.headers) ?? 0, 2 ** attempts);
          if (attempts++ >= 2 || seconds > 60) throw new SourceError('HTTP_' + status);
          await delay(seconds * 1000);
          continue;
        }
        if (status !== 200) throw new SourceError('HTTP_' + status);
        validate(response.body, kind);
        return response.body;
      } catch (error) {
        if (!(error instanceof ConnectorError)) throw error;
        if (!['TIMEOUT', 'NETWORK'].includes(error.code) || attempts++ >= 2) throw new SourceError(error.code);
        await delay(500 * 2 ** attempts);
      }
    }
  }
}
