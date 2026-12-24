/** Read only the public IDs from the original follow-up queue. Never rewrite the published snapshot. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { fetchProcedureDetail, type ProcedureCatalog } from '../../apps/api/src/procedures-source.ts';
import { evidenceVersion } from '../../apps/web/src/pages/procedures/forms/paperEvidence.ts';

async function main() {
  const catalog: ProcedureCatalog = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString('utf8'));
  const batch = JSON.parse(readFileSync('scripts/procedures/followup-baseline.json', 'utf8'));
  const results = [];
  for (const code of Object.keys(batch)) {
    const items = catalog.items.filter(i => i.code === code);
    if (items.length !== 1 || !items[0].detail) throw Error('Mã không khớp danh mục');
    const item = items[0];
    if (results.length) await delay(500);
    try {
      const detail = await fetchProcedureDetail(item.id, item.code);
      const rows = detail.dossiers.flatMap(g => g.documents).length;
      const changed = evidenceVersion({ ...item, detail }) !== evidenceVersion(item);
      results.push({ code, rows, checked: detail.fetchedAt, outcome: changed ? 'changed' : 'same' });
    } catch {
      results.push({ code, outcome: 'unavailable' });
    }
  }
  mkdirSync('work', { recursive: true });
  writeFileSync('work/doi-chieu-nguon.json', JSON.stringify(results, null, 2) + '\n');
  const problems = results.filter(r => r.outcome !== 'same');
  console.log('Đã đối chiếu %d mã. Có %d mã cần kiểm tra lại trong work/doi-chieu-nguon.json.', results.length, problems.length);
  if (problems.length) { console.table(problems); process.exitCode = 1; }
}

void main();
