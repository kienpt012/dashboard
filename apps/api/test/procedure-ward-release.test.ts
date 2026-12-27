import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PrismaService } from '../src/prisma.service';
import { applyWard, type WardContent, WardLayer } from '../src/procedure-ward';
import { ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';
import { serve, temporary } from './procedure-app';

const skip = process.env.PROCEDURE_DB_TEST !== '1', directory = join(__dirname, '../data/ward'), code = '1.001193', path = '/procedure-admin/wards/' + code;

test('everyday.json chỉ có các khoá đã khai', () => {
  const data = JSON.parse(readFileSync(join(directory, 'everyday.json'), 'utf8')) as Record<string, Record<string, unknown>>;
  const wrong: string[] = [];
  for (const [target, { short, say, confuse = [], ...more }] of Object.entries(data)) {
    if (!short || !Array.isArray(say) || Object.keys(more).length) wrong.push(target);
    for (const row of confuse as Record<string, unknown>[]) if (Object.keys(row).sort().join() !== 'code,why' || typeof row.why !== 'string' || row.why.trim().length < 5) wrong.push(target + ' ' + JSON.stringify(row));
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(WardLayer.read(directory).everyday, data);
});

test('bản công bố đổi thì chỉ mục phường đã sửa phải chờ rà', () => {
  const data = WardLayer.read(directory), names = new Map([[code, 'Thủ tục đăng ký khai sinh']]);
  const old = (content: WardContent) => new WardLayer(applyWard(data, new Map([[code, { content, stale: true }]]), names), names);
  const said = old({ short: 'Khai sinh', say: ['làm giấy khai sinh'] });
  assert.deepEqual(said.describe(code), { place: data.scope[code].place, short: 'Khai sinh' }, 'tên gọi không phụ thuộc bản công bố');
  assert.deepEqual(said.updating(code), []);
  const fee = old({ fee: { rows: [{ value: '9.000 đồng' }], basis: [] } });
  assert.deepEqual([fee.describe(code).reviewing, fee.describe(code).place, fee.updating(code)], [true, data.scope[code].place, ['fee']]);
  assert.deepEqual(old({ place: { value: 'truc-tuyen', quote: 'Theo phân công' }, time: null }).updating(code), ['place']);
});

test('nháp cũ, hai tiến trình, lỗi giữa chừng', { skip }, () => temporary('phat_hanh', async db => {
  const { app, root, call } = await serve(db), rate = new RateLimitService(), second = new ProceduresController(rate, undefined, db);
  const put = (expectedVersion: number, content: object) => call('STAFF', path, { expectedVersion, content }, { method: 'PUT' });
  const page = await call('STAFF', path), shown = async () => (await fetch(root + '/public/procedures/' + page.body.id)).json() as any;
  const again = async () => (await second.procedure({ ip: '127.0.0.1', headers: {} } as never, page.body.id)) as any;
  try {
    // Ký tự không lưu được vào cơ sở dữ liệu thì bỏ, không thành lỗi máy chủ.
    const strange = await put(0, { short: 'Khai\u0000 sinh\u202e cho bé' });
    assert.deepEqual([strange.status, strange.body.draft?.content.short], [200, 'Khai sinh cho bé']);
    assert.equal((await call('STAFF', '/procedure-admin/gaps?kind=%00')).status, 200);
    // Gửi lại đúng gói vừa lưu, hoặc bấm công bố hai lần.
    assert.equal((await put(0, { short: 'Khai sinh cho bé' })).status, 409);
    assert.equal((await call('LEADER', path + '/publish', { expectedVersion: 1 })).status, 201);
    assert.equal((await call('LEADER', path + '/publish', { expectedVersion: 1 })).status, 409);

    // Nháp soạn khi bản 2 đang dùng, sau đó quay lại bản 1: không được công bố đè mà chưa ai xem lại.
    await put(2, { short: 'Tên lần hai' });
    await call('LEADER', path + '/publish', { expectedVersion: 3 });
    const drafted = (await put(4, { short: 'Nháp từ bản hai' })).body.draft;
    assert.equal(drafted.superseded, false);
    const restored = (await call('LEADER', path + '/restore', { expectedVersion: 5, number: 1, reason: 'Bản hai sai tên gọi' })).body;
    assert.deepEqual([restored.draft.content.short, restored.draft.superseded, restored.draft.updatedAt], ['Nháp từ bản hai', true, drafted.updatedAt]);
    const over = await call('LEADER', path + '/publish', { expectedVersion: 6 });
    assert.deepEqual([over.status, /Bản đang dùng đã đổi/.test(over.body.message), (await shown()).short], [409, true, 'Khai sinh cho bé']);
    assert.equal((await put(6, { short: 'Nháp từ bản hai' })).body.draft.superseded, false);
    assert.equal((await call('LEADER', path + '/publish', { expectedVersion: 7 })).status, 201);

    // Tiến trình thứ hai thấy bản mới sau một nhịp nạp.
    await second.refreshWard();
    assert.equal((await again()).short, 'Nháp từ bản hai');

    // Nạp lỗi giữa chừng: giữ bản đang dùng và thử lại ở nhịp sau, không ghi nhận là đã nạp.
    const row = await db.procedureWard.findUniqueOrThrow({ where: { code } }), original = page.body.base.short;
    const release = async (content: object, reviewedHash = row.reviewedHash) => {
      await db.procedureWard.update({ where: { code }, data: { published: { number: 9, reviewedHash, content: content as never } } });
      await db.procedureRevision.update({ where: { id: 'default' }, data: { version: { increment: 1 } } });
    };
    const build = (second as any).wardLayer;
    (second as any).wardLayer = () => { throw new Error('thử lỗi'); };
    await release({ short: 'Tên lần ba' });
    await second.refreshWard();
    assert.equal((await again()).short, 'Nháp từ bản hai');
    (second as any).wardLayer = build;
    await second.refreshWard();
    assert.equal((await again()).short, 'Tên lần ba');

    // Một bản hỏng trong cơ sở dữ liệu chỉ làm thủ tục đó về dữ liệu gốc, kể cả khi khởi động lại; thủ tục khác vẫn được nạp.
    await db.procedureWard.create({ data: { code: '1.004873', content: {}, reviewedHash: 'cu', status: 'PUBLISHED', authorId: 'STAFF', published: { number: 1, reviewedHash: 'cu', content: { short: 'Tên của thủ tục khác' } } } });
    for (const broken of [{ short: 'Hỏng', fee: { rows: [{ value: '1 đồng' }] } }, { say: 'không phải danh sách' }, []]) {
      await release(broken);
      const third = new ProceduresController(rate, undefined, db);
      for (const process of [second, third]) {
        await process.refreshWard();
        const open = async (id: string) => (await process.procedure({ ip: '127.0.0.2', headers: {} } as never, id)) as any;
        assert.equal((await open(page.body.id)).short, original);
        assert.equal((await open((await call('STAFF', '/procedure-admin/wards/1.004873')).body.id)).short, 'Tên của thủ tục khác');
      }
      third.onModuleDestroy();
    }

    // Bản công bố đổi: nói rõ phần đang cập nhật.
    await release({ short: 'Đã sửa', time: { rows: [{ value: '2 ngày' }], basis: [] }, place: { value: 'phuong', quote: 'Theo phân công' } }, 'cu');
    await second.refreshWard();
    const waiting = await again();
    assert.deepEqual([waiting.reviewing, waiting.updating, waiting.place], [true, ['place', 'time'], undefined]);
    assert.equal('updating' in await shown(), false);
  } finally {
    second.onModuleDestroy();
    rate.onModuleDestroy();
    await app.close();
  }
}));
