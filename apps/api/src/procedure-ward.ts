import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { Accents, bare, foreigner, overseas, plain } from './procedure-search-words';
import type { Row as Line, Rule, Supplement } from './procedure-summary';
import type { Detail } from './procedures-source';

export type Place = 'phuong' | 'cong-an-phuong' | 'quan-su-phuong' | 'cong-chung' | 'truc-tuyen' | 'thanh-pho' | 'trung-uong'
  | 'tinh-khac' | 'nuoc-ngoai' | 'noi-bo';
export type WardScope = { place: Place; who: string[]; border?: boolean; basis: { field: string; quote: string };
  /** Nơi nhận hồ sơ khi không phải bộ phận một cửa: trường học, cơ sở y tế, trung tâm dịch vụ việc làm. `quote` lấy từ trình tự đã công bố. */
  at?: { name: string; quote: string };
  /** Lời dặn khi vẫn có trường hợp nộp nơi khác, lấy theo bản công bố hoặc văn bản. */
  note?: string;
  /** Đối tượng mà văn bản có quy định, danh sách của bản công bố ghi thiếu. */
  missed?: string[] };
// Bản công bố chung có khi ghi cơ quan của một tỉnh khác.
const ELSEWHERE = /^(.*?)[\s,.–-]*(?:(?:tỉnh|thành phố|tp\.?)[\s–-]*)*(?:Hà Nội|Huế|Đà Nẵng|Hải Phòng|Cần Thơ|Đồng Nai|Cao Bằng|Lạng Sơn|Quảng Ninh|Lai Châu|Điện Biên|Sơn La|Thanh Hóa|Nghệ An|Hà Tĩnh|Tuyên Quang|Lào Cai|Thái Nguyên|Phú Thọ|Bắc Ninh|Hưng Yên|Ninh Bình|Quảng Trị|Quảng Ngãi|Gia Lai|Khánh Hòa|Lâm Đồng|Đắk Lắk|Tây Ninh|Vĩnh Long|Đồng Tháp|Cà Mau|An Giang|Bình Dương|Bà Rịa[\s–-]*Vũng Tàu)\.?$/iu;
export type Everyday = { short: string; say: string[]; confuse?: { code: string; why: string }[] };
/**
 * Việc trong đời sống kéo theo nhiều thủ tục; `when` nói khi nào cần thủ tục đó. Không có `group` là việc nơi khác giải quyết;
 * có thêm `ask` là câu hỏi chung chung, người dân phải chọn trường hợp.
 */
export type LifeEvent = {
  id: string; group: string; ask?: true; title: string; say: string[]; items: { code: string; when: string; short?: string }[];
  note?: string; link?: { text: string; to: string }; basis?: { name: string; id: string; at: string };
};
export type WardData = {
  scope: Record<string, WardScope>; everyday: Record<string, Everyday>; questions?: Record<string, string[]>; events?: LifeEvent[];
  /** Thủ tục chung của cả nước đã có bản riêng do Thành phố công bố: mã chung → mã của Thành phố. */
  replaced?: Record<string, string>; summary?: Supplement;
  /** Thủ tục phường đã sửa nhưng bản công bố đổi sau lần rà, kèm các mục của phường đang phải ẩn. */
  reviewing?: Map<string, WardPart[]>;
};

/** Căn cứ `cong-bo` là chính bản công bố; còn lại là mã văn bản trong kho luật. `until` là ngày cuối văn bản còn hiệu lực. */
export type WardBasis = { law: string; at: string; quote?: string; code?: string; name?: string; until?: string };
export type WardRule = { rows: Line[]; note?: string; until?: string; basis: WardBasis[] };
/** Phần phường sửa của một thủ tục. Mục vắng mặt giữ theo dữ liệu gốc; `null` là bỏ mức bổ sung, dùng bản công bố. */
export type WardContent = {
  short?: string; say?: string[]; confuse?: { code: string; why: string }[]; place?: { value: Place; quote: string };
  due?: WardRule | null; time?: WardRule | null; fee?: WardRule | null;
};
export const WARD_RULES = ['due', 'time', 'fee'] as const;
/** Mục phải rà lại khi bản công bố đổi. */
export type WardPart = 'place' | typeof WARD_RULES[number];
export type WardEdit = { content: WardContent; stale: boolean };

const ordered = (value: unknown): unknown => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'fetchedAt').sort(([a], [b]) => a < b ? -1 : 1).map(([key, v]) => [key, ordered(v)])) : value;
/** Dấu của bản công bố lúc phường rà, không phụ thuộc ngày lấy và thứ tự khoá. */
export const detailHash = (detail?: Detail) => detail ? createHash('sha256').update(JSON.stringify(ordered(detail))).digest('hex') : '';

/** Các mã chung đã được mã của Thành phố thay; bản của Thành phố chưa có cách gọi riêng thì dùng của bản chung. */
const olderCodes = ({ replaced = {} }: WardData, code: string) => Object.keys(replaced).filter(old => replaced[old] === code);

/** Phần đang dùng theo dữ liệu gốc, cùng dạng với phần phường sửa. */
export function packagedContent(data: WardData, code: string): WardContent {
  const { everyday, scope, summary } = data;
  const said = [code, ...olderCodes(data, code)].map(key => everyday[key]).find(Boolean), where = scope[code], content: WardContent = {
    ...(said && { short: said.short, say: said.say, confuse: said.confuse ?? [] }),
    ...(where && { place: { value: where.place, quote: where.basis.quote } }),
  };
  for (const kind of WARD_RULES) {
    const rule = summary?.[kind]?.find(item => item.codes.includes(code));
    if (rule) content[kind] = {
      rows: rule.rows, ...(rule.note && { note: rule.note }), ...(rule.until && { until: rule.until }),
      basis: rule.basis.map(({ law, ...rest }) => {
        const known = summary!.laws[law];
        return { ...rest, law: known?.id ?? law, ...(known && { code: known.code, name: known.name, ...(known.until && { until: known.until }) }) };
      }),
    };
  }
  return content;
}

/** Bản lưu đủ hình dạng để dựng lớp phường; một bản hỏng không được kéo theo cả trang tra cứu. */
export function usableContent(content: unknown): content is WardContent {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return false;
  const { short, say = [], confuse = [], place, ...rules } = content as WardContent;
  return (short === undefined || typeof short === 'string') && Array.isArray(say) && say.every(text => typeof text === 'string')
    && Array.isArray(confuse) && confuse.every(row => typeof row?.code === 'string') && (place === undefined || typeof place?.value === 'string')
    && WARD_RULES.every(kind => !rules[kind] || Array.isArray(rules[kind].rows) && Array.isArray(rules[kind].basis));
}

/** Đặt phần phường đã công bố lên dữ liệu gốc. */
export function applyWard(base: WardData, edits: Map<string, WardEdit>, names: Map<string, string>): WardData {
  if (!edits.size) return base;
  const everyday = { ...base.everyday }, scope = { ...base.scope }, reviewing = new Map<string, WardPart[]>();
  const summary: Supplement = { reviewed: base.summary?.reviewed ?? '', laws: { ...base.summary?.laws }, due: [...base.summary?.due ?? []],
    time: [...base.summary?.time ?? []], fee: [...base.summary?.fee ?? []] };
  for (const [code, { content, stale }] of edits) {
    const hidden = stale ? (['place', ...WARD_RULES] as const).filter(part => content[part]) : [];
    if (hidden.length) reviewing.set(code, hidden);
    if (content.short || content.say || content.confuse) {
      const older = olderCodes(base, code), said = [code, ...older].map(key => everyday[key]).find(Boolean);
      // Câu cũ của bản chung không được tìm song song với câu phường vừa sửa.
      for (const old of older) delete everyday[old];
      everyday[code] = { short: content.short ?? said?.short ?? names.get(code) ?? code, say: content.say ?? said?.say ?? base.questions?.[code] ?? [],
        confuse: content.confuse ?? said?.confuse };
    }
    if (content.place && !stale) scope[code] = { who: scope[code]?.who ?? ['ca-nhan'], place: content.place.value, basis: { field: 'phuong', quote: content.place.quote } };
    for (const kind of WARD_RULES) {
      const rule = content[kind];
      if (rule === undefined) continue;
      summary[kind] = summary[kind]!.map(item => item.codes.includes(code) ? { ...item, codes: item.codes.filter(other => other !== code) } : item);
      if (!rule || stale) continue;
      for (const { law, code: number, name, until } of rule.basis) {
        if (number && name) summary.laws['phuong:' + law] = { id: law, code: number, name, ...(until && { until }) };
      }
      summary[kind]!.push({ ...rule, codes: [code], basis: rule.basis.map(({ law, at, quote }) => ({ law: 'phuong:' + law, at, quote })) });
    }
  }
  return { ...base, everyday, scope, summary, reviewing };
}
type Row = { code: string; text: string };
/** `best` là điểm của câu giống nhất, `score` cộng thêm các câu kế tiếp. */
type Hit = { code: string; score: number; best: number };

export const DIMENSION = 1024;
const STOP = new Set(('la thi ma cua cho co khong duoc phai voi va toi minh em anh chi o tai di ra roi gio nay nao gi sao lam '
  + 'can muon xin bi de tu mot').split(' '));

const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
  .replace(/[^a-z0-9]+/g, ' ').trim();

/** Từ đơn có nghĩa và cặp từ liền nhau; cặp từ giữ cả từ dừng để phân biệt "cho con" với "con cho". */
function terms(value: string) {
  const words = plain(value).split(' ').filter(Boolean);
  return [...words.filter(w => !STOP.has(w)), ...words.slice(1).map((w, i) => words[i] + '_' + w)];
}

const open = ({ place, who, border }: WardScope) => place !== 'tinh-khac' && place !== 'noi-bo' && !border
  && (who.includes('ca-nhan') || who.includes('ho-kinh-doanh'));

const EVENT = 'viec/';

/**
 * Thủ tục có cách gọi đời thường góp tên, tên gọi ngắn và các câu mẫu; thủ tục khác của người dân góp tên và câu hỏi sinh sẵn.
 * Các việc trong đời sống xếp sau cùng. Thứ tự câu phải giống nhau giữa lệnh dựng véc-tơ và API.
 */
export function wardRows({ everyday, scope, questions = {}, events = [] }: WardData, names: Map<string, string>): Row[] {
  const rows = [...names.keys()].filter(code => everyday[code] || (scope[code] && open(scope[code]))).sort().flatMap(code => {
    const said = everyday[code];
    return [names.get(code)!.replace(/^Thủ tục /, ''), ...(said ? [said.short, ...said.say] : questions[code] ?? [])].map(text => ({ code, text }));
  });
  return [...rows, ...events.flatMap(e => [e.title, ...e.say].map(text => ({ code: EVENT + e.id, text })))];
}

export const rowsKey = (rows: Row[]) => createHash('sha256').update(rows.map(r => r.code + '\t' + r.text).join('\n')).digest();

/** Véc-tơ đã chuẩn hoá có thành phần nhỏ nên phóng lên trước khi cắt về 8 bit. */
export function quantize(vector: number[]) {
  return Int8Array.from(vector, v => Math.max(-127, Math.min(127, Math.round(v * 600))));
}

const length = (v: Int8Array) => { let sum = 0; for (const x of v) sum += x * x; return Math.sqrt(sum) || 1; };

/** `rival` là điểm từ khoá cao nhất của một thủ tục; câu không nhắc người nước ngoài thì không tính bản dành cho người nước ngoài. */
export type Signals = { words: Hit[]; meaning: Hit[]; similarity: number; coverage: number; event?: Hit; wordsEvent?: Hit; rival: number };

// `gap`, `share`: thủ tục kém câu giống nhất quá mức này thì không hiện.
// Trọng số và ngưỡng chọn bằng cách che từng câu mẫu và nhóm câu ngoài phạm vi: scripts/ward/tune.ts.
// `sure` và `near` là ngưỡng độ giống theo nghĩa; `wordsSure`, `wordsNear` dùng khi không có mô hình.
export const TUNING = { base: 10, words: 1, meaning: 3, intent: 1, keep: .45, limit: 6, gap: .12, share: .5, sure: .717, near: .68, wordsSure: .794, wordsNear: .416, event: .02, whole: .03, eventWords: 1.25, askWords: 5, broad: .5 };

export type Match = 'sure' | 'near' | 'none';

export class WardLayer {
  private readonly rows: Row[];
  private readonly postings = new Map<string, [number, number][]>();
  private readonly lengths: number[] = [];
  /** Số thứ tự thủ tục của từng câu và câu nào thuộc việc trong đời sống. */
  private readonly owner: Int32Array;
  private readonly owners: string[] = [];
  private readonly whole: Uint8Array;
  private average = 1;
  private vectors?: { data: Int8Array; norms: Float64Array };
  /** Câu chưa có véc-tơ và các dòng dùng câu đó; chờ nhúng thì tìm bằng từ khoá. */
  private readonly waiting = new Map<string, number[]>();
  private readonly accents: Accents;
  /** Thủ tục riêng cho việc có yếu tố nước ngoài; câu hỏi không nhắc tới thì xếp sau bản trong nước. */
  private readonly abroad: Set<string>;

  readonly scope: Record<string, WardScope>;
  readonly everyday: Record<string, Everyday>;
  readonly events: LifeEvent[];

  /** `base` là dữ liệu gốc mà tệp véc-tơ được dựng từ đó, khi `data` đã có thêm phần phường sửa. */
  constructor(private readonly data: WardData, private readonly names: Map<string, string>, packed?: Buffer, base = data) {
    const replaced = data.replaced ?? {}, rows = wardRows(data, names);
    this.scope = data.scope;
    this.events = data.events ?? [];
    // Bản của Thành phố chưa có tên gọi ngắn thì dùng tên của bản chung.
    this.everyday = { ...data.everyday, ...Object.fromEntries(Object.entries(replaced)
      .filter(([old, code]) => data.everyday[old] && !data.everyday[code]).map(([old, code]) => [code, data.everyday[old]])) };
    this.rows = rows.map(row => ({ ...row, code: this.current(row.code) }));
    const order = new Map<string, number>();
    this.owner = Int32Array.from(this.rows, ({ code }) => {
      if (!order.has(code)) { order.set(code, order.size); this.owners.push(code); }
      return order.get(code)!;
    });
    this.whole = Uint8Array.from(this.rows, ({ code }) => code.startsWith(EVENT) ? 1 : 0);
    this.rows.forEach((row, i) => {
      const counts = new Map<string, number>();
      for (const t of terms(row.text)) counts.set(t, (counts.get(t) ?? 0) + 1);
      this.lengths.push([...counts.values()].reduce((a, b) => a + b, 0));
      counts.forEach((n, t) => { const list = this.postings.get(t); if (list) list.push([i, n]); else this.postings.set(t, [[i, n]]); });
    });
    this.accents = new Accents(rows.map(row => row.text));
    this.abroad = new Set([...names].filter(([, name]) => /nước ngoài/i.test(name)).map(([code]) => code));
    this.average = this.lengths.reduce((a, b) => a + b, 0) / (this.lengths.length || 1);
    // Tệp véc-tơ của bộ câu khác thì bỏ, tìm bằng từ khoá vẫn chạy.
    const source = base === data ? rows : wardRows(base, names);
    if (packed && packed.length === 32 + source.length * DIMENSION && packed.subarray(0, 32).equals(rowsKey(source))) {
      let bytes = new Int8Array(packed.buffer, packed.byteOffset + 32, source.length * DIMENSION);
      if (source !== rows) {
        const known = new Map(source.map((row, i) => [row.text, bytes.subarray(i * DIMENSION, (i + 1) * DIMENSION)]));
        bytes = new Int8Array(rows.length * DIMENSION);
        rows.forEach(({ text }, i) => {
          const vector = known.get(text);
          if (vector) bytes.set(vector, i * DIMENSION);
          else { const said = this.readable(text); this.waiting.set(said, [...this.waiting.get(said) ?? [], i]); }
        });
      }
      this.vectors = { data: bytes, norms: Float64Array.from(rows, (_, i) => length(bytes.subarray(i * DIMENSION, (i + 1) * DIMENSION))) };
    }
  }

  get missing() { return [...this.waiting.keys()]; }

  learn(text: string, vector: Int8Array) {
    for (const i of this.waiting.get(text) ?? []) {
      this.vectors!.data.set(vector, i * DIMENSION);
      this.vectors!.norms[i] = length(vector);
    }
    this.waiting.delete(text);
  }

  static read(directory: string): WardData {
    const open = <T>(name: string, none: T): T => existsSync(join(directory, name)) ? JSON.parse(readFileSync(join(directory, name), 'utf8')) : none;
    return {
      scope: open('scope.json', {}), questions: open('questions.json', {}), events: open('events.json', []),
      replaced: open('replaced.json', {}), summary: open('summary.json', undefined), everyday: open('everyday.json', {}),
    };
  }

  static packed(directory: string) {
    const file = join(directory, 'vectors.bin.gz');
    return existsSync(file) ? gunzipSync(readFileSync(file)) : undefined;
  }

  static load(directory: string, names: Map<string, string>) {
    return new WardLayer(WardLayer.read(directory), names, WardLayer.packed(directory));
  }

  get supplement() { return this.data.summary; }

  /** Mã đang dùng tại phường: bản của Thành phố thay cho bản chung nếu có. */
  current(code: string) { return this.data.replaced?.[code] ?? code; }

  /** Câu hỏi viết đủ dấu và đủ chữ tắt, dùng để tạo véc-tơ. */
  readable(query: string) { return this.accents.restore(query); }

  get semantic() { return Boolean(this.vectors); }

  /** Thủ tục của tỉnh khác và thủ tục nội bộ không dành cho người dân của phường. */
  applies(code: string) {
    const place = this.scope[code]?.place;
    return place !== 'tinh-khac' && place !== 'noi-bo';
  }

  /** Mục của phường đang ẩn vì bản công bố đã đổi, chờ rà lại. */
  updating(code: string) { return this.data.reviewing?.get(code) ?? []; }

  /** Cơ quan thực hiện với người dân của phường: sở của tỉnh khác đọc là sở của Thành phố, cơ quan khác của tỉnh khác thì bỏ. */
  private local(code: string, departments: string[]) {
    if (this.scope[code]?.place === 'tinh-khac') return departments;
    return [...new Set(departments.flatMap(name => {
      const base = ELSEWHERE.exec(name)?.[1];
      return base === undefined ? [name] : /^sở /i.test(base) ? [base + ' Thành phố Hồ Chí Minh'] : [];
    }))];
  }

  describe(code: string, departments?: string[], targets?: string[]) {
    const parts = this.updating(code), reviewing = parts.length > 0, scope = parts.includes('place') ? undefined : this.scope[code];
    const said = this.everyday[code] ?? this.data.everyday[code];
    const placeNote = scope?.note ?? (scope?.place === 'cong-chung' ? scope.basis.quote : undefined);
    return {
      ...(reviewing && { reviewing }), ...(scope && { place: scope.place }), ...(said && { short: said.short }),
      ...(placeNote && { placeNote }),
      ...(scope?.at && { receiver: scope.at.name }), ...(departments && { departments: this.local(code, departments) }),
      ...(targets && scope?.missed && { targets: [...scope.missed, ...targets] }),
    };
  }

  name(code: string) { return this.everyday[code]?.short ?? this.names.get(code) ?? code; }

  /** Việc trong đời sống có dùng tới thủ tục này. */
  eventsOf(code: string) { return this.events.filter(e => e.items.some(i => i.code === code)); }

  private keywords(query: string, skip: number) {
    const total = this.rows.length, scores = new Float64Array(total);
    let mass = 0;
    const hit = new Float64Array(total);
    for (const t of new Set(terms(query))) {
      const list = this.postings.get(t);
      const idf = Math.log(1 + (total - (list?.length ?? 0) + .5) / ((list?.length ?? 0) + .5));
      const single = !t.includes('_');
      if (single) mass += idf;
      for (const [i, n] of list ?? []) {
        if (i === skip) continue;
        scores[i] += idf * n * 2.2 / (n + 1.2 * (.25 + .75 * this.lengths[i] / this.average));
        if (single && !this.whole[i]) hit[i] += idf;
      }
    }
    return { scores, coverage: mass ? hit.reduce((a, b) => Math.max(a, b), 0) / mass : 0 };
  }

  /** Điểm của thủ tục là câu giống nhất, cộng nhẹ hai câu kế tiếp cùng thủ tục. */
  private group(scores: Float64Array, skip: number, abroad: number): Hit[] {
    const size = this.owners.length, first = new Float64Array(size), second = new Float64Array(size), third = new Float64Array(size);
    for (let i = 0; i < scores.length; i++) {
      const v = scores[i], at = this.owner[i];
      if (i === skip || v <= third[at]) continue;
      if (v > first[at]) { third[at] = second[at]; second[at] = first[at]; first[at] = v; }
      else if (v > second[at]) { third[at] = second[at]; second[at] = v; }
      else third[at] = v;
    }
    return this.owners.flatMap((code, at) => {
      const best = first[at], score = best + .15 * second[at] + .07 * third[at];
      return best > 0 ? [{ code, score: this.abroad.has(code) ? score * abroad : score, best }] : [];
    }).sort((x, y) => y.score - x.score);
  }

  /** Điểm thô theo từ khoá và theo nghĩa; `skip` bỏ một câu khỏi chỉ mục khi đo. */
  signals(query: string, vector?: Int8Array, skip = -1) {
    const { scores, coverage } = this.keywords(query, skip), said = plain(query), home = !/\bnuoc ngoai\b/.test(said) && !foreigner(said) && !overseas(said);
    let similarity = 0, meaning: Hit[] = [];
    if (vector && this.vectors) {
      const { data, norms } = this.vectors, size = length(vector), near = new Float64Array(this.rows.length);
      for (let i = 0; i < near.length; i++) {
        let dot = 0;
        for (let j = 0, k = i * DIMENSION; j < DIMENSION; j += 4, k += 4) {
          dot += vector[j] * data[k] + vector[j + 1] * data[k + 1] + vector[j + 2] * data[k + 2] + vector[j + 3] * data[k + 3];
        }
        near[i] = dot / (size * norms[i]);
        if (i !== skip && near[i] > similarity && !this.whole[i]) similarity = near[i];
      }
      meaning = this.group(near, skip, home ? .92 : 1);
    }
    const words = this.group(scores, skip, home ? .6 : 1), procedure = (h: Hit) => !h.code.startsWith(EVENT);
    return {
      words: words.filter(procedure), meaning: meaning.filter(procedure), similarity, coverage,
      event: meaning.find(h => !procedure(h)), wordsEvent: words.find(h => !procedure(h)),
      rival: words.find(h => procedure(h) && !(home && this.abroad.has(h.code)))?.best ?? 0,
    };
  }

  /** Trộn các bảng xếp hạng theo thứ hạng (RRF). `intent` là mã do từ điển tình huống nhận ra; `broad` là mẫu câu rộng nên nhẹ hơn. */
  fuse({ words, meaning, similarity, coverage }: Signals, intent: string[] = [], tuning = TUNING, broad = false) {
    const merged = new Map<string, number>();
    const add = (codes: string[], weight: number) => codes.slice(0, 60)
      .forEach((code, i) => merged.set(code, (merged.get(code) ?? 0) + weight / (tuning.base + i)));
    add(words.map(h => h.code), tuning.words);
    add(meaning.map(h => h.code), tuning.meaning);
    add(intent, broad ? tuning.broad : tuning.intent);
    // Thủ tục do từ điển tình huống nhận ra luôn được giữ, trừ mẫu câu rộng khi đã có mô hình.
    const related = new Set([...(!similarity ? intent : broad ? [] : intent.slice(0, 1)), ...[
      ...meaning.filter(h => h.best >= similarity - tuning.gap),
      ...(similarity ? words.slice(0, 1) : words.filter(h => h.best >= words[0].best * tuning.share)),
    ].map(h => h.code)]);
    const ordered = [...merged].filter(([code]) => related.has(code)).sort((a, b) => b[1] - a[1]);
    const codes = ordered.filter(([, score]) => score >= ordered[0][1] * tuning.keep).slice(0, tuning.limit).map(([code]) => code);
    // Tình huống nhận ra rõ thì thủ tục đó luôn ở trong ba dòng đầu.
    if (similarity && intent.length && !broad && !codes.slice(0, 3).includes(intent[0])) {
      const at = codes.indexOf(intent[0]);
      if (at >= 0) codes.splice(at, 1);
      codes.splice(2, 0, intent[0]);
    }
    const [value, sure, near] = similarity ? [similarity, tuning.sure, tuning.near] : [coverage, tuning.wordsSure, tuning.wordsNear];
    // Tình huống nhận ra từ câu hỏi thì ít nhất là gần đúng, trừ mẫu câu rộng khi đã có mô hình; câu đã gần đúng thì thành đúng.
    const known = intent.includes(codes[0]) && !(similarity && broad);
    const match: Match = !codes.length || value < near && !known ? 'none' : value >= sure || (similarity && value >= near && intent.includes(codes[0])) ? 'sure' : 'near';
    return { codes, match };
  }

  /** Câu hỏi về cả một việc, không phải một thủ tục: gần câu mẫu của việc đó hơn mọi thủ tục. */
  eventFor(query: string, { event, similarity, wordsEvent, rival }: Signals, tuning = TUNING) {
    const said = plain(query), named = this.events.find(e => [e.title, ...e.say].some(text => plain(text) === said));
    if (named) return { ...named, whole: true };
    // Câu dài đã kể rõ hoàn cảnh thì không hỏi lại.
    const long = terms(query).filter(t => !t.includes('_')).length > tuning.askWords;
    const allowed = (hit: Hit) => this.events.find(e => EVENT + e.id === hit.code && !(e.ask && long));
    // Không có mô hình: câu của việc đó phải khớp từ khoá hơn hẳn mọi thủ tục.
    if (!similarity) {
      const near = wordsEvent && wordsEvent.best >= tuning.eventWords * rival && allowed(wordsEvent);
      return near ? { ...near, whole: !near.group } : undefined;
    }
    const found = event && event.best >= tuning.sure && event.best >= similarity - tuning.event && allowed(event);
    const whole = Boolean(event && event.best >= similarity + tuning.whole);
    return found && (whole || !found.ask) ? { ...found, whole } : undefined;
  }

  /** `said` là câu đã dùng để tạo véc-tơ; véc-tơ của câu không dấu không đáng tin nên bỏ. */
  rank(query: string, vector?: Int8Array, intent: string[] = [], said = query, broad = false) {
    const signals = this.signals(query, bare(said) ? undefined : vector);
    return { ...this.fuse(signals, intent.map(code => this.current(code)), TUNING, broad), event: this.eventFor(query, signals) };
  }
}
