import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProcedureFormsController } from '../src/procedure-forms';
import { PUBLIC_LIMITS, spend } from '../src/procedure-public';
import { DIMENSION } from '../src/procedure-ward';
import { ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';

async function start(t: { after(work: () => unknown): void }) {
  const rate = new RateLimitService();
  Reflect.defineMetadata('design:paramtypes', [RateLimitService], ProceduresController);
  class TestModule {}
  Module({ controllers: [ProcedureFormsController, ProceduresController], providers: [{ provide: RateLimitService, useValue: rate }] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  t.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl() + '/public/procedures';
  const call = (path: string, { body, ip = '10.0.0.1', ...headers }: { body?: object; ip?: string; [name: string]: unknown } = {}) =>
    fetch(base + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'x-forwarded-for': ip, 'content-type': 'application/json', ...headers as Record<string, string> } });
  const exhaust = (budget: keyof typeof PUBLIC_LIMITS, ip: string) => { assert.throws(() => { for (let i = 0; i <= PUBLIC_LIMITS[budget]; i++) spend(rate, { ip } as never, budget); }); };
  return { call, exhaust };
}

test('dữ liệu ít đổi giữ ngắn và hỏi lại bằng ETag; tìm kiếm, lỗi thì không giữ', async t => {
  const { call } = await start(t);
  const found = await call('/search', { body: { q: 'đăng ký khai sinh' } });
  assert.equal(found.headers.get('cache-control'), 'no-store');
  const id = (await found.json() as { items: { id: string }[] }).items[0].id, event = (await (await call('/events')).json() as { id: string }[])[0].id;
  for (const path of ['/' + id, '/events', '/events/' + event, '/laws/92897', '/catalogue']) {
    const first = await call(path), etag = first.headers.get('etag');
    assert.equal(first.status, 200, path);
    const age = Number(/^public, max-age=(\d+)$/.exec(first.headers.get('cache-control') ?? '')?.[1]);
    assert(age > 0 && age <= 300, path + ' ' + first.headers.get('cache-control'));
    assert(etag);
    const again = await call(path, { 'if-none-match': etag, 'cache-control': 'max-age=0' });
    assert.deepEqual([again.status, (await again.text()).length], [304, 0], path);
  }
  const forms = await call('/forms/for/1.001193');
  assert.match(forms.headers.get('cache-control')!, /no-cache/);
  for (const path of ['/khong-co', '/events/khong-co', '/laws/khong-co', '/forms/khong-co']) {
    const missing = await call(path);
    assert.deepEqual([missing.status, missing.headers.get('cache-control')], [404, 'no-store'], path);
  }
});

test('hết lượt tìm vẫn đọc và lấy mẫu được, địa chỉ khác không bị ảnh hưởng', async t => {
  const { call, exhaust } = await start(t), ip = '10.0.0.9';
  exhaust('search', ip);
  const refused = await call('/search', { body: { q: 'khai sinh' }, ip });
  const wait = Number(refused.headers.get('retry-after')), body = await refused.json() as { message: string; statusCode: number };
  assert.deepEqual([refused.status, body.statusCode, refused.headers.get('cache-control')], [429, 429, 'no-store']);
  assert(Number.isInteger(wait) && wait >= 1 && wait <= 60);
  assert.match(body.message, /Vui lòng thử lại/);
  assert.equal((await call('/search', { body: { q: 'khai sinh' }, ip: '10.0.0.10' })).status, 200);
  assert.equal((await call('/events', { ip })).status, 200);
  assert.equal((await call('/laws', { body: { q: 'hộ tịch' }, ip })).status, 200);

  exhaust('template', ip);
  assert.equal((await call('/forms/khong-co/template', { ip })).status, 429);
  assert.equal((await call('/forms/khong-co', { ip })).status, 404);
  exhaust('read', ip);
  for (const path of ['/catalogue', '/events', '/laws/92897', '/forms/for/1.001193']) assert.equal((await call(path, { ip })).status, 429, path);
});

test('mô hình tìm theo nghĩa không trả lời thì chỉ lượt đầu phải chờ, chạy lại thì dùng tiếp', async t => {
  let alive = true, asked = 0;
  const embed = async (texts: string[]) => {
    if (texts[0] !== 'khởi động') asked++;
    if (!alive) throw new Error('tắt');
    return texts.map(() => Array.from({ length: DIMENSION }, (_, i) => Math.sin(i)));
  };
  const rate = new RateLimitService(), controller = new ProceduresController(rate, { embed } as never);
  t.after(() => { controller.onModuleDestroy(); rate.onModuleDestroy(); });
  const search = (q: string) => controller.search({ ip: '10.0.0.1', headers: {} } as never, { q });
  await search('đăng ký khai sinh');
  assert.equal(asked, 1);
  alive = false;
  for (const q of ['khai tử', 'kết hôn', 'tạm trú']) assert((await search(q)).items.length);
  assert.equal(asked, 2);
  alive = true;
  (controller as any).nextWarm = 0;
  await search('thường trú');
  await new Promise(done => setImmediate(done));
  await search('chứng thực');
  assert.equal(asked, 3);
});

test('câu tìm lặp lại dùng kết quả đã tính, khác bộ lọc hoặc khác trang thì tính riêng', async t => {
  const rate = new RateLimitService(), controller = new ProceduresController(rate);
  t.after(() => { controller.onModuleDestroy(); rate.onModuleDestroy(); });
  const index = controller['catalogue'](), score = index.search;
  let scored = 0;
  index.search = (...args) => { scored++; return score.apply(index, args); };
  const search = (body: object) => controller.search({ ip: '10.0.0.1', headers: {} } as never, body);
  const first = await search({ q: 'đăng ký' });
  assert.deepEqual(await search({ q: ' đăng ký ' }), first);
  assert.equal(scored, 1);
  const next = await search({ q: 'đăng ký', page: 2 }), all = await search({ q: 'đăng ký', audience: 'all' });
  assert.notDeepEqual(next.items.map(item => item.id), first.items.map(item => item.id));
  assert(all.total > first.total);
  assert.equal(scored, 3);
});
