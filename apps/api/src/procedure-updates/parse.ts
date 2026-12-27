import { SaxesParser } from 'saxes';
import { SourceError } from './http';
import { latin } from './relations';
import { clean } from './shared';

const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decode(value: string) {
  return value.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (raw, hex, dec, name) => {
    if (name) return named[name.toLowerCase()] ?? raw;
    const point = hex ? parseInt(hex, 16) : Number(dec);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  });
}

export const plain = (html: string) => clean(decode(html.replace(/<[^>]*>/g, ' ')));

export function page(data: Buffer) {
  return data.toString('utf8').replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
}

/** Ngày của nguồn về dạng dd/mm/yyyy như danh mục gốc. */
export function day(value: string | undefined) {
  const match = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(value ?? '');
  if (!match) return undefined;
  const [d, m, y] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
  return String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y;
}

export const yearOf = (value: string) => Number(value.slice(-4));

/** Đọc bảng thuộc tính dạng nhãn rồi giá trị; thiếu nhãn thì trả chuỗi rỗng. */
export function attributes(html: string, labels: string[]) {
  const names = new Map(labels.map(label => [label.toLowerCase(), label]));
  const found: Record<string, string> = Object.fromEntries(labels.map(label => [label, '']));
  let current = '';
  for (const part of html.split(/<[^>]*>/)) {
    const text = clean(decode(part));
    if (!text) continue;
    const label = names.get(text.replace(/\s*:$/, '').toLowerCase());
    if (label !== undefined) current = label;
    else if (current) found[current] = clean(found[current] + ' ' + text);
  }
  return found;
}

export function feed(data: Buffer) {
  const items: { title: string; link: string; summary: string; date: Date }[] = [];
  let row: Record<string, string> | undefined, tag = '';
  const parser = new SaxesParser();
  parser.on('error', () => { throw new SourceError('BAD_FORMAT'); });
  parser.on('doctype', () => { throw new SourceError('BAD_FORMAT'); });
  parser.on('opentag', ({ name }) => {
    if (name === 'item') row = {};
    tag = name;
  });
  const add = (text: string) => { if (row && tag) row[tag] = (row[tag] ?? '') + text; };
  parser.on('text', add);
  parser.on('cdata', add);
  parser.on('closetag', ({ name }) => {
    tag = '';
    if (name !== 'item' || !row) return;
    items.push({ title: clean(row.title ?? ''), link: clean(row.link ?? ''), summary: clean(row.description ?? ''), date: new Date(row.pubDate ?? '') });
    row = undefined;
  });
  parser.write(data.toString('utf8')).close();
  if (!items.length || items.some(item => !item.link)) throw new SourceError('BAD_FORMAT');
  return items;
}

/** Số hiệu không dấu, dùng để so giữa các nguồn: "Số 09/2026/NĐ-CP" và "9-2026-nd-cp" cho cùng một chuỗi. */
export function slug(code: string) {
  return latin(code).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd').replace(/^\s*so\s+/, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^0+(?=\d)/, '');
}

/** Số hiệu có năm hoặc khoá Quốc hội là duy nhất, kể cả dạng 66.7/2025/NQ-CP. */
export const yearly = /^\d+(?:-\d+)?-(?:19|20)\d\d-|-(?:qh|ubtvqh)\d+$/;
/** Số hiệu không ghi năm có thể lặp lại, phải kèm ngày ban hành. */
export function identity(code: string, issued: string) {
  const key = slug(code);
  return yearly.test(key) ? key : key + '|' + issued;
}
