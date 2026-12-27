import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { ProcedureSearch, type SearchInput } from '../../apps/api/src/procedure-search';
import { DIMENSION, WardLayer, wardRows } from '../../apps/api/src/procedure-ward';
import { summarize } from '../../apps/api/src/procedure-summary';
import { problems } from './check';
import { catalogue, dir } from './scope';

const items = catalogue(), index = new ProcedureSearch(items), names = new Map(items.map(i => [i.code, i.name]));
const ward = WardLayer.load(dir, names);
const find = (q: string, extra: Partial<SearchInput> = {}, vector?: Int8Array) => index.search({
  q, page: 1, category: '', issuer: '', audience: '', status: '', scope: '', area: '', ...extra }, ward, vector);

test('dữ liệu của phường hợp lệ', () => assert.deepEqual(problems(), []));

test('câu nói thường ngày ra đúng thủ tục khi không có mô hình', () => {
  for (const [q, code] of [['làm khai sanh cho con', '1.001193'], ['mất bằng lái', '1.115978'], ['thiêu người mất được hỗ trợ tiền', '1.014036'],
    ['mở tiệm tạp hoá đăng ký ở đâu', '1.001612']]) {
    assert.ok(find(q).items.slice(0, 3).some(x => x.code === code), q);
  }
});

test('thủ tục của tỉnh khác không lẫn vào kết quả nhưng vẫn mở được bằng mã', () => {
  assert.ok(find('hỗ trợ chi phí hỏa táng').items.every(x => ward.applies(x.code)));
  assert.equal(find('1.012749').items[0]?.code, '1.012749');
});

test('lọc theo công dân vẫn thấy thủ tục mà bản công bố ghi thiếu đối tượng cá nhân', () => {
  const row = find('sang tên sổ đỏ', { audience: 'citizen' }).items[0];
  assert.equal(row?.code, '1.115924');
  assert.equal(row.targets[0], 'Cá nhân');
  assert.equal(find('1.115924', { audience: 'citizen' }).items[0]?.code, '1.115924');
});

test('việc đã chuyển cho công chứng có ghi rõ nơi làm và căn cứ', () => {
  const row = find('2.001035').items[0] as { place?: string; placeNote?: string };
  assert.equal(row.place, 'cong-chung');
  assert.match(row.placeNote ?? '', /21\/2026\/QĐ-UBND/);
});

test('thủ tục nộp trực tuyến nói rõ người chưa có định danh mức 2 nộp ở đâu', () => {
  const row = find('1.115978').items[0] as { place?: string; placeNote?: string };
  assert.equal(row.place, 'truc-tuyen');
  assert.match(row.placeNote ?? '', /định danh mức 2.*Công an cấp xã/);
});

test('chỉ có từ khoá thì hỏi ly hôn vẫn ra thẻ của tòa án, đổi thông tin hộ kinh doanh không ra thủ tục mở mới', () => {
  for (const q of ['muốn ly dị chồng', 'ly dị vợ', 'đơn ly dị']) assert.equal(find(q).event?.id, 'ly-hon', q);
  assert.equal(find('ly hôn ở nước ngoài về ghi sổ').items[0]?.code, '2.000554');
  assert.equal(find('đổi thông tin hộ kinh doanh').items[0]?.code, '2.000720');
});

test('câu ngoài phạm vi không được coi là khớp chắc', () => {
  for (const q of ['giá vàng hôm nay bao nhiêu', 'cách nấu canh chua cá lóc', 'kết quả xổ số miền Nam']) assert.notEqual(find(q).match, 'sure', q);
});

test('véc-tơ của câu mẫu tìm lại đúng thủ tục, véc-tơ khác bộ câu bị bỏ', () => {
  const packed = gunzipSync(readFileSync(join(dir, 'vectors.bin.gz'))), rows = wardRows(WardLayer.read(dir), names);
  assert.ok(ward.semantic);
  for (let i = 7; i < rows.length; i += 611) {
    if (!ward.everyday[rows[i].code]) continue;
    const vector = new Int8Array(packed.buffer, packed.byteOffset + 32 + i * DIMENSION, DIMENSION);
    const { items: found, match } = find(rows[i].text, {}, vector);
    assert.equal(match, 'sure');
    assert.ok(found.slice(0, 3).some(x => x.code === ward.current(rows[i].code)), rows[i].text);
  }
  packed[0] ^= 1;
  assert.equal(new WardLayer(WardLayer.read(dir), names, packed).semantic, false);
});

test('thủ tục có bản riêng của Thành phố chỉ hiện bản đó', () => {
  const codes = find('làm sổ hồng lần đầu').items.map(x => x.code);
  assert.ok(codes.includes('1.115939') && !codes.includes('1.013978'));
  assert.equal(ward.name('1.115904'), WardLayer.read(dir).everyday['1.012753'].short);
});

test('hỏi về cả một việc thì có nhóm thủ tục của việc đó', () => {
  const { event } = find('sinh con xong phải làm gì');
  assert.equal(event?.id, 'sinh-con');
  assert.equal(event?.items[0].code, '3.000722');
  assert.ok(event?.items.every(i => i.id && i.when));
});

test('thẻ tóm tắt trả lời thời hạn và lệ phí, chỗ nguồn không ghi thì để trống', () => {
  const answer = (code: string, today = '2026-12-24') => summarize(index.byCode.get(code)!.detail!, code, ward.supplement, today);
  const birth = answer('1.001193');
  assert.deepEqual([birth.time.rows[0].value, birth.fee.rows[0].value, birth.fee.rows[1].value], ['Trong ngày', 'Miễn lệ phí', '8.000 đồng']);
  assert.ok(birth.time.basis?.every(b => b.id && b.at));
  assert.equal(answer('1.013225').time.rows[0].label, 'Nhà ở riêng lẻ của hộ gia đình, cá nhân');
  assert.deepEqual(answer('1.013144').time, { rows: [], from: '' });
  for (const { code, detail } of items) {
    if (!detail || !ward.everyday[code]) continue;
    const { time, fee } = summarize(detail, code, ward.supplement);
    for (const { rows, from } of [time, fee]) {
      assert.equal(rows.length > 0, from !== '', code);
      for (const row of rows) assert.ok(row.value && row.value.length <= 165 && (row.label ?? '').length <= 205, code + ' ' + row.value);
    }
  }
});

test('mức thu có thời hạn tự hết hiệu lực', () => {
  const fee = (today: string) => summarize(index.byCode.get('1.116410')!.detail!, '1.116410', ward.supplement, today).fee.rows.map(r => r.value);
  assert.ok(fee('2026-12-31').includes('35.000 đồng'));
  assert.ok(fee('2027-01-01').includes('70.000 đồng') && !fee('2027-01-01').includes('35.000 đồng'));
});
