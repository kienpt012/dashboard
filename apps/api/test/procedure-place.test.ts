import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { readCatalog } from '../src/procedure-catalog';
import { WardLayer } from '../src/procedure-ward';

const data = join(__dirname, '../data'), { items } = readCatalog(join(data, 'procedures/catalog.json.gz'));
const ward = WardLayer.load(join(data, 'ward'), new Map(items.map(item => [item.code, item.name])));

test('nơi nộp của thủ tục áp dụng tại phường không ghi cơ quan của tỉnh khác', () => {
  const shown = items.filter(item => ward.applies(item.code)).flatMap(item => ward.describe(item.code, item.departments).departments ?? []);
  assert.deepEqual([...new Set(shown.filter(name => /(tỉnh|thành phố|tp\.?)[\s–-]*(Hà Nội|Đồng Nai|Cao Bằng|Đà Nẵng|Gia Lai|Cần Thơ|Hải Phòng|Huế)/i.test(name)))], []);
  assert.deepEqual(ward.describe('1.014748', ['Sở Nội vụ Thành phố Hà Nội', 'Trung tâm Dịch vụ việc làm Cao Bằng']).departments, ['Sở Nội vụ Thành phố Hồ Chí Minh']);
});

test('nơi nhận riêng có câu trích nằm trong trình tự đã công bố', () => {
  const rows = items.filter(item => ward.scope[item.code]?.at);
  assert.ok(rows.length > 10);
  for (const { code, detail } of rows) {
    const { name, quote } = ward.scope[code].at!;
    assert.ok(JSON.stringify(detail?.steps).replace(/\\n|\s+/g, ' ').includes(quote), code + ': ' + quote);
    assert.equal(ward.describe(code).receiver, name);
  }
});

test('đối tượng ghi thiếu ở bản công bố được bổ sung theo văn bản, các thủ tục khác giữ nguyên', () => {
  const rows = items.filter(item => ward.scope[item.code]?.missed);
  assert.deepEqual(rows.map(({ code }) => code), ['1.115924']);
  for (const { code, targets } of rows) {
    const shown = ward.describe(code, undefined, targets).targets!;
    assert.deepEqual(shown, ['Cá nhân', ...targets]);
    assert.equal(new Set(shown).size, shown.length);
  }
  assert.equal(ward.describe('1.001193', undefined, ['Công dân Việt Nam']).targets, undefined);
});
