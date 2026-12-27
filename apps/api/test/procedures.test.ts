import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProceduresController, searchInput } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';
import type { Request } from 'express';
const req = { ip: '127.0.0.1' } as Request;

test('validates public search parameters and rejects identification numbers', () => {
  assert.equal(searchInput({ q: ' 2.009182739 ' }).q, '2.009182739');
  for (const input of [[], { q: '2.009182738' }, { q: '2.009182739|abc' }, { page: 0 }, { q: [] }, { q: '123456789012' }, { q: '|||abc' },
    { q: 'a'.repeat(161) }, { page: 1.3 }, { area: 'unsafe' }, { other: 'test' }, { q: '!!!' }]) {
    assert.throws(() => searchInput(input));
  }
});

test('rejects separated identifiers and QR payloads without blocking legal references', () => {
  for (const q of [
    'CMND 000 000 000', '000.000.000.000', '000-000-000-000', '000/000/000/000',
    '000\u00a0000\u200b000–000', 'ＣＣＣＤ ０００ ０００ ０００ ０００', 'đăng ký 0000_0000_0000',
    '000 000 000 000 60/2014/QH13', '15423/2008/QĐ-UBND (000 000 000)',
    '2.009182739 000.000.000', 'giấy tờ｜ngày sinh', '2.009182738',
  ]) assert.throws(() => searchInput({ q }), /định danh/, q);
  for (const q of [
    'đổi CCCD', '1.116789', '2.009182739', '60/2014/QH13', '15423/2008/QĐ-UBND',
    'Quyết định 12345 / 2025 / QĐ-UBND', '37/2013/2015/TT-NHNN', '05/2015/2015',
    'Luật 31/2024/QH15 ngày 18/01/2024', 'Mẫu CT01 theo Thông tư 116/2026/TT-BCA',
  ]) assert.equal(searchInput({ q }).q, q);
});

test('national catalogue resolves citizen speech, exact codes and filters', async t => {
  const rate = new RateLimitService();
  const controller = new ProceduresController(rate);
  t.after(() => { controller.onModuleDestroy(); rate.onModuleDestroy(); });
  for (const [q, expected] of [
    ['Tôi muốn làm giấy cho bé', '1.001193'], ['xin giay doc than', '1.004873'],
    ['Xin bản sao giấy khai sinh', '2.000635'], ['Làm giấy khai sinh cho con', '1.001193'],
    ['mất cccd', '1.116410'], ['Tôi mới thuê trọ cần làm gì?', '1.116789'],
    ['xác nhận cư trú', '1.010041'], ['sang tên sổ đỏ', '1.115924'],
    ['tôi bị mất sổ hồng', '1.115933'], ['Đăng ký lại kết hôn', '1.004746'],
    ['Đổi bằng lái xe', '1.115978'], ['làm hộ chiếu', '1.001456'],
    ['mở quán', '1.001612'], ['1.004873', '1.004873'], ['khai sihn', '1.001193'],
    ['sửa tên trên giấy khai sinh', '1.004859'], ['Tôi muốn rút BHXH một lần', '1.001613'],
    ['nhận con', '1.001022'], ['tạm ngừng hộ kinh doanh', '1.001570'],
    ['mẹ tôi vừa mất', '1.000656'], ['đổi tên cho con', '1.004859'],
    ['chuyển trường cho con', '2.002854'], ['Con tôi vừa chào đời', '1.001193'],
    ['đăng ký tạm trú cho người nước ngoài', '1.000253'], ['cấp lại sổ đỏ', '1.115933'],
  ]) {
    const { items } = await controller.search(req, { q });
    assert.equal(items[0]?.code, expected, q);
    assert(!('detail' in items[0]));
  }
  const citizen = await controller.search(req, { q: 'giay doc than', category: 'Hộ tịch', audience: 'citizen' });
  assert(citizen.items.length > 0);
  assert(citizen.items.every(p => p.categories.includes('Hộ tịch') && p.targets.includes('Công dân Việt Nam')));
  assert.equal((await controller.search(req, { q: 'zzxyzzy' })).total, 0);
  const detail = await controller.procedure(req, citizen.items[0].id);
  assert(detail.detail?.dossiers.length);
  await assert.rejects(controller.procedure(req, 'unknown'), /Không tìm thấy/);
});

test('law catalogue supports exact references, Vietnamese titles and optional full text', async t => {
  const rate = new RateLimitService();
  const controller = new ProceduresController(rate);
  t.after(() => { controller.onModuleDestroy(); rate.onModuleDestroy(); });
  const { laws } = await controller.stats();
  assert(laws && laws.total > 100000);
  const query = (q: string, area = '') => controller.laws(req, { q, area }) as Promise<{ items: { code: string; id: string }[]; total: number }>;
  const hit = (await query('Luật Hộ tịch số 60/2014/QH13')).items[0];
  assert.equal(hit.code, '60/2014/QH13');
  assert.equal((await query('Luật Đất đai')).items[0].code, '31/2024/QH15');
  const newer = (await query('22/2026/TT-BTP')).items.find(row => row.id.startsWith('cp-'));
  assert(newer);
  const source = await controller.law(req, newer.id);
  assert(source.files?.[0].url.startsWith('https://datafiles.chinhphu.vn/'));
  assert.throws(() => controller.pdf(req, '../../etc'));
  const duplicate = (await query('62/2026/QH16')).items;
  assert(duplicate.length >= 2);
  assert((await controller.law(req, duplicate[0].id)).ambiguous);
  const doc = await controller.law(req, hit.id) as { text?: string; procedures: {code: string}[] };
  assert(doc.procedures.some(p => p.code === '1.001193'));
  if (laws.official.extracted) {
    const supplement = source as { text?: string };
    assert(supplement.text?.includes('nghiệp vụ kiểm soát thủ tục hành chính'));
    assert((await query('nghiệp vụ kiểm soát thủ tục hành chính', 'body')).items.some(row => row.id === newer.id));
  }
  if (laws.corpusAvailable) {
    assert(doc.text?.includes('Điều 1'));
    assert((await query('đăng ký tạm trú', 'body')).total > 0);
  }
  await assert.rejects(controller.law(req, '../../etc'));
});
