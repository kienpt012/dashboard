import { planFor, validChoice, type Channel, type Dossier, type Row } from './dossier';
import type { GroupSelection } from './groupReview';
import { declarations, widen } from './declarations';
import { evaluate, only, type Declaration } from './engine';
import { checkUpload } from './localFiles';
import { formId, groups, type Values } from './model';
import type { Procedure } from '../types';

export interface Snapshot {
  item: Procedure;
  caseId: number | null;
  groups?: GroupSelection;
  channel: Channel;
  dossier: Dossier;
}
export interface Restored extends Snapshot {
  savedAt: string; selection: string;
  /** Tờ khai trong bản lưu chưa mở được vì mẫu đang ngừng dùng. */
  closed?: { label: string; reason: string }[];
}

type SavedFile = { name: string; size: number };
type SavedRow = {
  key: string;
  choice?: number;
  kind: 'selected' | 'form' | 'files' | 'paper' | 'skipped' | 'portal';
  values?: Values;
  /** Mẫu dạng khai báo. Các bản lưu trước đây không có mục này. */
  form?: { id: string; version: string };
  files?: SavedFile[];
  reason?: string;
};
type Manifest = {
  id: string;
  code: string;
  savedAt: string;
  caseId: number | null;
  groups?: GroupSelection;
  channel: Channel;
  revision: string;
  entries: SavedRow[];
};
const encoder = new TextEncoder();
const utf8 = new TextDecoder('utf-8', { fatal: true });
const signature = encoder.encode('IOCHS01\n');
const headerSize = signature.length + 16 + 12;
const maxManifest = 2 * 1024 * 1024;
const maxPayload = 50 * 1024 * 1024;
const invalid = () => new Error('Bản lưu không hợp lệ hoặc không tương thích. Hãy chọn tệp .hoso do hệ thống tạo.');
const stale = () => new Error('Danh mục hoặc yêu cầu giấy tờ đã thay đổi. Không tự gắn dữ liệu cũ vào hồ sơ mới.');
const isBag = (obj: unknown) => obj && typeof obj === 'object' && !Array.isArray(obj);

async function key(password: string, header: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle) throw new Error('Cần trình duyệt hỗ trợ Web Crypto trên HTTPS hoặc localhost.');
  const bytes = encoder.encode(password.normalize('NFC'));
  if (bytes.length > 1024 || Array.from(password.trim().normalize('NFC')).length < 12) {
    throw new Error('Dùng mật khẩu từ 12 ký tự, không tính khoảng trắng ở hai đầu.');
  }
  const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'PBKDF2', hash: 'SHA-256', salt: header.subarray(signature.length, signature.length + 16), iterations: 600000,
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function cipher(header: Uint8Array<ArrayBuffer>) {
  return { name: 'AES-GCM', iv: header.subarray(headerSize - 12), additionalData: header, tagLength: 128 };
}

// A mere refresh timestamp or a new portal ID should not invalidate a draft. Changes to case, order, paper
// requirements, conditional rows or the linked template do require a new review.
async function revision(item: Procedure, rows: Row[], selection: string, groups?: GroupSelection) {
  const forms = item.detail?.forms.map(f => [f.name.trim(), f.url.trim()]).sort();
  const reference = planFor(item, null, 'paper').evidence;
  const input = JSON.stringify([item.id, item.code, item.name, formId(item.code, item.name), selection,
    item.detail?.decision, item.detail?.requirements, forms, rows, ...(reference ? [reference] : []), ...(groups ? [groups, item.detail?.dossiers] : [])]);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(input)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function select(item: Procedure, caseId: number | null, channel: Channel, groups?: GroupSelection) {
  if (!item.detail || !['paper', 'online'].includes(channel) || (caseId !== null && !Number.isSafeInteger(caseId))) throw invalid();
  const plan = planFor(item, caseId, channel, groups);
  if (groups !== undefined && !plan.scope) throw stale();
  const option = plan.groupOptions.find(g => g.index === caseId);
  if (plan.groupOptions.length ? !option : caseId !== null) throw stale();
  if (channel === 'online' && !plan.channels) throw stale();
  const selection = plan.scope?.title || option?.label || (plan.channels ? channel === 'paper' ? 'Trực tiếp hoặc bưu chính' : 'Trực tuyến' : '');
  return { rows: plan.rows, selection };
}

// Save only values the user could edit. Do not serialize raw QR or hidden fields, even
// in encrypted files. Imported values must be reviewed before generating a new document.
function draft(item: Procedure, input: Values, importing: boolean, declaration?: Declaration): Values {
  if (!isBag(input) || Object.keys(input).length > (declaration ? 1200 : 320)) throw invalid();
  const id = formId(item.code, item.name);
  if (!id && !declaration) throw invalid();
  for (const [name, value] of Object.entries(input)) {
    if (!/^[a-zA-Z]\w{0,63}$/.test(name) || name in Object.prototype || typeof value !== 'string' ||
        value.length > 2048 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw invalid();
  }
  if (declaration && !importing) {
    // Ô điền sẵn chưa nằm trong dữ liệu nhập nhưng quyết định các ô phụ thuộc.
    const { fields, values } = evaluate(declaration, input);
    input = { ...input, ...Object.fromEntries(fields.filter(only).map(f => [f.key, values[f.key]])) };
  }
  // Giá trị nay không còn được chọn vẫn đi cùng bản lưu, tờ khai sẽ yêu cầu chọn lại.
  const fields: { key: string; choices?: string[] }[] = declaration ? evaluate(widen(declaration), input).fields : groups(id, input).flatMap(s => s.fields);
  const result: Values = {};
  for (const f of fields) {
    if (!Object.hasOwn(input, f.key)) continue;
    const value = input[f.key];
    if (value && f.choices && !f.choices.includes(value)) throw invalid();
    result[f.key] = value;
  }
  if (importing && Object.keys(result).length !== Object.keys(input).length) throw stale();
  if (importing) {
    // Changing a restored ID must not leave the previous holder's details attached.
    for (const name of Object.keys(result)) {
      if (name.endsWith('Id') && /^\d{12}$/.test(result[name])) result[name.slice(0, -2) + 'Restored'] = '1';
    }
  }
  return result;
}

export async function saveBackup({ item, dossier, caseId, channel, groups }: Snapshot, password: string): Promise<File> {
  const header = crypto.getRandomValues(new Uint8Array(headerSize));
  header.set(signature);
  const secret = await key(password, header);
  const { rows, selection } = select(item, caseId, channel, groups);
  const entries: SavedRow[] = [];
  const files: File[] = [];
  for (const row of rows) {
    const state = dossier[row.key];
    if (!state || state.status === 'missing') continue;
    if (row.blocked) throw invalid();
    if (row.alternatives && state.status !== 'skipped' && !state.reason && !validChoice(row, state.choice)) throw invalid();
    if (state.status === 'selected') {
      if (!validChoice(row, state.choice)) throw invalid();
      entries.push({ key: row.key, kind: 'selected' });
    } else if (row.portal) {
      if (state.status !== 'portal' && state.status !== 'recheck') throw invalid();
      entries.push({ key: row.key, kind: 'portal' });
    } else if (state.status === 'recheck') {
      entries.push(state.reason ? { key: row.key, kind: 'skipped', reason: state.reason } : { key: row.key, kind: 'paper' });
    } else if (state.status === 'generated' || state.status === 'draft') {
      const d = state.declaration;
      if (!row.form && !d || !state.values) throw invalid();
      entries.push({ key: row.key, kind: 'form', values: draft(item, state.values, false, d),
        ...(d ? { form: { id: d.id, version: d.version } } : {}) });
    } else if (state.status === 'paper') {
      entries.push({ key: row.key, kind: 'paper' });
    } else if (state.status === 'skipped') {
      if (!row.canSkip || !state.reason?.trim()) throw invalid();
      entries.push({ key: row.key, kind: 'skipped', reason: state.reason.trim() });
    } else {
      if (!state.files.length) throw invalid();
      const included: SavedFile[] = [];
      for (const file of state.files) {
        if (files.length >= 100) throw new Error('Mỗi bản lưu hỗ trợ tối đa 100 tệp.');
        await checkUpload(file, files);
        files.push(file);
        const name = file.name.length > 255 || /[\\/\p{Cc}\p{Cf}]/u.test(file.name)
          ? 'Giay-to-' + files.length + file.name.slice(file.name.lastIndexOf('.')) : file.name;
        included.push({ name, size: file.size });
      }
      entries.push({ key: row.key, kind: 'files', files: included });
    }
    if (validChoice(row, state.choice)) entries[entries.length - 1].choice = state.choice;
  }
  if (!entries.length || entries.length !== Object.keys(dossier).length) throw stale();
  const manifest: Manifest = {
    id: item.id, code: item.code, caseId, channel, groups, savedAt: new Date().toISOString(),
    revision: await revision(item, rows, selection, groups), entries,
  };
  const metadata = encoder.encode(JSON.stringify(manifest));
  if (metadata.length > maxManifest) throw invalid();
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, metadata.byteLength);
  const plain = await new Blob([length, metadata, ...files]).arrayBuffer();
  const sealed = await crypto.subtle.encrypt(cipher(header), secret, plain);
  return new File([header, sealed], 'Ho-so-' + manifest.savedAt.slice(0, 10) + '.hoso', { type: 'application/octet-stream' });
}

export async function openBackup(file: File, password: string, lookup: (code: string) => Promise<Procedure>,
  load: typeof declarations = declarations): Promise<Restored> {
  if (file.size <= headerSize + 20 || file.size > headerSize + maxManifest + maxPayload + 20) throw invalid();
  const header = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
  if (signature.some((byte, i) => header[i] !== byte)) throw invalid();
  const secret = await key(password, header);
  const plain = await crypto.subtle.decrypt(cipher(header), secret, await file.slice(headerSize).arrayBuffer())
    .catch(() => { throw new Error('Mật khẩu chưa đúng hoặc tệp đã bị thay đổi. Không có dữ liệu nào được nhập.'); });
  const length = new DataView(plain).getUint32(0);
  if (length > maxManifest || length + 4 > plain.byteLength || plain.byteLength - 4 - length > maxPayload) throw invalid();
  let data: Manifest;
  try { data = JSON.parse(utf8.decode(new Uint8Array(plain, 4, length))); } catch { throw invalid(); }
  if (!isBag(data) || typeof data.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.id) ||
      typeof data.code !== 'string' || !/^\d\.\d{6,9}(?:-\w{1,8})?$/.test(data.code) ||
      typeof data.savedAt !== 'string' || !Number.isFinite(Date.parse(data.savedAt)) ||
      !Array.isArray(data.entries) || !data.entries.length) throw invalid();
  const item = await lookup(data.code);
  if (!item || item.code !== data.code) throw stale();
  const { caseId, channel, groups, savedAt } = data;
  const { rows, selection } = select(item, caseId, channel, groups);
  if (data.entries.length > rows.length || data.revision !== await revision({ ...item, id: data.id }, rows, selection, groups)) throw stale();
  const current = data.entries.some(entry => isBag(entry) && entry.form) ? await load(item) : undefined;
  if (current?.failed) throw new Error('Chưa đối chiếu được mẫu tờ khai hiện tại. Kiểm tra kết nối và mở lại tệp.');
  const dossier: Dossier = {};
  const closed: { label: string; reason: string }[] = [];
  const files: File[] = [];
  let offset = 4 + length;
  for (const entry of data.entries) {
    if (!isBag(entry)) throw invalid();
    const row = rows.find(r => r.key === entry.key);
    if (!row || row.blocked || Object.hasOwn(dossier, entry.key)) throw invalid();
    if (entry.choice !== undefined && !validChoice(row, entry.choice)) throw invalid();
    if (row.alternatives && entry.kind !== 'skipped' && entry.choice === undefined) throw invalid();
    if (entry.kind === 'selected' && validChoice(row, entry.choice)) {
      dossier[row.key] = { status: 'selected', files: [] };
    } else if (row.portal) {
      if (entry.kind !== 'portal') throw invalid();
      dossier[row.key] = { status: 'recheck', files: [] };
    } else if (entry.kind === 'form' && entry.form && entry.values) {
      if (!isBag(entry.form)) throw stale();
      const { id } = entry.form;
      const option = current?.options?.get(row.key)?.find(o => o.id === id);
      const declaration = current?.forms.get(row.key) ?? option?.declaration;
      const reason = option?.locked ?? (current?.options?.has(row.key) ? undefined : current?.locked.get(row.key));
      if (!declaration && reason) {
        closed.push({ label: row.label, reason });
        continue;
      }
      if (!declaration || declaration.id !== entry.form.id || declaration.version !== entry.form.version) throw stale();
      dossier[row.key] = { status: 'draft', files: [], declaration, values: draft(item, entry.values, true, declaration) };
    } else if (entry.kind === 'form' && row.form && entry.values) {
      dossier[row.key] = { status: 'draft', files: [], values: draft(item, entry.values, true) };
    } else if (entry.kind === 'files' && Array.isArray(entry.files) && entry.files.length) {
      const attachments: File[] = [];
      for (const info of entry.files) {
        if (!isBag(info) || typeof info.name !== 'string' || info.name.length > 255 || /[\\/\p{Cc}\p{Cf}]/u.test(info.name)
          || files.length >= 100 || !Number.isSafeInteger(info.size) || info.size < 1 || offset + info.size > plain.byteLength) throw invalid();
        const restored = new File([new Uint8Array(plain, offset, info.size)], info.name);
        offset += info.size;
        await checkUpload(restored, files);
        attachments.push(restored); files.push(restored);
      }
      dossier[row.key] = { status: 'attached', files: attachments };
    } else if (entry.kind === 'skipped' && row.canSkip && typeof entry.reason === 'string' && entry.reason.trim() && entry.reason.length <= 180) {
      dossier[row.key] = { status: 'recheck', reason: entry.reason, files: [] };
    } else if (entry.kind === 'paper') {
      dossier[row.key] = { status: 'recheck', files: [] };
    } else throw invalid();
    if (entry.choice !== undefined) dossier[row.key].choice = entry.choice;
  }
  if (offset !== plain.byteLength) throw invalid();
  if (closed.length && !Object.keys(dossier).length) {
    throw new Error('Tờ khai trong bản lưu chưa mở được. ' + closed[0].reason + ' Giữ tệp .hoso này để mở lại khi mẫu được dùng tiếp.');
  }
  return { item, caseId, channel, groups, savedAt, selection, dossier, ...(closed.length ? { closed } : {}) };
}
