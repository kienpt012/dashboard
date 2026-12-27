import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { PROCEDURES_SOURCE, type Procedure } from '../../apps/api/src/procedures-source.ts';
import { planFor } from '../../apps/web/src/pages/procedures/forms/dossier.ts';
import { templates } from '../../apps/web/src/pages/procedures/forms/model.ts';
import { auditCatalogue, auditPackage } from './audit.ts';

const fetchedAt = '2026-01-31T00:00:00.000Z';
function fixture(index = 1): Procedure {
  const id = '019d2bfd-0000-7000-8000-' + String(index).padStart(12, '0');
  return {
    id, name: 'Thủ tục thử nghiệm', code: '1.90000' + index,
    type: 'STANDARD', state: 'ACTIVE', issuer: 'Cơ quan thử nghiệm', departments: [], categories: [], targets: [],
    url: 'https://dichvucong.gov.vn/thu-tuc-hanh-chinh/' + id,
    detail: {
      fetchedAt, decision: '', requirements: '', methods: [], results: [], legalBases: [], steps: [], forms: [],
      dossiers: [{ name: 'Trường hợp 1', documents: [{ name: 'Giấy tờ thứ nhất', copy: 0, original: 1 }] }],
    },
  };
}
function catalogue(...items: Procedure[]) {
  return { source: PROCEDURES_SOURCE, fetchedAt, total: items.length, items };
}

test('kiểm tra toàn bộ danh mục, tất cả trường hợp, cả hai kênh và tệp mẫu đi kèm', async () => {
  const { stats, errors } = await auditPackage();
  assert.deepEqual(errors, []);
  assert(stats.records > 0 && stats.detailed > 0);
  assert(stats.withChoices >= 2 && stats.choices > stats.withChoices);
  assert(stats.plans > stats.detailed);
  assert.equal(stats.mapped, templates.length);
  assert.equal(stats.templates, new Set(templates.map(([id]) => id)).size);
});

test('phân biệt trùng định danh với hai mã khác nhau có cùng thành phần hồ sơ', () => {
  const a = fixture(), b = fixture(2);
  const report = auditCatalogue(catalogue(a, b));
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings.map(w => w.code), [a.code, b.code]);
  assert(report.warnings.every(w => w.issue === 'duplicateContent'));
  const repeated = auditCatalogue(catalogue(a, a));
  assert(repeated.errors.some(e => e.issue === 'duplicateId'));
  assert(repeated.warnings.some(e => e.issue === 'duplicateCode'));
});

test('thiếu chi tiết, không có giấy tờ dùng được và nhóm cần đối chiếu chỉ tạo cảnh báo', () => {
  const a = fixture(), b = fixture(2), c = fixture(3);
  delete a.detail;
  b.detail!.dossiers = [];
  c.detail!.dossiers.push({ name: 'Trường hợp 2', documents: [{ name: '****', copy: 0, original: null }] });
  const report = auditCatalogue(catalogue(a, b, c));
  assert.deepEqual(report.errors, []);
  assert.equal(report.stats.emptyDossiers, 1);
  assert.equal(report.stats.detailed, 2);
  assert.deepEqual(report.warnings.map(w => w.issue).sort(), ['missingDetail', 'noPaper', 'possibleCases', 'suspectPaper']);
});

test('không in dữ liệu nhập sai, liên kết, tên hoặc nội dung ngoại lệ trong báo cáo', () => {
  const a = fixture(), b = fixture(2), c = fixture(3);
  a.id = '000000000000';
  a.code = 'Số căn cước 000000000000';
  a.url = 'https://example.invalid/000000000000';
  a.name = 'Tên thử nghiệm';
  b.detail!.forms.push({ name: 'Mẫu', url: 'https://example.gov.vn.invalid/x' });
  c.detail!.dossiers[0].documents[0].copy = -1;
  const report = auditCatalogue(catalogue(a, b, c), () => { throw new Error('Dữ liệu nhạy cảm'); });
  assert.deepEqual(report.errors.map(e => e.issue), ['identity', 'source', 'invalidPlan', 'detail', 'detail']);
  assert.doesNotMatch(JSON.stringify(report), /000000000000|example|Tên thử nghiệm|Dữ liệu nhạy cảm/);
});

test('báo sai cấu trúc hoặc ánh xạ khi thay tên mẫu, đếm sai, trùng dòng hoặc dòng không tồn tại', () => {
  for (const invalid of [null, [], {}, { ...catalogue(fixture()), total: 2 }]) {
    assert.equal(auditCatalogue(invalid).errors[0].issue, 'catalog');
  }
  const a = fixture();
  a.code = '1.116789';
  a.name = 'Đăng ký tạm trú';
  assert(auditCatalogue(catalogue(a)).errors.some(e => e.issue === 'missingTarget'));
  for (const key of ['0-0', '5-2', '0-3', '00-0']) {
    const report = auditCatalogue(catalogue(fixture()), (...params) => {
      const plan = planFor(...params);
      plan.rows.push({ ...plan.rows[0], key });
      return plan;
    });
    assert(report.errors.some(e => e.issue === 'invalidKey'));
  }
});

test('chỉ chấp nhận mã âm -1 khi thủ tục có phương án tự thực hiện hoặc ủy quyền', () => {
  for (const [authorization, index, valid] of [[false, -1, false], [true, -1, true], [true, -2, false]] as const) {
    const report = auditCatalogue(catalogue(fixture()), (...params) => ({
      ...planFor(...params), authorization, groupOptions: [{ index, title: 'Nộp trực tiếp', label: 'Nộp trực tiếp' }],
    }));
    assert.equal(report.errors.length === 0, valid);
  }
});
