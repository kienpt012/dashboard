import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { PrismaClient, Role } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import passport from 'passport';
import type { Actor } from '../src/access';
import { RolesGuard } from '../src/common';
import { PrismaService } from '../src/prisma.service';
import { ProcedureFormsController } from '../src/procedure-forms';
import { compareDetails, procedureFormRegistryProvider, procedureFormStateProvider, ProcedureChangesQueryDto, ProcedureReviewController, RejectProcedureChangeDto,
  SetProcedureFormStateDto } from '../src/procedure-review';
import { loadWatch, openChanges } from '../src/procedure-updates/changes';
import { saveNotices } from '../src/procedure-updates/notices';
import { write } from '../src/procedure-updates/shared';
import { RateLimitService } from '../src/rate-limit';

test('trạng thái mẫu: không có dòng là đang dùng, giá trị lạ thì không cho điền', async () => {
  const read = (row: unknown) => procedureFormStateProvider.useFactory({ procedureFormState: { findUnique: async () => row } } as never)('mau', '2026-01-01', '1.1');
  assert.equal(await read(null), undefined);
  for (const [status, state] of [['ACTIVE', 'active'], ['LOCKED', 'locked'], ['PENDING', 'review'], ['KHÁC', 'review']]) {
    assert.deepEqual(await read({ status, reason: 'Lý do' }), { state, reason: 'Lý do' });
  }
});

test('so bản công bố theo từng mục, bỏ ngày lấy và thứ tự khoá', () => {
  const base = { fetchedAt: '1', decision: 'QĐ 1', legalBases: [{ code: 'a', name: 'b' }], steps: ['x'] };
  assert.deepEqual(compareDetails(base, { fetchedAt: '2', decision: 'QĐ 2', legalBases: [{ name: 'b', code: 'a' }], steps: ['x'] }), [{ field: 'decision', before: 'QĐ 1', after: 'QĐ 2' }]);
});

test('kiểm dữ liệu gửi lên', async () => {
  const errors = async (type: new () => object, value: object) => (await validate(plainToInstance(type, value))).map(error => error.property);
  assert.deepEqual(await errors(RejectProcedureChangeDto, { expectedVersion: 1, reason: '   ngắn      ' }), ['reason']);
  assert.deepEqual(await errors(RejectProcedureChangeDto, { reason: 'Văn bản không áp dụng' }), ['expectedVersion']);
  assert.deepEqual(await errors(SetProcedureFormStateDto, { expectedVersion: 0, formVersion: '2026-01-01', status: 'PENDING', reason: 'a'.repeat(201) }), ['status', 'reason']);
  assert.deepEqual(await errors(ProcedureChangesQueryDto, { level: 'LOCK', status: 'OPEN', page: '2' }), []);
  assert.deepEqual(await errors(ProcedureChangesQueryDto, { level: 'X', status: 'DONE', pageSize: '1000' }), ['level', 'status', 'pageSize']);
});

const api = join(__dirname, '..');
/** Cơ sở dữ liệu tạm: hai yêu cầu tranh nhau phải ghi thật. */
async function temporary(work: (db: PrismaService) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL!);
  assert.match(url.pathname, /^\/ioc_(dev|qa)_/);
  const name = 'ioc_qa_ra_soat_' + process.pid;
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

test('quyền, hai người cùng duyệt, khoá mẫu có hiệu lực ngay', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, () => temporary(async db => {
  const department = { id: 'phong', code: 'VP', name: 'Văn phòng', isActive: true };
  const actors = Object.fromEntries(Object.values(Role).map(role => [role, { id: role, username: role.toLowerCase(), fullName: 'Người ' + role, role, isActive: true,
    departmentId: department.id, department }])) as Record<string, Actor>;
  await db.department.create({ data: department });
  await db.user.createMany({ data: Object.values(actors).map(({ department: _, ...user }) => ({ ...user, passwordHash: 'x' })) as never });
  passport.use('jwt', { authenticate(this: any, req: any) {
    const actor = actors[req.headers['x-role']];
    if (actor) this.success(actor); else this.fail();
  } } as never);

  // Trình chạy kiểm thử không sinh kiểu tham số của hàm dựng.
  Reflect.defineMetadata('design:paramtypes', [Reflector], RolesGuard);
  class TestModule {}
  Module({ controllers: [ProcedureReviewController, ProcedureFormsController],
    providers: [RateLimitService, { provide: PrismaService, useValue: db }, procedureFormStateProvider, procedureFormRegistryProvider] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  const root = await app.getUrl();
  async function call(role: string, path: string, body?: object) {
    const res = await fetch(root + '/procedure-admin/' + path, { method: body ? 'POST' : 'GET', headers: { 'x-role': role, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  }
  const publicForm = (path = '') => fetch(root + '/public/procedures/forms/hkd-1' + path);
  try {
    const watch = await loadWatch();
    const form = watch.forms.find(item => item.id === 'hkd-1')!;
    const users = form.procedures.length;
    assert.equal((await publicForm()).status, 200);
    const etag = (await publicForm()).headers.get('etag')!;

    const notice = (code: string, effective: string) => ({ sourceId: code, code, title: 'Thay thế Thông tư số ' + form.code, issued: '01/12/2026', effective,
      url: 'https://congbao.chinhphu.vn/a', files: [] });
    const now = new Date('2026-12-24T03:00:00Z');
    const arrive = (code: string, effective: string) => write(db, async tx => { await saveNotices(tx, 'GAZETTE', [notice(code, effective)]); return openChanges(tx, watch, now); });
    await arrive('901/2026/TT-BTC', '15/12/2026');

    // Văn bản vào là mẫu ngừng ngay, kể cả khi trình duyệt còn giữ bản cũ.
    const stopped = await fetch(root + '/public/procedures/forms/hkd-1', { headers: { 'if-none-match': etag } });
    assert.deepEqual([stopped.status, (await stopped.json()).message], [423, 'Mẫu đang chờ rà soát theo văn bản 901/2026/TT-BTC.']);
    assert.equal((await publicForm('/template')).status, 423);
    const listed = await (await fetch(root + '/public/procedures/forms/for/' + form.procedures[0])).json() as any[];
    assert.match(listed.find(item => item.id === 'hkd-1').reason, /chờ rà soát/);

    // Quyền.
    for (const [role, status] of [['', 401], ['VIEWER', 403], ['STAFF', 200], ['CLERK', 200], ['MANAGER', 200]] as const) {
      for (const path of ['changes', 'forms', 'runs', 'gaps']) assert.equal((await call(role, path)).status, status, role + ' ' + path);
    }
    const list = (await call('STAFF', 'changes?status=OPEN&level=LOCK')).body;
    assert(list.total >= users && list.open.LOCK === list.total);
    assert.equal((await call('STAFF', 'changes?level=NORMAL')).body.total, 0);
    const target = list.items.find((item: any) => form.procedures.includes(item.code));
    const plain = target.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
    for (const q of [target.code, plain]) {
      const found = (await call('STAFF', 'changes?q=' + encodeURIComponent(q))).body.items;
      assert(found.some((item: any) => item.id === target.id), q);
    }
    assert.equal((await call('STAFF', 'changes?q=khongcogi')).body.total, 0);
    for (const role of ['STAFF', 'CLERK', 'VIEWER', 'ADMIN']) {
      assert.equal((await call(role, 'changes/' + target.id + '/approve', { expectedVersion: 1 })).status, 403);
      assert.equal((await call(role, 'changes/' + target.id + '/reject', { expectedVersion: 1, reason: 'Văn bản không chạm mẫu này' })).status, 403);
      assert.equal((await call(role, 'forms/hkd-1/state', { formVersion: form.version, status: 'ACTIVE', reason: 'Đã rà xong', expectedVersion: 1 })).status, 403);
    }

    // Khác biệt.
    const detail = (await call('STAFF', 'changes/' + target.id)).body;
    const difference = detail.differences.find((item: any) => item.form?.id === 'hkd-1');
    assert.deepEqual([difference.field, difference.before.code, difference.after.code, difference.form.status], ['forms', form.code, '901/2026/TT-BTC', 'PENDING']);
    assert.deepEqual(detail.versionDifferences, []);
    assert.equal((await call('STAFF', 'changes/khong-co')).status, 404);

    // Chưa kết luận hết thì chưa mở được mẫu.
    const open = { formVersion: form.version, status: 'ACTIVE', reason: 'Đã đối chiếu, mẫu còn dùng được', expectedVersion: 1 };
    const early = await call('MANAGER', 'forms/hkd-1/state', open);
    assert.equal(early.status, 409);
    assert.match(early.body.message, /chưa có kết luận/);

    // Hai người cùng kết luận một thay đổi.
    const race = await Promise.all([
      call('MANAGER', 'changes/' + target.id + '/approve', { expectedVersion: 1, conclusion: 'Đúng' }),
      call('LEADER', 'changes/' + target.id + '/reject', { expectedVersion: 1, reason: 'Văn bản không chạm mẫu này' }),
    ]);
    assert.deepEqual(race.map(item => item.status).sort(), [201, 409]);
    const won = race.find(item => item.status === 201)!.body;
    assert.deepEqual([won.version, won.assignee.id], [2, won.status === 'APPROVED' ? 'MANAGER' : 'LEADER']);
    assert.match(race.find(item => item.status === 409)!.body.message, /Vui lòng tải lại/);
    assert.equal(await db.auditLog.count({ where: { entityType: 'ProcedureChange', entityId: target.id } }), 1);

    const rest = (await db.procedureChange.findMany({ where: { status: 'OPEN' } })).filter(row => JSON.stringify(row.fields).includes('hkd-1@'));
    for (const row of rest) {
      const result = await call('LEADER', 'changes/' + row.id + '/reject', { expectedVersion: row.version, reason: 'Văn bản không chạm mẫu này' });
      assert.deepEqual([result.status, result.body.status], [201, 'REJECTED']);
    }

    // Hai người cùng đổi trạng thái mẫu, rồi mở và khoá có hiệu lực ngay.
    const both = await Promise.all([call('MANAGER', 'forms/hkd-1/state', open), call('LEADER', 'forms/hkd-1/state', open)]);
    assert.deepEqual(both.map(item => item.status).sort(), [201, 409]);
    assert.equal((await publicForm()).status, 200);
    assert.equal(await arrive('901/2026/TT-BTC', '15/12/2026'), 0);
    assert.equal((await publicForm()).status, 200, 'văn bản đã rà không làm ngừng mẫu lần nữa');
    assert.equal((await call('MANAGER', 'forms/hkd-1/state', { ...open, status: 'LOCKED', reason: 'Gọi 0912345678', expectedVersion: 2 })).status, 400);
    const locked = await call('MANAGER', 'forms/hkd-1/state', { ...open, status: 'LOCKED', reason: 'Mẫu có lỗi in', expectedVersion: 2 });
    assert.deepEqual([locked.status, locked.body.status, locked.body.stateVersion], [201, 'LOCKED', 3]);
    const closed = await publicForm();
    assert.deepEqual([closed.status, (await closed.json()).message], [423, 'Mẫu có lỗi in']);
    assert.equal((await call('MANAGER', 'forms/hkd-1/state', { ...open, formVersion: '2020-01-01', expectedVersion: 3 })).status, 409);
    assert.equal((await call('MANAGER', 'forms/khong-co/state', open)).status, 404);

    // Mẫu chưa có dòng trạng thái: hai người cùng khoá thì một người thắng.
    const lock = { formVersion: watch.forms.find(item => item.id === 'hn-1')!.version, status: 'LOCKED', reason: 'Đang đối chiếu', expectedVersion: 0 };
    assert.equal((await call('ADMIN', 'forms/hn-1/state', lock)).status, 403);
    const first = await Promise.all([call('MANAGER', 'forms/hn-1/state', lock), call('LEADER', 'forms/hn-1/state', lock)]);
    assert.deepEqual(first.map(item => item.status).sort(), [201, 409]);

    // Văn bản mới khác, có hiệu lực từ ngày sắp tới, vẫn làm ngừng mẫu đang mở.
    assert.equal((await call('LEADER', 'forms/hkd-1/state', { ...open, expectedVersion: 3 })).status, 201);
    await arrive('902/2026/TT-BTC', '01/03/2027');
    assert.match((await (await publicForm()).json() as any).message, /902\/2026/);
    assert.equal(await db.auditLog.count({ where: { action: 'PROCEDURE_FORM_HELD', entityId: 'hkd-1@' + form.version } }), 2);

    // Rà xong và mở lại, tới ngày hiệu lực thì mẫu ngừng lần nữa.
    for (const row of await db.procedureChange.findMany({ where: { status: 'OPEN' } })) {
      if (JSON.stringify(row.fields).includes('hkd-1@')) assert.equal((await call('MANAGER', 'changes/' + row.id + '/approve', { expectedVersion: row.version })).status, 201);
    }
    assert.equal((await call('MANAGER', 'forms/hkd-1/state', { ...open, expectedVersion: 5 })).status, 201);
    await write(db, tx => openChanges(tx, watch, new Date('2027-02-28T03:00:00Z')));
    assert.equal((await publicForm()).status, 200);
    await write(db, tx => openChanges(tx, watch, new Date('2027-03-01T03:00:00Z')));
    assert.equal((await publicForm()).status, 423);

    // Bản công bố đổi: so với bản gốc đi kèm khi chưa có bản lưu.
    await db.procedureVersion.create({ data: { code: target.code, hash: 'moi', active: true, fetchedAt: now, detail: { decision: 'Quyết định thử', legalBases: [] } } });
    const national = await db.procedureChange.create({ data: { code: target.code, name: target.name, level: 'URGENT', fields: ['decision'], fromHash: 'goc', toHash: 'moi' } });
    const compared = (await call('STAFF', 'changes/' + national.id)).body;
    const decision = compared.versionDifferences.find((item: any) => item.field === 'decision');
    assert(decision.before && decision.after === 'Quyết định thử');

    await db.procedureSyncRun.create({ data: { source: 'CITY', trigger: 'SCHEDULED', status: 'FAILED', errorCode: 'TIMEOUT', cursor: { page: 1 } } });
    const runs = (await call('STAFF', 'runs?source=CITY')).body;
    assert.deepEqual([runs.total, runs.items[0].errorCode, 'cursor' in runs.items[0]], [1, 'TIMEOUT', false]);
    await db.legalGap.createMany({ data: [1, 2, 3].map(number => ({ kind: 'NĐ-CP', year: 2026, number, status: number === 3 ? 'FILLED' : 'MISSING' })) });
    const gaps = (await call('STAFF', 'gaps')).body;
    assert.deepEqual([gaps.total, gaps.summary], [2, [{ year: 2026, kind: 'NĐ-CP', missing: 2 }]]);
  } finally { await app.close(); }
}));
