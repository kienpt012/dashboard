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

test('miễn phí cho công dân số chỉ hiện đến hết 28/02/2027', () => {
  const codes = ['1.116788', '1.116789', '1.116410', '1.115978', '1.115979', '3.000351', '3.000333', '2.000635', '1.115970', '1.001456', '1.115924'];
  for (const code of codes) {
    const during = of(code, '2027-02-28').fee, after = of(code, '2027-03-01').fee;
    assert.match(during.note ?? '', /28\/02\/2027/, code);
    assert.ok(during.basis?.some(b => b.code === '117/2026/TT-BTC'), code);
    assert.ok(after.rows.length && !/2027/.test(after.note ?? ''), code);
    assert.ok(!after.basis?.some(b => b.code === '117/2026/TT-BTC'), code);
  }
  assert.deepEqual(values(of('1.001456', '2026-12-31').fee), ['100.000 đồng', '200.000 đồng']);
  assert.deepEqual(values(of('1.001456', '2027-01-01').fee), ['200.000 đồng', '400.000 đồng']);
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

const clock = { name: 'Trực tiếp', time: '', description: '', fees: [] };
const time = (steps: string[], ...notes: string[]) => summarize({ ...items.find(i => i.code === '1.001193')!.detail!, steps,
  methods: (notes.length ? notes : ['']).map(description => ({ ...clock, description })) } as Procedure['detail'] & object).time.rows;

test('mốc nhận hồ sơ và ngày tháng trong trình tự không bị hiểu thành thời hạn', () => {
  assert.deepEqual(summarize(items.find(i => i.code === '2.002363')!.detail!).time.rows,
    [{ value: 'Trong ngày', label: 'Nhận hồ sơ sau 15 giờ thì trả kết quả trong ngày làm việc tiếp theo' }]);
  assert.deepEqual(time(['Doanh nghiệp nộp 08 bộ hồ sơ trước ngày 10 tháng 3 để được cấp giấy chứng nhận.']), []);
  assert.deepEqual(time(['Thời hạn giải quyết: hồ sơ nộp trước ngày 10 tháng 3 thì trả kết quả sau 20 ngày.']).map(r => r.value), ['20 ngày']);
  assert.deepEqual(time(['Thời hạn 09 tháng không tính vào thời hạn giải quyết hồ sơ.', 'Trong 90 ngày cơ sở phải khắc phục và gửi cơ quan cấp giấy chứng nhận.']), []);
});

test('thời hạn ghi trong phần mô tả: một mức thì hiện, nhiều mức thì chỉ chỗ xem, không lấy số của một bước', () => {
  assert.deepEqual(time([], '05 ngày làm việc kể từ ngày nhận được hồ sơ đầy đủ'), [{ value: '5 ngày làm việc' }]);
  const many = [{ value: 'Tuỳ trường hợp', label: 'Xem mục Cách thực hiện' }];
  assert.deepEqual(time(['Bước 2: cấp giấy trong 01 ngày làm việc.'], 'Cấp mới: 08 ngày làm việc; cấp lại: 05 ngày làm việc'), many);
  assert.deepEqual(time([], 'Nộp tại Bộ phận Một cửa. Hội đồng họp trong 10 ngày'), many);
  assert.deepEqual(values(of('3.000722', '2026-12-24').time), ['3 ngày làm việc', '5 ngày làm việc']);
  assert.deepEqual(values(of('2.002913', '2026-12-24').time), ['6 ngày làm việc', '9 ngày làm việc', '18 ngày làm việc']);
});

test('không bao giờ hiện mức ghi ngày kết thúc đã qua', () => {
  const all = items.filter(i => i.detail).map(i => summarize(i.detail!, i.code, extra, '2027-01-01'));
  assert.ok(all.length > 7000);
  assert.ok(all.every(s => s.fee.rows.every(r => !/đến hết 31\/12\/2026/.test((r.label ?? '') + r.value))));
});
