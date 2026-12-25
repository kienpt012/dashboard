import type { LoggerService } from '@nestjs/common';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaService } from '../src/prisma.service';
import { serve, temporary } from './procedure-app';

const skip = process.env.PROCEDURE_DB_TEST !== '1';
const path = '/public/procedures/reports', code = '1.001193', other = '1.004873';

test('cổng báo sai: dữ liệu lạ, thông tin cá nhân, giới hạn lượt', { skip }, () => temporary('bao_sai', async db => {
  const printed: string[] = [], keep = (...items: unknown[]) => { printed.push(items.map(item => item instanceof Error ? item.stack : JSON.stringify(item)).join(' ')); };
  const logger = { log: () => undefined, warn: keep, error: keep, fatal: keep } as LoggerService;
  const { app, call } = await serve(db, logger);
  let address = 0;
  /** Mỗi lượt một địa chỉ khác, để không chạm giới hạn. */
  const send = (body: unknown) => call('', path, body, { from: '10.1.0.' + ++address });
  const report = { code, field: 'FEE', reason: 'WRONG' };
  try {
    // Sai kiểu dữ liệu là lỗi của người gửi, không phải lỗi máy chủ.
    for (const body of [null, [], [report], {}, '"x"', '{', { ...report, code: [code] }, { ...report, code: { a: 1 } }, { ...report, field: ['FEE'] }, { ...report, reason: 1 },
      { ...report, note: 5 }, { ...report, note: ['x'] }, { ...report, note: { toString: 'x' } }, { ...report, code: '1.001193\u0000' }, { ...report, code: "1' OR 1=1" }, { ...report, __proto__x: 1 }]) {
      const { status } = await send(body);
      assert(status === 400 || status === 404, status + ' ' + JSON.stringify(body));
    }
    assert.equal(await db.procedureReport.count(), 0);

    // Thông tin cá nhân viết cách nào cũng không nhận.
    for (const note of ['012345678901', '0 1 2 3 4 5 6 7 8 9 0 1', '0.9.1.2.3.4.5.6.7.8', '０９１２３４５６７８', '٠٩١٢٣٤٥٦٧٨', '09\u200b12\u200b34\u200b56\u200b78', '0912-345-678', '(0274) 3755 123', '+84 912 345 678',
      '0912.345.000', '079.200.000.123', 'số 0912/345/678', 'ten.toi@gmail.com', 'ten.toi @ gmail . com', 'ten＠gmail.com', 'ten (at) gmail.com', 'tentoi gmail chấm com', '01234/2020/A 012345678901']) {
      const { status, body } = await send({ ...report, note });
      assert.deepEqual([status, /không ghi số giấy tờ/.test(body.message)], [400, true], note);
    }
    // Số tiền, ngày tháng, số hiệu văn bản là nội dung cần báo.
    for (const note of ['Phường thu 8.000 - 15.000 đồng', 'Mức 500.000-1.000.000 đồng/lần', 'Ngày 24/12/2026 lúc 10:30 vẫn thu 50.000 đồng', 'Theo Quyết định 15423/2008/QĐ-UBND', 'Gửi 3 bản, chờ 5 ngày']) {
      const { status, body } = await send({ ...report, note });
      assert.equal(status, 201, note + ' ' + JSON.stringify(body));
    }

    // Ký tự điều khiển, đảo chiều chữ, nửa cặp UTF-16.
    await db.procedureReport.deleteMany();
    const strange = await send(JSON.stringify({ ...report, note: 'Sai\u0000 mức\u0007 thu\u202e\u200b' }).replace('Sai', 'Sai\\ud800'));
    assert.equal(strange.status, 201, JSON.stringify(strange.body));
    assert.equal((await db.procedureReport.findFirstOrThrow()).note, 'Sai mức thu');
    assert.equal((await send({ ...report, note: '\u200b\u0000 ' })).status, 201);
    assert.equal(await db.procedureReport.count({ where: { note: null } }), 1);
    // Chữ gõ dạng tách dấu không bị tính dài gấp đôi.
    assert.equal((await send({ ...report, note: 'ế'.repeat(300).normalize('NFD') })).status, 201);

    // Thẻ HTML giữ là chữ thường, không bị đổi.
    const tag = '<img src=x onerror=alert(1)>';
    await send({ code: other, field: 'OTHER', reason: 'UNCLEAR', note: tag });
    assert.equal((await call('STAFF', '/procedure-admin/reports?field=OTHER')).body.items[0].note, tag);

    // Địa chỉ mạng không vào cơ sở dữ liệu.
    assert(!JSON.stringify([await db.procedureReport.findMany(), await db.auditLog.findMany(), await db.notification.findMany()]).includes('10.1.0.'));

    // Tự thêm địa chỉ giả ở đầu, đổi mã thủ tục hay đổi địa chỉ IPv6 trong cùng một mạng đều không qua được giới hạn.
    const rest = { reason: 'UNCLEAR' };
    const fake = [];
    for (let i = 0; i < 10; i++) fake.push((await call('', path, { ...rest, code: i % 2 ? code : other, field: 'STEPS' }, { from: '1.2.3.' + i + ', 10.9.9.9' })).status);
    assert.deepEqual([fake.indexOf(429), fake.at(-1)], [8, 429]);
    const six = [];
    for (let i = 0; i < 10; i++) six.push((await call('', path, { ...rest, code, field: 'STEPS' }, { from: '2001:db8:1:2::' + (i + 1) })).status);
    assert.deepEqual([six.indexOf(429), six.at(-1)], [8, 429]);
    assert.equal((await call('', path, { ...rest, code, field: 'STEPS' }, { from: '2001:db8:1:3::1' })).status, 201);

    // Cơ sở dữ liệu hỏng: báo thử lại, không ghi nội dung người dân viết ra nhật ký máy chủ.
    printed.length = 0;
    const transaction = db.$transaction, create = db.procedureReport.create, broken = async () => { throw new Error('hỏng: ghi chú bí mật'); };
    Object.assign(db, { $transaction: broken });
    Object.assign(db.procedureReport, { create: broken });
    const failed = await send({ ...report, note: 'ghi chú bí mật' });
    Object.assign(db, { $transaction: transaction });
    Object.assign(db.procedureReport, { create });
    assert.deepEqual([failed.status, /thử lại sau/.test(failed.body.message)], [503, true]);
    assert(!printed.join().includes('bí mật'));

    // Nhiều nơi cùng gửi dồn dập: có trần chung để bảng không bị làm đầy.
    let last = 0, sent = 0;
    for (; sent < 400 && last !== 429; sent++) last = (await call('', path, { ...rest, code: other, field: 'PAPERS' }, { from: '10.2.' + (sent >> 8) + '.' + (sent & 255) })).status;
    assert.equal(last, 429, 'không có trần chung sau ' + sent + ' lượt');
  } finally { await app.close(); }
}));

test('ba lượt báo độc lập cùng một chỗ thành một việc rà gấp', { skip }, () => temporary('bao_gap', async (db: PrismaService) => {
  const { app, call } = await serve(db);
  const send = async (from: string, field = 'FEE', target = code, note?: string) => {
    const { status, body } = await call('', path, { code: target, field, reason: 'WRONG', note }, { from });
    assert.equal(status, 201, JSON.stringify(body));
  };
  const open = async () => (await call('STAFF', '/procedure-admin/changes?status=OPEN')).body;
  try {
    // Một người bấm nhiều lần, đổi loại sai hay ghi chú vẫn là một lượt.
    for (const note of ['Lần một', 'Lần hai', 'Lần ba', 'Lần bốn']) await send('10.0.0.1', 'FEE', code, note);
    assert.equal((await open()).total, 0);
    assert.equal(await db.procedureReport.count(), 4, 'vẫn giữ đủ ghi chú');
    // Khác mục, khác thủ tục là chỗ khác.
    await send('10.0.0.2', 'TIME');
    await send('10.0.0.3', 'FEE', other);
    await send('10.0.0.2');
    assert.equal((await open()).total, 0);

    await send('10.0.0.3', 'FEE', code, 'Phường thu mức khác');
    const list = await open();
    assert.deepEqual([list.total, list.open.URGENT, list.items[0].code, list.items[0].level], [1, 1, code, 'URGENT']);
    assert(Date.parse(list.items[0].dueAt) > Date.now());
    const id = list.items[0].id, detail = (await call('STAFF', '/procedure-admin/changes/' + id)).body;
    assert.deepEqual([detail.reported.field, detail.reported.reports.length, detail.differences, detail.versionDifferences], ['FEE', 6, [], []]);
    assert.equal(detail.reported.reports.filter((row: any) => row.repeated).length, 3);
    // Danh sách nói rõ việc này do người dân báo, không kèm dữ liệu thô của việc rà.
    const [listed] = (await open()).items;
    assert.deepEqual([listed.reported, 'fields' in listed], ['FEE', false]);
    const told = await db.notification.findMany({ where: { kind: 'PROCEDURE_REVIEW' } });
    assert.deepEqual(told.map(row => row.userId).sort(), ['ADMIN', 'CLERK', 'MANAGER']);
    const logs = await db.auditLog.findMany();
    assert(!JSON.stringify([told, logs]).match(/Lần|mức khác/), 'thông báo và nhật ký không chép lời người dân');

    // Báo thêm thì gộp vào việc đang mở; người đang xem bản cũ phải tải lại.
    await send('10.0.0.4');
    assert.equal((await open()).total, 1);
    const approve = (version: number) => call('MANAGER', '/procedure-admin/changes/' + id + '/approve', { expectedVersion: version, conclusion: 'Đã sửa mức thu' });
    assert.equal((await approve(detail.version)).status, 409);
    const fresh = (await call('MANAGER', '/procedure-admin/changes/' + id)).body;
    assert.equal(fresh.reported.reports.length, 7);
    const done = await approve(fresh.version);
    assert.deepEqual([done.status, done.body.status, done.body.reported.reports.length], [201, 'APPROVED', 7]);
    // Kết luận xong thì các lượt báo đã xem cũng xong, chỗ khác giữ nguyên.
    assert.equal(await db.procedureReport.count({ where: { code, field: 'FEE', status: 'RESOLVED', handlerId: 'MANAGER', resolution: 'Đã sửa mức thu' } }), 7);
    assert.equal(await db.procedureReport.count({ where: { status: 'OPEN' } }), 2);
    assert.equal((await approve(fresh.version + 1)).status, 409);

    // Đếm lại từ đầu; ba người gửi cùng lúc chỉ mở một việc.
    await Promise.all(['10.0.1.1', '10.0.1.2', '10.0.1.3', '10.0.1.4'].map(from => send(from)));
    assert.equal((await open()).total, 1);
    assert.equal(await db.procedureReport.count({ where: { code, field: 'FEE', status: 'OPEN' } }), 4);
    // Lượt đã xử lý riêng không được tính tiếp.
    await send('10.0.2.1', 'PLACE'); await send('10.0.2.2', 'PLACE');
    for (const row of await db.procedureReport.findMany({ where: { field: 'PLACE' } })) await call('STAFF', '/procedure-admin/reports/' + row.id + '/resolve', { expectedVersion: 1, note: 'Đã kiểm tra' });
    await send('10.0.2.3', 'PLACE');
    assert.equal((await open()).total, 1);
  } finally { await app.close(); }
}));
