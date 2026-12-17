// Chỉ chạy trên PostgreSQL QA riêng. Giữ hồ sơ và nhật ký để kiểm tra sau khi chạy.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import ExcelJS from 'exceljs';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const base = process.env.QA_API_URL;
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.host, '127.0.0.1:55483');
assert.equal(url.username, 'ioc_review');
assert.equal(base, 'http://127.0.0.1:31479/api');
const db = new PrismaClient();
const suffix = randomUUID().slice(0, 8);
const password = randomUUID();
const passwordHash = await bcrypt.hash(password, 10);
let requests = 0;
async function api(token, path, body, status, method = body ? 'POST' : 'GET') {
  const form = body instanceof FormData;
  const response = await fetch(base + path, {
    method, body: form ? body : JSON.stringify(body),
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(!form && { 'Content-Type': 'application/json' }) },
  });
  const binary = response.ok && !response.headers.get('content-type')?.includes('json');
  const data = binary ? Buffer.from(await response.arrayBuffer()) : await response.json();
  assert.equal(response.status, status ?? (method === 'POST' ? 201 : 200), path + ' ' + response.status + ' ' + JSON.stringify(data.message));
  requests++;
  return data;
}

function excelForm(bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'chi-tieu.xlsx');
  return form;
}

async function run() {
  const { remindVerificationDeadlines } = await import('../apps/api/dist/accountability-worker.js');
  async function unit(name, kind) {
    return (await db.department.create({ data: { code: name + suffix, name: name + ' ' + suffix, kind } })).id;
  }
  const office = await unit('VP', 'OFFICE');
  const dept = await unit('TT', 'CENTER');
  const other = await unit('VH', 'SPECIALIZED');
  async function login(role, departmentId) {
    const username = 'qa.' + role.toLowerCase() + '.' + randomUUID().slice(0, 8);
    const user = await db.user.create({ data: { username, passwordHash, departmentId, role, fullName: username } });
    const { accessToken } = await api(null, '/auth/login', { username, password });
    return { id: user.id, token: accessToken };
  }
  const { token: clerk } = await login('CLERK', office);
  const { token: chief } = await login('MANAGER', office);
  const { token: manager } = await login('MANAGER', dept);
  const { token: outsider, id: wrongId } = await login('STAFF', other);
  const { token: staff, id: assigneeId } = await login('STAFF', dept);
  const wb = new ExcelJS.Workbook();
  const page = wb.addWorksheet('PL1');
  page.addRow(['Chỉ tiêu năm 2026 ' + suffix]);
  page.addRow(['Tỷ lệ hồ sơ đúng hạn đạt 97%.']);
  page.addRow(['Tỷ lệ số hóa đạt 91%.']);
  page.addRow(['Tỷ lệ hồ sơ văn hóa đạt 80%.']);
  const form = excelForm(await wb.xlsx.writeBuffer());
  Object.entries({ year: '2026', title: 'QA ' + suffix, docType: 'KE_HOACH', verificationRequired: 'true', autoExtract: 'false' })
    .forEach(([key, value]) => form.append(key, value));
  const { id: documentId } = await api(clerk, '/documents', form);
  const doc = '/documents/' + documentId;
  let detail;
  for (let i = 0; i < 90; i++) {
    detail = await api(clerk, doc);
    if (detail.status === 'PROCESSED' && detail.jobs.every(j => !['PENDING', 'PROCESSING'].includes(j.status))) break;
    await delay(1000);
  }
  assert.equal(detail.status, 'PROCESSED');
  assert.ok(detail.verificationRequired);
  const add = (name, targetValue, sourceQuote, responsibleDepartmentId = dept) => api(clerk, '/candidates', {
    documentId, name, targetValue, sourceQuote, responsibleDepartmentId,
    direction: 'HIGHER_IS_BETTER', frequency: 'QUARTERLY', unit: '%', deadline: '2026-12-31', targetYear: 2026, submit: false,
  });
  let first = await add('Hồ sơ đúng hạn', 95, 'Tỷ lệ hồ sơ đúng hạn đạt 97%.');
  const separate = await add('Hồ sơ văn hóa', 80, 'Tỷ lệ hồ sơ văn hóa đạt 80%.', other);
  const candidates = '/candidates?documentId=' + documentId;
  const submit = (rows, status) => api(clerk, '/verification/' + documentId + '/submit', {
    departmentId: dept, rows: rows.map(({ id, version }) => ({ id, version })),
  }, status);
  const excel = doc + '/candidate-sheet';
  const draft = await api(clerk, excel);
  await api(clerk, excel + '?apply=1&submit=1', excelForm(draft), 409);
  await api(clerk, excel + '?apply=0', excelForm(draft));
  await api(clerk, '/candidates/' + first.id + '/submit', { expectedVersion: first.version }, 409);
  await submit([first, separate], 409);
  const v1 = await submit([first]);
  await submit([first], 409);
  const path = id => '/verification/' + id;
  const decision = (token, sheet, expectedVersion, action, input = {}, status) =>
    api(token, path(sheet.id) + '/decision', { expectedVersion, action, ...input }, status);
  const snapshot = await api(chief, path(v1.id) + '/excel');
  const read = new ExcelJS.Workbook();
  await read.xlsx.load(snapshot);
  const content = JSON.stringify(read.worksheets[0].getSheetValues());
  assert.ok(content.includes(first.name) && !content.includes(separate.name));
  assert.equal((await api(manager, candidates)).length, 0);
  await api(manager, doc + '/download', undefined, 404);
  await api(outsider, doc + '/text', undefined, 404);
  await api(manager, '/candidates/' + first.id + '/merge', { expectedVersion: first.version + 1, targetId: 'other' }, 409);
  await api(clerk, '/candidates', { documentId, name: 'Thêm khi khóa', responsibleDepartmentId: dept }, 409);
  await api(manager, path(v1.id) + '/excel', undefined, 404);
  await api(clerk, '/candidates/' + first.id, { expectedVersion: first.version + 1, targetValue: 97 }, 403, 'PATCH');
  await api(manager, '/candidates/' + first.id + '/approve', { expectedVersion: first.version + 1 }, 409);
  await api(clerk, doc + '/extract', {}, 409);
  await decision(manager, v1, 1, 'dispatch', {}, 403);
  await decision(chief, v1, 1, 'return', {}, 400);
  const assign = { assigneeId, scope: 'Toàn bộ PL1', dueAt: new Date(Date.now() + 86400000).toISOString() };
  async function dispatch(sheet) {
    await decision(chief, sheet, 1, 'dispatch');
    await decision(manager, sheet, 1, 'receive', {}, 409);
    await api(manager, doc + '/download');
    // Chuyên viên bản trước vẫn xem được văn bản gốc cố định, chưa được xem Excel mới.
    if (sheet.revision === 1) await api(staff, doc, undefined, 404);
    await api(staff, path(sheet.id) + '/excel', undefined, 404);
    await decision(manager, sheet, 2, 'receive');
    await decision(manager, sheet, 3, 'assign', { ...assign, dueAt: '2020-01-01' }, 400);
    await decision(manager, sheet, 3, 'assign', { ...assign, assigneeId: wrongId }, 400);
    await decision(manager, sheet, 3, 'assign', assign);
  }
  await dispatch(v1);
  await api(staff, doc + '/text');
  await api(outsider, doc + '/download', undefined, 404);
  const soon = new Date(Date.now() + 60000);
  const late = new Date(soon.getTime() + 86400000);
  for (const instant of [soon, soon, late, late]) await remindVerificationDeadlines(db, instant);
  const countNotices = kind => db.notification.count({ where: { entityId: v1.id, kind } });
  assert.equal(await countNotices('VERIFICATION_DUE'), 1);
  assert.equal(await countNotices('VERIFICATION_OVERDUE'), 2);
  assert.deepEqual(await api(staff, path(v1.id) + '/excel'), snapshot);
  await api(outsider, path(v1.id) + '/excel', undefined, 404);
  const result = { checks: [{ id: first.id, matches: false, correction: 'PL1 dòng 2, 97%' }], sourceChecked: true, missing: 'Số hóa ở dòng 3' };
  await decision(outsider, v1, 4, 'review', result, 403);
  await decision(staff, v1, 4, 'review', { ...result, checks: [] }, 400);
  await decision(staff, v1, 4, 'review', { ...result, sourceChecked: false }, 400);
  await decision(staff, v1, 4, 'review', result);
  assert.equal(await db.target.count({ where: { sourceDocumentId: documentId } }), 0);
  await decision(manager, v1, 5, 'finalize', {}, 403);
  await decision(manager, v1, 5, 'requestCorrection', { note: 'Bổ sung dòng số hóa' });
  await decision(chief, v1, 6, 'return', { note: 'Sửa theo PL1' });
  first = (await api(clerk, candidates)).find(r => r.id === first.id);
  first = await api(clerk, '/candidates/' + first.id, { expectedVersion: first.version, targetValue: 97 }, 200, 'PATCH');
  const second = await add('Số hóa hồ sơ', 91, 'Tỷ lệ số hóa đạt 91%.');
  await submit([first], 409);
  const v2 = await submit([first, second]);
  assert.equal(v2.revision, 2);
  assert.deepEqual(await api(chief, path(v1.id) + '/excel'), snapshot);
  await dispatch(v2);
  const clean = { checks: [first, second].map(({ id }) => ({ id, matches: true })), sourceChecked: true };
  await decision(staff, v2, 4, 'review', { ...clean, missing: 'Kiểm tra phụ lục' });
  await decision(manager, v2, 5, 'finalize', {}, 403);
  await decision(manager, v2, 5, 'recheck', { note: 'Kiểm tra lại' });
  await decision(staff, v2, 6, 'review', clean);
  const where = { sourceDocumentId: documentId };
  const detailPath = '/verification?documentId=' + documentId;
  const reviewed = (await api(manager, detailPath)).sheets.find(s => s.id === v2.id);
  assert.ok(reviewed.actions.includes('finalize'));
  // Mô phỏng xung đột ở dòng cuối để kiểm chứng hoàn tác dòng đầu và trạng thái bảng.
  const last = reviewed.rows.at(-1);
  const skew = increment => db.indicatorCandidate.update({ where: { id: last.id }, data: { version: { increment } } });
  await skew(1);
  try {
    await decision(manager, v2, 7, 'finalize', {}, 409);
    assert.equal(await db.target.count({ where }), 0);
    assert.equal((await db.verificationSheet.findUniqueOrThrow({ where: { id: v2.id } })).stage, 'REVIEWED');
  } finally {
    await skew(-1);
  }
  await Promise.all([decision(manager, v2, 7, 'finalize'), decision(manager, v2, 7, 'finalize')]);
  const targets = await db.target.findMany({ where });
  assert.deepEqual(targets.map(t => t.targetValue).sort(), [91, 97]);
  assert.ok(targets.every(t => t.departmentId === dept && t.assigneeId === assigneeId));
  const final = (await api(staff, detailPath)).sheets.find(s => s.id === v2.id);
  assert.equal(final.stage, 'FINALIZED');
  assert.equal(final.history.filter(item => item.stage === 'FINALIZED').length, 1);
  assert.ok(final.candidates.every(c => targets.some(t => t.id === c.createdTargetId)));
  assert.equal(await db.auditLog.count({ where: { action: 'VERIFICATION_FINALIZED', entityId: v2.id } }), 1);
  assert.ok(await db.notification.count({ where: { entityId: v2.id, kind: 'VERIFICATION_FINALIZED' } }));
  console.log({ ok: true, documentId, requests, targets: targets.length, revision: v2.revision });
}

try {
  await run();
} finally {
  await db.$disconnect();
}
