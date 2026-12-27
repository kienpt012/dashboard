import 'reflect-metadata';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { PrismaClient, Role } from '@prisma/client';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import passport from 'passport';
import type { Actor } from '../src/access';
import { RolesGuard } from '../src/common';
import { OllamaService } from '../src/ollama';
import { PrismaService } from '../src/prisma.service';
import { CreateProcedureReportDto, ProcedureReportReviewController, ProcedureReportsController, ProcedureReportsQueryDto, ResolveProcedureReportDto } from '../src/procedure-reports';
import { ProcedureStore } from '../src/procedure-store';
import { DIMENSION } from '../src/procedure-ward';
import { ProcedureWardController, ProcedureWardsQueryDto, PublishProcedureWardDto, RestoreProcedureWardDto, SaveProcedureWardDto } from '../src/procedure-ward-review';
import { ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';
import { validationExceptionFactory } from '../src/validation-messages';

const api = join(__dirname, '..');
/** Cơ sở dữ liệu tạm, xoá khi xong. */
async function temporary(work: (db: PrismaService) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL!);
  assert.match(url.pathname, /^\/ioc_(dev|qa)_/);
  const name = 'ioc_qa_lop_phuong_' + process.pid;
  const root = new PrismaClient();
  try {
    await root.$executeRawUnsafe(`CREATE DATABASE ${name}`);
    url.pathname = '/' + name;
    const db = new PrismaClient({ datasourceUrl: url.href });
    try {
      execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: api, env: { ...process.env, DATABASE_URL: url.href, DIRECT_URL: url.href }, stdio: 'pipe' });
      await work(db as PrismaService);
    } finally { await db.$disconnect(); }
  } finally {
    await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await root.$disconnect();
  }
}

/** Véc-tơ giả: mỗi câu một hướng riêng. */
const embed = async (texts: string[]) => texts.map(text => {
  let seed = [...text].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 2147483647, 7);
  return Array.from({ length: DIMENSION }, () => { seed = seed * 48271 % 2147483647; return seed / 2147483647 / 5 - .1; });
});

test('lớp của phường và báo sai từ người dân', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, () => temporary(async db => {
  const department = { id: 'phong', code: 'VP', name: 'Văn phòng', isActive: true };
  const actors = Object.fromEntries(Object.values(Role).map(role => [role, { id: role, username: role.toLowerCase(), fullName: 'Người ' + role, role, isActive: true,
    departmentId: department.id, department }])) as Record<string, Actor>;
  actors.LEADER2 = { ...actors.LEADER, id: 'LEADER2', username: 'leader2', fullName: 'Lãnh đạo thứ hai' };
  await db.department.create({ data: department });
  await db.user.createMany({ data: Object.values(actors).map(({ department: _, ...user }) => ({ ...user, passwordHash: 'x' })) as never });
  passport.use('jwt', { authenticate(this: any, req: any) {
    const actor = actors[req.headers['x-role']];
    if (actor) this.success(actor); else this.fail();
  } } as never);

  // Trình chạy kiểm thử không sinh kiểu tham số.
  Reflect.defineMetadata('design:paramtypes', [Reflector], RolesGuard);
  Reflect.defineMetadata('design:paramtypes', [RateLimitService, OllamaService, PrismaService, ProcedureStore], ProceduresController);
  const typed = (type: { prototype: object }, method: string, ...types: unknown[]) => Reflect.defineMetadata('design:paramtypes', types, type.prototype, method);
  typed(ProcedureWardController, 'wards', ProcedureWardsQueryDto);
  typed(ProcedureWardController, 'save', Object, String, SaveProcedureWardDto);
  typed(ProcedureWardController, 'publish', Object, String, PublishProcedureWardDto);
  typed(ProcedureWardController, 'restore', Object, String, RestoreProcedureWardDto);
  typed(ProcedureReportsController, 'create', Object, CreateProcedureReportDto);
  typed(ProcedureReportReviewController, 'reports', ProcedureReportsQueryDto);
  typed(ProcedureReportReviewController, 'resolve', Object, String, ResolveProcedureReportDto);
  class TestModule {}
  Module({ controllers: [ProceduresController, ProcedureWardController, ProcedureReportsController, ProcedureReportReviewController],
    providers: [RateLimitService, ProcedureStore, { provide: PrismaService, useValue: db }, { provide: OllamaService, useValue: { embed } }] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: validationExceptionFactory }));
  await app.listen(0, '127.0.0.1');
  const root = await app.getUrl(), rate = new RateLimitService();
  // Tiến trình thứ hai, không có mô hình tìm theo nghĩa.
  const other = new ProceduresController(rate, undefined, db);
  async function call(role: string, path: string, body?: object, method = body ? 'POST' : 'GET') {
    const res = await fetch(root + path, { method, headers: { 'x-role': role, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  }
  const code = '1.001193', path = '/procedure-admin/wards/' + code, phrase = 'cu tí nhà tui mới lọt lòng';
  const first = async (q: string) => (await call('', '/public/procedures/search', { q })).body.items[0]?.code;
  const revision = async () => (await db.procedureRevision.findUnique({ where: { id: 'default' } }))?.version ?? 0;
  try {
    const page = await call('STAFF', path);
    assert.deepEqual([page.status, page.body.version, page.body.draft, page.body.live], [200, 0, null, null]);
    const open = () => fetch(root + '/public/procedures/' + page.body.id).then(res => res.json()) as Promise<any>;
    const original = await open();
    assert.notEqual(await first(phrase), code);

    // Quyền.
    const content = { short: 'Khai sinh cho bé', say: [phrase, 'làm giấy khai sinh cho con'], place: { value: 'truc-tuyen', quote: 'Theo phân công của phường' },
      fee: { rows: [{ value: '9000 đồng', label: 'Quá hạn' }], basis: [{ law: '92897', at: 'Điều 2' }] } };
    assert.equal((await call('', path)).status, 401);
    assert.equal((await call('VIEWER', path)).status, 403);
    assert.equal((await call('VIEWER', path, { expectedVersion: 0, content }, 'PUT')).status, 403);
    assert.equal((await call('STAFF', '/procedure-admin/wards/0.000000')).status, 404);

    // Nội dung sai không được lưu.
    for (const [wrong, message] of [
      [{ ...content, fee: { ...content.fee, rows: [{ value: '-9.000 đồng' }] } }, 'Lệ phí không được là số âm: "-9.000 đồng".'],
      [{ ...content, time: { rows: [{ value: '900 tháng' }], basis: content.fee.basis } }, 'Thời hạn không hợp lý: "900 tháng".'],
      [{ ...content, fee: { ...content.fee, basis: [{ law: 'khong-co', at: 'Điều 1' }] } }, 'Lệ phí, căn cứ 1 không có trong kho văn bản.'],
    ] as const) {
      const result = await call('STAFF', path, { expectedVersion: 0, content: wrong }, 'PUT');
      assert.deepEqual([result.status, result.body.message], [400, message]);
    }
    assert.equal(await db.procedureWard.count(), 0);

    // Hai người cùng soạn lần đầu.
    const drafts = await Promise.all(['STAFF', 'CLERK'].map(role => call(role, path, { expectedVersion: 0, content }, 'PUT')));
    assert.deepEqual(drafts.map(item => item.status).sort(), [200, 409]);
    assert.match(drafts.find(item => item.status === 409)!.body.message, /tải lại/);
    const mine = await call('MANAGER', path, { expectedVersion: 1, content }, 'PUT');
    assert.deepEqual([mine.body.version, mine.body.draft.author.id, mine.body.draft.content.fee.rows[0].value], [2, 'MANAGER', '9.000 đồng']);
    assert.notEqual(await first(phrase), code, 'bản nháp chưa hiện cho người dân');
    assert.equal(await revision(), 0);

    // Công bố: người khác duyệt, hai người cùng bấm thì một người thắng.
    assert.equal((await call('STAFF', path + '/publish', { expectedVersion: 2 })).status, 403);
    assert.equal((await call('ADMIN', path + '/publish', { expectedVersion: 2 })).status, 403);
    const own = await call('MANAGER', path + '/publish', { expectedVersion: 2 });
    assert.deepEqual([own.status, own.body.message], [403, 'Người soạn không được tự công bố. Cần một người khác duyệt.']);
    assert.equal((await call('LEADER', path + '/publish', { expectedVersion: 1 })).status, 409);
    const both = await Promise.all(['LEADER', 'LEADER2'].map(role => call(role, path + '/publish', { expectedVersion: 2 })));
    assert.deepEqual(both.map(item => item.status).sort(), [201, 409]);
    const live = both.find(item => item.status === 201)!.body;
    assert.deepEqual([live.version, live.status, live.draft, live.live.number, live.versions.length], [3, 'PUBLISHED', null, 1, 1]);
    assert.equal(await revision(), 1);

    // Người dân thấy ngay, không khởi động lại.
    assert.equal(await first(phrase), code);
    const shown = await open();
    assert.deepEqual([shown.short, shown.place, shown.reviewing], ['Khai sinh cho bé', 'truc-tuyen', undefined]);
    assert.deepEqual(shown.summary.fee, { rows: [{ value: '9.000 đồng', label: 'Quá hạn' }], from: 'law', basis: [{ id: '92897', code: '123/2015/NĐ-CP', name: 'Nghị định 123/2015/NĐ-CP', at: 'Điều 2' }] });
    assert.deepEqual([shown.summary.time, shown.confuse], [original.summary.time, original.confuse], 'mục không sửa giữ nguyên');
    await other.refreshWard();
    assert.equal((await other.search({ ip: '127.0.0.1', headers: {} } as never, { q: phrase })).items[0].code, code);
    assert.equal((await call('LEADER', path + '/publish', { expectedVersion: 3 })).status, 409, 'không còn bản nháp');

    // Bản thứ hai, rồi quay lại bản thứ nhất khi đang có nháp mới.
    await call('STAFF', path, { expectedVersion: 3, content: { short: 'Tên gọi lần hai' } }, 'PUT');
    assert.equal((await call('LEADER', path + '/publish', { expectedVersion: 4 })).body.live.number, 2);
    assert.equal((await open()).short, 'Tên gọi lần hai');
    assert.notEqual(await first(phrase), code);
    await call('STAFF', path, { expectedVersion: 5, content: { short: 'Đang soạn dở' } }, 'PUT');
    const back = { expectedVersion: 6, number: 1, reason: 'Bản hai thiếu cách gọi' };
    assert.equal((await call('STAFF', path + '/restore', back)).status, 403);
    assert.equal((await call('ADMIN', path + '/restore', back)).status, 403);
    assert.equal((await call('LEADER', path + '/restore', { ...back, reason: 'ngắn' })).status, 400);
    assert.equal((await call('LEADER', path + '/restore', { ...back, number: 9 })).status, 404);
    assert.equal((await call('LEADER', path + '/restore', { ...back, number: 2 })).status, 409);
    assert.equal((await call('LEADER', path + '/restore', { ...back, expectedVersion: 5 })).status, 409);
    const restored = await call('LEADER', path + '/restore', back);
    assert.deepEqual([restored.status, restored.body.live.number, restored.body.versions[0].restoredFrom, restored.body.draft.content.short], [201, 3, 1, 'Đang soạn dở']);
    assert.deepEqual([(await open()).short, await first(phrase)], ['Khai sinh cho bé', code]);

    // Về dữ liệu gốc.
    const base = await call('LEADER', path + '/restore', { expectedVersion: 7, number: 0, reason: 'Trả về dữ liệu gốc' });
    assert.deepEqual([base.status, base.body.live, base.body.versions[0].content], [201, null, null]);
    assert.deepEqual(await open(), original);
    assert.equal(await revision(), 4);
    await other.refreshWard();
    assert.notEqual((await other.search({ ip: '127.0.0.1', headers: {} } as never, { q: phrase })).items[0]?.code, code);

    // Bản công bố đổi sau khi soạn: không công bố được, bản cũ quay lại thì ẩn mức đã cũ.
    await db.procedureWard.update({ where: { code }, data: { reviewedHash: 'cu' } });
    const outdated = await call('LEADER', path + '/publish', { expectedVersion: 8 });
    assert.equal(outdated.status, 409);
    assert.match(outdated.body.message, /đã đổi sau khi soạn/);
    await db.procedureWardVersion.updateMany({ where: { code, number: 1 }, data: { reviewedHash: 'cu' } });
    assert.equal((await call('LEADER', path + '/restore', { ...back, expectedVersion: 8 })).body.live.outdated, true);
    const hidden = await open();
    assert.deepEqual([hidden.reviewing, hidden.place, hidden.short], [true, undefined, 'Khai sinh cho bé']);
    assert(!JSON.stringify(hidden.summary.fee).includes('9.000 đồng'));

    const listed = (await call('STAFF', '/procedure-admin/wards?status=DRAFT&q=dang ky khai sinh')).body;
    assert.deepEqual([listed.total, listed.items[0].code, listed.items[0].live, listed.items[0].author.id], [1, code, 5, 'STAFF']);
    assert.equal((await call('STAFF', '/procedure-admin/wards?q=khongcogi')).body.total, 0);
    const replaced = await call('STAFF', '/procedure-admin/wards/1.012753', { expectedVersion: 0, content: { short: 'Thử sửa bản cũ' } }, 'PUT');
    assert.deepEqual([replaced.status, replaced.body.message.includes('1.115904')], [409, true]);
    const logs = await db.auditLog.groupBy({ by: ['action'], where: { entityType: 'ProcedureWard' }, _count: true });
    assert.deepEqual(Object.fromEntries(logs.map(row => [row.action, row._count])), { PROCEDURE_WARD_DRAFTED: 4, PROCEDURE_WARD_PUBLISHED: 2, PROCEDURE_WARD_RESTORED: 3 });

    // Báo sai: không đăng nhập, chặn số giấy tờ, giới hạn lượt.
    const report = { code, field: 'FEE', reason: 'WRONG', note: 'Phường thu 8.000 đồng theo Nghị quyết 18/2026/NQ-HĐND' };
    const send = (body: object) => call('', '/public/procedures/reports', body);
    assert.equal((await send(report)).status, 201);
    for (const [wrong, status, message] of [
      [{ ...report, note: 'CCCD của tôi 012 345 678 901' }, 400, /không ghi số giấy tờ/], [{ ...report, note: 'Gọi tôi 0912.345.678' }, 400, /số điện thoại/],
      [{ ...report, note: 'a'.repeat(501) }, 400, /tối đa 500/], [{ ...report, field: 'X' }, 400, /chọn mục/], [{ ...report, reason: undefined }, 400, /chọn loại/], [{ ...report, phone: '1' }, 400, /./],
      [{ ...report, code: '9.999999' }, 404, /Không tìm thấy/],
    ] as const) {
      const result = await send(wrong);
      assert.equal(result.status, status, JSON.stringify(result.body));
      assert.match([result.body.message].flat().join(), message);
    }
    assert.equal(await db.procedureReport.count(), 1);
    const statuses = [];
    for (let i = 0; i < 8; i++) statuses.push((await send({ code, field: 'TIME', reason: 'UNCLEAR' })).status);
    assert.equal(statuses.at(-1), 429);

    assert.equal((await call('VIEWER', '/procedure-admin/reports')).status, 403);
    const inbox = (await call('STAFF', '/procedure-admin/reports?status=OPEN&field=FEE&q=khai sinh')).body;
    assert.deepEqual([inbox.total, inbox.items[0].note, inbox.items[0].procedureId, inbox.items[0].handler], [1, report.note, page.body.id, null]);
    const resolve = '/procedure-admin/reports/' + inbox.items[0].id + '/resolve';
    assert.equal((await call('STAFF', resolve, { expectedVersion: 1, note: ' ' })).status, 400);
    const handled = await Promise.all(['STAFF', 'CLERK'].map(role => call(role, resolve, { expectedVersion: 1, note: 'Đã sửa mức thu' })));
    assert.deepEqual(handled.map(item => item.status).sort(), [201, 409]);
    const done = handled.find(item => item.status === 201)!.body;
    assert.deepEqual([done.status, done.resolution, done.version, !!done.handledAt, !!done.handler], ['RESOLVED', 'Đã sửa mức thu', 2, true, true]);
    assert.equal(await db.auditLog.count({ where: { action: 'PROCEDURE_REPORT_RESOLVED' } }), 1);
  } finally {
    other.onModuleDestroy();
    rate.onModuleDestroy();
    await app.close();
  }
}));
