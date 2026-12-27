import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import type { Supplement } from '../../apps/api/src/procedure-summary';
import type { Procedure } from '../../apps/api/src/procedures-source';
import { rowsKey, WardLayer, wardRows, type Everyday, type LifeEvent } from '../../apps/api/src/procedure-ward';
import { generic } from './questions';
import { catalogue, dir, excluded, places, readData, receives, type Review, type Scope } from './scope';

const store = join(__dirname, '../../legal-data/content.sqlite'), flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Mỗi mức bổ sung phải có căn cứ; câu trích được đối chiếu với kho văn bản khi máy có kho. */
function supplement({ laws, due = [], time, fee }: Supplement, known: Map<string, Procedure>) {
  const found: string[] = [], bodies = new Map<string, string>();
  const quoted = new Set([...due, ...time, ...fee].flatMap(r => r.basis.filter(b => b.quote).map(b => b.law)));
  if (existsSync(store)) {
    const db = new DatabaseSync(store, { readOnly: true }), read = db.prepare('SELECT text FROM bodies WHERE id = ?');
    for (const [key, { id }] of Object.entries(laws)) {
      const row = read.get(id) as { text: Uint8Array } | undefined;
      if (row) bodies.set(key, flat(gunzipSync(row.text).toString('utf8')));
      // Bản chụp trên Cổng Chính phủ (mã cp-) không có phần chữ để đối chiếu.
      else if (quoted.has(key) && !id.startsWith('cp-')) found.push(key + ': kho không có nội dung văn bản');
    }
    db.close();
  }
  for (const [kind, rules] of Object.entries({ due, time, fee })) {
    const used = new Map<string, string>();
    for (const { codes, rows, basis, until } of rules) {
      const where = kind + ' ' + codes[0];
      if (!rows.length || rows.some(r => !r.value.trim()) || !basis.length) found.push(where + ': thiếu mức hoặc căn cứ');
      if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) found.push(where + ': ngày hết hạn không đúng dạng');
      for (const code of codes) {
        if (!known.has(code)) found.push(where + ': mã lạ ' + code);
        // Mức còn hiệu lực đứng trước được dùng, nên mức hết hạn sớm phải đứng trên.
        const last = used.get(code), end = until ?? '9999-12-31';
        if (last && last >= end) found.push(where + ': trùng hoặc sai thứ tự ngày hết hạn ' + code);
        used.set(code, end);
      }
      for (const { law, at, quote } of basis) {
        if (law === 'cong-bo') {
          const said = flat(known.get(codes[0])?.detail?.methods.map(m => m.description ?? '').join(' ') ?? '');
          if (!quote || !said.includes(flat(quote))) found.push(where + ': câu trích không có trong bản công bố');
          continue;
        }
        if (!laws[law] || !at) found.push(where + ': căn cứ không rõ ' + law);
        if (quote && bodies.has(law) && !bodies.get(law)!.includes(flat(quote))) found.push(where + ': câu trích không có trong ' + law + ', ' + at);
      }
    }
  }
  return found;
}

/** Lỗi trong dữ liệu của phường; danh sách rỗng là đạt. */
export function problems() {
  const found: string[] = [], items = catalogue(), byCode = new Map(items.map(i => [i.code, i]));
  const everyday = readData<Record<string, Everyday>>('everyday'), scope = readData<Record<string, Scope>>('scope');
  const reviews = readData<Record<string, Review>>('scope-reviewed'), questions = readData<Record<string, string[]>>('questions');
  for (const { code } of items) if (!scope[code]) found.push(code + ': chưa phân loại nơi nộp');
  for (const [code, { place, basis, at }] of Object.entries(scope)) {
    if (!byCode.has(code)) found.push(code + ': không còn trong danh mục');
    if (!places.includes(place)) found.push(code + ': nơi nộp lạ ' + place);
    if (!basis.quote.trim()) found.push(code + ': thiếu căn cứ phân loại');
    if (at && !receives(byCode.get(code)?.detail?.steps, at.quote)) found.push(code + ': nơi nhận không có trong trình tự');
  }
  for (const [code, { reason, note }] of Object.entries(reviews)) {
    if (reason.trim().length < 20) found.push(code + ': lý do rà soát quá ngắn');
    if (note !== undefined && !/^\S.{19,}\.$/u.test(note)) found.push(code + ': lời dặn nơi nộp phải là câu đầy đủ');
    if (byCode.has(code) && excluded(byCode.get(code)!)) found.push(code + ': thủ tục tỉnh khác hoặc nội bộ nhưng có rà soát riêng');
  }
  for (const [code, { short, say, confuse = [] }] of Object.entries(everyday)) {
    if (!byCode.has(code)) { found.push(code + ': có cách gọi nhưng không còn trong danh mục'); continue; }
    if (['tinh-khac', 'noi-bo'].includes(scope[code].place)) found.push(code + ': không áp dụng tại phường');
    if (short.length < 5 || short.length > 90) found.push(code + ': tên gọi ngắn dài ' + short.length + ' ký tự');
    if (say.length < 12 || new Set(say.map(s => s.toLowerCase())).size !== say.length) found.push(code + ': thiếu câu mẫu hoặc câu trùng');
    if (say.some(s => /\d{7}/.test(s))) found.push(code + ': câu mẫu có dãy số giống giấy tờ hoặc điện thoại');
    for (const other of confuse) if (!byCode.has(other.code) || other.code === code) found.push(code + ': mã dễ nhầm không đúng ' + other.code);
    // Câu phân biệt đứng cạnh tên thủ tục kia nên phải nói khi nào chọn thủ tục kia.
    for (const { code: other, why } of confuse) if (/^(?:đây là|thủ tục này)/iu.test(why)) found.push(code + ': câu phân biệt với ' + other + ' đang nói về chính thủ tục này');
  }
  for (const [code, lines] of Object.entries(questions)) {
    if (!byCode.has(code) || everyday[code]) found.push(code + ': câu hỏi sinh sẵn không còn cần');
    if (!lines.length || lines.some(l => generic.test(l))) found.push(code + ': câu hỏi sinh sẵn chung chung');
  }
  const replaced = readData<Record<string, string>>('replaced');
  for (const [old, code] of Object.entries(replaced)) {
    if (!byCode.has(old) || !byCode.has(code) || replaced[code]) found.push(old + ': bản thay thế không đúng ' + code);
    else if (byCode.get(old)!.type === 'SPECIFIC' || byCode.get(code)!.type !== 'SPECIFIC') found.push(old + ': bản thay thế phải là thủ tục riêng của Thành phố');
  }
  const events = readData<LifeEvent[]>('events'), said = new Set<string>();
  for (const { id, title, group, note, say, items: list } of events) {
    if (!/^[a-z-]+$/.test(id) || !title || say.length < 4 || (group ? list.length < 2 : !note)) found.push(id + ': việc thiếu nội dung');
    for (const { code, when, short } of list) {
      if (!byCode.has(code) || replaced[code] || !when) found.push(id + ': thủ tục không đúng ' + code);
      else if (!short && !everyday[code]) found.push(id + ': thiếu tên gọi ngắn ' + code);
    }
    for (const text of say) { if (said.has(text)) found.push(id + ': câu trùng ' + text); said.add(text); }
  }
  found.push(...supplement(readData<Supplement>('summary'), byCode));
  const packed = join(dir, 'vectors.bin.gz'), rows = wardRows(WardLayer.read(dir), new Map(items.map(i => [i.code, i.name])));
  if (!existsSync(packed) || !gunzipSync(readFileSync(packed)).subarray(0, 32).equals(rowsKey(rows))) found.push('Véc-tơ cũ hơn bộ câu, chạy npm run ward:vectors');
  return found;
}

if (require.main === module) {
  const found = problems();
  console.log(found.length ? found.slice(0, 40).join('\n') + '\nCó ' + found.length + ' lỗi.' : 'Dữ liệu của phường hợp lệ.');
  process.exitCode = found.length ? 1 : 0;
}
