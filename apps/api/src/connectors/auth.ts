import { ConnectorError } from './errors';
import { readPath } from './mapping';
import { retryAfterSeconds, type SourceResponse, type Transport } from './http';

// Xác thực khi gọi nguồn. Với LGSP: dùng tài khoản kết nối được cấp để lấy access token tại địa chỉ cấp token, gửi token
// kèm mỗi lời gọi API đại diện; token giữ trong bộ nhớ tới gần lúc hết hạn, không ghi xuống CSDL hay nhật ký. Máy chủ
// báo 401 (token hết hạn, bị thu hồi) thì lấy token mới và gọi lại đúng một lần.
// Bí mật đọc từ biến môi trường CONNECTOR_<MÃ TÀI KHOẢN>_<TRƯỜNG>, ví dụ CONNECTOR_LGSP_HCM_CLIENT_SECRET.

export type LgspGrant = 'client_credentials' | 'password' | 'json';

export interface LgspAuth {
  type: 'lgsp';
  tokenUrl: string;
  /** client_credentials, password: OAuth 2.0 dạng form; json: gửi {tài khoản, mật khẩu} dạng JSON. */
  grant: LgspGrant;
  /** Gửi mã ứng dụng (client id/secret) qua tiêu đề Basic hay trong thân yêu cầu. */
  clientAuth: 'basic' | 'body';
  scope?: string;
  usernameField: string;
  passwordField: string;
  /** Đường dẫn tới token và thời hạn (giây) trong phản hồi cấp token. */
  tokenPath: string;
  expiresPath: string;
  /** Tiêu đề và tiền tố khi gửi token: mặc định "Authorization: Bearer <token>". */
  header: string;
  prefix: string;
}

export type AuthConfig =
  | { type: 'none' }
  | { type: 'bearer' }
  | { type: 'header'; header: string }
  | { type: 'query'; param: string }
  | { type: 'basic' }
  | LgspAuth;

export type SecretField = 'CLIENT_ID' | 'CLIENT_SECRET' | 'USERNAME' | 'PASSWORD' | 'TOKEN' | 'API_KEY';
export type Secrets = Partial<Record<SecretField, string>>;

/** Biến môi trường cần cho một kiểu xác thực: [trường, bắt buộc]. */
export function secretFields(auth: AuthConfig): [SecretField, boolean][] {
  switch (auth.type) {
    case 'lgsp':
      if (auth.grant === 'client_credentials') return [['CLIENT_ID', true], ['CLIENT_SECRET', true]];
      if (auth.grant === 'password') return [['USERNAME', true], ['PASSWORD', true], ['CLIENT_ID', false], ['CLIENT_SECRET', false]];
      return [['USERNAME', true], ['PASSWORD', true]];
    case 'bearer': return [['TOKEN', true]];
    case 'header':
    case 'query': return [['API_KEY', true]];
    case 'basic': return [['USERNAME', true], ['PASSWORD', true]];
    default: return [];
  }
}

export function secretName(credentialKey: string, field: SecretField): string {
  return `CONNECTOR_${credentialKey}_${field}`;
}

/** Trạng thái biến môi trường (có hay chưa, không bao giờ trả giá trị) để giao diện quản trị hiển thị. */
export function secretStatus(auth: AuthConfig, credentialKey: string | null, env: Record<string, string | undefined>) {
  if (!credentialKey) return [];
  return secretFields(auth).map(([field, required]) => {
    const name = secretName(credentialKey, field);
    return { name, required, present: Boolean(env[name]?.trim()) };
  });
}

export function readSecrets(auth: AuthConfig, credentialKey: string | null, env: Record<string, string | undefined>): Secrets {
  const fields = secretFields(auth);
  if (!fields.length) return {};
  if (!credentialKey) throw new ConnectorError('CONFIG', 'Chưa khai báo mã tài khoản kết nối');
  const secrets: Secrets = {};
  for (const [field, required] of fields) {
    const name = secretName(credentialKey, field);
    const value = env[name]?.trim();
    if (value) secrets[field] = value;
    else if (required) throw new ConnectorError('CONFIG', `Chưa đặt biến môi trường ${name}`);
  }
  return secrets;
}

export class TokenCache {
  private readonly entries = new Map<string, { token: string; expiresAt: number }>();

  get(key: string, now: number): string | undefined {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt > now) return entry.token;
    if (entry) this.entries.delete(key);
    return undefined;
  }

  set(key: string, token: string, expiresAt: number): void {
    this.entries.delete(key);
    this.entries.set(key, { token, expiresAt });
    if (this.entries.size > 200) this.entries.delete(this.entries.keys().next().value!);
  }

  drop(key: string): void {
    this.entries.delete(key);
  }
}

function tokenKey(auth: LgspAuth, credentialKey: string) {
  return `${auth.tokenUrl}|${credentialKey}|${auth.grant}|${auth.scope ?? ''}`;
}

function basic(user: string, password: string) {
  return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}

async function requestToken(auth: LgspAuth, secrets: Secrets, transport: Transport, timeoutMs: number): Promise<SourceResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (auth.grant === 'json') {
    headers['Content-Type'] = 'application/json';
    const body = JSON.stringify({ [auth.usernameField]: secrets.USERNAME, [auth.passwordField]: secrets.PASSWORD });
    return transport({ url: new URL(auth.tokenUrl), method: 'POST', headers, body, timeoutMs });
  }
  const form = new URLSearchParams({ grant_type: auth.grant });
  if (auth.grant === 'password') {
    form.set('username', secrets.USERNAME!);
    form.set('password', secrets.PASSWORD!);
  }
  if (auth.scope) form.set('scope', auth.scope);
  if (secrets.CLIENT_ID && secrets.CLIENT_SECRET) {
    if (auth.clientAuth === 'basic') headers.Authorization = basic(secrets.CLIENT_ID, secrets.CLIENT_SECRET);
    else {
      form.set('client_id', secrets.CLIENT_ID);
      form.set('client_secret', secrets.CLIENT_SECRET);
    }
  }
  headers['Content-Type'] = 'application/x-www-form-urlencoded';
  return transport({ url: new URL(auth.tokenUrl), method: 'POST', headers, body: form.toString(), timeoutMs });
}

/** Lấy access token LGSP: dùng token còn hạn trong bộ nhớ, hoặc xin token mới. */
export async function lgspToken(
  auth: LgspAuth,
  credentialKey: string,
  secrets: Secrets,
  deps: { transport: Transport; tokens: TokenCache; now: () => number; timeoutMs: number },
  renew = false,
): Promise<string> {
  const key = tokenKey(auth, credentialKey);
  if (renew) deps.tokens.drop(key);
  else {
    const cached = deps.tokens.get(key, deps.now());
    if (cached) return cached;
  }
  const response = await requestToken(auth, secrets, deps.transport, deps.timeoutMs);
  const status = response.status;
  if (status === 429) throw new ConnectorError('RATE_LIMITED', 'Máy chủ cấp token báo vượt hạn mức gọi (mã 429)', status, retryAfterSeconds(response.headers));
  if (status >= 500) throw new ConnectorError('SOURCE_ERROR', `Máy chủ cấp token gặp lỗi (mã ${status})`, status);
  if (status < 200 || status >= 300) throw new ConnectorError('TOKEN_FAILED', `Máy chủ cấp token từ chối tài khoản kết nối (mã ${status})`, status);
  let data: unknown;
  try {
    data = JSON.parse(response.body.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new ConnectorError('TOKEN_FAILED', 'Phản hồi cấp token không phải JSON', status);
  }
  const token = readPath(data, auth.tokenPath);
  if (typeof token !== 'string' || !token.trim() || token.length > 16_384 || /[\r\n]/.test(token)) {
    throw new ConnectorError('TOKEN_FAILED', `Phản hồi cấp token không có trường «${auth.tokenPath}»`, status);
  }
  const declared = Number(readPath(data, auth.expiresPath));
  // Không ghi thời hạn thì coi token sống 10 phút; luôn đổi sớm 30 giây cho an toàn.
  const lifetime = Number.isFinite(declared) && declared > 0 ? Math.min(declared, 86_400) : 600;
  deps.tokens.set(key, token.trim(), deps.now() + Math.max(5, lifetime - 30) * 1000);
  return token.trim();
}
