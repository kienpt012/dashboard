import type { Detail } from './procedures-source';

type Method = Detail['methods'][number];
export type Row = { value: string; label?: string };
export type Basis = { name: string; code: string; at?: string; id?: string; url?: string };
/** `from`: bản công bố hay văn bản quy định mức; rỗng khi bản công bố không ghi. `old`: mức của tỉnh cũ còn áp dụng. */
export type Answer = { rows: Row[]; from: 'source' | 'law' | ''; note?: string; basis?: Basis[]; old?: boolean };
/** `due`: hạn mà người dân phải đi làm, khác với `time` là thời hạn cơ quan trả kết quả. */
export type Summary = { due?: Answer; time: Answer; fee: Answer; channels: string[] };

/** Mức do phường bổ sung khi bản công bố thiếu hoặc khó đọc; mỗi mức kèm câu trích của văn bản, hoặc của chính bản công bố (`cong-bo`). */
export type Rule = { codes: string[]; rows: Row[]; note?: string; confirm?: boolean; until?: string; basis: { law: string; at: string; quote?: string }[] };
/** `until` của văn bản: ngày cuối còn hiệu lực; quá ngày đó mọi mức dựa vào văn bản này tự ngừng hiện. */
export type Supplement = { reviewed: string; laws: Record<string, { code: string; name: string; id: string; url?: string; until?: string }>; due?: Rule[]; time: Rule[]; fee: Rule[] };

const unique = <T>(list: T[]) => [...new Set(list)];
const clean = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim();
const sentence = (value: string) => {
  const text = clean(value).replace(/^[-+*•(;,.\s]+/, '').replace(/[\s;,.:]+$/, '');
  return text.charAt(0).toLocaleUpperCase('vi') + text.slice(1);
};
const shorten = (value: string, max = 120) => value.length <= max ? value : value.slice(0, value.lastIndexOf(' ', max)) + '…';
const channel = (name: string) => /tuyến/i.test(name) ? 'Trực tuyến' : /bưu/i.test(name) ? 'Qua bưu chính' : 'Trực tiếp';

const span = /(\d+(?:[,.]\d+)?)\s*(ngày|giờ|tháng|phút)( làm việc)?/iu;
const instant = /ngay trong ngày|trong ngày (?:làm việc|tiếp nhận)|ngay (?:sau )?khi (?:tiếp )?nhận/iu;
const hours = (value: string) => {
  const [, n, unit] = span.exec(value)!;
  return Number(n.replace(',', '.')) * { 'phút': 1 / 60, 'giờ': 1, 'ngày': 24, 'tháng': 720 }[unit.toLowerCase()]!;
};
const spell = (value: string) => value.replace(/^0,5 ngày/, 'Nửa ngày');
/** Mức kéo dài của xã đảo, vùng khó khăn không áp dụng cho phường. */
const remote = /xã đảo|xã miền núi|kinh tế - xã hội khó khăn/iu;

/** Phần nói mức này dành cho ai, ví dụ "nhà ở riêng lẻ của hộ gia đình, cá nhân". */
function labelOf(description: string, value: string) {
  const parts = clean(description).split(/(?<=\.)\s+|;?\s+(?=[-+*]\s)/).map(sentence).filter(Boolean);
  const amount = Number(span.exec(value)?.[1].replace(',', '.'));
  const same = parts.filter(p => [...p.matchAll(new RegExp(span, 'giu'))].some(m => Number(m[1]) === amount));
  const named = (list: string[]) => list.find(p => /đối với|trường hợp/iu.test(p) && !/đủ điều kiện/iu.test(p));
  const part = named(same) ?? named(parts) ?? same[0] ?? parts[0] ?? '';
  const after = /(?:đối với(?: các)?(?: trường hợp)?|với(?: các)? trường hợp|trường hợp)\s+(.+?)(?=,?\s*(?:kể từ|tính từ|thì|là không quá|không quá|là \d|:|\(|$))/iu.exec(part)?.[1];
  const before = /^(.+?)[:,]?\s*(?:là\s+)?(?:không quá|tối đa|trong thời hạn|thực hiện ngay|kể từ|\d+\s*(?:ngày|giờ))/iu.exec(part)?.[1]
    ?.replace(/^thời (?:gian|hạn)\s*(?:thực hiện|giải quyết)?\s*(?:việc\s+)?/iu, '');
  if (after && /^còn lại$/iu.test(clean(after))) return 'Các trường hợp còn lại';
  if (!after && /^trong(?: thời hạn)?$/iu.test(before ?? '')) return '';
  return sentence(after ?? before ?? (span.test(part) || /^kể từ/iu.test(part) ? '' : part));
}

function timeOf(methods: Method[]): Answer {
  const rows = methods.map(m => ({ value: clean(m.time ?? ''), way: channel(m.name), about: m.description ?? '' }))
    .filter(r => span.test(r.value) && !remote.test(r.about));
  const values = unique(rows.map(r => r.value)).sort((a, b) => hours(a) - hours(b));
  if (!values.length) return { rows: [], from: '' };
  // "1 ngày" và "1 ngày làm việc" cùng một mức thì lấy cách ghi chặt hơn.
  const levels = values.filter(v => v.includes('làm việc') || !values.includes(v + ' làm việc'));
  if (levels.length === 1) return { rows: [{ value: spell(levels[0]) }], from: 'source' };
  const labels = levels.map(v => {
    const list = rows.filter(r => r.value === v).map(r => ({ text: labelOf(r.about, v), exact: /đối với|trường hợp/iu.test(r.about) }));
    return (list.find(l => l.exact && l.text) ?? list.find(l => l.text))?.text ?? '';
  });
  const ways = levels.map(v => unique(rows.filter(r => r.value === v).map(r => r.way)).join(', '));
  const vague = levels.length > 5 || labels.some(l => /quy định tại (?:điểm|khoản|điều)/iu.test(l));
  if (vague || (labels.some(l => !l) && new Set(ways).size < levels.length)) {
    return { rows: [{ value: 'Từ ' + levels[0].replace(/ (?:ngày|giờ|tháng).*/, '') + ' đến ' + levels.at(-1), label: 'Tuỳ trường hợp, xem mục Cách thực hiện' }], from: 'source' };
  }
  return { rows: levels.map((value, i) => ({ value: spell(value), label: shorten(labels[i] || ways[i]) })), from: 'source' };
}

/** Thời hạn trong câu văn: "ngày 10 tháng 3" là ngày tháng, không phải 10 tháng. */
const limit = new RegExp('(?<![\\d.,])(?<!ngày )' + span.source, 'iu');
const days = /(?<![\d.,])(?<!ngày )(\d+(?:[,.]\d+)?)\)? (ngày|tháng)( làm việc)?/giu;
/**
 * Ô thời hạn để trống hoặc ghi "Xem phần mô tả" thì thời hạn nằm trong phần mô tả của cách nộp. Chỉ có một mức nêu ngay đầu
 * câu mới lấy ra được; còn lại chỉ người dân tới chỗ ghi đủ.
 */
function timeInNotes(methods: Method[]): Answer {
  const notes = unique(methods.map(m => clean(m.description ?? '')).filter(note => note.match(days)));
  if (!notes.length) return { rows: [], from: '' };
  const spans = unique(notes.flatMap(note => note.match(days)!.map(s => s.replace(')', '').replace(/^0(?=\d)/, '').toLowerCase())));
  const plain = notes.every(note => /^(?:thời hạn(?: giải quyết)?:? )?(?:trong (?:vòng|thời hạn) |không quá |tối đa )?\d+ (?:ngày|tháng)/iu.test(note));
  return { rows: [spans.length === 1 && plain ? { value: spans[0] } : { value: 'Tuỳ trường hợp', label: 'Xem mục Cách thực hiện' }], from: 'source' };
}

/** Hạn đặt cho người nộp, hoặc khoảng thời gian không tính vào thời hạn giải quyết. */
const notReply = /không tính vào|khắc phục|^[-+\s]*(?:bước \d+[:.] )?(?:người|cá nhân|tổ chức|doanh nghiệp|cơ sở)[^,;:]{0,80} nộp (?:\d+ bộ )?hồ sơ/iu;

/** Câu nêu thời hạn trả kết quả trong phần trình tự, khi các cách nộp không ghi. */
function timeInSteps(steps: string[]): Answer {
  const parts = steps.flatMap(s => s.split(/\n|(?<=[.;])\s+(?=[\p{Lu}(+-])/u)).map(clean).filter(p => (limit.test(p) || instant.test(p)) && !notReply.test(p));
  const rank = (p: string) => (/thời hạn giải quyết/iu.test(p) ? 4 : 0) + (/trả kết quả|cấp (?:giấy|bản sao|trích lục)/iu.test(p) ? 2 : 0)
    - (/xác minh|xác nhận|phản hồi|bổ sung|niêm yết|thông báo/iu.test(p) ? 3 : 0) - (p.length > 320 ? 1 : 0);
  const best = parts.map(text => ({ text, score: rank(text) })).sort((a, b) => b.score - a.score)[0];
  if (!best || best.score <= 0) return { rows: [], from: '' };
  // "nhận hồ sơ sau 15 giờ thì trả trong ngày làm việc tiếp theo": 15 giờ là mốc trong ngày, không phải thời hạn.
  const late = /sau (\d{1,2}) giờ(?! làm việc).*?ngày làm việc tiếp theo/iu.exec(best.text);
  if (late) return { rows: [{ value: 'Trong ngày', label: 'Nhận hồ sơ sau ' + late[1] + ' giờ thì trả kết quả trong ngày làm việc tiếp theo' }], from: 'source' };
  const value = limit.exec(best.text)?.[0] ?? 'Trong ngày';
  return { rows: [{ value: sentence(value.replace(/^0(\d)/, '$1')), label: shorten(sentence(best.text), 200) }], from: 'source' };
}

const unit = '(?:Việt Nam Đồng|VNĐ|VND|đồng|đ)(?![\\p{L}])';
const money = (value: string) => value.replace(new RegExp('(\\d)\\s*' + unit, 'giu'), '$1 đồng');
/** Mức ghi ngày kết thúc đã qua thì không dùng nữa. */
const ended = (value: string, today: string) => [...value.matchAll(/đến hết ngày\s+(\d{1,2})(?:\/| tháng )(\d{1,2})(?:\/| năm )(\d{4})/giu)]
  .some(([, d, m, y]) => [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-') < today);

type Fee = Row & { way: string; cite?: 'city' | 'ministry'; free?: string };
function feeLine(raw: string): Omit<Fee, 'way'> | null {
  const text = clean(raw).replace(/^\((.*)\)$/u, '$1');
  if (/^phí cấp bản sao/iu.test(text)) return null;
  if (/^(?:miễn (?:phí|lệ phí)|không thu|không mất|không phải nộp)/iu.test(text)) return { value: 'Miễn lệ phí' };
  const priced = new RegExp('^([\\d.,]+)\\s*(' + unit + '|USD)\\s*(?:·\\s*)?(.*)$', 'iu').exec(text);
  if (!priced) {
    if (/hội đồng nhân dân|luật phí và lệ phí/iu.test(text)) return { value: '', cite: 'city' };
    if (/bộ tài chính|TT-BTC/iu.test(text)) return { value: '', cite: 'ministry' };
    return /\d/.test(text) ? { value: shorten(money(sentence(text)), 160) } : null;
  }
  let amount = priced[1] + (priced[2].toUpperCase() === 'USD' ? ' USD' : ' đồng');
  const rest = money(clean(priced[3])), split = rest.search(/miễn (?:phí|lệ phí)/iu);
  const free = split >= 0 ? shorten(sentence(rest.slice(split)), 260) + '.' : undefined;
  let about = (split >= 0 ? rest.slice(0, split) : rest).replace(/^[-+\s]+/, '').replace(/^(?:(?:mức thu )?lệ phí|mức thu)\s*:\s*/iu, '');
  if (about.startsWith('/')) return { value: amount + about, free };
  // Nguồn có chỗ gõ thiếu số 0: ưu tiên số tiền viết trong lời dẫn.
  const told = /^([\d.]+ đồng)(?:\s*\/\s*([\p{L} /]{2,40}))?(?=[^\p{L}]|$)/iu.exec(about);
  if (told) { amount = told[1] + (told[2] ? '/' + clean(told[2]).toLocaleLowerCase('vi') : ''); about = about.slice(told[0].length); }
  about = about.replace(new RegExp('\\s*(?:thu|là|:)?\\s*' + amount.replace(/[.]/g, '\\.') + '(?:/[^.;,]{0,60})?', 'iu'), '');
  if (/^(?:mức lệ phí cụ thể do|theo quy định)/iu.test(sentence(about))) return { value: '', cite: 'city' };
  return { value: amount, label: shorten(sentence(about)) || undefined, free };
}

function feeOf(methods: Method[], today: string): Answer {
  const all: Fee[] = methods.flatMap(m => m.fees.filter(f => !ended(f, today)).flatMap(f => {
    const line = feeLine(f);
    return line ? [{ ...line, way: channel(m.name) }] : [];
  }));
  // Mức bằng USD dành cho cơ quan đại diện ở nước ngoài.
  const local = all.some(r => r.value.includes(' đồng'));
  const priced = all.filter(r => r.value && !(local && r.value.includes('USD')));
  if (!priced.length) {
    const cite = all[0]?.cite;
    if (!cite) return { rows: [], from: '' };
    return { rows: [{ value: 'Chưa ghi số tiền', label: 'Theo ' + (cite === 'city' ? 'mức thu của Thành phố' : 'biểu mức thu của Bộ Tài chính') + ', hỏi khi nộp hồ sơ' }], from: 'source' };
  }
  const key = (r: Row) => r.value + '\t' + (r.label ?? '');
  const ways = unique(priced.map(r => r.way));
  const rows = unique(priced.map(key)).map(k => {
    const same = priced.filter(r => key(r) === k), used = unique(same.map(r => r.way)), { value, label } = same[0];
    return { value, label: label ?? (used.length < ways.length ? used.join(', ') : undefined) };
  });
  const free = unique(priced.flatMap(r => r.free ?? []))[0];
  const note = [free, rows.length > 5 && 'Còn ' + (rows.length - 5) + ' mức khác, xem mục Cách thực hiện.'].filter(Boolean).join(' ');
  return { rows: rows.slice(0, 5), from: 'source', ...(note && { note }) };
}

function fromLaw(rules: Rule[] = [], code: string, today: string, laws: Supplement['laws']): Answer | undefined {
  const rule = rules.find(r => r.codes.includes(code) && [r, ...r.basis.map(b => laws[b.law])].every(x => !x?.until || x.until >= today));
  if (!rule) return undefined;
  const basis = rule.basis.filter(b => laws[b.law]).map(({ law, at }) => { const { until, ...known } = laws[law]; return { ...known, at }; })
    .filter((b, i, list) => list.findIndex(x => x.id === b.id && x.at === b.at) === i);
  return { rows: rule.rows, from: basis.length ? 'law' : 'source', ...(basis.length && { basis }), ...(rule.note && { note: rule.note }), ...(rule.confirm && { old: true }) };
}

/** Bản công bố không ghi mức thu nhưng có bước nộp tiền theo thông báo thuế. */
const taxed = (steps: string[]) => steps.some(s => /nghĩa vụ tài chính|lệ phí trước bạ/iu.test(s))
  ? { rows: [{ value: 'Theo thông báo của cơ quan thuế', label: 'Có bước nộp nghĩa vụ tài chính, bản công bố không ghi mức thu' }], from: 'source' as const } : null;

const localToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

/** Trả lời ngắn cho năm câu người dân hỏi trước tiên; số liệu chỉ lấy từ bản công bố hoặc văn bản đã đối chiếu. */
export function summarize(detail: Detail, code = '', extra?: Supplement, today = localToday()): Summary {
  const law = (kind: 'due' | 'time' | 'fee') => extra && fromLaw(extra[kind], code, today, extra.laws);
  const time = timeOf(detail.methods), fee = feeOf(detail.methods, today), due = law('due');
  return {
    ...(due && { due }),
    time: law('time') ?? [time, timeInNotes(detail.methods), timeInSteps(detail.steps)].find(answer => answer.rows.length) ?? time,
    fee: law('fee') ?? (fee.rows.length ? fee : taxed(detail.steps) ?? fee),
    channels: unique(detail.methods.map(m => channel(m.name))),
  };
}
