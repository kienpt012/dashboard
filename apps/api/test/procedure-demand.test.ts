import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaService } from '../src/prisma.service';
import { DEMAND_FLOOR, DemandCounter } from '../src/procedure-demand';
import { serve, temporary } from './procedure-app';

const skip = process.env.PROCEDURE_DB_TEST !== '1';
const birth = '1.001193', path = '/procedure-admin/demand', open = '/public/procedures/';

test('đếm lượt: ghi lỗi thì giữ lại cho lượt sau, không ghi khi không có gì', async () => {
  const written: number[] = [];
  let broken = true;
  const db = { $executeRaw: async (_: TemplateStringsArray, rows: { values: unknown[] }) => {
    if (broken) throw new Error('mất kết nối');
    written.push(rows.values.length);
  } } as unknown as PrismaService;
  const counter = new DemandCounter(db);
  Object.assign(counter, { log: { warn: () => undefined } });
  await counter.flush();
  counter.add('view', birth); counter.add('view', birth); counter.add('search');
  await counter.flush();
  assert.equal(written.length, 0);
  counter.add('view', birth);
  broken = false;
  await counter.flush();
  await counter.flush();
  // Hai dòng, mỗi dòng bốn giá trị; lượt không có gì mới thì không gọi cơ sở dữ liệu.
  assert.deepEqual(written, [8]);
});

test('thống kê nhu cầu: đếm theo mã, che số nhỏ, không giữ câu hỏi', { skip }, () => temporary('nhu_cau', async db => {
  const { app, call } = await serve(db);
  try {
    const found = await call('', open + 'search', { q: birth });
    const id = found.body.items.find((item: { code: string }) => item.code === birth).id;
    for (let i = 0; i < DEMAND_FLOOR; i++) assert.equal((await call('', open + id)).status, 200);
    assert.equal((await call('', open + 'khong-co')).status, 404);
    // Trang sau của cùng câu hỏi và lượt mở danh mục không tính là một lượt tìm mới.
    await call('', open + 'search', { q: 'khai sinh', page: 2 });
    await call('', open + 'search', { q: '' });
    await call('', open + 'search', { q: 'giá vàng hôm nay bao nhiêu' });

    const { status, body } = await call('STAFF', path + '?days=7');
    assert.equal(status, 200);
    assert.equal(body.byDay.length, 7);
    assert.equal(body.totals.view, DEMAND_FLOOR);
    assert.equal(body.totals.search, null, 'có lượt tìm nhưng ít hơn mức được hiện');
    assert.equal(body.totals.form, 0);
    assert.deepEqual(body.byDay.at(-1).view, DEMAND_FLOOR);
    assert.deepEqual(body.procedures.map((row: { code: string; views: number; fillable: boolean }) => [row.code, row.views, row.fillable]), [[birth, DEMAND_FLOOR, true]]);

    const rows = await db.procedureDemand.findMany();
    assert.deepEqual([...new Set(rows.map(row => row.code))].sort(), ['', birth]);
    assert(!JSON.stringify(rows).includes('vàng'));
    assert.equal(rows.find(row => row.kind === 'search')?.count, 2);

    // Xem danh sách mẫu thì không tính, lấy mẫu để điền mới tính.
    for (const query of ['', '?word=khong-co', '?word=ht-1']) assert.equal((await call('', open + 'forms/for/' + birth + query)).status, 200);
    assert.equal((await call('STAFF', path)).body.totals.form, null);
    assert.equal((await db.procedureDemand.findMany({ where: { kind: 'form' } })).map(row => row.code + row.count).join(), birth + 1);

    // Ghi thêm thì cộng dồn vào dòng của ngày.
    await call('', open + id);
    assert.equal((await call('ADMIN', path)).body.totals.view, DEMAND_FLOOR + 1);
    assert.equal(await db.procedureDemand.count({ where: { kind: 'view' } }), 1);

    // Lượt ngoài khoảng xem không tính.
    await db.procedureDemand.create({ data: { day: new Date('2020-01-01'), kind: 'view', code: birth, count: 100 } });
    assert.equal((await call('LEADER', path + '?days=90')).body.totals.view, DEMAND_FLOOR + 1);

    assert.equal((await call('', path)).status, 401);
    assert.equal((await call('VIEWER', path)).status, 403);
    for (const days of ['0', '8', '-7', 'x', '7;drop']) assert.equal((await call('STAFF', path + '?days=' + encodeURIComponent(days))).status, 400, days);
  } finally { await app.close(); }
}));
