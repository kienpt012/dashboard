import type { Procedure } from '../types';
import { parseForm, type Declaration, type Field } from './schema';
import { today } from './model';

type Listing = { id: string; title: string; rows: string[]; reason?: string; mapped?: boolean };
/** Một trong nhiều mẫu của cùng dòng giấy tờ. Mẫu bị khoá chỉ có lý do. */
export type FormOption = { id: string; label: string; declaration?: Declaration; locked?: string };
export type Declarations = {
  forms: Map<string, Declaration>; options?: Map<string, FormOption[]>; locked: Map<string, string>; reasons: string[];
  /** Lý do ngừng của mẫu ánh xạ bằng mã. */
  mapped?: string;
  /** Có mẫu chưa tải được do đường truyền, tải lại có thể được. */
  failed?: boolean;
};
/** Lỗi có lời giải thích cho người khai. `closed` là mẫu đã ngừng hoặc đã đổi, tải lại danh sách để biết trạng thái mới. */
export class FormError extends Error {
  constructor(message: string, readonly closed = false) { super(message); }
}
/** Lý do do cán bộ nhập có thể thiếu dấu chấm câu. */
const stopped = (reason: string) => reason.trim().replace(/([^.!?…])$/u, '$1.') + ' Hỏi nơi tiếp nhận về mẫu đang dùng.';
const root = async () => (await import('@/lib/api')).apiBaseUrl + '/public/procedures/forms/';
async function read(path: string, signal?: AbortSignal) {
  const response = await fetch(await root() + path, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-cache', signal,
  });
  if (response.ok) return response;
  const closed = response.status === 423;
  const body = closed || response.status === 429 ? await response.json().catch(() => undefined) as { message?: unknown } | undefined : undefined;
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  throw closed ? new FormError(stopped(message || 'Mẫu đang ngừng dùng.'), true) : new FormError(message || 'Chưa kiểm tra được tờ khai.');
}
export const digest = async (data: ArrayBuffer) => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', data)), n => n.toString(16).padStart(2, '0')).join('');

export async function getTemplate(d: Declaration, code: string, signal: AbortSignal) {
  const response = await read(d.id + '/template?procedure=' + encodeURIComponent(code), signal);
  const data = await response.arrayBuffer();
  if (await digest(data) !== d.files.template) throw new FormError('Mẫu vừa được thay bằng bản mới. Kiểm tra lại các ô rồi tải lại.', true);
  return data;
}

/** Mẫu ánh xạ bằng mã là tệp tĩnh nên phải hỏi trạng thái ngay trước khi điền. */
export async function checkMapped(id: string, code: string, signal: AbortSignal) {
  const list: Listing[] = await (await read('for/' + encodeURIComponent(code) + '?word=' + encodeURIComponent(id), signal)).json();
  const reason = list.find(entry => entry.mapped && entry.id === id)?.reason;
  if (reason) throw new FormError(stopped(reason), true);
}

const normalize = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi').replace(/^[ *•+–-]+/, '');
type Paper = NonNullable<Procedure['detail']>['dossiers'][number]['documents'][number];
const usesFor = (d: Declaration, item: Procedure, doc: Paper) => d.uses.filter(u =>
  u.procedure === item.code && normalize(u.title) === normalize(item.name) &&
  normalize(u.row) === normalize(doc.name) && (u.original ?? 1) === doc.original && (u.copy ?? 0) === doc.copy);
const paper = (item: Procedure, row: string) => {
  const [i, j] = row.split('-').map(Number);
  return item.detail?.dossiers[i]?.documents[j];
};
export function applicable(d: Declaration, item: Procedure, row: string) {
  const [i, j] = row.split('-').map(Number);
  const group = item.detail?.dossiers[i];
  if (!group || d.validFrom > today() || d.validTo && d.validTo < today()) return false;
  const matches = group.documents.map((doc, pos) => usesFor(d, item, doc).length ? pos : -1).filter(pos => pos >= 0);
  return matches.length === 1 && matches[0] === j;
}

function editFields(d: Declaration, edit: (f: Field) => Field): Declaration {
  return { ...d, sections: d.sections.map(s => ({ ...s, fields: s.fields.map(edit) })) };
}
/** Bỏ các lựa chọn thuộc thủ tục khác. Dòng giấy tờ khai báo nhiều lần thì gộp giá trị, chỗ nào không giới hạn thì giữ đủ. */
export function narrow(d: Declaration, item: Procedure, row: string): Declaration {
  const doc = paper(item, row);
  const limits = doc ? usesFor(d, item, doc).map(u => u.limits ?? {}) : [];
  if (!limits.some(l => Object.keys(l).length)) return d;
  return editFields(d, f => {
    if (!f.choices || !limits.every(l => Object.hasOwn(l, f.key))) return f;
    const allowed = new Set(limits.flatMap(l => l[f.key]));
    const dropped = f.choices.filter(c => !allowed.has(c));
    return dropped.length ? { ...f, choices: f.choices.filter(c => allowed.has(c)), dropped } : f;
  });
}
/** Khai báo với đủ lựa chọn của mẫu, dùng để đọc bản lưu có giá trị nay không còn được chọn. */
export function widen(d: Declaration): Declaration {
  return editFields(d, ({ dropped, ...f }) => dropped ? { ...f, choices: [...f.choices ?? [], ...dropped] } : f);
}

/** Người khai chỉ chọn được khi mẫu nào cũng có tên loại việc và không trùng nhau. */
function formOptions(list: { declaration: Declaration; label?: string }[], locked: Listing[], source = ''): FormOption[] | undefined {
  const labels = list.map(o => o.label && normalize(o.label));
  if (!labels.every(Boolean) || new Set(labels).size !== labels.length) return;
  // Xếp theo thứ tự các loại việc trong tên giấy tờ.
  const place = (label: string) => (normalize(source).indexOf(normalize(label)) + 1) || Infinity;
  return [...list.map(o => ({ id: o.declaration.id, label: o.label!, declaration: o.declaration }))
    .sort((a, b) => place(a.label) - place(b.label) || 0),
  ...locked.map(({ id, title, reason }) => ({ id, label: title, locked: reason }))];
}

/** Xếp các mẫu đã đọc vào từng dòng giấy tờ. Một mẫu thì dùng ngay, nhiều mẫu thì để người khai chọn loại việc. */
export function arrange(item: Procedure, found: Map<string, Declaration[]>, closed: Listing[]) {
  const forms = new Map<string, Declaration>();
  const options = new Map<string, FormOption[]>();
  const unclear: string[] = [];
  for (const [k, list] of found) {
    const doc = paper(item, k)!;
    const others = closed.filter(entry => entry.rows.includes(k));
    const choice = formOptions(list.map(d => ({ declaration: narrow(d, item, k), label: usesFor(d, item, doc)[0].option })), others, doc.name);
    if (list.length + others.length > 1 && choice) options.set(k, choice);
    else if (list.length === 1) forms.set(k, narrow(list[0], item, k));
    else unclear.push(k);
  }
  return { forms, options, unclear };
}

export async function declarations(item: Procedure, signal?: AbortSignal): Promise<Declarations> {
  const code = encodeURIComponent(item.code);
  const list: Listing[] = await (await read('for/' + code, signal)).json();
  const locked = new Map<string, string>();
  const reasons = new Set<string>();
  const found = new Map<string, Declaration[]>();
  const closed: Listing[] = [];
  let failed = false;
  const lock = (entry: Listing, reason: string) => {
    if (!entry.rows.length) reasons.add(entry.title + '. ' + reason);
    for (const k of entry.rows) locked.set(k, reason);
    closed.push({ ...entry, reason });
  };
  for (const entry of list) {
    if (entry.mapped) continue;
    if (entry.reason) {
      lock(entry, stopped(entry.reason));
      continue;
    }
    try {
      if (!/^[a-z0-9-]+$/.test(entry.id)) throw new Error();
      const d = parseForm(await (await read(entry.id + '?procedure=' + code, signal)).json());
      if (d.id !== entry.id || !entry.rows.length || !entry.rows.every(k => applicable(d, item, k))) throw new Error();
      for (const k of entry.rows) found.set(k, [...found.get(k) ?? [], d]);
    } catch (error) {
      if (signal?.aborted) throw error;
      // Lỗi đường truyền là TypeError của fetch, khác với khai báo không khớp.
      const broken = error instanceof TypeError;
      failed ||= broken || error instanceof FormError && !error.closed;
      lock(entry, error instanceof FormError ? error.message : broken ? 'Chưa tải được mẫu. Kiểm tra kết nối rồi chọn Tải lại tờ khai.' :
        stopped('Chưa đối chiếu được mẫu đang áp dụng.'));
    }
  }
  const { forms, options, unclear } = arrange(item, found, closed);
  for (const k of unclear) locked.set(k, stopped('Có nhiều mẫu cùng dòng giấy tờ, cần đối chiếu lại.'));
  const mapped = list.find(entry => entry.mapped)?.reason;
  return { forms, options, locked, reasons: [...reasons], mapped: mapped && stopped(mapped), failed };
}
