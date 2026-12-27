import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaService } from '../src/prisma.service';
import { normalizeNotice, saveNotices } from '../src/procedure-updates/notices';
import { write } from '../src/procedure-updates/shared';

const fixture = {
  sourceId: 'kiem-thu', code: '1/2026/TT-KT', title: 'Bản ghi kiểm thử',
  issued: '01/01/2026', url: 'https://congbao.chinhphu.vn/kiem-thu',
  files: ['https://datafiles.chinhphu.vn/2.pdf', 'https://datafiles.chinhphu.vn/1.pdf'],
};

test('chuẩn hoá tệp và chữ, không suy diễn hiệu lực khi thiếu dữ liệu', () => {
  const row = normalizeNotice(fixture);
  assert.equal(row.status, 'Chưa xác định');
  assert.equal(normalizeNotice({ ...fixture, title: ' Bản   ghi kiểm thử '.normalize('NFD'), files: [...fixture.files].reverse() }).hash, row.hash);
  assert.throws(() => normalizeNotice({ ...fixture, title: '' }), /BAD_FORMAT/);
  assert.throws(() => normalizeNotice({ ...fixture, files: ['https://example.org/file'] }), /BAD_FORMAT/);
});

test('ghi văn bản khác băm một lần, hủy cả lô khi sai cấu trúc', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, async () => {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/ioc_dev_thutuc');
  const db = new PrismaService();
  try {
    await assert.rejects(write(db, async tx => {
      const save = (row: typeof fixture) => saveNotices(tx, 'GAZETTE', [row]);
      assert.equal((await save(fixture)).length, 1);
      assert.equal((await save(fixture)).length, 0);
      assert.equal((await save({ ...fixture, title: 'Bản sau' })).length, 1);
      await save({ ...fixture, code: '' });
    }), /BAD_FORMAT/);
    assert.equal(await db.legalNotice.count({ where: { sourceId: fixture.sourceId } }), 0);
  } finally { await db.$disconnect(); }
});
