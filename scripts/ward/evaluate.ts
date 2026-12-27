import { readFileSync } from 'node:fs';
import { ProcedureSearch, type SearchInput } from '../../apps/api/src/procedure-search';
import { WardLayer } from '../../apps/api/src/procedure-ward';
import { catalogue, dir } from './scope';
import { embed } from './vectors';

// Dùng: tsx scripts/ward/evaluate.ts <tệp câu hỏi> [--miss]. Mỗi dòng "câu hỏi|mã,mã"; mã "-" là câu ngoài phạm vi.
async function main() {
  const [file, flag] = process.argv.slice(2);
  const items = catalogue(), search = new ProcedureSearch(items);
  const ward = WardLayer.load(dir, new Map(items.map(i => [i.code, i.name])));
  const samples = new Set(Object.values(ward.everyday).flatMap(e => e.say.map(s => s.toLowerCase())));
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(l => l.includes('|')).map(l => l.split('|'));
  const said = lines.map(([q]) => ward.readable(q)), vectors = await embed(said);
  const base: SearchInput = { q: '', page: 1, category: '', issuer: '', audience: '', status: '', scope: '', area: '' };
  const modes: [string, (q: string, i: number) => ReturnType<ProcedureSearch['search']>][] = [
    ['trước khi có lớp của phường', q => search.search({ ...base, q })],
    ['có lớp của phường, không có mô hình', q => search.search({ ...base, q }, ward)],
    ['có lớp của phường và mô hình', (q, i) => search.search({ ...base, q }, ward, vectors[i], said[i])],
  ];
  for (const [label, run] of modes) {
    const n = { total: 0, one: 0, three: 0, ten: 0, none: 0, away: 0, strange: 0, leaked: 0, maybe: 0, near: 0, unseen: 0, unseenOne: 0, unseenThree: 0, event: 0, helped: 0 };
    let mrr = 0, slowest = 0;
    lines.forEach(([q, codes], i) => {
      const started = performance.now(), found = run(q, i);
      slowest = Math.max(slowest, performance.now() - started);
      if (codes.trim() === '-') { n.strange++; if (found.match === 'sure') n.leaked++; if (found.match === 'near') n.maybe++; return; }
      const wanted = codes.split(',').map(c => c.trim()).flatMap(c => [c, ward.current(c)]), at = found.items.findIndex(x => wanted.includes(x.code));
      const fresh = !samples.has(q.trim().toLowerCase());
      n.total++;
      if (found.event) { n.event++; if (found.event.items.some(x => wanted.includes(x.code))) n.helped++; }
      if (fresh) n.unseen++;
      if (found.match === 'none') n.none++;
      if (found.match === 'near') n.near++;
      n.away += found.items.slice(0, 3).filter(x => !ward.applies(x.code)).length;
      if (at === 0) { n.one++; if (fresh) n.unseenOne++; }
      if (at >= 0 && at < 3) { n.three++; if (fresh) n.unseenThree++; }
      if (at >= 0) { n.ten++; mrr += 1 / (at + 1); }
      if (flag === '--miss' && label === modes[2][0] && (at < 0 || at > 2)) console.log('  trượt:', q, '| cần', codes, '| ra', found.items.slice(0, 3).map(x => x.code + ' ' + x.name.slice(0, 40)).join(' ; '), '(' + found.match + ')');
    });
    const p = (a: number, b = n.total) => a + ' (' + (100 * a / b).toFixed(0) + '%)';
    console.log(label + '\n   đúng ngay', p(n.one), '| trong 3', p(n.three), '| trong 10', p(n.ten), '| MRR', (mrr / n.total).toFixed(3), '| không ra', p(n.none), '| gần đúng', p(n.near),
      '| có nhóm việc', n.event, '(đúng', n.helped + ')', '| tỉnh khác trong 3 dòng đầu', n.away, '| câu lạ vẫn trả kết quả', n.leaked + ' chắc, ' + n.maybe + ' gần đúng / ' + n.strange, '| bỏ câu trùng mẫu:', p(n.unseenOne, n.unseen), p(n.unseenThree, n.unseen), '| chậm nhất', slowest.toFixed(0) + ' ms');
  }
}
void main();
