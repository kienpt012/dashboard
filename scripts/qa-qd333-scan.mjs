// Chạy ngoại tuyến sau khi build API. Thư mục QA gồm scan4.pdf (PL2 trang 100–103
// đã bỏ lớp chữ), scan4.json và real14.json, real57.json là các phản hồi /parse
// nguyên gốc của OCR cho mẫu PL2 và báo cáo scan trang 1–4, 5–7.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ExtractionWorker } from '../apps/api/dist/extraction-worker.js';
import { chunkBody } from '../apps/api/dist/extraction-structure.js';
import { readDocumentTables, tableRowsInChunk } from '../apps/api/dist/table-extraction.js';
import { locateGridRow } from '../apps/api/dist/pdf-grid.js';

const dir = process.argv[2];
const fixtures = process.argv[3] || process.env.FIXTURES;
assert.ok(dir && fixtures, 'Cần thư mục kết quả OCR và thư mục văn bản mẫu');
const ward = 'Lái Thiêu';
async function replay(path, files, scope, grids = scope.length) {
  const buffer = await readFile(path);
  const batch = await Promise.all(files.map(async name => JSON.parse(await readFile(join(dir,name + '.json'),'utf8'))));
  const pages = batch.flatMap(b => b.pages);
  assert.ok(pages.every((p,i) => p.ocrUsed && p.spans?.length && p.page === i+1));
  let outcome;
  const worker = new ExtractionWorker({
    localityProfile: { findUnique: async () => ({ shortName: ward, setupCompletedAt: new Date() }) },
    documentPage: { findMany: async () => outcome.pages },
  }, {}, { get: () => undefined });
  worker.touchParseJob = async () => {};
  worker.ocrClient = {
    config: { pageBatch: pages.length },
    inspect: async () => ({ kind: 'pdf', pageCount: pages.length }),
    parse: async () => ({ ...batch[0], pages }),
  };
  outcome = await worker.parseWithOcrService({}, { originalName: 'scan.pdf' }, buffer);
  await worker.restorePdfGrids(outcome,buffer,{});
  const section = await worker.localitySection('qa');
  const selected = outcome.pages.filter(p => !section || section.pages.has(p.pageNumber));
  console.log(files, 'pages', selected.map(p=>p.pageNumber), 'grids', outcome.stats.scannedPdfTables);
  assert.deepEqual(selected.map(p => p.pageNumber), scope);
  assert.equal(outcome.stats.scannedPdfTables ?? 0, grids);
  const tables = readDocumentTables(selected, {
    defaultYear: 2026, preferProvincialPlan: true, localityTerms: [ward], format: worker.chunking.tableFormat,
  });
  const seen = new Map();
  const rows = [];
  for (const chunk of outcome.chunks) {
    if (chunk.kind !== 'table' || chunk.elementIds.length !== 1) continue;
    const id = chunk.elementIds[0];
    const table = tables.get(id);
    if (!table?.recognized) continue;
    if (!seen.has(id)) seen.set(id,new Set());
    const hits = tableRowsInChunk(table,chunkBody(chunk.text),seen.get(id));
    for (const {record,line} of hits.records) {
      const page = selected.find(p => p.elements.some(e=>e.id === id));
      assert.ok(locateGridRow(page.elements,line), 'Thiếu vị trí hàng ' + record.ordinal);
      rows.push(record);
    }
  }
  console.log(rows.map(r=>r.ordinal+'='+r.targetValue).join(' '));
  assert.equal(rows.length,[...tables.values()].filter(t=>t.recognized).reduce((n,t)=>n+t.records.length,0));
  assert.ok(rows.every(r=>r.targetYear===2026));
  return rows;
}

const first = Array.from({length:20}, (_,i)=>String(i+1));
const last = Array.from({length:9}, (_,i)=>String(i+22));
const scan = await replay(join(dir,'scan4.pdf'),['scan4'],[2,3]);
assert.deepEqual(scan.map(r=>r.ordinal),[...first,'22.1','22.2',...last]);
assert.deepEqual(scan.map(r=>r.targetValue),[11,100,100,95,59.5,9,60,85,189,99,0.17,95,93,95,2500,1,99.75,100,100,100,200,null,96.88,100,65,10,80,5,0,null,50]);
assert.deepEqual(scan.map(r=>r.unit),[
  ...Array(8).fill('%'),'Phòng học',...Array(5).fill('%'),'Lao động','Mô hình',
  ...Array(4).fill('%'),'Cây','Ha','%','%','Người','%','%','%','Vụ',null,'%',
]);
assert.equal(scan.map(r=>r.frequency?.[0]).join(''),'YMMMMSSSSYYYYQQYQSQYQQMQYMMMMYM');
for (const i of [3,13,30]) assert.match(scan[i].targetText,/≥/);
assert.match(scan[26].targetText,/>/);
const report = await replay(join(fixtures,'Báo Cáo Tổng Kết Lái Thiêu.pdf'),['real14','real57'],[1,2,3,4,5,6,7]);
assert.deepEqual(report.map(r=>r.ordinal),[...first,'21.1','21.2',...last]);
assert.deepEqual(report.map(r=>r.targetValue),[11,1133,95,95,59.5,9,60,85,189,99,0.17,95,93,95,2500,1,99.75,100,100,100,200,null,96.88,100,65,10,80,5,0,30,50]);
assert.equal(report[25].direction,'HIGHER_IS_BETTER');
assert.equal(report[23].actualValue,100);
assert.equal(report[26].actualValue,90.63);
assert.match(report[21].targetText,/2030/);
// Bổ sung bản scan thử từ dự thảo 01 (trang 2 và 13) và PL2 Kim Long (trang 1).
if (process.argv.includes('--extra')) {
  const draft = await replay(join(dir,'draft.pdf'),['draft'],[1,2],1);
  assert.deepEqual(draft.map(r=>r.ordinal),['27','28','29','30']);
  assert.deepEqual(draft.map(r=>r.targetText),['≥ 80%','≥ 90%','≥ 95%','≥ 90%']);
  assert.deepEqual(await replay(join(dir,'negative.pdf'),['negative'],[]),[]);
}
console.log('OK. PL2, báo cáo scan, phân đoạn và định vị nguồn.');
