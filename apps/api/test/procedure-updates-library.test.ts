import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request } from 'express';
import { PrismaService } from '../src/prisma.service';
import { ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';
import { type NoticeData, saveNotices } from '../src/procedure-updates/notices';

const req = { ip: '127.0.0.1', headers: {}, socket: {} } as unknown as Request;
const text = 'Người dân nộp hồ sơ tại Trung tâm Phục vụ hành chính công phường. Quy định kiểm thử lồng đèn giấy. '.repeat(5);
const notice = (row: Partial<NoticeData>): NoticeData => ({ sourceId: 'tv-1', code: '9901/2026/NĐ-CP', title: 'Quy định về lồng đèn giấy xếp', kind: 'Nghị định', issuer: 'CHÍNH PHỦ',
  issued: '20/12/2026', effective: '01/02/2027', url: 'https://congbao.chinhphu.vn/van-ban/a-1.htm', files: ['https://g7.cdnchinhphu.vn/api/download/stream?Url=a&file_name=a.docx'], text, ...row });

test('văn bản mới tìm và đọc được khi bộ đếm tăng, không khởi động lại', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, async t => {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/ioc_dev_thutuc');
  const db = new PrismaService(), rate = new RateLimitService();
  const done = new Error('hủy');
  t.after(async () => { rate.onModuleDestroy(); await db.$disconnect(); });
  await assert.rejects(db.$transaction(async tx => {
    // Chỉ nhìn các dòng của kiểm thử, bộ đếm riêng, để không chạm dữ liệu và lượt cập nhật khác.
    const own = { sourceId: { startsWith: 'tv-' } };
    let version = 0;
    const view = {
      procedureRevision: { findUnique: async () => ({ version }) },
      legalNotice: {
        aggregate: (args: object) => tx.legalNotice.aggregate({ ...args, where: own } as never),
        findMany: ({ where, ...args }: { where: object }) => tx.legalNotice.findMany({ ...args, where: { AND: [where, own] } } as never),
      },
    };
    const controller = new ProceduresController(rate, undefined, view as unknown as PrismaService);
    type Row = { id: string; code: string; issuer: string; status: string };
    const query = async (q: string, area = '') => (await controller.laws(req, { q, area }) as { items: Row[] }).items;
    const read = (id: string) => controller.law(req, id) as unknown as Promise<Row & { text: string; source: string; snapshot: string; files: { url: string }[]; effective: string }>;
    try {
      const before = (await controller.stats()).laws!;
      assert.deepEqual(await query('9901/2026/NĐ-CP'), []);
      await saveNotices(tx, 'GAZETTE', [notice({}), notice({ sourceId: 'tv-2', code: '22/2026/TT-BTP', title: 'Hướng dẫn về nghiệp vụ kiểm soát thủ tục hành chính', kind: 'Thông tư', issued: '20/12/2026' })]);
      await saveNotices(tx, 'GOVERNMENT', [notice({ sourceId: 'tv-9', text: undefined, url: 'https://vanban.chinhphu.vn/?pageid=27160&docid=99999991&classid=1', files: ['https://datafiles.chinhphu.vn/a.pdf'] })]);
      await saveNotices(tx, 'CITY', [notice({ sourceId: 'tv-3', code: '9902/QĐ-UBND', kind: 'Quyết định', status: 'Đang hiệu lực', issuer: 'Ủy ban nhân dân Thành phố Hồ Chí Minh', title: 'Công bố thủ tục thử nghiệm', text: undefined, url: 'https://congbao.hochiminhcity.gov.vn/a', files: [] })]);
      await saveNotices(tx, 'GOVERNMENT', [notice({ sourceId: 'tv-8', code: '9902/QĐ-UBND', kind: 'Quyết định', issuer: 'UBND Tỉnh An Giang', title: 'Quyết định của tỉnh khác', files: [] })]);
      await controller.refreshLaws();
      assert.deepEqual(await query('9901/2026/NĐ-CP'), [], 'chưa tăng bộ đếm thì giữ khối đang dùng');
      version++;
      await controller.refreshLaws();

      const [row, ...others] = await query('9901/2026/NĐ-CP');
      assert.deepEqual([row.id, row.issuer, row.status, others.length], ['cb-tv-1', 'Chính phủ', 'Chưa xác định', 0], 'hai nguồn gộp một mục');
      assert.equal((await query('lồng đèn giấy xếp'))[0].id, 'cb-tv-1');
      assert((await query('kiểm thử lồng đèn giấy', 'body')).some(item => item.id === 'cb-tv-1'));
      const page = await read('cp-tv-9');
      assert.equal(page.id, 'cb-tv-1', 'mã của bản được gộp vẫn mở được');
      assert(page.text.includes('lồng đèn giấy'));
      assert.deepEqual([page.source, page.effective, page.files.length], ['https://congbao.chinhphu.vn/van-ban/a-1.htm', '01/02/2027', 2]);
      assert.equal(page.snapshot.slice(0, 10), new Date().toISOString().slice(0, 10));
      assert.equal((await query('9902/QĐ-UBND')).find(item => item.id === 'tp-tv-3')?.status, 'Còn hiệu lực');
      const other = await read('cp-tv-8') as unknown as { id: string; scope: string };
      assert.deepEqual([other.id, other.scope], ['cp-tv-8', 'Địa phương'], 'cùng số nhưng khác tỉnh thì để riêng');
      assert.equal((await read('cb-tv-2')).id, 'cp-220739', 'trùng kho gốc thì giữ mã gốc');
      const after = (await controller.stats()).laws!;
      assert.equal(after.total, before.total + 3);
      assert(after.readable > before.readable);

      await tx.legalNotice.deleteMany({ where: own });
      version++;
      await controller.refreshLaws();
      assert.deepEqual(await query('9901/2026/NĐ-CP'), []);
      assert.equal((await controller.stats()).laws!.total, before.total);
    } finally { controller.onModuleDestroy(); }
    throw done;
  }, { timeout: 120_000 }), error => { if (error !== done) throw error; return true; });
});
