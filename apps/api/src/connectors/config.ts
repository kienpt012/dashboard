import { ConnectorKind } from '@prisma/client';
import { parseXml } from './xml';
import type { DatasetColumn } from '../formula';
import type { AuthConfig, LgspAuth } from './auth';
import { ConnectorError } from './errors';
import { checkSourceUrl, type HostPolicy } from './http';
import { isSafePath, type ConnectorMapping, type FieldMapping } from './mapping';

// Cấu hình nguồn kết nối của một bảng dữ liệu: kiểm tra đầy đủ trước khi lưu và trước mỗi lượt chạy (cấu trúc bảng có
// thể đã đổi). Cấu hình chỉ chứa địa chỉ, cách xác thực và ánh xạ; mật khẩu, token không bao giờ nằm ở đây.

export type PayloadFormat = 'auto' | 'json' | 'xml' | 'xlsx';

export interface Pagination {
  /** Tham số số trang trên địa chỉ, ví dụ page. */
  param: string;
  start: number;
  /** Tham số cỡ trang (tuỳ chọn) và cỡ trang; trang trả ít hơn cỡ trang là trang cuối. */
  sizeParam?: string;
  size?: number;
  maxPages: number;
}

export interface RequestConfig {
  method: 'GET' | 'POST';
  /** Tiêu đề không chứa bí mật, ví dụ mã đơn vị. */
  headers: Record<string, string>;
  /** Khuôn thân yêu cầu khi gửi POST; dùng được các biến {{nam}}, {{thang}}, {{hom_nay}}… */
  body?: string;
  bodyType?: 'json' | 'xml' | 'form';
  timeoutSeconds: number;
  pagination?: Pagination;
}

export interface ConnectorConfig {
  kind: ConnectorKind;
  endpoint: string;
  format: PayloadFormat;
  request: RequestConfig;
  auth: AuthConfig;
  credentialKey: string | null;
  mapping: ConnectorMapping;
}

type Validation<T> = ({ ok: true } & T) | { ok: false; errors: string[] };

const FORMATS: readonly string[] = ['auto', 'json', 'xml', 'xlsx'];
const FILE_EXTENSIONS = /\.(json|xml|xlsx)$/i;
const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const CREDENTIAL_KEY = /^[A-Z][A-Z0-9_]{1,40}$/;
// Tiêu đề chứa thông tin xác thực phải đi qua mã tài khoản kết nối để không lưu bí mật trong CSDL.
const SECRET_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'apikey', 'api-key', 'x-apikey', 'token', 'access-token',
  'x-access-token', 'x-auth-token', 'x-token', 'client-secret', 'x-client-secret', 'password',
]);
const RESERVED_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'accept-encoding', 'te', 'upgrade', 'expect']);

const PLACEHOLDER = /\{\{\s*([a-z_]+)(?::(vn|so))?\s*\}\}/g;
const PLACEHOLDER_NAMES = new Set(['nam', 'thang', 'hom_nay', 'dau_thang', 'dau_nam', 'lan_truoc']);

const record =(value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : undefined);

export interface TemplateContext {
  now: Date;
  lastSuccessAt?: Date | null;
}

function vnIso(date: Date) {
  return new Date(date.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

function formatDate(iso: string, style?: string) {
  if (style === 'vn') return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  if (style === 'so') return iso.replace(/-/g, '');
  return iso;
}

/** Thay biến trong địa chỉ, thân yêu cầu bằng giá trị theo giờ Việt Nam; `escape` mã hoá giá trị theo ngữ cảnh. */
export function fillTemplate(template: string, context: TemplateContext, escape: (value: string) => string = value => value): string {
  const today = vnIso(context.now);
  const year = today.slice(0, 4);
  const values: Record<string, string> = {
    nam: year,
    thang: today.slice(5, 7),
    hom_nay: today,
    dau_thang: `${today.slice(0, 7)}-01`,
    dau_nam: `${year}-01-01`,
    lan_truoc: context.lastSuccessAt ? vnIso(context.lastSuccessAt) : `${year}-01-01`,
  };
  return template.replace(PLACEHOLDER, (_match, name: string, style?: string) => {
    const value = values[name];
    if (value === undefined) throw new ConnectorError('CONFIG', `Biến {{${name}}} không được hỗ trợ`);
    return escape(name === 'nam' || name === 'thang' ? value : formatDate(value, style));
  });
}

function unknownPlaceholders(template: string): string[] {
  const unknown: string[] = [];
  for (const match of template.matchAll(PLACEHOLDER)) if (!PLACEHOLDER_NAMES.has(match[1])) unknown.push(match[0]);
  const leftover = template.replace(PLACEHOLDER, '');
  if (/\{\{|\}\}/.test(leftover)) unknown.push('{{…}}');
  return unknown;
}

export const xmlEscape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const jsonEscape = (value: string) => JSON.stringify(value).slice(1, -1);

export function isRemoteFile(endpoint: string): boolean {
  return /^https?:\/\//i.test(endpoint);
}

function validateEndpoint(kind: ConnectorKind, raw: unknown, policy: HostPolicy, errors: string[]): string | undefined {
  const endpoint = text(raw, 2048);
  if (!endpoint) {
    errors.push('Chưa khai báo địa chỉ nguồn.');
    return undefined;
  }
  const unknown = unknownPlaceholders(endpoint);
  if (unknown.length) errors.push(`Địa chỉ có biến không hỗ trợ: ${unknown.join(', ')}.`);
  if (kind === ConnectorKind.FILE && !isRemoteFile(endpoint)) {
    const normalized = endpoint.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').some(part => part === '..' || part === '.')) {
      errors.push('Đường dẫn tệp phải là đường dẫn tương đối trong thư mục CONNECTOR_FILE_DIR, không có ".." hay ổ đĩa.');
    } else if (!FILE_EXTENSIONS.test(normalized)) errors.push('Tệp nguồn phải có đuôi .json, .xml hoặc .xlsx.');
    else if (/[\u0000-\u001f]/.test(normalized)) errors.push('Đường dẫn tệp có ký tự không hợp lệ.');
    return normalized;
  }
  if (unknown.length) return endpoint;
  try {
    checkSourceUrl(fillTemplate(endpoint, { now: new Date() }, encodeURIComponent), policy);
  } catch (error) {
    errors.push(error instanceof ConnectorError ? `${error.message}.` : 'Địa chỉ nguồn không hợp lệ.');
  }
  return endpoint;
}

function validateHeaders(raw: unknown, errors: string[]): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (!record(raw)) {
    errors.push('Tiêu đề bổ sung không hợp lệ.');
    return {};
  }
  const entries = Object.entries(raw);
  if (entries.length > 10) errors.push('Tối đa 10 tiêu đề bổ sung.');
  const headers: Record<string, string> = {};
  for (const [name, value] of entries.slice(0, 10)) {
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(name)) errors.push(`Tên tiêu đề «${name}» không hợp lệ.`);
    else if (SECRET_HEADERS.has(lower)) errors.push(`Không khai báo khoá, token trong tiêu đề «${name}»; dùng mã tài khoản kết nối.`);
    else if (RESERVED_HEADERS.has(lower)) errors.push(`Tiêu đề «${name}» do hệ thống tự đặt.`);
    else if (typeof value !== 'string' || value.length > 500 || /[\r\n\u0000]/.test(value)) errors.push(`Giá trị tiêu đề «${name}» không hợp lệ.`);
    else headers[name] = value;
  }
  return headers;
}

function validateRequest(kind: ConnectorKind, raw: unknown, errors: string[]): RequestConfig {
  const input = record(raw) ? raw : {};
  const method = input.method === undefined ? 'GET' : input.method;
  if (method !== 'GET' && method !== 'POST') errors.push('Phương thức chỉ được là GET hoặc POST.');
  const timeout = input.timeoutSeconds === undefined ? 30 : input.timeoutSeconds;
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 5 || timeout > 120) errors.push('Thời gian chờ phải từ 5 đến 120 giây.');
  const request: RequestConfig = {
    method: method === 'POST' ? 'POST' : 'GET',
    headers: validateHeaders(input.headers, errors),
    timeoutSeconds: typeof timeout === 'number' && Number.isInteger(timeout) ? Math.min(Math.max(timeout, 5), 120) : 30,
  };
  if (kind === ConnectorKind.FILE && (request.method !== 'GET' || input.body !== undefined || input.pagination !== undefined)) {
    errors.push('Nguồn dạng tệp chỉ đọc tệp, không gửi thân yêu cầu hay phân trang.');
  }
  if (input.body !== undefined && input.body !== null && input.body !== '') {
    if (request.method !== 'POST') errors.push('Chỉ gửi thân yêu cầu với phương thức POST.');
    const bodyType = input.bodyType === undefined ? 'json' : input.bodyType;
    if (bodyType !== 'json' && bodyType !== 'xml' && bodyType !== 'form') errors.push('Kiểu thân yêu cầu chỉ được là json, xml hoặc form.');
    if (typeof input.body !== 'string' || input.body.length > 20_000) errors.push('Thân yêu cầu phải là chuỗi tối đa 20.000 ký tự.');
    else {
      const unknown = unknownPlaceholders(input.body);
      if (unknown.length) errors.push(`Thân yêu cầu có biến không hỗ trợ: ${unknown.join(', ')}.`);
      else {
        const sample = fillTemplate(input.body, { now: new Date() }, bodyType === 'xml' ? xmlEscape : bodyType === 'json' ? jsonEscape : encodeURIComponent);
        if (bodyType === 'json') {
          try { JSON.parse(sample); } catch { errors.push('Thân yêu cầu không phải JSON hợp lệ.'); }
        } else if (bodyType === 'xml') {
          try { parseXml(sample); } catch { errors.push('Thân yêu cầu không phải XML hợp lệ.'); }
        }
      }
      request.body = input.body;
      request.bodyType = bodyType === 'xml' ? 'xml' : bodyType === 'form' ? 'form' : 'json';
    }
  }
  if (input.pagination !== undefined && input.pagination !== null) {
    const page = input.pagination;
    if (!record(page)) errors.push('Cấu hình phân trang không hợp lệ.');
    else {
      const param = text(page.param, 64);
      const sizeParam = page.sizeParam === undefined || page.sizeParam === '' ? undefined : text(page.sizeParam, 64);
      const start = page.start === undefined ? 1 : page.start;
      const size = page.size === undefined ? undefined : page.size;
      const maxPages = page.maxPages === undefined ? 20 : page.maxPages;
      if (!param || !/^[A-Za-z0-9_.-]+$/.test(param)) errors.push('Tham số số trang không hợp lệ.');
      if (page.sizeParam !== undefined && page.sizeParam !== '' && (!sizeParam || !/^[A-Za-z0-9_.-]+$/.test(sizeParam))) errors.push('Tham số cỡ trang không hợp lệ.');
      if (typeof start !== 'number' || !Number.isInteger(start) || start < 0 || start > 1) errors.push('Trang đầu là 0 hoặc 1.');
      if (size !== undefined && (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > 2000)) errors.push('Cỡ trang từ 1 đến 2.000.');
      if (sizeParam && size === undefined) errors.push('Có tham số cỡ trang thì phải khai báo cỡ trang.');
      if (typeof maxPages !== 'number' || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100) errors.push('Số trang tối đa từ 1 đến 100.');
      if (param) {
        request.pagination = {
          param,
          start: start === 0 ? 0 : 1,
          ...(sizeParam ? { sizeParam } : {}),
          ...(typeof size === 'number' ? { size } : {}),
          maxPages: typeof maxPages === 'number' ? maxPages : 20,
        };
      }
    }
  }
  return request;
}

function validatePath(value: unknown, label: string, errors: string[]): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const path = text(value, 200);
  if (!path || /[\u0000-\u001f]/.test(path)) errors.push(`${label} không hợp lệ.`);
  else if (!isSafePath(path)) errors.push(`${label} có tên trường không được phép.`);
  return path;
}

function validateLgspAuth(input: Record<string, unknown>, policy: HostPolicy, errors: string[]): LgspAuth {
  const tokenUrl = text(input.tokenUrl, 2048);
  if (!tokenUrl) errors.push('Chưa khai báo địa chỉ cấp token LGSP.');
  else {
    try {
      checkSourceUrl(tokenUrl, policy);
    } catch (error) {
      errors.push(error instanceof ConnectorError ? `Địa chỉ cấp token: ${error.message}.` : 'Địa chỉ cấp token không hợp lệ.');
    }
  }
  const grant = input.grant === undefined ? 'client_credentials' : input.grant;
  if (grant !== 'client_credentials' && grant !== 'password' && grant !== 'json') errors.push('Cách lấy token không hợp lệ.');
  const clientAuth = input.clientAuth === undefined ? 'basic' : input.clientAuth;
  if (clientAuth !== 'basic' && clientAuth !== 'body') errors.push('Cách gửi mã ứng dụng không hợp lệ.');
  const field = (value: unknown, fallback: string, label: string) => {
    if (value === undefined || value === '') return fallback;
    if (typeof value !== 'string' || !FIELD_NAME.test(value) || !isSafePath(value)) {
      errors.push(`${label} không hợp lệ.`);
      return fallback;
    }
    return value;
  };
  const header = input.header === undefined || input.header === '' ? 'Authorization' : input.header;
  if (typeof header !== 'string' || !HEADER_NAME.test(header) || RESERVED_HEADERS.has(header.toLowerCase())) errors.push('Tiêu đề gửi token không hợp lệ.');
  const prefix = input.prefix === undefined ? 'Bearer ' : input.prefix;
  if (typeof prefix !== 'string' || prefix.length > 20 || /[\r\n]/.test(prefix)) errors.push('Tiền tố token không hợp lệ.');
  const scope = input.scope === undefined || input.scope === '' ? undefined : text(input.scope, 200);
  if (input.scope !== undefined && input.scope !== '' && (!scope || /[\r\n]/.test(scope))) errors.push('Phạm vi (scope) không hợp lệ.');
  return {
    type: 'lgsp',
    tokenUrl: tokenUrl ?? '',
    grant: grant === 'password' || grant === 'json' ? grant : 'client_credentials',
    clientAuth: clientAuth === 'body' ? 'body' : 'basic',
    ...(scope ? { scope } : {}),
    usernameField: field(input.usernameField, 'username', 'Tên trường tài khoản'),
    passwordField: field(input.passwordField, 'password', 'Tên trường mật khẩu'),
    tokenPath: field(input.tokenPath, 'access_token', 'Trường token trong phản hồi'),
    expiresPath: field(input.expiresPath, 'expires_in', 'Trường thời hạn token'),
    header: typeof header === 'string' ? header : 'Authorization',
    prefix: typeof prefix === 'string' ? prefix : 'Bearer ',
  };
}

function validateAuth(kind: ConnectorKind, raw: unknown, policy: HostPolicy, errors: string[]): AuthConfig {
  const input = record(raw) ? raw : {};
  if (kind === ConnectorKind.LGSP) {
    if (input.type !== undefined && input.type !== 'lgsp') errors.push('Nguồn LGSP xác thực bằng access token của tài khoản kết nối.');
    return validateLgspAuth(input, policy, errors);
  }
  const type = input.type === undefined ? 'none' : input.type;
  if (kind === ConnectorKind.FILE && type !== 'none') errors.push('Nguồn dạng tệp không dùng xác thực.');
  switch (type) {
    case 'none': return { type: 'none' };
    case 'bearer': return { type: 'bearer' };
    case 'basic': return { type: 'basic' };
    case 'header': {
      const header = input.header === undefined || input.header === '' ? 'X-API-Key' : input.header;
      if (typeof header !== 'string' || !HEADER_NAME.test(header) || RESERVED_HEADERS.has(header.toLowerCase())) errors.push('Tên tiêu đề gửi khoá không hợp lệ.');
      return { type: 'header', header: typeof header === 'string' ? header : 'X-API-Key' };
    }
    case 'query': {
      const param = text(input.param, 64);
      if (!param || !/^[A-Za-z0-9_.-]+$/.test(param)) errors.push('Tên tham số gửi khoá không hợp lệ.');
      return { type: 'query', param: param ?? 'apikey' };
    }
    default:
      errors.push('Kiểu xác thực không hợp lệ.');
      return { type: 'none' };
  }
}

function validateMapping(raw: unknown, columns: readonly DatasetColumn[], format: PayloadFormat, errors: string[]): ConnectorMapping {
  const input = record(raw) ? raw : {};
  if (!record(raw)) errors.push('Thiếu cấu hình ánh xạ.');
  const keys = new Set(columns.map(column => column.key));
  const fields: FieldMapping[] = [];
  if (input.fields !== undefined && !Array.isArray(input.fields)) errors.push('Danh sách ánh xạ trường không hợp lệ.');
  const list = Array.isArray(input.fields) ? input.fields : [];
  if (list.length > 40) errors.push('Tối đa 40 trường ánh xạ.');
  const used = new Set<string>();
  for (const item of list.slice(0, 40)) {
    if (!record(item)) {
      errors.push('Ánh xạ trường không hợp lệ.');
      continue;
    }
    const column = typeof item.column === 'string' ? item.column : '';
    if (!keys.has(column)) {
      errors.push(`Cột «${column || '?'}» không có trong bảng.`);
      continue;
    }
    if (used.has(column)) errors.push(`Cột «${column}» được ánh xạ hai lần.`);
    used.add(column);
    const field: FieldMapping = { column };
    const hasSource = item.source !== undefined && item.source !== null && item.source !== '';
    const hasValue = item.value !== undefined && item.value !== null && item.value !== '';
    if (hasSource === hasValue) {
      errors.push(`Cột «${column}» cần đúng một trong hai: trường nguồn hoặc giá trị cố định.`);
      continue;
    }
    if (hasSource) {
      const source = validatePath(item.source, `Trường nguồn của cột «${column}»`, errors);
      if (source) field.source = source;
    } else if (typeof item.value === 'string' && item.value.length <= 500) field.value = item.value;
    else if (typeof item.value === 'number' && Number.isFinite(item.value)) field.value = item.value;
    else if (typeof item.value === 'boolean') field.value = item.value;
    else errors.push(`Giá trị cố định của cột «${column}» không hợp lệ.`);
    if (item.map !== undefined && item.map !== null) {
      if (!record(item.map) || Object.keys(item.map).length > 200) errors.push(`Bảng mã của cột «${column}» không hợp lệ (tối đa 200 giá trị).`);
      else {
        const map: Record<string, string | number | boolean | null> = Object.create(null);
        for (const [from, to] of Object.entries(item.map)) {
          if (from.length > 100 || !(to === null || typeof to === 'boolean' || (typeof to === 'number' && Number.isFinite(to)) || (typeof to === 'string' && to.length <= 500))) {
            errors.push(`Bảng mã của cột «${column}» có giá trị không hợp lệ.`);
            break;
          }
          map[from.trim()] = to;
        }
        if (Object.keys(map).length) field.map = { ...map };
      }
    }
    fields.push(field);
  }
  const mode = input.mode === undefined ? 'replace' : input.mode;
  if (mode !== 'replace' && mode !== 'upsert') errors.push('Cách ghi chỉ được là thay toàn bộ hoặc cập nhật theo khoá.');
  let keyColumns: string[] | undefined;
  if (input.keyColumns !== undefined && input.keyColumns !== null) {
    if (!Array.isArray(input.keyColumns) || input.keyColumns.length > 3 || input.keyColumns.some(key => typeof key !== 'string' || !keys.has(key))) {
      errors.push('Cột khoá phải là 1–3 cột có trong bảng.');
    } else if (input.keyColumns.length) keyColumns = [...new Set(input.keyColumns as string[])];
  }
  if (mode === 'upsert' && !keyColumns?.length) errors.push('Cập nhật theo khoá cần chọn cột khoá.');
  const recordsPath = validatePath(input.recordsPath, 'Đường dẫn danh sách bản ghi', errors);
  const sheet = input.sheet === undefined || input.sheet === '' ? undefined : text(input.sheet, 100);
  if (input.sheet !== undefined && input.sheet !== '' && !sheet) errors.push('Tên trang tính không hợp lệ.');
  if (format === 'xlsx' && recordsPath) errors.push('Tệp Excel không dùng đường dẫn danh sách bản ghi.');
  if (fields.length) {
    const missing = columns.filter(column => column.required && !fields.some(field => field.column === column.key));
    if (missing.length) errors.push(`Chưa ánh xạ cột bắt buộc: ${missing.map(column => column.label).join(', ')}.`);
  }
  return {
    ...(recordsPath ? { recordsPath } : {}),
    fields,
    mode: mode === 'upsert' ? 'upsert' : 'replace',
    ...(keyColumns ? { keyColumns } : {}),
    ...(sheet ? { sheet } : {}),
  };
}

/** Kiểm tra cấu hình theo cột hiện có của bảng và chính sách máy chủ; trả cấu hình đã chuẩn hoá. */
export function validateConnectorConfig(
  input: unknown,
  columns: readonly DatasetColumn[],
  policy: HostPolicy,
): Validation<{ config: ConnectorConfig }> {
  if (!record(input)) return { ok: false, errors: ['Cấu hình nguồn kết nối không hợp lệ.'] };
  const errors: string[] = [];
  const kind = input.kind;
  if (kind !== ConnectorKind.LGSP && kind !== ConnectorKind.API && kind !== ConnectorKind.FILE) {
    return { ok: false, errors: ['Loại nguồn chỉ được là LGSP, API hoặc tệp.'] };
  }
  const endpoint = validateEndpoint(kind, input.endpoint, policy, errors);
  const formatRaw = input.format === undefined ? 'auto' : input.format;
  if (typeof formatRaw !== 'string' || !FORMATS.includes(formatRaw)) errors.push('Định dạng dữ liệu chỉ được là tự nhận, JSON, XML hoặc Excel.');
  const format = (typeof formatRaw === 'string' && FORMATS.includes(formatRaw) ? formatRaw : 'auto') as PayloadFormat;
  const request = validateRequest(kind, input.request, errors);
  const auth = validateAuth(kind, input.auth, policy, errors);
  let credentialKey: string | null = null;
  if (auth.type !== 'none') {
    const key = typeof input.credentialKey === 'string' ? input.credentialKey.trim().toUpperCase() : '';
    if (!CREDENTIAL_KEY.test(key)) errors.push('Mã tài khoản kết nối gồm chữ in hoa không dấu, số, gạch dưới (2–41 ký tự), ví dụ LGSP_HCM.');
    else credentialKey = key;
  } else if (input.credentialKey !== undefined && input.credentialKey !== null && input.credentialKey !== '') {
    errors.push('Nguồn không xác thực thì không khai báo mã tài khoản kết nối.');
  }
  const mapping = validateMapping(input.mapping, columns, format, errors);
  if (errors.length || !endpoint) return { ok: false, errors: errors.length ? errors : ['Chưa khai báo địa chỉ nguồn.'] };
  return { ok: true, config: { kind, endpoint, format, request, auth, credentialKey, mapping } };
}

/** Cấu hình đã lưu trong CSDL (các cột JSON) gộp lại để kiểm tra lại trước khi chạy. */
export function storedConfigInput(connector: {
  kind: ConnectorKind;
  endpoint: string;
  format: string;
  request: unknown;
  auth: unknown;
  credentialKey: string | null;
  mapping: unknown;
}) {
  return {
    kind: connector.kind,
    endpoint: connector.endpoint,
    format: connector.format,
    request: connector.request ?? undefined,
    auth: connector.auth ?? undefined,
    credentialKey: connector.credentialKey ?? undefined,
    mapping: connector.mapping,
  };
}
