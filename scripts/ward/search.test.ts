import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { interpret, ProcedureSearch } from '../../apps/api/src/procedure-search';
import { bare, foreigner, overseas, plain } from '../../apps/api/src/procedure-search-words';
import { DIMENSION, WardLayer, wardRows } from '../../apps/api/src/procedure-ward';
import { catalogue, dir } from './scope';

const items = catalogue(), index = new ProcedureSearch(items), names = new Map(items.map(i => [i.code, i.name]));
const ward = WardLayer.load(dir, names);
const base = { page: 1, category: '', issuer: '', audience: '', status: '', scope: '', area: '' };
const find = (q: string) => index.search({ ...base, q }, ward);
const codes = (q: string) => find(q).items.map(x => x.code);

test('câu không dấu được thêm dấu, chữ tắt được viết đủ, câu có dấu giữ nguyên', () => {
  for (const [typed, said] of [['mat cccd lam lai o dau', 'mất căn cước làm lại ở đâu'], ['dang ky ket hon can gi', 'đăng ký kết hôn cần gì'],
    ['lam so hong lan dau', 'làm sổ hồng lần đầu'], ['gia han gpxd', 'gia hạn giấy phép xây dựng'], ['làm khai sanh cho bé', 'làm khai sanh cho bé']]) {
    assert.equal(ward.readable(typed), said);
  }
  assert.equal(plain('Đăng kí NVQS lần đầu'), 'dang ky nghia vu quan su lan dau');
  assert.ok(bare('lam lai so do') && !bare('làm lại sổ đỏ') && !bare('CT07'));
  assert.equal(ward.readable(''), '');
});

test('véc-tơ của câu không dấu bị bỏ, véc-tơ của câu đã thêm dấu được dùng', () => {
  const packed = gunzipSync(readFileSync(join(dir, 'vectors.bin.gz'))), rows = wardRows(WardLayer.read(dir), names);
  const at = rows.findIndex(r => r.code === '1.115978' && ward.everyday['1.115978'].say.includes(r.text));
  const vector = new Int8Array(packed.buffer, packed.byteOffset + 32 + at * DIMENSION, DIMENSION), q = 'giay do cua toi';
  const run = (said?: string) => index.search({ ...base, q }, ward, vector, said).items[0]?.code;
  assert.notEqual(run(), '1.115978');
  assert.equal(run('giấy đó của tôi'), '1.115978');
});

test('không nhắc nước ngoài thì thủ tục trong nước đứng trước', () => {
  assert.equal(codes('đăng ký giám hộ cho cháu')[0], '1.004837');
  assert.equal(codes('cưới vợ người Campuchia đăng ký kết hôn')[0], '2.000806');
  assert.ok(foreigner('lay chong han quoc') && overseas('ket hon ben uc'));
  for (const said of ['nguoi lao dong nghi viec', 'bo doi chong my', 'nguoi than qua doi']) assert.ok(!foreigner(said) && !overseas(said), said);
});

test('việc cần làm quyết định thủ tục, không phải tên giấy tờ đi kèm', () => {
  for (const [q, code] of [['photo công chứng cccd', '2.000815'], ['công chứng hợp đồng tặng cho đất cho con', '2.001035'], ['làm sổ hồng lần đầu', '1.013978'],
    ['căn cước điện tử bị khóa giờ mở lại', '3.000286'], ['nhờ phường tới nhà làm khai tử', '1.000419'], ['tất toán ngân hàng xong gỡ thế chấp', '1.011443'],
    ['giấy phép xây nhà hết hạn', '1.013227'], ['cụ hưởng hưu trí xã hội mất, xin tiền mai táng', '1.014028'], ['đóng thuế nhà đất ở phường', '1.007695'],
    ['giấy khai sinh mất, phường không còn sổ gốc', '1.004884'], ['chồng người Mỹ, làm khai sinh cho con', '2.000528']]) {
    assert.equal(interpret(q).codes[0], code, q);
  }
  assert.notEqual(interpret('xin tiền ăn trưa cho bé').codes[0], '3.000333');
  assert.notEqual(interpret('xác nhận con thương binh').codes[0], '1.001022');
});

test('câu chung chung trả các trường hợp để người dân chọn', () => {
  for (const [q, id, first] of [['làm lại giấy khai sinh', 'lam-lai-khai-sinh', ['2.000635', '1.004884', '1.004859']], ['lam lai giay khai sinh', 'lam-lai-khai-sinh', ['2.000635']],
    ['giấy độc thân', 'giay-doc-than', ['1.004873', '2.000689']], ['tiền mai táng', 'tien-mai-tang', ['1.014028', '1.116910']]] as [string, string, string[]][]) {
    const { event, items: found, match } = find(q);
    assert.deepEqual([event?.id, event?.ask, event?.whole, match], [id, true, true, 'sure'], q);
    assert.deepEqual(found.slice(0, first.length).map(x => x.code), first, q);
    assert.ok(event!.items.length > 1 && event!.items.every(i => i.when && (i.short || i.name)), q);
  }
  assert.equal(find('sang tên nhà').event?.id, 'mua-ban-nha-dat');
  assert.notEqual(find('dâu tôi mới đẻ xong nhà nội đi làm giấy khai sinh giúp được không').event?.ask, true);
});

test('hai thủ tục dễ nhầm cùng đứng đầu thì có câu phân biệt', () => {
  const { choices } = find('mất giấy khai sinh') as { choices?: { id: string; code: string; name: string; why?: string }[] };
  assert.deepEqual(choices?.map(c => c.code), ['2.000635', '1.004884']);
  assert.ok(choices!.every(c => c.id && c.name && c.why));
  assert.ok(!('choices' in find('1.001193')) && !('choices' in find('giấy độc thân')));
});

test('việc nơi khác giải quyết chỉ nêu nơi cần đến', () => {
  for (const [q, id] of [['đòi nợ không trả', 'kien-dan-su'], ['khiếu nại tiền điện', 'dien-luc'], ['nộp phạt vi phạm giao thông', 'phat-nguoi'], ['đăng kiểm xe ô tô', 'dang-kiem'], ['mat trom xe may', 'khan-cap']]) {
    const found = find(q);
    assert.deepEqual([found.event?.id, found.total, found.match], [id, 0, 'none'], q);
    assert.ok(found.event?.note, q);
  }
  for (const { group, ask, basis, items: list, link, note } of ward.events) if (!group && !ask) assert.ok(note && (basis || link || list.length || /113/.test(note)));
});

test('bộ câu nói thường ngày không kém đi khi chỉ có từ khoá', () => {
  const lines = readFileSync(join(__dirname, 'spoken.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map(l => l.split('|'));
  let first = 0, three = 0;
  for (const [q, wanted] of lines) {
    const known = wanted.split(/[,+]/).flatMap(c => [c, ward.current(c)]), at = codes(q).findIndex(c => known.includes(c));
    if (at === 0) first++;
    if (at >= 0 && at < 3) three++;
  }
  assert.ok(first >= lines.length * .84 && three >= lines.length * .95, first + ' và ' + three + ' trên ' + lines.length);
});
