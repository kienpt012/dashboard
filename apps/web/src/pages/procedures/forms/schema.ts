import { scopes, type CardScope } from '../identity/card';

export type Condition =
  | { eq: [string, string] } | { in: [string, string[]] } | { filled: string }
  | { before: [string, string] } | { ageAtLeast: [string, number, string?] }
  | { atLeast: [string, number] }
  | { all: Condition[] } | { any: Condition[] } | { not: Condition };
export type Fill = (
  | { text: string } | { upper: string } | { date: string } | { dateText: string } | { dateWords: string }
  | { money: string } | { moneyWords: string }
  | { digits: [string, number] } | { tick: Condition; mark?: string } | { from: string[] }
  | { datePart: [string, 'day' | 'month' | 'year'] } | { index: number }
  /** Họ hoặc chữ đệm và tên, viết hoa. Ô thứ ba là số chữ của họ, để trống là một chữ. */
  | { namePart: [string, 'family' | 'given', string?] }
  | { join: (Fill | string)[]; separator?: string }
) & { when?: Condition; blank?: string };
const kinds = ['text', 'name', 'long', 'date', 'month', 'year', 'time', 'id', 'phone', 'email', 'count', 'money', 'choice', 'address'] as const;
export type Field = {
  key: string; label: string; kind: typeof kinds[number]; choices?: string[]; hint?: string; wide?: boolean;
  required?: boolean | Condition; when?: Condition; allowFuture?: boolean; allowZero?: boolean;
  /** Ô ngày nhận cả tháng, năm hoặc chỉ năm, lưu dạng 1950-02 hoặc 1950. */
  partial?: boolean;
  /** Lựa chọn của thủ tục khác dùng chung mẫu. Chỉ có khi đã thu hẹp theo thủ tục đang mở, không ghi trong tệp khai báo. */
  dropped?: string[];
};
export type Use = {
  procedure: string; title: string; row: string; original?: number; copy?: number;
  /** Tên loại việc để người khai chọn khi nhiều mẫu cùng dùng một dòng giấy tờ. */
  option?: string;
  /** Các giá trị thủ tục này được dùng ở từng ô chọn. */
  limits?: Record<string, string[]>;
};
export type Section = {
  id: string; title: string; person?: string; when?: Condition; fields: Field[];
  note?: string; collapsed?: boolean; repeat?: { count: string; max: number; minRows?: 0 | 1 };
};
export type Person = {
  key: string; label: string; card: boolean; primary?: boolean; scope?: CardScope;
  /** Cùng một người có thể nằm ở hai danh sách khác nhau, chỉ báo trùng số định danh trong một danh sách. */
  list?: string;
  addresses?: string[]; share?: { when: Condition; fields: Record<string, string> };
};
export type Declaration = {
  id: string; version: string; title: string; number: string;
  issuedBy: { code: string; annex: string; url: string; download?: string; date?: string; note?: string };
  validFrom: string; validTo: string | null;
  files: { source: string; template: string };
  uses: Use[];
  people: Person[];
  sections: Section[];
  checks: { field: string; when?: Condition; unless: Condition; message: string }[];
  fill: Record<string, Fill>;
};

function expect(ok: unknown, where: string): asserts ok {
  if (!ok) throw new Error('Khai báo tờ khai không hợp lệ tại ' + where);
}
const string = (v: unknown) => typeof v === 'string' && !!v.trim();
const key = (v: string) => string(v) && /^[A-Za-z]\w{0,63}$/.test(v) && !(v in Object.prototype)
  && !/(?:QrAddress|QrIssued|QrBirth|QrGender|QrOldId|Restored)$/.test(v);
const array = (v: unknown) => Array.isArray(v) && v.length > 0;
export const isoDate = (v: string) => string(v) && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v))
  && new Date(v).toISOString().slice(0, 10) === v;
/** Ngày sớm nhất và muộn nhất ứng với một ngày, một tháng hoặc một năm. */
export function span(v: string | undefined): [string, string] | undefined {
  if (!v) return;
  if (isoDate(v)) return [v, v];
  if (!/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(v)) return;
  const [year, month = '12'] = v.split('-');
  const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return [v.length === 4 ? v + '-01-01' : v + '-01', [year, month, last].join('-')];
}
function object(v: unknown, allowed?: string) {
  expect(v && typeof v === 'object' && !Array.isArray(v), 'đối tượng');
  if (allowed) for (const k of Object.keys(v)) expect(allowed.split(' ').includes(k), k);
}
function flag(v: unknown) {
  expect(v === undefined || typeof v === 'boolean', 'cờ');
}
type Known = Map<string, Field['kind']>;
function rule(c: Condition, fields: Known, depth = 0): void {
  object(c);
  expect(depth < 16 && Object.keys(c).length === 1, 'điều kiện');
  const ref = (k: string) => fields.has(k);
  if ('not' in c) return rule(c.not, fields, depth + 1);
  if ('all' in c || 'any' in c) {
    const list = 'all' in c ? c.all : c.any;
    expect(array(list), 'nhóm điều kiện');
    for (const item of list) rule(item, fields, depth + 1);
    return;
  }
  if ('filled' in c) return expect(ref(c.filled), c.filled);
  const [op, arg] = Object.entries(c)[0];
  expect(Array.isArray(arg) && ref(arg[0]), op);
  if ('ageAtLeast' in c) {
    expect((arg.length === 2 || arg.length === 3 && ref(arg[2])) && Number.isInteger(arg[1]) && arg[1] >= 0, op);
    return;
  }
  if ('atLeast' in c) {
    return expect(arg.length === 2 && ['money', 'count'].includes(fields.get(arg[0])!) && Number.isSafeInteger(arg[1]) && arg[1] >= 0, op);
  }
  expect(arg.length === 2 && (op === 'eq' && typeof arg[1] === 'string' || op === 'before' && ref(arg[1])
    || op === 'in' && array(arg[1]) && arg[1].every(string)), op);
}

function mapping(m: Fill, fields: Known, depth = 0): void {
  object(m, 'when blank text upper date dateText dateWords money moneyWords datePart namePart index digits tick mark from join separator');
  expect(depth < 16 && Object.keys(m).filter(k => !['when', 'blank', 'mark', 'separator'].includes(k)).length === 1, 'hàm điền');
  if (m.when !== undefined) rule(m.when, fields);
  if (m.blank !== undefined) expect(typeof m.blank === 'string', 'blank');
  if ('separator' in m) expect('join' in m && typeof m.separator === 'string', 'separator');
  if ('mark' in m) expect('tick' in m && string(m.mark), 'mark');
  if ('tick' in m) return rule(m.tick, fields);
  if ('index' in m) return expect(Number.isSafeInteger(m.index), 'index');
  if ('datePart' in m) return expect(Array.isArray(m.datePart) && m.datePart.length === 2 &&
    fields.has(m.datePart[0]) && ['year', 'month', 'day'].includes(m.datePart[1]), 'datePart');
  if ('namePart' in m) return expect(Array.isArray(m.namePart) && [2, 3].includes(m.namePart.length) && fields.get(m.namePart[0]) === 'name' &&
    ['family', 'given'].includes(m.namePart[1]) && (m.namePart[2] === undefined || fields.has(m.namePart[2])), 'namePart');
  if ('join' in m) {
    expect(array(m.join), 'join');
    for (const part of m.join) if (typeof part !== 'string') mapping(part, fields, depth + 1);
  } else if ('from' in m) expect(array(m.from) && m.from.every(k => fields.has(k)), 'from');
  else if ('digits' in m) {
    const d = m.digits;
    expect(Array.isArray(d) && d.length === 2 && fields.has(d[0]) && Number.isInteger(d[1]) && d[1] >= 0, 'digits');
  } else {
    const value = 'text' in m ? m.text : 'upper' in m ? m.upper : 'date' in m ? m.date : 'dateText' in m ? m.dateText
      : 'money' in m ? m.money : 'moneyWords' in m ? m.moneyWords : m.dateWords;
    expect(fields.has(value), value);
  }
}

export function indexed<T>(item: T, index: number): T {
  return JSON.parse(JSON.stringify(item).replaceAll('{i}', String(index)));
}

/** Chỉ chấp nhận điều kiện hiện ô phụ thuộc vào những ô đã gặp. */
export function parseForm(input: unknown): Declaration {
  object(input, 'id version title number issuedBy validFrom validTo files uses people sections checks fill');
  const d = input as Declaration;
  expect(string(d.id) && /^[a-z0-9][a-z0-9-]{0,63}$/.test(d.id) && string(d.title) && string(d.number), 'mẫu');
  expect(isoDate(d.version) && isoDate(d.validFrom) && (d.validTo === null || isoDate(d.validTo) && d.validTo >= d.validFrom), 'hiệu lực');
  object(d.issuedBy, 'code annex url download date note');
  expect([d.issuedBy.code, d.issuedBy.annex, d.issuedBy.url].every(string), 'căn cứ');
  for (const url of [d.issuedBy.url, d.issuedBy.download]) {
    if (url !== undefined) expect(string(url) && /^https:\/\/(?:[a-z0-9-]+\.)+(?:gov|chinhphu|cdnchinhphu)\.vn\//i.test(url), 'nguồn');
  }
  if (d.issuedBy.date !== undefined) expect(isoDate(d.issuedBy.date), 'ngày');
  if (d.issuedBy.note !== undefined) expect(string(d.issuedBy.note), 'ghi chú');
  object(d.files, 'source template');
  for (const hash of [d.files.source, d.files.template]) expect(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), 'SHA-256');
  expect(array(d.uses) && array(d.sections) && Array.isArray(d.people) && Array.isArray(d.checks), 'danh sách');
  for (const u of d.uses) {
    object(u, 'procedure title row original copy option limits');
    expect(string(u.title) && string(u.row) && string(u.procedure) && /^\d\.\d{6,9}$/.test(u.procedure), 'giấy tờ');
    for (const n of [u.original, u.copy]) if (n !== undefined) expect(Number.isSafeInteger(n) && n >= 0, 'số bản');
    if (u.option !== undefined) expect(string(u.option) && u.option.length <= 60, 'loại việc');
  }
  const fields: Known = new Map(), ids = new Set<string>(), people = new Set<string>();
  const expanded: Field[] = [];
  const references = new Set<string>();
  for (const s of d.sections) {
    object(s, 'id title note collapsed when repeat person fields');
    if (s.repeat !== undefined) {
      object(s.repeat, 'count max minRows');
      expect(s.repeat.minRows === undefined || [0, 1].includes(s.repeat.minRows), 'số dòng trống');
      expect(fields.has(s.repeat.count) && Number.isInteger(s.repeat.max) && s.repeat.max >= 1 && s.repeat.max <= 100, 'mục lặp');
    }
    for (let i = 1; i <= (s.repeat?.max ?? 1); i++) {
      const section = s.repeat ? indexed(s, i) : s;
      expect(string(section.id) && !ids.has(section.id) && string(section.title) && array(section.fields), 'mục');
      ids.add(section.id);
      if (section.note !== undefined) expect(string(section.note), 'chú thích');
      flag(section.collapsed);
      if (section.person !== undefined) references.add(section.person);
      if (section.when !== undefined) rule(section.when, fields);
      for (const f of section.fields) {
        object(f, 'key label kind choices hint wide required when allowFuture allowZero partial');
        expect(key(f.key) && !fields.has(f.key) && string(f.label) && kinds.includes(f.kind), 'ô ' + f.key);
        if (f.kind === 'choice') expect(array(f.choices) && f.choices!.every(string) && new Set(f.choices).size === f.choices!.length, f.key);
        else expect(f.choices === undefined, f.key);
        if (f.hint !== undefined) expect(string(f.hint), f.key);
        for (const b of [f.wide, f.allowFuture, f.allowZero, f.partial]) flag(b);
        expect(!f.partial || f.kind === 'date', f.key);
        if (f.when !== undefined) rule(f.when, fields);
        fields.set(f.key, f.kind);
        expanded.push(f);
      }
    }
  }
  expect(fields.size <= 1000, 'số ô');
  const choices = new Map(d.sections.flatMap(s => s.fields).filter(f => f.kind === 'choice').map(f => [f.key, f.choices!]));
  for (const { limits } of d.uses) {
    if (limits === undefined) continue;
    object(limits);
    expect(Object.keys(limits).length, 'giới hạn lựa chọn');
    for (const [k, list] of Object.entries(limits)) {
      expect(choices.has(k) && array(list) && new Set(list).size === list.length && list.every(v => choices.get(k)!.includes(v)), 'giới hạn ' + k);
    }
  }
  const partial = new Set(expanded.filter(f => f.partial).map(f => f.key));
  for (const f of expanded) if (f.required !== undefined && typeof f.required !== 'boolean') rule(f.required, fields);
  for (const person of d.people) {
    object(person, 'key label card primary scope list addresses share');
    const repeat = d.sections.find(s => s.person === person.key)?.repeat;
    for (let i = 1; i <= (repeat?.max ?? 1); i++) {
      const p = repeat ? indexed(person, i) : person;
      expect(key(p.key) && !people.has(p.key) && references.has(p.key) && string(p.label) && typeof p.card === 'boolean', 'người');
      people.add(p.key);
      flag(p.primary);
      if (p.list !== undefined) expect(string(p.list), 'danh sách');
      if (p.scope !== undefined) expect(Object.hasOwn(scopes, p.scope), 'phạm vi thẻ');
      if (p.addresses !== undefined) expect(Array.isArray(p.addresses) && p.addresses.every(k => fields.has(k)), 'địa chỉ');
      if (p.share !== undefined) {
        object(p.share, 'when fields');
        rule(p.share.when, fields);
        object(p.share.fields);
        for (const [to, from] of Object.entries(p.share.fields)) {
          expect(fields.has(to) && fields.has(from) && to !== from && partial.has(to) === partial.has(from), 'dùng chung');
        }
      }
    }
  }
  expect(people.size === references.size && d.people.filter(p => p.primary).length <= 1, 'vai trò');
  for (const c of d.checks) {
    object(c, 'when field unless message');
    expect(fields.has(c.field) && string(c.message), 'đối chiếu');
    if (c.when !== undefined) rule(c.when, fields);
    rule(c.unless, fields);
  }
  object(d.fill);
  expect(Object.keys(d.fill).length, 'bảng điền');
  for (const [name, m] of Object.entries(d.fill)) {
    const section = repeatedRow(d, name);
    if (name.includes('{i}')) expect(section, name);
    for (let i = 1; i <= (section?.repeat?.max ?? 1); i++) {
      expect(key(section ? indexed(name, i) : name), name);
      mapping(section ? indexed(m, i) : m, fields);
    }
  }
  return d;
}

export function repeatedRow(d: Declaration, name: string) {
  return d.sections.find(s => s.repeat && s.id.includes('{i}') && name.startsWith(s.id));
}
