import { matchColumn, type SourceRecord } from '../datasets';
import type { DatasetColumn } from '../formula';
import { ConnectorError } from './errors';

// Ánh xạ bản ghi của nguồn (JSON, XML đã đọc thành cây, hoặc dòng của tệp Excel) về các cột đã khai báo của bảng.
// Bước này chỉ lấy giá trị và đổi định dạng máy (số 1234.5, ngày ISO, yyyymmdd) về dạng bảng nhận được; chuẩn hoá và
// kiểm tra từng dòng vẫn do đường nhập chung (checkRecords) làm, giống hệt nhập Excel.

export interface FieldMapping {
  /** Mã cột của bảng. */
  column: string;
  /** Đường dẫn trường trong bản ghi nguồn: a.b.c, a/b/c, '@thuoc_tinh' (XML); với tệp Excel là tên cột trong tệp. */
  source?: string;
  /** Giá trị cố định khi không lấy từ nguồn. */
  value?: string | number | boolean;
  /** Bảng mã: giá trị ở nguồn → giá trị ghi vào bảng (ví dụ "1" → "Đúng hạn"). */
  map?: Record<string, string | number | boolean | null>;
}

export interface ConnectorMapping {
  /** Đường dẫn tới danh sách bản ghi; để trống khi toàn bộ dữ liệu JSON là một danh sách. Không dùng với tệp Excel. */
  recordsPath?: string;
  /** Để trống thì tự khớp tên trường với mã cột hoặc nhãn cột, như tiêu đề khi nhập Excel. */
  fields: FieldMapping[];
  /** `replace`: thay toàn bộ dòng do nguồn ghi lần trước; `upsert`: cập nhật theo cột khoá, thêm dòng mới. */
  mode: 'replace' | 'upsert';
  keyColumns?: string[];
  /** Tên trang tính khi nguồn là tệp Excel; để trống lấy trang đầu. */
  sheet?: string;
}

/** Bản ghi thô của nguồn kèm vị trí (thứ tự bản ghi, hoặc số dòng trong tệp Excel). */
export interface RawRecord {
  line: number;
  value: unknown;
}

const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const UNSAFE_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
const MACHINE_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export function pathSegments(path: string): string[] {
  return path.split(/[./]/).map(segment => segment.trim()).filter(Boolean);
}

export function isSafePath(path: string): boolean {
  return pathSegments(path).every(segment => !UNSAFE_SEGMENTS.has(segment));
}

function foldKey(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Lấy giá trị theo đường dẫn; tên trường có dấu chấm (hoặc tên cột Excel có "/") khớp nguyên văn trước. */
export function readPath(value: unknown, path: string): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value) && own(value, path) && !UNSAFE_SEGMENTS.has(path)) {
    return (value as Record<string, unknown>)[path];
  }
  const segments = pathSegments(path);
  let current: unknown = value;
  for (const [index, segment] of segments.entries()) {
    if (current === null || current === undefined || UNSAFE_SEGMENTS.has(segment)) return undefined;
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
      continue;
    }
    if (typeof current !== 'object') return undefined;
    const record = current as Record<string, unknown>;
    if (own(record, segment)) {
      current = record[segment];
      continue;
    }
    // Trường đơn cấp: chấp nhận khác hoa thường, dấu (MaHoSo ~ mahoso) khi không có tên trùng khớp.
    if (segments.length === 1 && index === 0) {
      const wanted = foldKey(segment);
      const found = Object.keys(record).find(key => foldKey(key) === wanted);
      return found === undefined ? undefined : record[found];
    }
    return undefined;
  }
  return current;
}

/** Danh sách bản ghi trong dữ liệu đã đọc (JSON hoặc XML). Một bản ghi đơn lẻ được coi là danh sách một phần tử. */
export function locateRecords(payload: unknown, recordsPath?: string): RawRecord[] {
  const found = recordsPath ? readPath(payload, recordsPath) : payload;
  if (found === undefined) throw new ConnectorError('MAPPING', `Không tìm thấy danh sách bản ghi tại «${recordsPath}»`);
  if (found === null || found === '') return [];
  if (Array.isArray(found)) return found.map((value, index) => ({ line: index + 1, value }));
  if (typeof found === 'object' && recordsPath) return [{ line: 1, value: found }];
  throw new ConnectorError('MAPPING', recordsPath
    ? `Dữ liệu tại «${recordsPath}» không phải danh sách bản ghi`
    : 'Dữ liệu nguồn không phải danh sách; khai báo đường dẫn tới danh sách bản ghi');
}

function vnDateOf(instant: Date): string | undefined {
  if (Number.isNaN(instant.getTime())) return undefined;
  return new Date(instant.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** Ngày dạng máy của các hệ thống: ISO có giờ (đổi về ngày theo giờ Việt Nam khi có múi giờ), yyyymmdd, dd-mm-yyyy. */
function machineDate(text: string): string | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(text);
  if (iso) {
    if (!iso[7]) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const zone = iso[7] === 'Z' ? 'Z' : iso[7].includes(':') ? iso[7] : `${iso[7].slice(0, 3)}:${iso[7].slice(3)}`;
    return vnDateOf(new Date(`${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}:${iso[6] ?? '00'}${zone}`));
  }
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const local = /^(\d{2})[/-](\d{2})[/-](\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(text);
  if (local) return `${local[3]}-${local[2]}-${local[1]}`;
  return undefined;
}

function coerce(column: DatasetColumn, value: unknown): unknown {
  if (typeof value === 'string') {
    const text = value.trim();
    if (column.type === 'number' && MACHINE_NUMBER.test(text)) return Number(text);
    if (column.type === 'date') return machineDate(text) ?? value;
    return value;
  }
  if (typeof value === 'number' && column.type === 'date') {
    // Ngày ghi bằng số yyyymmdd, hoặc mốc thời gian tính bằng mili giây (Unix). Số nhỏ hơn vẫn là số ngày kiểu Excel.
    if (Number.isInteger(value) && value >= 19000101 && value <= 29991231) return machineDate(String(value)) ?? value;
    if (value >= 1e11 && value < 1e14) return vnDateOf(new Date(value)) ?? value;
  }
  return value;
}

function scalar(value: unknown, path: string): { value: unknown } | { error: string } {
  if (value === undefined || value === null) return { value: null };
  if (value instanceof Date) return { value };
  if (Array.isArray(value)) return { error: `Trường «${path}» có nhiều giá trị.` };
  if (typeof value === 'object') {
    if (own(value, '#text')) return { value: (value as Record<string, unknown>)['#text'] };
    return { error: `Trường «${path}» không phải giá trị đơn.` };
  }
  return { value };
}

function translate(field: FieldMapping, value: unknown): unknown {
  if (!field.map || value === null || value === undefined) return value;
  const key = String(value).trim();
  return own(field.map, key) ? field.map[key] : value;
}

/** Gán từng bản ghi nguồn về mã cột của bảng. Lỗi lấy giá trị ghi vào bản ghi để báo cùng lỗi kiểm tra. */
export function mapRecords(columns: readonly DatasetColumn[], records: readonly RawRecord[], mapping: ConnectorMapping): SourceRecord[] {
  const byKey = new Map(columns.map(column => [column.key, column]));
  return records.map(({ line, value: record }) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return { line, values: {}, errors: ['Bản ghi không phải một đối tượng.'] };
    const values: Record<string, unknown> = {};
    const errors: string[] = [];
    if (mapping.fields.length) {
      for (const field of mapping.fields) {
        const column = byKey.get(field.column);
        if (!column) continue;
        if (field.source === undefined) {
          values[column.key] = field.value ?? null;
          continue;
        }
        const picked = scalar(readPath(record, field.source), field.source);
        if ('error' in picked) errors.push(picked.error);
        else values[column.key] = coerce(column, translate(field, picked.value));
      }
    } else {
      for (const [key, raw] of Object.entries(record)) {
        if (key === '#text') continue;
        const column = matchColumn(columns, key.startsWith('@') ? key.slice(1) : key);
        if (!column || own(values, column.key)) continue;
        const picked = scalar(raw, key);
        if ('error' in picked) errors.push(picked.error);
        else values[column.key] = coerce(column, picked.value);
      }
    }
    return errors.length ? { line, values, errors } : { line, values };
  });
}

/** Tên các trường của bản ghi đầu tiên (không kèm giá trị) để người khai báo ánh xạ đối chiếu. */
export function fieldPaths(record: unknown, prefix = '', depth = 0, out: string[] = []): string[] {
  if (!record || typeof record !== 'object' || Array.isArray(record) || depth > 3) return out;
  for (const [key, value] of Object.entries(record)) {
    if (out.length >= 100) break;
    if (key === '#text') continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (own(value, '#text')) out.push(path);
      fieldPaths(value, path, depth + 1, out);
    } else out.push(path);
  }
  return out;
}
