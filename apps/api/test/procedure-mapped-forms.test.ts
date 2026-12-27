import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { MappedForm } from '../src/procedure-forms';
import { loadWatch, openChanges } from '../src/procedure-updates/changes';
import { saveNotices } from '../src/procedure-updates/notices';
import { write } from '../src/procedure-updates/shared';
import { ProceduresController } from '../src/procedures';
import { serve, temporary } from './procedure-app';

const mapped: MappedForm[] = JSON.parse(readFileSync(join(__dirname, '../data/mapped-forms.json'), 'utf8'));

test('mẫu có sẵn nằm trong danh sách theo dõi, không trùng tên với mẫu khai báo', async () => {
  const watch = await loadWatch();
  for (const { id, version, issuedBy, procedures } of mapped) {
    assert.match(version, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(issuedBy.url, /^https:\/\/congbao\.chinhphu\.vn\//);
    assert(!existsSync(join(__dirname, '../data/forms', id)), id);
    const found = watch.forms.filter(form => form.id === id);
    assert.deepEqual(found.map(form => [form.version, form.code, form.procedures]), [[version, issuedBy.code, procedures]]);
  }
});

test('văn bản mới làm ngừng mẫu có sẵn, rà xong thì mở lại, khoá tay có hiệu lực ngay', { skip: process.env.PROCEDURE_DB_TEST !== '1' }, () => temporary('mau_san', async db => {
  const { app, root, call } = await serve(db);
  const listed = async (code: string) => await (await fetch(root + '/public/procedures/forms/for/' + code)).json() as any[];
  try {
    const watch = await loadWatch(), now = new Date('2026-12-24T03:00:00Z');
    const residence = mapped.find(form => form.id === 'ct01')!;
    // Đang dùng thì danh sách không nhắc tới, trang điền tự có mẫu.
    for (const code of residence.procedures) assert.equal((await listed(code)).filter(item => item.mapped).length, 0);
    assert.deepEqual(await listed('1.001193'), []);

    await write(db, async tx => {
      await saveNotices(tx, 'GAZETTE', [{ sourceId: 'a', code: '950/2026/TT-BCA', title: 'Thay thế Thông tư số 116/2026/TT-BCA', issued: '01/12/2026',
        effective: '15/12/2026', url: 'https://congbao.chinhphu.vn/a', files: [] }]);
      return openChanges(tx, watch, now);
    });
    for (const code of residence.procedures) {
      assert.deepEqual((await listed(code)).filter(item => item.mapped), [{ id: 'ct01', title: residence.title, rows: [], mapped: true,
        reason: 'Mẫu đang chờ rà soát theo văn bản 950/2026/TT-BCA.' }], code);
    }
    assert.deepEqual(await listed('1.001193'), [], 'mẫu của thông tư khác không bị ảnh hưởng');

    const forms = (await call('STAFF', '/procedure-admin/forms')).body as any[];
    const row = forms.find(form => form.id === 'ct01');
    assert.deepEqual([row.version, row.status, row.blocked, row.procedures, row.stateVersion], [residence.version, 'PENDING', null, residence.procedures, 1]);
    assert.equal(forms.filter(form => mapped.some(m => m.id === form.id)).length, mapped.length);
    const changes = await db.procedureChange.findMany({ where: { status: 'OPEN' } });
    assert(changes.some(change => residence.procedures.includes(change.code)));
    const detail = (await call('STAFF', '/procedure-admin/changes/' + changes.find(change => residence.procedures.includes(change.code))!.id)).body;
    assert.equal(detail.differences.find((item: any) => item.form?.id === 'ct01').form.status, 'PENDING');

    const state = { formVersion: residence.version, status: 'ACTIVE', reason: 'Đã đối chiếu, mẫu còn dùng được', expectedVersion: 1 };
    assert.equal((await call('STAFF', '/procedure-admin/forms/ct01/state', state)).status, 403);
    assert.equal((await call('MANAGER', '/procedure-admin/forms/ct01/state', state)).status, 409, 'còn việc chưa kết luận');
    for (const change of changes) {
      assert.equal((await call('MANAGER', '/procedure-admin/changes/' + change.id + '/reject', { expectedVersion: change.version, reason: 'Văn bản không chạm mẫu này' })).status, 201);
    }
    assert.equal((await call('MANAGER', '/procedure-admin/forms/ct01/state', state)).status, 201);
    assert.deepEqual((await listed(residence.procedures[0])).filter(item => item.mapped), []);

    const lock = { formVersion: mapped.find(form => form.id === 'ht-1')!.version, status: 'LOCKED', reason: 'Mẫu có lỗi in', expectedVersion: 0 };
    assert.equal((await call('MANAGER', '/procedure-admin/forms/ht-1/state', { ...lock, formVersion: '2020-01-01' })).status, 409);
    const both = await Promise.all([call('MANAGER', '/procedure-admin/forms/ht-1/state', lock), call('LEADER', '/procedure-admin/forms/ht-1/state', lock)]);
    assert.deepEqual(both.map(item => item.status).sort(), [201, 409]);
    assert.deepEqual((await listed('1.001193')).map(item => [item.id, item.reason]), [['ht-1', 'Mẫu có lỗi in']]);
    const labelled = async (code: string) => ((await (await fetch(root + '/public/procedures/search', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: code }) })).json()) as any).items.find((item: any) => item.code === code)?.form;
    await app.get(ProceduresController).refreshForms();
    assert.deepEqual([await labelled('1.001193'), await labelled('1.001612')], [undefined, true], 'mẫu bị khoá thì danh sách thôi báo điền được');
    // Tệp của mẫu có sẵn không đi qua máy chủ này.
    assert.equal((await fetch(root + '/public/procedures/forms/ht-1')).status, 404);
  } finally { await app.close(); }
}));
