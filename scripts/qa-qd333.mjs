// Kiểm tra đọc PDF, khoanh vùng địa phương và cấu trúc PL2 ngoại tuyến, không ghi CSDL.
// Sau khi build API: node scripts/qa-qd333.mjs "<thư mục chứa QD 333 và van-ban-mau-232>"
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { extractText } from 'unpdf';
import { openPdf } from '../apps/api/dist/document-processing.js';
import { textLayoutPage, unitSection } from '../apps/api/dist/source-locator.js';
import { pdfPageSpans } from '../apps/api/dist/source-layout.js';
import { pdfIndicatorGrid } from '../apps/api/dist/pdf-grid.js';
import { readTable } from '../apps/api/dist/table-extraction.js';

const dir = process.argv[2] || process.env.FIXTURES;
assert.ok(dir, 'Cần truyền thư mục dữ liệu');
const originals = join(dir, 'QD 333');
const source = (await readdir(originals)).find(name => /^_PL2.*333.*\.pdf$/i.test(name));
const ward = 'Lái Thiêu';
async function read(file) {
  const pdf = await openPdf(await readFile(file));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text.map((content, i) => textLayoutPage(i+1, content));
  return { pdf, pages, section: unitSection(pages, ward) };
}

async function original() {
  const { pdf, section } = await read(join(originals, source));
  assert.deepEqual(section.pages, [101, 102]);
  const records = [];
  for (const n of section.pages) {
    const page = await pdf.getPage(n);
    const table = await pdfIndicatorGrid(page, n, await pdfPageSpans(page));
    assert.ok(table, 'Thiếu bảng ở trang ' + n);
    const rows = readTable(table, { defaultYear: 2026 }).records;
    assert.equal(rows.length, n === 101 ? 22 : 9);
    records.push(...rows);
  }
  // Đáp án đối chiếu thủ công với hai trang trong bản ký. Hai mục chưa có số cho năm giao.
  const ordinals = [...Array.from({length:20}, (_,i) => String(i+1)), '22.1', '22.2', ...Array.from({length:9}, (_,i) => String(i+22))];
  assert.deepEqual(records.map(r => r.ordinal), ordinals);
  assert.deepEqual(records.map(r => r.targetValue), [11,100,100,95,59.5,9,60,85,189,99,0.17,95,93,95,2500,1,99.75,100,100,100,200,null,96.88,100,65,10,80,5,0,null,50]);
  assert.equal(records.map(r => r.frequency?.[0]).join(''), 'YMMMMSSSSYYYYQQYQSQYQQMQYMMMMYM');
  assert.ok(records.every(r => r.targetYear === 2026));
  assert.match(records[1].targetText, /1\.133 tỷ đồng/);
  assert.match(records[21].targetText, /2030.*02 ha/);
  assert.match(records[22].name, /hồ sơ hành chính đúng hạn/);
  assert.match(records[26].targetText, />\s*80%/);
  assert.match(records[29].targetText, /ma túy/);
  assert.equal(records[28].direction, 'LOWER_IS_BETTER');
  for (const index of [25, 27]) {
    assert.equal(records[index].direction, 'HIGHER_IS_BETTER');
    assert.match(records[index].description, /năm gốc/);
  }
  console.log('PL2', section.pages, records.length, 'dòng đúng thứ tự, giá trị và kỳ');
}

await original();
const samples = join(dir, 'van-ban-mau-232');
const metadata = JSON.parse((await readFile(join(samples,'meta.json'),'utf8')).replace(/^\uFEFF/, ''));
const issues = [];
let count = 0, pages = 0, controls = 0;
for (const [id, entry] of Object.entries(metadata)) {
  assert.match(id, /^[a-z0-9_]+$/i);
  try {
    const sample = await read(join(samples,'pdf', id + '.pdf'));
    count++;
    pages += sample.pages.length;
    assert.ok(sample.pages.some(p => p.spans.length), 'PDF không đọc được lớp chữ');
    assert.equal(sample.section.pages.length, 0, 'Nhận nhầm là Lái Thiêu');
    if (entry.kind === 'pl2') {
      assert.ok(sample.section.multiUnit, 'Không nhận ra đầu phần ĐƠN VỊ');
      controls++;
    }
  } catch (error) {
    issues.push([id, error.message.slice(0,100)]);
  }
}
console.log(JSON.stringify({ count, pages, controls, issues }));
assert.equal(count, 232);
assert.equal(controls, 30);
assert.equal(issues.length, 0);
