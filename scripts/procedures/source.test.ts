import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  normalizeProcedureDetail, fetchProcedureDetail, fetchProcedurePage,
  PROCEDURES_SOURCE, UUID, type ProcedureCatalog,
} from '../../apps/api/src/procedures-source.ts';

const id = '019d2bfd-3fe0-70ac-b9d6-5e9e20d6eef7';
const base = { id, name: 'Thủ tục đăng ký khai sinh', code: '1.001193' };
const now = new Date().toISOString();

test('only accepts data for the requested procedure and rejects malformed IDs before any network access', async () => {
  assert.throws(() => normalizeProcedureDetail(id, { ...base, id: id.slice(1) }, now));
  assert.throws(() => normalizeProcedureDetail(id, { id }, now));
  await assert.rejects(fetchProcedureDetail('https://dichvucong.gov.vn/'), /không hợp lệ/);
  await assert.rejects(fetchProcedurePage('../'), /không hợp lệ/);
});

test('keeps qualifications, separates methods, never infers a time unit or blanket fee waiver', () => {
  const detail = normalizeProcedureDetail(id, {
    ...base,
    executionMethods: [
      { submissionMethod: 'ONLINE', processingTime: 1, processingTimeUnit: 'OTHER',
        fees: [{ value: 0, description: 'Theo quy định của địa phương.' }] },
      { submissionMethod: 'DIRECT', processingTime: 2, processingTimeUnit: 'WORKING_DAY',
        fees: [{ value: 15000, description: 'Theo từng hồ sơ.' }] },
    ],
  }, now);
  assert.deepEqual(detail.methods, [
    { name: 'Trực tuyến', time: '', description: '', fees: ['Theo quy định của địa phương.'] },
    { name: 'Trực tiếp', time: '2 ngày làm việc', description: '', fees: ['15.000 VNĐ · Theo từng hồ sơ.'] },
  ]);
});

test('retains different cases, zero vs unknown counts, and blocks external attachment URLs', () => {
  const d = normalizeProcedureDetail(id, {
    ...base,
    executionCases: [
      { name: 'Trường hợp thứ nhất', profileComponents: [
        { name: 'Tờ khai', originalQty: 1, copyQty: 0, attachments: [
          { fileName: 'A', url: 'javascript:alert(1)' },
          { fileName: 'B', url: 'https://dichvucong.gov.vn.evil.invalid/form' },
          { fileName: 'C', url: 'https://dichvucong.gov.vn/form.docx' },
        ] },
      ] },
      { name: 'Trường hợp thứ hai', profileComponents: [
        { detail: { name: 'Giấy tờ khác' }, originalQty: -1 },
      ] },
    ],
  }, now);
  assert.deepEqual(d.forms, [{ name: 'C', url: 'https://dichvucong.gov.vn/form.docx' }]);
  assert.deepEqual(d.dossiers.map(g => g.documents[0]), [
    { name: 'Tờ khai', original: 1, copy: 0 },
    { name: 'Giấy tờ khác', original: null, copy: null },
  ]);
});

test('only offers reviewed forms for the version named in the same requirement', () => {
  const detail = (names: string[]) => normalizeProcedureDetail(id, {
    ...base, profileComponents: names.map(name => ({ name })),
  }, now);
  assert.equal(detail(['Mẫu CT01 theo 53/2025/TT-BCA', 'Thông tư 116/2026/TT-BCA']).forms.length, 0);
  assert.equal(detail(['Mẫu CT01 theo 1116/2026/TT-BCA']).forms.length, 0);
  const tk = detail(['Mẫu TK01a theo Thông tư số 69/2026/TT-BCA.']);
  assert.equal(tk.forms.length, 1);
  assert.match(tk.forms[0].name, /^TK01a /);
  const ct = detail(['Mẫu CT01 theo 116/2026/TT-BCA', 'Mẫu CT01 theo 116/2026/TT-BCA']);
  assert.equal(ct.forms.length, 1);
  assert.match(ct.forms[0].url, /^https:\/\/congan\.cantho\.gov\.vn\//);
});

test('packaged catalogue matches its recorded count and has unique IDs, public source URLs and traceable dates', () => {
  const catalog: ProcedureCatalog = JSON.parse(
    gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString('utf8'),
  );
  assert.equal(catalog.source, PROCEDURES_SOURCE);
  assert(Number.isFinite(Date.parse(catalog.fetchedAt)));
  assert(catalog.total > 0);
  assert.equal(catalog.items.length, catalog.total);
  assert.equal(new Set(catalog.items.map(p => p.id)).size, catalog.total);
  for (const item of catalog.items) {
    assert(UUID.test(item.id) && item.name && item.code);
    assert.equal(new URL(item.url).origin, 'https://dichvucong.gov.vn');
    assert(item.url.endsWith('/' + item.id));
    if (!item.detail) continue;
    assert(Number.isFinite(Date.parse(item.detail.fetchedAt)));
    for (const form of item.detail.forms)
      assert.match(form.url, /^https:\/\/[a-z.]+\.gov\.vn\//i);
  }
});
