import 'reflect-metadata';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ProcedureStore } from '../src/procedure-store';
import { applyWard, detailHash, DIMENSION, packagedContent, type WardContent, WardLayer } from '../src/procedure-ward';
import { checkWardContent } from '../src/procedure-ward-check';
import { ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';

const directory = join(__dirname, '../data/ward'), now = new Date('2026-12-24T03:00:00Z'), code = '1.001193';
const store = new ProcedureStore(), rate = new RateLimitService(), library = new ProceduresController(rate, undefined, undefined, store);
after(() => { library.onModuleDestroy(); rate.onModuleDestroy(); });
const check = (content: unknown, target = code) => checkWardContent(content, target, store, now);

test('dữ liệu gốc của mọi thủ tục đều qua được bộ kiểm và giữ nguyên nội dung', async () => {
  const data = WardLayer.read(directory), codes = new Set([...Object.keys(data.everyday), ...(['due', 'time', 'fee'] as const).flatMap(kind => data.summary![kind]!.flatMap(rule => rule.codes))]);
  const failed: string[] = [];
  for (const target of codes) {
    const found = store.find(target);
    if (!found) continue;
    try {
      const { place, ...rest } = await check(found.base, target);
      const { place: before, ...same } = packagedContent(data, target);
      assert.deepEqual(rest, same);
      assert.equal(place?.value, before?.value);
    } catch (error) { failed.push(target + ' ' + (error as Error).message.slice(0, 300)); }
  }
  assert.deepEqual(failed, []);
});

test('giá trị sai bị từ chối kèm lý do', async () => {
  const basis = [{ law: '92897', at: 'Điều 2' }];
  const fee = (value: string, more: object = {}) => ({ fee: { rows: [{ value }], basis, ...more } }), time = (value: string) => ({ time: { rows: [{ value }], basis } });
  for (const [content, message] of [
    [fee('-8.000 đồng'), /Lệ phí không được là số âm/], [fee('8000000000 đồng'), /không hợp lý|không được có/], [fee('200.000.000 đồng'), /không hợp lý/], [fee('8.00 đồng'), /phải ghi số tiền/],
    [fee('Tám nghìn'), /phải ghi số tiền/], [fee('120% giá trị'), /không hợp lý/],
    [time('-3 ngày'), /số âm/], [time('0 ngày làm việc'), /không hợp lý/], [time('9000 ngày'), /không hợp lý/], [time('Nhanh thôi'), /kèm đơn vị/],
    [{ fee: { rows: [{ value: '8.000 đồng' }], basis: [] } }, /căn cứ cần ít nhất 1/], [fee('8.000 đồng', { basis: [{ law: 'khong-co', at: 'Điều 1' }] }), /không có trong kho văn bản/],
    [fee('8.000 đồng', { basis: [{ law: 'cong-bo', at: 'Cách thực hiện' }] }), /cần câu trích/], [fee('8.000 đồng', { until: '2026-12-01' }), /đã qua/], [fee('8.000 đồng', { until: '2027-02-30' }), /không hợp lệ/],
    [{ say: ['làm khai sinh', 'Làm  khai sinh!'] }, /trùng với dòng trước/], [{ say: ['gọi 0912 345 678'] }, /số điện thoại/], [{ say: [] }, /ít nhất 1/],
    [{ confuse: [{ code: 'x', why: 'khác nhau hẳn' }] }, /không tìm thấy thủ tục/], [{ confuse: [{ code, why: 'khác nhau hẳn' }] }, /chính thủ tục này/],
    [{ place: { value: 'toString', quote: 'Theo phân cấp' } }, /Nơi nộp không hợp lệ/], [{ ten: 'x' }, /không dùng được/], [{}, /Chưa có nội dung/], [[], /cấu trúc/], [{ short: 5 }, /chưa có nội dung/],
  ] as const) await assert.rejects(check(content), message, JSON.stringify(content));
  const saved = await check(fee('8000 đồng/bản', { basis: [{ law: '92897', at: ' Điều  2 ', code: 'giả', name: 'giả' }] }));
  assert.deepEqual(saved.fee, { rows: [{ value: '8.000 đồng/bản' }], basis: [{ law: '92897', at: 'Điều 2', code: '123/2015/NĐ-CP', name: 'Nghị định 123/2015/NĐ-CP' }] });
  assert.equal((await check(time('3 - 5 ngày làm việc'))).time!.rows[0].value, '3 - 5 ngày làm việc');
  // Văn bản đã hết hiệu lực hoàn toàn, và văn bản có ngày hết hiệu lực đã tới.
  await assert.rejects(checkWardContent(fee('8.000 đồng', { basis: [{ law: '46746', at: 'Điều 5' }] }), code, store, new Date('2027-03-02T03:00:00Z')), /60\/2014\/QH13 đã hết hiệu lực/);
});

// Toàn văn nằm ở kho legal-data ngoài kho mã, máy mới lấy mã về không có, nên phần chữ của văn bản được cho sẵn.
test('câu trích phải có trong văn bản đã dẫn', async () => {
  const content = (quote: string) => ({ fee: { rows: [{ value: '8.000 đồng' }], basis: [{ law: '92897', at: 'Điều 2', quote }] } });
  const reading = (text: string) => ({ find: (id: string) => store.find(id), law: async (id: string) => ({ ...(await store.law(id))!, text }) }) as unknown as ProcedureStore;
  const run = (quote: string, text: string) => checkWardContent(content(quote), code, reading(text), now);
  await assert.rejects(run('câu này không hề có trong nghị định', 'Điều 2. Dòng chữ dùng để thử'), /câu trích không có trong văn bản 123\/2015/);
  assert.equal((await run('dòng chữ  dùng để thử', 'Điều 2. Dòng chữ dùng để thử')).fee!.basis[0].quote, 'dòng chữ dùng để thử');
  // Chưa có toàn văn để đối chiếu thì không chặn cán bộ.
  assert((await run('câu này không hề có trong nghị định', '')).fee);
});

test('đặt phần phường sửa lên dữ liệu gốc', () => {
  const data = WardLayer.read(directory), found = store.find(code)!, names = new Map([[code, found.item.name], ['1.004873', 'Cấp giấy xác nhận tình trạng hôn nhân']]);
  const content: WardContent = { say: ['Con mới sinh ra lò'], place: { value: 'truc-tuyen', quote: 'Theo phân cấp' }, time: null,
    fee: { rows: [{ value: '9.000 đồng' }], basis: [{ law: '92897', at: 'Điều 2', code: '123/2015/NĐ-CP', name: 'Nghị định 123/2015/NĐ-CP' }] } };
  const layer = new WardLayer(applyWard(data, new Map([[code, { content, stale: false }]]), names), names);
  assert.equal(layer.rank('con mới sinh ra lò').codes[0], code);
  assert.deepEqual(layer.describe(code), { place: 'truc-tuyen', short: data.everyday[code].short });
  const summary = layer.supplement!;
  assert(!summary.time.some(rule => rule.codes.includes(code)));
  assert.deepEqual(summary.fee.filter(rule => rule.codes.includes(code)).flatMap(rule => rule.rows), [{ value: '9.000 đồng' }]);
  assert(summary.due!.some(rule => rule.codes.includes(code)), 'mục không sửa giữ theo dữ liệu gốc');
  assert(data.summary!.time.some(rule => rule.codes.includes(code)), 'không đụng dữ liệu gốc');

  const old = new WardLayer(applyWard(data, new Map([[code, { content, stale: true }]]), names), names);
  assert.deepEqual(old.describe(code), { reviewing: true, short: data.everyday[code].short });
  assert(!old.supplement!.fee.some(rule => rule.codes.includes(code)), 'mức chưa rà lại thì dùng bản công bố');
  assert.equal(old.rank('con mới sinh ra lò').codes[0], code);
});

test('thêm cách gọi vẫn tìm được theo nghĩa, câu mới chờ nhúng', () => {
  const names = new Map<string, string>(), data = WardLayer.read(directory);
  for (const target of new Set([...Object.keys(data.scope), ...Object.keys(data.everyday)])) { const found = store.find(target); if (found) names.set(target, found.item.name); }
  const packed = WardLayer.packed(directory), base = new WardLayer(data, names, packed);
  assert(base.semantic && !base.missing.length);
  const say = ['Con mới sinh ra lò', ...data.everyday[code].say], layer = new WardLayer(applyWard(data, new Map([[code, { content: { say }, stale: false }]]), names), names, packed, data);
  assert.deepEqual([layer.semantic, layer.missing], [true, [say[0]]]);
  const vector = new Int8Array(DIMENSION).fill(1).map((_, i) => i % 3 ? 5 : -90);
  layer.learn(say[0], vector);
  const found = layer.signals('zzz', vector);
  assert.deepEqual([layer.missing, found.meaning[0].code, Math.round(found.similarity * 100)], [[], code, 100]);
});

test('dấu của bản công bố không phụ thuộc ngày lấy và thứ tự khoá', () => {
  const detail = store.find(code)!.item.detail!, shuffled = Object.fromEntries(Object.entries(detail).reverse()) as typeof detail;
  assert.equal(detailHash({ ...shuffled, fetchedAt: 'khác' } as typeof detail), detailHash(detail));
  assert.notEqual(detailHash({ ...detail, steps: [...detail.steps, 'thêm'] }), detailHash(detail));
});
