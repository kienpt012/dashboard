import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCatalog } from '../src/procedure-catalog';
import { ProcedureFormRegistry, ProcedureFormsController } from '../src/procedure-forms';
import { compareDetails } from '../src/procedure-review';
import { ProcedureStore } from '../src/procedure-store';
import { impacts, loadWatch } from '../src/procedure-updates/changes';
import { checkWardContent } from '../src/procedure-ward-check';
import { type WardContent } from '../src/procedure-ward';
import { ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';

function freeze(value: unknown): number {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return 0;
  Object.freeze(value);
  return Object.values(value).reduce((sum: number, item) => sum + freeze(item), 1);
}

test('mở thủ tục được bằng định danh của Cổng hoặc bằng mã thủ tục', async t => {
  const rate = new RateLimitService(), controller = new ProceduresController(rate, undefined, undefined, new ProcedureStore());
  t.after(() => { controller.onModuleDestroy(); rate.onModuleDestroy(); });
  const req = { ip: '127.0.0.1', method: 'GET', headers: {} } as any;
  const byCode = await controller.procedure(req, '1.001193');
  assert.equal(byCode.code, '1.001193');
  assert.deepEqual(await controller.procedure(req, byCode.id), byCode);
  await assert.rejects(controller.procedure(req, '9.999999'), /Không tìm thấy thủ tục/);
});

test('không đường đọc nào sửa danh mục dùng chung', async t => {
  const path = join(__dirname, '../data/procedures/catalog.json.gz'), catalog = readCatalog(path);
  const hash = () => createHash('sha256').update(JSON.stringify(catalog)).digest('hex'), before = hash();
  assert(freeze(catalog) > catalog.items.length);
  assert.throws(() => { catalog.items[0].name = 'x'; }, TypeError);

  const store = new ProcedureStore(), rate = new RateLimitService(), controller = new ProceduresController(rate, undefined, undefined, store);
  t.after(() => { controller.onModuleDestroy(); rate.onModuleDestroy(); });
  const from = (ip: string) => ({ ip, method: 'GET', headers: {} }) as any;
  const response = () => { const res: any = { headers: {}, setHeader() {}, status: () => res, end(body?: Buffer) { res.body = body; } }; return res; };

  for (const [i, q] of ['', 'làm khai sinh', 'dang ky tam tru', 'cccd', '1.001193', 'sang tên sổ đỏ', 'mai táng phí', 'khong co thu tuc nay'].entries()) {
    for (const audience of ['', 'all', 'local', 'citizen']) await controller.search(from('s' + i), { q, audience });
  }
  await controller.stats(from('t'));
  for (const { id } of controller.events(from('e'))) controller.event(from('e'), id);
  await controller.law(from('l'), '92897');

  const watch = await loadWatch(), forms = new ProcedureFormsController(rate, undefined, new ProcedureFormRegistry());
  const codes = [...new Set([...watch.procedures.map(row => row.code), ...watch.forms.flatMap(form => form.procedures)])];
  for (const code of codes) {
    const found = store.find(code);
    if (!found) continue;
    await controller.procedure(from('p' + code), found.item.id);
    await checkWardContent(found.base as WardContent, code, store).catch(() => undefined);
    await forms.list(from('f' + code), response(), code);
    compareDetails(found.item.detail ?? undefined, { ...found.item.detail, fees: undefined } as never);
  }
  for (const { form } of new ProcedureFormRegistry().current().entries) await forms.template(from('m' + form.id), response(), form.id, undefined).catch(() => undefined);
  impacts(watch, [{ source: 'GAZETTE', sourceId: '1', code: '9999/2026/NĐ-CP', title: 'Thử', issued: '20/12/2026', effective: null, url: '',
    relations: { links: watch.procedures.slice(0, 40).flatMap(row => row.bases).map(basis => ({ action: 'AMEND', code: basis.code, evidence: '' })) } }] as never, new Date());

  assert.equal(readCatalog(path), catalog);
  assert.equal(hash(), before);
});
