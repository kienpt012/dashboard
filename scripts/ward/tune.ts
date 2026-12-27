import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TUNING, WardLayer, wardRows, type Signals } from '../../apps/api/src/procedure-ward';
import { interpret } from '../../apps/api/src/procedure-search';
import { catalogue, dir } from './scope';
import { embed } from './vectors';

// Che từng câu mẫu rồi tìm lại thủ tục của chính câu đó. Không dùng bộ câu hỏi đánh giá.
const percent = (n: number, total: number) => (100 * n / total).toFixed(1) + '%';

async function main() {
  const names = new Map(catalogue().map(i => [i.code, i.name]));
  const ward = WardLayer.load(dir, names);
  if (!ward.semantic) throw new Error('Chưa có véc-tơ khớp bộ câu. Chạy npm run ward:vectors trước.');
  const rows = wardRows(WardLayer.read(dir), names).map(r => ({ ...r, code: ward.current(r.code) })), step = Math.max(1, Math.floor(rows.length / 900));
  const said = rows.map((row, i) => ({ ...row, i })).filter(({ code, text }) => ward.everyday[code]?.say.includes(text)).filter((_, i) => i % step === 0);
  const outside = readFileSync(join(__dirname, 'outside.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  const vectors = await embed([...said.map(r => r.text), ...outside].map(q => ward.readable(q)));
  const inside = said.map((r, i) => ({ code: r.code, intent: interpret(r.text).codes.map(c => ward.current(c)), signals: ward.signals(r.text, vectors[i], r.i) }));
  const strange = outside.map((q, i) => ward.signals(q, vectors[said.length + i]));

  const measure = (tuning: typeof TUNING, pick = (s: Signals) => s) => {
    let first = 0, three = 0, sum = 0;
    for (const { code, intent, signals } of inside) {
      const at = ward.fuse(pick(signals), intent, { ...tuning, keep: 0, limit: 60, gap: 1, share: 0 }).codes.indexOf(code);
      if (at === 0) first++;
      if (at >= 0 && at < 3) three++;
      if (at >= 0) sum += 1 / (at + 1);
    }
    return { first, three, mrr: sum / inside.length };
  };
  const show = (label: string, m: ReturnType<typeof measure>) =>
    console.log(label.padEnd(44), 'đúng ngay', percent(m.first, inside.length), ' trong 3', percent(m.three, inside.length), ' MRR', m.mrr.toFixed(3));
  console.log('Che từng câu: %d câu, %d thủ tục; ngoài phạm vi: %d câu', inside.length, new Set(inside.map(x => x.code)).size, strange.length);
  show('chỉ từ khoá', measure(TUNING, s => ({ ...s, meaning: [], similarity: 0 })));
  show('chỉ theo nghĩa', measure(TUNING, s => ({ ...s, words: [] })));
  const grid = [5, 10, 20, 40].flatMap(base => [1, 1.4, 2, 3].flatMap(meaning => [0, .5, 1, 2, 4].map(intent => ({ ...TUNING, base, meaning, intent }))));
  const [best] = grid.map(tuning => ({ tuning, m: measure(tuning) })).sort((x, y) => y.m.mrr - x.m.mrr);
  show('kết hợp đang dùng', measure(TUNING));
  show('tốt nhất: base ' + best.tuning.base + ', nghĩa ' + best.tuning.meaning + ', từ điển ' + best.tuning.intent, best.m);

  // Bỏ bớt thủ tục kém liên quan mà vẫn giữ thủ tục đúng trong danh sách.
  const shown = (tuning: typeof TUNING, pick = (s: Signals) => s) => {
    let kept = 0, size = 0;
    for (const { code, intent, signals } of inside) { const { codes } = ward.fuse(pick(signals), intent, tuning); size += codes.length; if (codes.includes(code)) kept++; }
    return { kept: kept / inside.length, size: size / inside.length };
  };
  for (const gap of [.04, .06, .08, .1, .14, 1]) { const s = shown({ ...best.tuning, gap }); console.log('  gap %s: còn thủ tục đúng %s, trung bình %s dòng', gap, percent(s.kept, 1), s.size.toFixed(1)); }
  for (const share of [.5, .6, .7, .8, 0]) { const s = shown({ ...best.tuning, share }, x => ({ ...x, meaning: [], similarity: 0 })); console.log('  share %s (không mô hình): còn %s, trung bình %s dòng', share, percent(s.kept, 1), s.size.toFixed(1)); }

  // Câu hỏi về cả một việc phải ra đúng việc đó; câu hỏi về một thủ tục không nên bị thay bằng việc khác.
  const about = ward.events.flatMap(e => e.say.map(text => ({ id: e.id, text, i: rows.findIndex(r => r.code === 'viec/' + e.id && r.text === text) })));
  const asked = await embed(about.map(a => ward.readable(a.text))), whole = about.map((a, i) => ({ ...a, signals: ward.signals(a.text, asked[i], a.i) }));
  for (const event of [-.02, 0, .02, .04, .06]) {
    const limits = { ...TUNING, event }, found = whole.map(w => ward.eventFor('', w.signals, limits)?.id === w.id), single = inside.map(x => ({ x, e: ward.eventFor('', x.signals, limits) })).filter(r => r.e);
    console.log('  việc trong đời sống, ngưỡng %s: ra đúng việc %s; câu về một thủ tục hiện thêm việc %s, trong đó không chứa thủ tục cần tìm %d', event,
      percent(found.filter(Boolean).length, whole.length), percent(single.length, inside.length), single.filter(r => !r.e!.items.some(i => ward.current(i.code) === r.x.code)).length);
  }

  // Mức chắc: tối đa 4 câu lạ lọt. Mức gần đúng: giữ 98% câu đúng.
  const pickSure = (bad: number[]) => Math.ceil(1000 * ([...bad].sort((x, y) => y - x)[4] + 1e-6)) / 1000;
  const pickNear = (good: number[]) => Math.floor(1000 * [...good].sort((x, y) => x - y)[Math.floor(good.length * .02)]) / 1000;
  const report = (label: string, good: number[], bad: number[]) => {
    const sure = pickSure(bad), near = Math.min(sure, pickNear(good)), over = (list: number[], limit: number) => list.filter(v => v >= limit).length;
    console.log('%s: chắc >= %s giữ %s, lọt %d/%d; gần đúng >= %s giữ %s, lọt %d/%d', label, sure, percent(over(good, sure), good.length), over(bad, sure), bad.length,
      near, percent(over(good, near), good.length), over(bad, near), bad.length);
    return { sure, near };
  };
  const meaning = report('Có mô hình', inside.map(x => x.signals.similarity), strange.map(s => s.similarity));
  const plain = report('Không có mô hình', inside.map(x => x.signals.coverage), strange.map(s => s.coverage));
  if (process.argv.includes('--write')) {
    const file = join(__dirname, '../../apps/api/src/procedure-ward.ts'), next = { ...best.tuning, ...meaning, wordsSure: plain.sure, wordsNear: plain.near };
    const text = Object.entries(next).map(([k, v]) => k + ': ' + String(v).replace(/^0\./, '.')).join(', ');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/export const TUNING = \{[^}]*\};/, 'export const TUNING = { ' + text + ' };'));
    console.log('Đã ghi: %s', text);
  }
}
if (require.main === module) void main();
