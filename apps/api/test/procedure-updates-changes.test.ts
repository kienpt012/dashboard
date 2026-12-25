import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaService } from '../src/prisma.service';
import { type ChangeField, impacts, loadWatch, openChanges, type Watch } from '../src/procedure-updates/changes';
import { type NoticeData, normalizeNotice, saveNotices } from '../src/procedure-updates/notices';
import { write } from '../src/procedure-updates/shared';
import { dueAfter } from '../src/procedure-updates/workdays';

const now = new Date('2026-12-24T03:00:00Z');
const watch: Watch = {
  procedures: [
    { code: '1.1', name: 'Thủ tục một', bases: [{ code: 'Nghị định số 09/2020/NĐ-CP', name: '' }, { code: '5/2024/QĐ-UBND', name: 'Quyết định của UBND Thành phố Hồ Chí Minh' }] },
    { code: '1.2', name: 'Thủ tục hai', bases: [{ code: '9/2020/NĐ-CP', name: '' }, { code: '99/2026/NĐ-CP', name: '' }] },
  ],
  forms: [{ id: 'mau', version: '2025-07-01', title: 'Mẫu', code: '68/2025/TT-BTC', known: 'Thông tư số 121/2026/TT-BTC sửa Phụ lục I', procedures: ['1.1'] }],
};
const notice = (row: Partial<NoticeData>): NoticeData => ({ sourceId: 'thay-doi-' + row.code, code: '99/2026/NĐ-CP', title: 'Sửa đổi, bổ sung Nghị định số 9/2020/NĐ-CP',
  issued: '20/12/2026', effective: '01/12/2026', url: 'https://congbao.chinhphu.vn/a', files: [], ...row });
const found = (rows: NoticeData[], source: 'GAZETTE' | 'CITY' = 'GAZETTE', at = now) => [...impacts(watch, rows.map(row => ({ ...normalizeNotice(row), source })) as never, at)]
  .flatMap(([code, fields]) => fields.map(item => [code, item.field, item.level]));

test('hạn tính theo ngày làm việc, bỏ cuối tuần, ngày lễ và nhận ngày làm bù', () => {
  const day = (from: string, count: number, env = {}) => dueAfter(new Date(from), count, env).toISOString();
  assert.equal(day('2026-12-24T03:00Z', 1), '2026-12-25T16:59:59.000Z');
  assert.equal(day('2026-12-24T03:00Z', 2), '2026-12-28T16:59:59.000Z');
  assert.equal(day('2026-12-31T03:00Z', 1), '2027-01-04T16:59:59.000Z');
  assert.equal(day('2026-11-23T03:00Z', 1), '2026-11-25T16:59:59.000Z', 'nghỉ Ngày Văn hóa Việt Nam 24/11');
  assert.equal(day('2026-12-24T18:00Z', 1), '2026-12-28T16:59:59.000Z', 'sau nửa đêm giờ Việt Nam đã là ngày 25');
  assert.equal(day('2026-12-24T03:00Z', 1, { PROCEDURE_HOLIDAYS: '2026-12-25', PROCEDURE_WORKDAYS: '2026-12-26' }), '2026-12-26T16:59:59.000Z');
});

test('xếp mức theo loại tác động và ngày hiệu lực', () => {
  assert.deepEqual(found([notice({})]), [['1.1', 'legalBases', 'URGENT']], 'thủ tục đã ghi văn bản mới làm căn cứ thì không mở lại');
  assert.deepEqual(found([notice({ code: '98/2026/NĐ-CP', title: 'Bãi bỏ một phần Nghị định số 9/2020/NĐ-CP' })]).map(row => row[2]), ['VERIFY', 'VERIFY']);
  const replace = notice({ code: '1/2026/TT-BTC', title: 'Thay thế Thông tư số 68/2025/TT-BTC' });
  assert.deepEqual(found([replace]), [['1.1', 'forms', 'LOCK']]);
  assert.deepEqual(found([{ ...replace, effective: '01/03/2027' }]), [['1.1', 'forms', 'URGENT']]);
  assert.deepEqual(found([{ ...replace, effective: undefined }]), [['1.1', 'forms', 'VERIFY']]);
  assert.deepEqual(found([{ ...replace, title: 'Sửa đổi, bổ sung một số điều của Thông tư số 68/2025/TT-BTC' }]), [['1.1', 'forms', 'VERIFY']]);
  assert.deepEqual(found([notice({ code: '121/2026/TT-BTC', title: 'Sửa đổi, bổ sung Thông tư số 68/2025/TT-BTC' })]), [], 'khai báo mẫu đã tính tới văn bản này');
  const cityRow = notice({ code: '7/2026/QĐ-UBND', title: 'Thay thế Quyết định số 05/2024/QĐ-UBND' });
  assert.deepEqual(found([cityRow], 'GAZETTE'), []);
  assert.deepEqual(found([cityRow], 'CITY'), [['1.1', 'legalBases', 'URGENT']]);
});

test('mẫu dùng chung chỉ sinh việc rà cho thủ tục của phường', () => {
  const shared: Watch = { procedures: watch.procedures, forms: [{ ...watch.forms[0], procedures: ['1.1', '9.9'] }, { ...watch.forms[0], id: 'mau-khac', procedures: ['9.8'] }] };
  const row = { ...normalizeNotice(notice({ code: '1/2026/TT-BTC', title: 'Thay thế Thông tư số 68/2025/TT-BTC' })), source: 'GAZETTE' } as never;
  assert.deepEqual([...impacts(shared, [row], now).keys()].sort(), ['1.1', '9.8']);
});

test('đọc được nhóm thủ tục của phường và mẫu đang dùng', async () => {
  const real = await loadWatch();
  assert(real.procedures.length > 300 && real.procedures.every(row => row.name));
  assert(real.forms.some(form => form.id === 'hkd-1' && form.procedures.includes('1.001612')));
});

test('chạy lại không sinh trùng, gộp vào việc đang mở, khoá mẫu khi đến ngày hiệu lực', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, async () => {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/ioc_dev_thutuc');
  const db = new PrismaService(), done = new Error('hủy');
  try {
    await assert.rejects(write(db, async tx => {
      await tx.legalNotice.deleteMany();
      await tx.procedureChange.deleteMany();
      const amend = notice({ code: '97/2026/NĐ-CP' });
      const replace = notice({ code: '1/2026/TT-BTC', title: 'Thay thế Thông tư số 68/2025/TT-BTC', effective: '01/01/2027' });
      await saveNotices(tx, 'GAZETTE', [amend]);
      await saveNotices(tx, 'GOVERNMENT', [amend]);
      assert.equal(await openChanges(tx, watch, now), 2);
      assert.equal(await openChanges(tx, watch, now), 0);
      await saveNotices(tx, 'GAZETTE', [replace]);
      assert.equal(await openChanges(tx, watch, now), 1);
      const [one, ...others] = await tx.procedureChange.findMany({ where: { code: '1.1' } });
      assert.deepEqual([others.length, one.level, one.version, (one.fields as unknown as ChangeField[]).length], [0, 'URGENT', 2, 2]);
      assert.equal(one.dueAt!.toISOString(), '2026-12-28T16:59:59.000Z');

      await tx.procedureChange.updateMany({ data: { status: 'DONE' } });
      assert.equal(await openChanges(tx, watch, now), 0, 'việc đã rà không mở lại');
      const effective = new Date('2027-01-04T03:00:00Z');
      assert.equal(await openChanges(tx, watch, effective), 1);
      const lock = await tx.procedureChange.findFirstOrThrow({ where: { status: 'OPEN' } });
      assert.deepEqual([lock.code, lock.level, lock.dueAt!.toISOString()], ['1.1', 'LOCK', '2027-01-05T16:59:59.000Z']);
      assert.equal(await openChanges(tx, watch, effective), 0);
      throw done;
    }), error => { if (error !== done) throw error; return true; });
  } finally { await db.$disconnect(); }
});
