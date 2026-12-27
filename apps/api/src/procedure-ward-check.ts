import { BadRequestException } from '@nestjs/common';
import type { LawRecord, ProcedureStore, StoredProcedure } from './procedure-store';
import type { Row } from './procedure-summary';
import { plain, vietnamTime } from './procedure-updates/shared';
import { containsIdentityData } from './procedures-source';
import { type Place, WARD_RULES, type WardBasis, type WardContent, type WardRule } from './procedure-ward';

const PLACES: Record<Place, true> = { phuong: true, 'cong-an-phuong': true, 'quan-su-phuong': true, 'cong-chung': true, 'truc-tuyen': true,
  'thanh-pho': true, 'trung-uong': true, 'tinh-khac': true, 'nuoc-ngoai': true, 'noi-bo': true };
const labels = { short: 'Tên gọi ngắn', say: 'Cách gọi', confuse: 'Dễ nhầm', place: 'Nơi nộp', due: 'Khi nào làm', time: 'Thời hạn', fee: 'Lệ phí' };
const PUBLICATION = 'cong-bo';

const bad = (message: string) => new BadRequestException(message);
const clean = (value: string) => plain(value).replace(/\s+/g, ' ');
const letters = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');

function record(value: unknown, name: string, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad(name + ' không đúng cấu trúc.');
  const strange = Object.keys(value).find(key => !keys.includes(key));
  if (strange) throw bad(name + ' có mục không dùng được: ' + strange.slice(0, 40) + '.');
  return value as Record<string, unknown>;
}

function list(value: unknown, name: string, min: number, max: number) {
  if (!Array.isArray(value)) throw bad(name + ' phải là danh sách.');
  if (value.length < min) throw bad(name + ' cần ít nhất ' + min + ' dòng.');
  if (value.length > max) throw bad(name + ' tối đa ' + max + ' dòng.');
  return value as unknown[];
}

/** Chữ hiện cho người dân. */
function text(value: unknown, name: string, min: number, max: number) {
  if (typeof value !== 'string') throw bad(name + ' chưa có nội dung.');
  const result = clean(value);
  if (result.length < min) throw bad(result ? name + ' cần ít nhất ' + min + ' ký tự.' : name + ' chưa có nội dung.');
  if (result.length > max) throw bad(name + ' tối đa ' + max + ' ký tự.');
  // Số tiền từ trăm triệu có đủ chín chữ số nhưng không phải số giấy tờ.
  if (containsIdentityData(result.replace(/\d{1,3}(?:\.\d{3})+ đồng/gu, ''))) throw bad(name + ' không được có số giấy tờ hoặc số điện thoại.');
  return result;
}

const optional = (value: unknown, name: string, max: number) => value === undefined || value === null || value === '' ? undefined : text(value, name, 1, max);

const negative = /(?:^|[^\d\s])\s*[-−–]\s*\d/u;
const DAY = 24, YEAR = 365 * DAY;
const units: Record<string, number> = { 'phút': 1 / 60, 'giờ': 1, 'ngày': DAY, 'tháng': 30 * DAY, 'năm': YEAR };

function checkTime(value: string, name: string, longest: number, needed: boolean) {
  if (negative.test(value)) throw bad(name + ' không được là số âm: "' + value + '".');
  const spans = [...value.matchAll(/(\d+(?:[.,]\d+)?)\s*(phút|giờ|ngày|tháng|năm)(?!\p{L})/giu)];
  if (needed && !spans.length && !/^(?:trong ngày|ngay |nửa ngày)/iu.test(value)) {
    throw bad(name + ' phải ghi số kèm đơn vị, ví dụ "3 ngày làm việc" hoặc "Trong ngày".');
  }
  for (const [, amount, unit] of spans) {
    const hours = Number(amount.replace(',', '.')) * units[unit.toLowerCase()];
    if (!(hours > 0) || hours > longest) throw bad(name + ' không hợp lý: "' + value + '".');
  }
}

/** Trả lại cách ghi thống nhất: số tiền có dấu chấm ngăn hàng nghìn. */
function checkFee(value: string, name: string) {
  if (negative.test(value)) throw bad(name + ' không được là số âm: "' + value + '".');
  if (/^(?:miễn (?:lệ )?phí|không thu)/iu.test(value) || /^theo \p{L}/iu.test(value)) return value;
  const percent = /^(\d+(?:[.,]\d+)?)\s*%\s+\p{L}/u.exec(value);
  if (percent) {
    const amount = Number(percent[1].replace(',', '.'));
    if (!(amount > 0) || amount > 100) throw bad(name + ' không hợp lý: "' + value + '".');
    return value;
  }
  const money = /^(\d{1,3}(?:\.\d{3})+|\d+)\s*đồng(\s*\/\s*\p{L}[\p{L}\s/]*)?$/iu.exec(value);
  if (!money) throw bad(name + ' phải ghi số tiền, ví dụ "50.000 đồng" hoặc "Miễn lệ phí".');
  const amount = Number(money[1].replaceAll('.', ''));
  if (amount > 100_000_000) throw bad(name + ' không hợp lý: "' + value + '".');
  return String(amount).replace(/\B(?=(\d{3})+$)/g, '.') + ' đồng' + (money[2] ? '/' + clean(money[2].replace('/', '')) : '');
}

const isoDate = (value: string) => {
  const [day, month, year] = value.split('/');
  return year && [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
};
const dayBefore = (value: string) => new Date(Date.parse(value) - 86400_000).toISOString().slice(0, 10);

type Context = { store: ProcedureStore; found: StoredProcedure; today: string; laws: Map<string, Promise<LawRecord | null>> };

async function checkBasis(value: unknown, name: string, { store, found, today, laws }: Context): Promise<WardBasis> {
  // Tên, số hiệu, ngày hết hiệu lực luôn lấy lại từ kho, không nhận từ người gửi.
  const row = record(value, name, ['law', 'at', 'quote', 'code', 'name', 'until']);
  const law = typeof row.law === 'string' ? row.law.trim() : '';
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(law)) throw bad(name + ' chưa chọn văn bản.');
  const at = text(row.at, name + ', điều khoản', 2, 160), quote = optional(row.quote, name + ', câu trích', 600);
  if (law === PUBLICATION) {
    if (!quote) throw bad(name + ' lấy từ bản công bố thì cần câu trích.');
    if (!letters(JSON.stringify(found.item.detail ?? {}).replace(/\\[nrt]/g, ' ')).includes(letters(quote))) throw bad(name + ': câu trích không có trong bản công bố của thủ tục.');
    return { law, at, quote };
  }
  if (!laws.has(law)) laws.set(law, store.law(law));
  const document = await laws.get(law)!;
  if (!document) throw bad(name + ' không có trong kho văn bản.');
  const code = document.code;
  if (/^(?:hết hiệu lực toàn bộ|không còn phù hợp|ngưng hiệu lực)$/iu.test(document.status)) throw bad(name + ': văn bản ' + code + ' đã hết hiệu lực.');
  const starts = isoDate(document.effective ?? '');
  if (document.status === 'Chưa có hiệu lực' || starts && starts > today) throw bad(name + ': văn bản ' + code + ' chưa có hiệu lực.');
  const known = WARD_RULES.flatMap(kind => found.base[kind]?.basis ?? []).find(basis => basis.law === law);
  const ends = isoDate(document.expires ?? ''), until = known?.until ?? (ends ? dayBefore(ends) : undefined);
  if (until && until < today) throw bad(name + ': văn bản ' + code + ' đã hết hiệu lực.');
  if (quote && document.text && !letters(document.text).includes(letters(quote))) throw bad(name + ': câu trích không có trong văn bản ' + code + '.');
  const title = known?.name ?? (/^(?:bộ )?luật$/iu.test(document.kind) ? document.title : document.kind + ' ' + code);
  return { law, at, ...(quote && { quote }), code: known?.code ?? code, name: title, ...(until && { until }) };
}

async function checkRule(value: unknown, kind: typeof WARD_RULES[number], context: Context): Promise<WardRule> {
  const name = labels[kind], rule = record(value, name, ['rows', 'note', 'until', 'basis']);
  const rows = list(rule.rows, name, 1, 6).map((item, i, all): Row => {
    const place = all.length > 1 ? name + ' dòng ' + (i + 1) : name, row = record(item, place, ['value', 'label']);
    let shown = text(row.value, place, 2, 120);
    if (kind === 'fee') shown = checkFee(shown, place);
    else checkTime(shown, place, kind === 'time' ? 2 * YEAR : 10 * YEAR, kind === 'time');
    const label = optional(row.label, place + ', phần áp dụng cho', 200);
    return { value: shown, ...(label && { label }) };
  });
  const note = optional(rule.note, name + ', ghi chú', 400), basis: WardBasis[] = [];
  for (const item of list(rule.basis, name + ', căn cứ', 1, 6)) basis.push(await checkBasis(item, name + ', căn cứ ' + (basis.length + 1), context));
  const until = rule.until === undefined || rule.until === null || rule.until === '' ? undefined : rule.until;
  if (until !== undefined) {
    if (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until)) || new Date(until).toISOString().slice(0, 10) !== until) throw bad(name + ', ngày áp dụng cuối không hợp lệ.');
    if (until < context.today) throw bad(name + ', ngày áp dụng cuối đã qua.');
  }
  return { rows, ...(note && { note }), ...(until && { until: until as string }), basis };
}

/** Kiểm nội dung phường sửa trước khi lưu và một lần nữa trước khi công bố. Trả về bản đã chuẩn hoá. */
export async function checkWardContent(input: unknown, code: string, store: ProcedureStore, now = new Date()): Promise<WardContent> {
  const found = store.find(code)!, value = record(input, 'Nội dung', Object.keys(labels)), result: WardContent = {};
  const context: Context = { store, found, today: vietnamTime(now).toISOString().slice(0, 10), laws: new Map() };
  if (value.short !== undefined) result.short = text(value.short, labels.short, 3, 90);
  if (value.say !== undefined) {
    const seen = new Set<string>();
    result.say = list(value.say, labels.say, 1, 40).map((item, i) => {
      const name = labels.say + ' dòng ' + (i + 1), said = text(item, name, 3, 160), key = letters(said);
      if (!key) throw bad(name + ' chưa có nội dung.');
      if (seen.has(key)) throw bad(name + ' trùng với dòng trước: "' + said + '".');
      seen.add(key);
      return said;
    });
  }
  if (value.confuse !== undefined) {
    const seen = new Set<string>();
    result.confuse = list(value.confuse, labels.confuse, 0, 6).map((item, i) => {
      const name = labels.confuse + ' dòng ' + (i + 1), row = record(item, name, ['code', 'why']), other = typeof row.code === 'string' ? row.code.trim() : '';
      if (!store.find(other)) throw bad(name + ' không tìm thấy thủ tục có mã này.');
      if (other === code) throw bad(name + ' đang chọn chính thủ tục này.');
      if (seen.has(other)) throw bad(name + ' trùng thủ tục với dòng trước.');
      seen.add(other);
      return { code: other, why: text(row.why, name + ', điểm khác nhau', 5, 200) };
    });
  }
  if (value.place !== undefined) {
    const row = record(value.place, labels.place, ['value', 'quote']);
    if (typeof row.value !== 'string' || !Object.hasOwn(PLACES, row.value)) throw bad(labels.place + ' không hợp lệ.');
    result.place = { value: row.value as Place, quote: text(row.quote, labels.place + ', căn cứ', 5, 400) };
  }
  for (const kind of WARD_RULES) {
    if (value[kind] === null) result[kind] = null;
    else if (value[kind] !== undefined) result[kind] = await checkRule(value[kind], kind, context);
  }
  if (!Object.keys(result).length) throw bad('Chưa có nội dung nào được sửa.');
  return result;
}
