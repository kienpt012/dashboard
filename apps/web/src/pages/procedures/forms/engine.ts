import type { CitizenIdentity } from '../identity/card';
import { today, type Values } from './model';
import { fitRows } from './rows';
import { dateWords, moneyWords } from './word';
import { indexed, isoDate, repeatedRow, span, type Condition, type Declaration, type Field, type Fill, type Person } from './schema';
export { parseForm } from './schema';
export type { Declaration } from './schema';

/** Kết quả là undefined khi ngày khai thiếu ngày, tháng nên chưa đủ căn cứ kết luận. */
export function decide(c: Condition, v: Values, now = today()): boolean | undefined {
  if ('all' in c || 'any' in c) {
    const settled = 'any' in c;
    const results = ('any' in c ? c.any : c.all).map(test => decide(test, v, now));
    return results.includes(settled) ? settled : results.includes(undefined) ? undefined : !settled;
  }
  if ('not' in c) {
    const result = decide(c.not, v, now);
    return result === undefined ? undefined : !result;
  }
  if ('filled' in c) return !!v[c.filled]?.trim();
  if ('eq' in c) return (v[c.eq[0]] ?? '') === c.eq[1];
  if ('in' in c) return c.in[1].includes(v[c.in[0]]);
  if ('before' in c) {
    const [a, b] = c.before.map(k => span(v[k]));
    if (!a || !b) return false;
    return a[1] < b[0] || (a[0] < b[1] ? undefined : false);
  }
  if ('atLeast' in c) {
    const amount = (v[c.atLeast[0]] ?? '').replace(/\./g, '');
    return /^\d+$/.test(amount) && Number(amount) >= c.atLeast[1];
  }
  const [key, age, at] = c.ageAtLeast;
  const end = span(at ? v[at] : now);
  const birth = span(v[key]);
  if (!birth || !end) return false;
  const [soonest, latest] = birth.map(day => String(Number(day.slice(0, 4)) + age).padStart(4, '0') + day.slice(4));
  return end[0] >= latest || (end[1] >= soonest ? undefined : false);
}

export function matches(c: Condition, v: Values, now = today()): boolean {
  return decide(c, v, now) === true;
}

export function calculate(m: Fill, v: Values, index = 0): string {
  if (m.when && !matches(m.when, v)) return m.blank ?? '';
  const get = (k: string) => v[k]?.trim() || '';
  function value(): string {
    if ('text' in m) return get(m.text);
    if ('upper' in m) return get(m.upper).toLocaleUpperCase('vi');
    if ('from' in m) return m.from.map(get).find(Boolean) ?? '';
    if ('date' in m) return get(m.date).split('-').reverse().join('/');
    if ('money' in m) return get(m.money).replace(/\D/g, '').replace(/\B(?=(?:\d{3})+$)/g, '.');
    if ('moneyWords' in m) return moneyWords(get(m.moneyWords));
    if ('dateWords' in m) return dateWords(get(m.dateWords));
    if ('dateText' in m) {
      const [year, month, day] = get(m.dateText).split('-');
      return 'ngày ' + (day || '……') + ' tháng ' + (month || '……') + ' năm ' + (year || '………');
    }
    if ('datePart' in m) return get(m.datePart[0]).split('-')[['year', 'month', 'day'].indexOf(m.datePart[1])] ?? '';
    if ('namePart' in m) {
      const [name, part, count] = m.namePart;
      const words = get(name).toLocaleUpperCase('vi').split(/\s+/);
      const family = Math.min(Number(count && get(count)) || 1, words.length - 1);
      return (part === 'family' ? words.slice(0, family) : words.slice(family)).join(' ');
    }
    if ('digits' in m) return get(m.digits[0])[m.digits[1]] ?? '';
    if ('index' in m) return index ? String(index + m.index) : '';
    if ('tick' in m) return matches(m.tick, v) ? m.mark ?? '☒' : m.blank ?? '□';
    return m.join.map(p => typeof p === 'string' ? p : calculate(p, v, index)).filter(Boolean).join(m.separator ?? '');
  }
  return value() || m.blank || '';
}

function validate(f: Field, value: string, needed: boolean) {
  if (!value) return needed ? 'Cần điền ô này.' : undefined;
  if (f.choices && !f.choices.includes(value)) return f.dropped?.includes(value)
    ? 'Nội dung đã chọn trước đây không thuộc thủ tục này. Hãy chọn lại.' : 'Chọn một giá trị trong danh sách.';
  if (f.kind === 'id' && !/^\d{12}$/.test(value)) return 'Số định danh phải có đúng 12 chữ số.';
  if (f.kind === 'phone' && !/^\+?[\d .()-]{6,20}$/.test(value)) return 'Kiểm tra lại số điện thoại.';
  if (f.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Kiểm tra lại địa chỉ email.';
  if (f.partial && !isoDate(value)) {
    const range = span(value);
    if (!range || range[0] < '1800' || !f.allowFuture && range[0] > today()) {
      return 'Kiểm tra tháng, năm. Năm ghi đủ bốn chữ số' + (f.allowFuture ? '.' : ' và không được sau năm nay.');
    }
  } else if (f.kind === 'date' && (!isoDate(value) || value < '1800-01-01' || !f.allowFuture && value > today())) {
    return f.allowFuture ? 'Kiểm tra ngày, tháng và năm.' : 'Kiểm tra ngày, tháng và năm. Ngày không được sau hôm nay.';
  }
  if (f.kind === 'month' || f.kind === 'year') {
    const range = value.length === (f.kind === 'month' ? 7 : 4) ? span(value) : undefined;
    if (!range || range[0] < '1800' || range[0] > (f.allowFuture ? '2200' : today())) {
      return (f.kind === 'month' ? 'Kiểm tra tháng, năm.' : 'Kiểm tra năm.') + ' Năm ghi đủ bốn chữ số'
        + (f.allowFuture ? '.' : ' và không được sau năm nay.');
    }
  }
  if (f.kind === 'time' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return 'Kiểm tra giờ và phút.';
  if (f.kind === 'name' && (!/\p{L}/u.test(value) || /\p{N}/u.test(value))) return 'Kiểm tra họ tên, không nhập số.';
  if (f.kind === 'count' && !/^[1-9]\d{0,8}$/.test(value) && !(f.allowZero && value === '0')) return 'Kiểm tra lại số lượng.';
  if (f.kind === 'money' && !/^(?:[1-9]\d{0,11}|[1-9]\d{0,2}(?:\.\d{3}){1,3})$/.test(value)) return 'Ghi số tiền bằng số, đơn vị đồng.';
}

/** Lựa chọn duy nhất còn lại của thủ tục đang mở, được điền sẵn. */
export function only({ choices, dropped, required }: Pick<Field, 'choices' | 'dropped' | 'required'>) {
  return dropped && required === true && choices?.length === 1 ? choices[0] : '';
}

export type Visible = { id: string; title: string; note?: string; person?: Person; fields: Field[]; collapsed?: boolean };
export function evaluate(d: Declaration, input: Values) {
  const sections: Visible[] = [];
  const values: Values = {};
  const copies = new Map<string, number>();
  const shared = new Set<string>();
  const unsure = new Set<string>();
  const lists = new Map<string, string>();
  for (const original of d.sections) {
    const count = original.repeat ? Math.min(original.repeat.max, Number(values[original.repeat.count]) || 0) : 1;
    const role = d.people.find(p => p.key === original.person);
    for (let i = 1; i <= count; i++) {
      const s = original.repeat ? indexed(original, i) : original;
      const open = s.when ? decide(s.when, values) : true;
      if (open === false) continue;
      const p = role && original.repeat ? indexed(role, i) : role;
      const reuse = p?.share && matches(p.share.when, values) ? p.share.fields : undefined;
      const fields: Field[] = [];
      for (const f of s.fields) {
        const visible = f.when ? decide(f.when, values) : true;
        if (visible === false) continue;
        if (reuse?.[f.key]) {
          values[f.key] = values[reuse[f.key]] || '';
          shared.add(f.key);
          continue;
        }
        fields.push(f);
        if (!open || !visible) unsure.add(f.key);
        lists.set(f.key, p?.list ?? '');
        values[f.key] = input[f.key]?.trim() || only(f);
      }
      copies.set(original.id, i);
      sections.push({ id: s.id, title: s.title, note: reuse ? 'Dùng thông tin người khai ở trên.' : s.note,
        person: p?.card && !reuse ? p : undefined, fields, collapsed: s.collapsed });
    }
  }
  const fields = sections.flatMap(s => s.fields);
  const errors = new Map<string, string>();
  const needed = new Set(fields.filter(f => f.required && !unsure.has(f.key) && (f.required === true || matches(f.required, values))).map(f => f.key));
  const ids = new Map<string, string>();
  for (const f of fields) {
    const value = values[f.key];
    const issue = validate(f, value, needed.has(f.key));
    if (issue) errors.set(f.key, issue);
    else if (value && f.kind === 'id') {
      const owner = lists.get(f.key) + ' ' + value;
      const previous = ids.get(owner);
      if (previous) {
        const message = 'Số định danh trùng với người khác trên tờ khai.';
        errors.set(previous, message);
        errors.set(f.key, message);
      }
      ids.set(owner, f.key);
    }
  }
  for (const s of d.sections) {
    if (s.repeat && Number(values[s.repeat.count]) > s.repeat.max) errors.set(s.repeat.count, 'Tối đa ' + s.repeat.max + ' mục.');
  }
  for (const c of d.checks) {
    if (Object.hasOwn(values, c.field) && !shared.has(c.field) && !errors.has(c.field) &&
      (!c.when || matches(c.when, values)) && decide(c.unless, values) === false) errors.set(c.field, c.message);
  }
  const issues = sections.flatMap(s => s.fields.filter(f => errors.has(f.key)).map(f =>
    ({ key: f.key, label: f.label + ' (' + s.title + ')' })));
  return { sections, fields, values, errors, issues, copies, needed };
}

const cardFields = { Name: 'fullName', Id: 'idNumber', Date: 'dateOfBirth', Gender: 'gender', Issued: 'issueDate', Address: 'address' } as const;
const reference = ['QrAddress', 'QrBirth', 'QrIssued', 'QrGender', 'QrOldId', 'Restored'];

function clearCard(p: Person, v: Values) {
  for (const key of p.addresses ?? []) if (v[p.key + 'Restored'] || v[key] === v[p.key + 'QrAddress']) delete v[key];
  for (const suffix of [...reference, ...Object.keys(cardFields)]) delete v[p.key + suffix];
}

export function changeValue(d: Declaration, prev: Values, key: string, value: string) {
  const next = { ...prev };
  const before = evaluate(d, prev);
  for (const { person: p } of before.sections) {
    if (!p || key !== p.key + 'Id' || value === prev[key]) continue;
    if (prev[p.key + 'Restored'] || Object.hasOwn(prev, p.key + 'QrAddress')) clearCard(p, next);
  }
  next[key] = value;
  const after = evaluate(d, next);
  const keep = new Set(after.fields.map(f => f.key));
  for (const f of before.fields) if (!keep.has(f.key)) delete next[f.key];
  for (const { person: p } of before.sections) {
    if (p && !after.sections.some(s => s.person?.key === p.key)) clearCard(p, next);
  }
  return next;
}

export function applyCard(d: Declaration, prev: Values, p: Person, card: CitizenIdentity): Values {
  const k = p.key;
  const changed = prev[k + 'Id'] ? prev[k + 'Id'] !== card.idNumber :
    prev[k + 'Name'] && prev[k + 'Name'].trim().toLocaleLowerCase('vi') !== card.fullName.toLocaleLowerCase('vi');
  const next: Values = changed && p.primary ? {} : { ...prev };
  clearCard(p, next);
  if (!changed) for (const a of p.addresses ?? []) {
    if (prev[a] && (prev[a] !== prev[k + 'QrAddress'] || prev[a] === card.address)) next[a] = prev[a];
  }
  for (const [suffix, source] of Object.entries(cardFields)) {
    const key = k + suffix;
    if (p.addresses?.includes(key) || !evaluate(d, next).fields.some(f => f.key === key)) continue;
    // Thẻ không cho thông tin này thì giữ nội dung đã khai của đúng người đó.
    next[key] = card[source] || (!changed && prev[key] || '');
  }
  return { ...next, [k + 'QrAddress']: card.address, [k + 'QrBirth']: card.dateOfBirth, [k + 'QrIssued']: card.issueDate,
    [k + 'QrGender']: card.gender, [k + 'QrOldId']: card.oldIdNumber.slice(-4) };
}

const token = /\{\{([a-zA-Z]\w*(?:\{i\}\w*)?)\}\}/g;
export function checkKeys(d: Declaration, xml: string) {
  const used = new Set(Array.from(xml.matchAll(token), m => m[1]));
  if (xml.replace(token, '').includes('{{') || used.size !== Object.keys(d.fill).length ||
      [...used].some(k => !Object.hasOwn(d.fill, k))) throw new Error('Khoá trong tệp Word không khớp khai báo.');
}

export function mergeXml(d: Declaration, xml: string, input: Values) {
  checkKeys(d, xml);
  const { values, copies } = evaluate(d, input);
  const encode = (s: string) => s.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFE\uFFFF]/gu, ' ')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const out: Values = {};
  for (const [k, m] of Object.entries(d.fill)) {
    const s = repeatedRow(d, k);
    if (!s) out[k] = calculate(m, values);
    else {
      const n = copies.get(s.id) ?? 0;
      for (let i = 1; i <= Math.max(1, n); i++) out[indexed(k, i)] = n ? calculate(indexed(m, i), values, i) : m.blank ?? '';
    }
  }
  // Nhân dòng trước khi chèn chữ để dữ liệu nhập không thể sinh thêm khoá.
  const expanded = xml.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g, row => {
    const keys = Array.from(row.matchAll(token), m => m[1]).filter(k => k.includes('{i}'));
    if (!keys.length) return row;
    const s = repeatedRow(d, keys[0]);
    if (!s || keys.some(k => repeatedRow(d, k) !== s)) throw new Error('Dòng lặp không khớp mục.');
    return Array.from({ length: copies.get(s.id) ?? s.repeat?.minRows ?? 1 }, (_, i) => row.replaceAll('{i}', String(i + 1))).join('');
  });
  return fitRows(expanded, out).replace(token, (_, key) => {
    if (!Object.hasOwn(out, key)) throw new Error('Thiếu nguồn điền.');
    return encode(out[key]);
  });
}

export async function fillWord(d: Declaration, data: ArrayBuffer, input: Values) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(data);
  const part = 'word/document.xml';
  const xml = await zip.file(part)?.async('string');
  if (!xml) throw new Error('Không đọc được mẫu Word.');
  zip.file(part, mergeXml(d, xml, input));
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
