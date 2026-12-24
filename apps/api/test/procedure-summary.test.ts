import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { summarize, type Supplement } from '../src/procedure-summary';
import type { Procedure } from '../src/procedures-source';

const data = join(__dirname, '../data');
const extra = JSON.parse(readFileSync(join(data, 'ward/summary.json'), 'utf8')) as Supplement;
const { items } = JSON.parse(gunzipSync(readFileSync(join(data, 'procedures/catalog.json.gz'))).toString('utf8')) as { items: Procedure[] };
const of = (code: string, today: string) => summarize(items.find(i => i.code === code)!.detail!, code, extra, today);
const values = (list?: { rows: { value: string }[] }) => list?.rows.map(r => r.value) ?? [];

test('hạn đi làm, thời hạn trả kết quả và lệ phí khai sinh kèm điều khoản', () => {
  const { due, time, fee } = of('1.001193', '2026-12-24');
  assert.deepEqual(values(due), ['Trong 60 ngày từ ngày sinh']);
  assert.deepEqual(values(time), ['Trong ngày']);
  assert.deepEqual(values(fee), ['Miễn lệ phí', '8.000 đồng']);
  assert.equal(due!.basis![0].at, 'Điều 15 khoản 1');
  assert.ok([due, time, fee].every(a => a!.basis!.every(b => b.code && !('until' in b))));
});

test('văn bản làm căn cứ hết hiệu lực thì mức dựa vào văn bản đó ngừng hiện', () => {
  const late = of('1.001193', '2027-03-01');
  assert.equal(late.due, undefined);
  assert.notEqual(late.time.from, 'law');
});

test('mức giảm có thời hạn trở về mức thường sau ngày kết thúc', () => {
  assert.ok(values(of('1.116410', '2026-12-31').fee).includes('35.000 đồng'));
  const next = values(of('1.116410', '2027-01-01').fee);
  assert.ok(next.includes('70.000 đồng') && !next.includes('35.000 đồng'));
});

test('thủ tục không có phần bổ sung chỉ dùng bản công bố', () => {
  const detail = { ...items.find(i => i.code === '1.001193')!.detail!, steps: [], methods: [
    { name: 'Trực tiếp', time: '05 ngày làm việc', description: '', fees: ['20.000 Đồng'] }, { name: 'Trực tuyến', time: '05 ngày làm việc', description: '', fees: ['10.000 Đồng'] },
  ] } as Procedure['detail'] & object;
  const { due, time, fee, channels } = summarize(detail, 'khong-co', extra, '2026-12-24');
  assert.equal(due, undefined);
  assert.equal(time.from, 'source');
  assert.deepEqual(values(fee), ['20.000 đồng', '10.000 đồng']);
  assert.deepEqual(channels, ['Trực tiếp', 'Trực tuyến']);
});

test('không bao giờ hiện mức ghi ngày kết thúc đã qua', () => {
  const all = items.filter(i => i.detail).map(i => summarize(i.detail!, i.code, extra, '2027-01-01'));
  assert.ok(all.length > 7000);
  assert.ok(all.every(s => s.fee.rows.every(r => !/đến hết 31\/12\/2026/.test((r.label ?? '') + r.value))));
});
