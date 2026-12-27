import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, fork } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { ChangeField } from '../src/procedure-updates/changes';
import { closeInterrupted } from '../src/procedure-updates/worker';
import type { PrismaService } from '../src/prisma.service';

const api = join(__dirname, '..');
/** Cơ sở dữ liệu tạm, vì các tiến trình ghi thật chứ không hủy giao dịch được. */
async function temporary(work: (db: PrismaService, url: string) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.pathname, '/ioc_dev_thutuc');
  const name = 'ioc_qa_cap_nhat_' + process.pid;
  const root = new PrismaClient();
  try {
    await root.$executeRawUnsafe(`CREATE DATABASE ${name}`);
    url.pathname = '/' + name;
    const db = new PrismaClient({ datasourceUrl: url.href });
    try {
      execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: api, env: { ...process.env, DATABASE_URL: url.href, DIRECT_URL: url.href }, stdio: 'pipe' });
      await work(db as PrismaService, url.href);
    } finally { await db.$disconnect(); }
  } finally {
    await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await root.$disconnect();
  }
}

test('hai tiến trình cùng chạy, bị cắt giữa chừng, chạy lại không sinh trùng', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, () => temporary(async (db, url) => {
  const children: ChildProcess[] = [];
  const message = async (child: ChildProcess) => (await once(child, 'message'))[0] as string;
  async function launch(source: string, mode = '') {
    const child = fork(join(__dirname, 'fixtures/legal-sources/process.ts'), [source, mode], { cwd: api, execArgv: ['--import', 'tsx'],
      env: { ...process.env, NODE_TEST_CONTEXT: undefined, DATABASE_URL: url, DIRECT_URL: url }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    children.push(child);
    assert.equal(await message(child), 'sẵn sàng');
    return child;
  }
  const go = (child: ChildProcess) => { const reply = message(child); child.send('chạy'); return reply; };
  const state = async () => ({
    notices: await db.legalNotice.findMany({ orderBy: { id: 'asc' } }),
    gaps: await db.legalGap.count(),
    changes: await db.procedureChange.findMany({ orderBy: { id: 'asc' } }),
    revision: (await db.procedureRevision.findUnique({ where: { id: 'default' } }))?.version ?? 0,
  });
  try {
    for (const mode of ['đọc', 'ghi']) {
      const child = await launch('GAZETTE', mode);
      const before = await state();
      assert.equal(await go(child), 'dừng');
      const exit = once(child, 'exit');
      child.kill('SIGKILL');
      await exit;
      assert.deepEqual(await state(), before, 'cắt lúc ' + mode + ' thì không ghi gì');
      assert.equal(await db.procedureSyncRun.count({ where: { status: 'RUNNING' } }), 1);
      assert.equal(await closeInterrupted(db, new Date(Date.now() + 10 * 60_000)), 1);
    }

    const same = await Promise.all([launch('GAZETTE'), launch('GAZETTE')]);
    assert.deepEqual((await Promise.all(same.map(go))).sort(), ['Nguồn này đang được cập nhật.', 'xong']);
    const first = await state();
    assert.equal(first.notices.length, 2);
    assert(first.changes.length > 40);
    assert.equal(new Set(first.changes.map(row => row.code)).size, first.changes.length, 'mỗi thủ tục một việc');
    assert(first.changes.every(row => (row.fields as unknown as ChangeField[]).length === 2));

    // Lượt lại của nguồn cũ và một nguồn khác đăng cùng văn bản, ghi cùng lúc.
    const mixed = await Promise.all([launch('GAZETTE'), launch('GOVERNMENT')]);
    assert.deepEqual(await Promise.all(mixed.map(go)), ['xong', 'xong']);
    const second = await state();
    assert.equal(second.notices.length, 4);
    assert.deepEqual([second.changes, second.gaps], [first.changes, first.gaps], 'văn bản đã tính không mở thêm việc');
    const runs = await db.procedureSyncRun.groupBy({ by: ['status'], _count: true });
    assert.deepEqual(Object.fromEntries(runs.map(row => [row.status, row._count])), { FAILED: 2, SUCCEEDED: 3 });
  } finally { for (const child of children) if (child.exitCode === null) child.kill('SIGKILL'); }
}));
