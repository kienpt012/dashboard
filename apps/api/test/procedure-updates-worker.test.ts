import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException } from '@nestjs/common';
import { SYSTEM_ACTOR } from '../src/access';
import { PrismaService } from '../src/prisma.service';
import { type Transport } from '../src/connectors/http';
import { SourceHttp } from '../src/procedure-updates/http';
import { closeInterrupted, period, ProcedureUpdateWorker } from '../src/procedure-updates/worker';
import { relationships } from '../src/procedure-updates/relations';

const local = 'https://congbao.chinhphu.vn/';
const client = (transport: Transport) => new SourceHttp(transport, async () => {});

test('kiểm máy chủ trước từng yêu cầu và sau chuyển hướng', async () => {
  let calls = 0;
  const http = client(async () => {
    calls++;
    return { status: 302, headers: { location: 'https://congbao.chinhphu.vn.example.org/file' }, body: Buffer.alloc(0) };
  });
  await assert.rejects(http.read(local, 'html'), /HOST_NOT_ALLOWED/);
  await assert.rejects(http.read('https://congbao.chinhphu.vn:8080/', 'html'), /HOST_NOT_ALLOWED/);
  assert.equal(calls, 1);
});

test('không dùng tệp quá lớn hay trang báo lỗi đội tên tệp Word', async () => {
  for (const body of [Buffer.alloc(10 * 1024 ** 2 + 1), Buffer.from('<html>')]) {
    const http = client(async () => ({ status: 200, headers: {}, body }));
    await assert.rejects(http.read(local, 'docx'), body.length > 1000 ? /TOO_LARGE/ : /BAD_FORMAT/);
  }
});

test('mở kỳ theo giờ Việt Nam và nhịp sáu giờ', () => {
  assert.equal(period('NATIONAL', new Date('2026-12-24T18:30Z')).toISOString(), '2026-12-24T18:30:00.000Z');
  assert.equal(period('NATIONAL', new Date('2026-12-24T18:29Z')).toISOString(), '2026-12-23T18:30:00.000Z');
  assert.equal(period('GAZETTE', new Date('2026-12-24T00:10Z')).toISOString(), '2026-12-23T23:00:00.000Z');
});

test('quan hệ từ tên và điều khoản, không kết luận bãi bỏ toàn văn khi chỉ bãi bỏ một phần', () => {
  const rows = relationships('10/2026/TT-B', 'Sửa đổi, bổ sung Thông tư số 09/2026/TT-B',
    'Thay thế Thông tư 8/2026/TT-B. Bãi bỏ Điều 2 Thông tư 7/2026/TT-B');
  assert.deepEqual(rows.map(r => [r.code, r.action]), [['9/2026/TT-B','AMEND'], ['8/2026/TT-B','REPLACE'], ['7/2026/TT-B','CHECK']]);
});

test('hai máy tranh nguồn, đóng lượt ngắt, không cho lượt cũ ghi muộn', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, async () => {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/ioc_dev_thutuc');
  const db = new PrismaService(), other = new PrismaService();
  const workers = [new ProcedureUpdateWorker(db), new ProcedureUpdateWorker(other)];
  const actor = { ...SYSTEM_ACTOR, id: 'test-worker' };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let applied = 0;
  for (const worker of workers) worker.readers.set('NATIONAL', async () => {
    await gate;
    return async () => { applied++; };
  });
  try {
    const results = await Promise.allSettled(workers.map(w => w.start('NATIONAL', actor)));
    assert.equal(results.filter(r => r.status === 'rejected' && r.reason instanceof ConflictException).length, 1);
    const row = await db.procedureSyncRun.findFirstOrThrow({ where: { source: 'NATIONAL', status: 'RUNNING' } });
    await db.procedureSyncRun.update({ where: { id: row.id }, data: { heartbeat: new Date(0) } });
    assert.equal(await closeInterrupted(other), 1);
    release();
    await Promise.all(workers.map(w => w.onModuleDestroy()));
    assert.equal((await db.procedureSyncRun.findUniqueOrThrow({ where: { id: row.id } })).errorCode, 'INTERRUPTED');
    assert.equal(applied, 0);
  } finally {
    release();
    await Promise.all([db.$disconnect(), other.$disconnect()]);
  }
});
