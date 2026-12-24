import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ProcedureSyncRun } from '@prisma/client';
import { PrismaService } from '../src/prisma.service';
import type { Transport } from '../src/connectors/http';
import { ConnectorError } from '../src/connectors/errors';
import { SourceHttp } from '../src/procedure-updates/http';
import { normalizeNotice } from '../src/procedure-updates/notices';
import { decode, identity } from '../src/procedure-updates/parse';
import { noticeReader } from '../src/procedure-updates/reader';
import { provisions, relationships } from '../src/procedure-updates/relations';
import { type Tx, write } from '../src/procedure-updates/shared';
import { city, gazette, government, relevant, type NoticeSource } from '../src/procedure-updates/sources';
import { extract, noticeText, readable } from '../src/procedure-updates/text';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures/legal-sources', name));
const ok = (body: Buffer | string) => ({ status: 200, headers: {}, body: Buffer.from(body) });
const cb = 'https://congbao.chinhphu.vn', tp = 'https://congbao.hochiminhcity.gov.vn', vb = 'https://vanban.chinhphu.vn';
const decree = cb + '/van-ban/nghi-dinh-so-438-2026-nd-cp-472111.htm';
const base: Record<string, Buffer> = {
  [cb + '/cac-van-ban-moi-ban-hanh.rss']: fixture('gazette-new.rss'),
  [cb + '/cac-so-cong-bao-moi-dang.rss']: fixture('gazette-issues.rss'),
  [cb + '/cong-bao/cong-bao-so-657-ngay-24-12-2026-47692.htm']: fixture('gazette-issue.html'),
  [cb + '/van-ban-dang-cong-bao.htm']: fixture('gazette-list.html'),
  [decree]: fixture('gazette-detail.html'),
  [tp + '/cong-bao/rss/index']: fixture('city-issues.rss'),
  [tp + '/cong-bao/so/425/15-12-2026']: fixture('city-issue.html'),
  [tp + '/muc-luc/van-ban/nam/2026/co-quan/262/uy-ban-nhan-dan-thanh-pho']: fixture('city-list.html'),
  [vb + '/he-thong-van-ban?classid=1&mode=1']: fixture('portal-list.html'),
  [vb + '/?pageid=27160&docid=220833&classid=1']: fixture('portal-detail.html'),
};
function client(pages: Record<string, Buffer | string>, log: string[] = [], fallback?: Transport) {
  return new SourceHttp(async request => {
    log.push(request.url.href);
    const body = pages[request.url.href];
    if (body !== undefined) return ok(body);
    return fallback ? fallback(request) : { status: 404, headers: {}, body: Buffer.alloc(0) };
  }, async () => {});
}

test('Công báo Chính phủ: tin mới, số Công báo, danh sách và trang chi tiết', async () => {
  const http = client(base);
  const { items, seen } = await gazette.latest(http);
  assert.equal(seen, 47692);
  assert.deepEqual(items.map(item => item.code), ['123-2026-vbhn-nd-nhnn', '140-2026-vbhn-tt-bxd', '30/2026/L-CTN', '26/2026/QH16']);
  assert.equal(items[0].issued, '18/12/2026');
  assert.deepEqual((await gazette.latest(http, 47692)).items.length, 2, 'số Công báo đã đọc thì không đọc lại');
  const list = await gazette.list(http, '1', 2026);
  assert.equal(list.next, '2');
  assert.deepEqual(list.items.map(item => [item.id, item.code, item.issued]), [['472157', '439/2026/NĐ-CP', '11/12/2026'], ['472111', '438/2026/NĐ-CP', '08/12/2026']]);
  assert.match(list.items[1].mark!, /01\/02\/2027\|652$/);
  assert.equal((await gazette.list(http, '1', 2027)).next, null, 'dừng khi đã qua đầu năm cần quét');
  const row = await gazette.detail(http, list.items[1]);
  assert.deepEqual([row!.code, row!.title, row!.kind, row!.issuer, row!.issued, row!.effective],
    ['438/2026/NĐ-CP', 'Quy định Cơ sở dữ liệu về di cư', 'Nghị định', 'CHÍNH PHỦ', '08/12/2026', '01/02/2027']);
  assert.deepEqual(row!.files.map(url => url.split('.').at(-1)), ['docx', 'pdf']);
  assert.equal(normalizeNotice(row!).status, 'Chưa xác định');
});

test('Công báo Thành phố: tình trạng, tệp và văn bản bị bãi bỏ', async () => {
  const [item] = (await city.list(client(base), '2026:0:1', 2026)).items;
  assert.equal(item.code, '112/2026/QĐ-UBND');
  assert.match(item.mark!, /\|18\/12\/2026\|blue$/);
  const row = await city.detail(client({ [item.url]: fixture('city-detail.html') }), item);
  assert.deepEqual([row!.status, row!.effective, row!.issuer], ['Đang hiệu lực', '18/12/2026', 'Ủy ban nhân dân Thành phố Hồ Chí Minh']);
  assert.deepEqual(row!.relations, ['Bãi bỏ 13/2013/QĐ-UBND', 'Bãi bỏ 40/2014/QĐ-UBND']);
  assert(row!.files[0].startsWith(tp) && row!.files[0].endsWith('/tai-ve/50478#112-2026-qd-ubnd.pdf'));
  const broken = new SourceHttp(async () => ({ status: 500, headers: { 'retry-after': '0' }, body: Buffer.alloc(0) }), async () => {});
  const partial = await city.detail(broken, item);
  assert.deepEqual([partial!.kind, partial!.effective, partial!.status], ['Quyết định', '18/12/2026', undefined], 'trang thuộc tính lỗi thì dùng danh sách');
  assert(partial!.title.startsWith('Bãi bỏ Quyết định số 13/2013/QĐ-UBND'));
  assert.equal(await city.detail(broken, { ...item, issuer: undefined }), null);
  const ward = fixture('city-detail.html').toString().replace(/Ủy ban nh&#226;n d&#226;n Th&#224;nh phố Hồ Ch&#237; Minh<\/td>/, 'Hội đồng nhân dân phường An Đông</td>');
  assert.equal(await city.detail(client({ [item.url]: ward }), item), null, 'bỏ văn bản cấp phường khác');
});

test('Cổng văn bản: danh sách, trang sau gửi bằng biểu mẫu, chi tiết có ngày hiệu lực', async () => {
  const bodies: (string | undefined)[] = [];
  const http = new SourceHttp(async request => {
    bodies.push(request.body);
    return ok(base[request.url.href]);
  }, async () => {});
  const list = await government.list(http, '1', 2026);
  assert.deepEqual(list.items.map(item => item.code), ['452/2026/NĐ-CP', '183/2026/TT-BTC']);
  await government.list(http, '2', 2026);
  assert.equal(new URLSearchParams(bodies[1]).get('__EVENTARGUMENT'), 'Page$2');
  assert.equal(new URLSearchParams(bodies[1]).get('__VIEWSTATE'), 'abc');
  const row = await government.detail(http, list.items[0]);
  assert.deepEqual([row!.effective, row!.issuer, row!.files.length], ['15/02/2027', 'Chính phủ', 1]);
});

test('trang sai cấu trúc báo lỗi, không trả danh sách rỗng', async () => {
  const http = new SourceHttp(async () => ok('<html><body>Trang bảo trì</body></html>'), async () => {});
  for (const source of [gazette, city, government]) {
    await assert.rejects(source.list(http, source.first(2026), 2026), /BAD_FORMAT/);
    await assert.rejects(source.latest(http), /BAD_FORMAT/);
    await assert.rejects(source.detail(http, { id: '1', code: '1/2026/NĐ-CP', title: 'a', issued: '01/01/2026', url: decree }), /BAD_FORMAT/);
  }
});

test('so số hiệu giữa các nguồn và chọn văn bản cần theo dõi', () => {
  assert.equal(identity('Số 09/2026/NĐ-CР', '01/01/2026'), identity('9-2026-nd-cp', '02/01/2026'));
  assert.notEqual(identity('12/QĐ-UBND', '01/01/2026'), identity('12/QĐ-UBND', '01/01/2025'));
  assert.equal(decode('&#x110;i&#7873;u&nbsp;1 &amp;amp; &la;'), 'Điều 1 &amp; &la;');
  const item = { id: '1', issued: '01/01/2026', url: decree };
  assert(relevant({ ...item, code: '26/2026/QH16', title: 'Luật' }));
  assert(relevant({ ...item, code: '12/QĐ-UBND', title: 'Công bố danh mục thủ tục hành chính' }));
  assert(!relevant({ ...item, code: '12/QĐ-UBND', title: 'Thu hồi đất' }));
});

test('điều khoản thi hành: danh sách hết hiệu lực, bỏ phần kể lại lịch sử sửa đổi', () => {
  const lines = provisions(['Căn cứ Nghị định số 1/2025/NĐ-CP được sửa đổi, bổ sung bởi Nghị định số 2/2025/NĐ-CP;', 'Điều 1. Sửa đổi, bổ sung một số điều của Thông tư số 3/2024/TT-BTP',
    'Bãi bỏ khoản 1 Điều 2 Thông tư số 99/2020/TT-BTP', 'Điều 9. Hiệu lực thi hành', '1. Thông tư này có hiệu lực từ ngày 01 tháng 01 năm 2027.',
    '2. Các văn bản sau đây hết hiệu lực kể từ ngày Thông tư này có hiệu lực:', 'a) Thông tư số 4/2020/TT-BTP ngày 01 tháng 01 năm 2020 của Bộ trưởng;',
    'b) Điều 3 Thông tư số 5/2021/TT-BTP;', '3. Thông tư số 6/2022/TT-BTP sửa đổi, bổ sung một số điều của Thông tư số 7/2019/TT-BTP hết hiệu lực từ ngày Thông tư này có hiệu lực.',
    'Nơi nhận:', 'Thay thế Thông tư số 8/2019/TT-BTP'].join('\n'));
  const rows = relationships('10/2026/TT-BTP', 'Sửa đổi, bổ sung một số điều của Thông tư số 3/2024/TT-BTP đã được sửa đổi, bổ sung bởi Thông tư số 11/2025/TT-BTP', ...lines);
  assert.deepEqual(rows.map(row => [row.code, row.action]), [['3/2024/TT-BTP', 'AMEND'], ['4/2020/TT-BTP', 'REPEAL'], ['5/2021/TT-BTP', 'CHECK'], ['6/2022/TT-BTP', 'REPEAL']]);
});

test('tệp quá lớn hoặc hỏng thì văn bản vẫn được ghi, chỉ thiếu bản chữ', async () => {
  const url = 'https://g7.cdnchinhphu.vn/api/download/stream?Url=a&file_name=a.docx';
  assert.equal(await noticeText(client({ [url]: Buffer.alloc(10 * 1024 ** 2 + 1) }), [url]), undefined);
  assert.equal(await noticeText(client({ [url]: 'PK\x03\x04word/document.xml hỏng' }), [url]), undefined);
  await assert.rejects(noticeText(client({}, [], async () => { throw new ConnectorError('HOST_NOT_ALLOWED', ''); }), [url]), /HOST_NOT_ALLOWED/);
  assert.equal(await extract(Buffer.from('%PDF-1.7 hỏng'), 'pdf'), null);
  assert.equal(readable('abc '.repeat(500)), null);
  assert(readable('Người dân nộp hồ sơ đăng ký tạm trú tại Công an phường. '.repeat(20)));
});

const at = () => new Date('2026-12-24T03:00:00Z');
/** Chạy trong giao dịch rồi hủy để không đụng dữ liệu đang thử. */
async function rolledBack(work: (tx: Tx) => Promise<void>) {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/ioc_dev_thutuc');
  const db = new PrismaService();
  const done = new Error('hủy');
  try {
    await assert.rejects(write(db, async tx => {
      await tx.legalNotice.deleteMany();
      await tx.legalGap.deleteMany();
      await tx.procedureSyncRun.deleteMany();
      await work(tx);
      throw done;
    }), error => { if (error !== done) throw error; return true; });
  } finally { await db.$disconnect(); }
}
const skip = process.env.PROCEDURE_DB_TEST !== '1';
let tick = 0;
async function once(tx: Tx, source: NoticeSource, http: SourceHttp, limits = { pages: 1, details: 50 }) {
  const run = await tx.procedureSyncRun.create({ data: { source: source.source, trigger: 'MANUAL', startedAt: new Date(at().getTime() + ++tick * 1000) } });
  const counts = { listed: 0, downloaded: 0, changed: 0, errors: 0, filled: 0 };
  const apply = await noticeReader(tx as unknown as PrismaService, source, { http: () => http, limits, now: at })(run as ProcedureSyncRun, counts);
  await apply(tx);
  const { cursor } = await tx.procedureSyncRun.update({ where: { id: run.id }, data: { status: 'SUCCEEDED' } });
  return { ...counts, cursor: cursor as { page?: string; retry: unknown[]; sweptAt?: string } };
}

test('mục mới, không đổi và đổi: chỉ đọc chi tiết khi cần', { skip }, () => rolledBack(async tx => {
  const feedOnly = { ...gazette, latest: async () => ({ items: [] }) };
  const log: string[] = [];
  const pages = { ...base, [cb + '/van-ban/nghi-dinh-so-439-2026-nd-cp-472157.htm']: fixture('gazette-detail.html').toString().replace('438/2026', '439/2026') };
  const first = await once(tx, feedOnly, client(pages, log));
  assert.deepEqual([first.changed, first.downloaded, first.errors, first.cursor.page], [2, 2, 0, '2']);
  const revision = await tx.procedureRevision.findUniqueOrThrow({ where: { id: 'default' } });
  assert(await tx.legalGap.count({ where: { kind: 'NĐ-CP', year: 2026, number: { lt: 438 } } }) > 0);
  assert.equal(await tx.legalGap.count({ where: { kind: 'NĐ-CP', year: 2026, number: { in: [438, 439] }, status: 'MISSING' } }), 0);

  log.length = 0;
  const reset = () => tx.procedureSyncRun.updateMany({ data: { cursor: {} } });
  await reset();
  const second = await once(tx, feedOnly, client(pages, log));
  assert.deepEqual([second.changed, second.downloaded, log.length], [0, 0, 1], 'không đổi thì chỉ đọc danh sách');
  assert.equal((await tx.procedureRevision.findUniqueOrThrow({ where: { id: 'default' } })).version, revision.version);

  await reset();
  const listing = fixture('gazette-list.html').toString().replace('[Hiệu lực: 01/02/2027', '[Hiệu lực: 01/03/2027');
  const moved = pages[cb + '/van-ban/nghi-dinh-so-439-2026-nd-cp-472157.htm'].toString().replace('01/02/2027', '01/03/2027');
  const third = await once(tx, feedOnly, client({ ...pages, [cb + '/van-ban-dang-cong-bao.htm']: listing, [cb + '/van-ban/nghi-dinh-so-439-2026-nd-cp-472157.htm']: moved }));
  assert.deepEqual([third.changed, third.downloaded], [1, 1]);
  assert.equal((await tx.legalNotice.findFirstOrThrow({ where: { sourceId: '472157' } })).effective, '01/03/2027');
  assert.equal(await tx.legalNotice.count(), 2);
}));

test('hết phần được đọc thì lượt sau đọc tiếp đúng trang, trang hỏng được thử lại', { skip }, () => rolledBack(async tx => {
  const feedOnly = { ...gazette, latest: async () => ({ items: [] }) };
  const limited = await once(tx, feedOnly, client(base), { pages: 5, details: 1 });
  assert.deepEqual([limited.errors, limited.cursor.page, limited.cursor.retry.length], [1, '1', 1], 'trang đầu chưa xong nên không nhảy trang');
  const pages = { ...base, [cb + '/van-ban/nghi-dinh-so-439-2026-nd-cp-472157.htm']: fixture('gazette-detail.html').toString().replace('438/2026', '439/2026') };
  const next = await once(tx, feedOnly, client(pages));
  assert.deepEqual([next.changed, next.cursor.page, next.cursor.retry.length], [2, '2', 0]);
}));

test('máy chủ tệp lỗi thì vẫn ghi văn bản, lấy lại phần chữ ở lượt sau', { skip }, () => rolledBack(async tx => {
  const text = 'Người dân nộp hồ sơ đăng ký tạm trú tại Công an phường. '.repeat(20);
  const item = { id: 'a', code: '9901/2026/NĐ-CP', title: 'Quy định thử', issued: '20/12/2026', url: cb + '/van-ban/a-1.htm', mark: '1' };
  let broken = true;
  const source: NoticeSource = { ...gazette, latest: async () => ({ items: [item] }), list: async () => ({ items: [], next: null }),
    detail: async () => ({ sourceId: 'a', code: item.code, title: item.title, issued: item.issued, url: item.url, files: broken ? ['https://g7.cdnchinhphu.vn/a.docx'] : [], ...(!broken && { text }) }) };
  const http = client({}, [], async () => ({ status: 500, headers: {}, body: Buffer.alloc(0) }));
  const first = await once(tx, source, http);
  assert.deepEqual([first.changed, first.errors, first.cursor.retry.length], [1, 1, 1]);
  assert.deepEqual(await tx.legalNotice.findFirst({ select: { text: true, mark: true } }), { text: null, mark: null });
  broken = false;
  const second = await once(tx, source, http);
  assert.deepEqual([second.changed, second.cursor.retry.length], [1, 0]);
  const stored = await tx.legalNotice.findFirstOrThrow();
  assert.equal(stored.mark, '1');
  assert(stored.text);
  assert.equal((await once(tx, source, http)).downloaded, 0);
}));

test('đứt mạng, chuyển hướng ra ngoài hoặc hỏng hàng loạt thì bỏ cả lượt', { skip }, () => rolledBack(async tx => {
  const run = await tx.procedureSyncRun.create({ data: { source: 'GAZETTE', trigger: 'MANUAL' } });
  const read = (transport: Transport) => noticeReader(tx as unknown as PrismaService, gazette, {
    http: () => client({ ...base, [decree]: undefined! }, [], transport), limits: { pages: 1, details: 50 }, now: at,
  })(run, { listed: 0, downloaded: 0, changed: 0, errors: 0, filled: 0 });
  await assert.rejects(read(async () => { throw new ConnectorError('NETWORK', ''); }), /NETWORK/);
  await assert.rejects(read(async () => ({ status: 302, headers: { location: 'https://example.org/' }, body: Buffer.alloc(0) })), /HOST_NOT_ALLOWED/);
  await assert.rejects(read(async () => ok('<html>khác cấu trúc</html>')), /TOO_MANY_ERRORS/);
  assert.equal(await tx.legalNotice.count(), 0);
}));
