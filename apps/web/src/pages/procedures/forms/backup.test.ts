import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { Procedure } from '../types';
import { openBackup, saveBackup, type Snapshot } from './backup';
import { amend, planFor, progress, type Dossier } from './dossier';
import { updateField } from './model';

const { items }: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString());
const lookup = (code: string) => items.find(item => item.code === code)!;
const item = lookup('1.116789');
const pass = 'Một mật khẩu kiểm thử 9!';
const bytes = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAAUSURBVAiZYxS3CP3PwMDAwMQABQAYKgGnFYiFkAAAAABJRU5ErkJggg==','base64'));
const file = new File([bytes], 'Thử\u200dnghiệm.png', { type: 'image/png' });
const values = {
  applicantId: '000000000000', applicantName: 'NGƯỜI THỬ', request: 'Đăng ký tạm trú tại địa chỉ thử',
  applicantQrAddress: 'Không đưa vào bản lưu', applicantQrOldId: '0000', role: 'Là chủ hộ', ownerName: 'Trường ẩn',
};
const sample: Snapshot = {
  item, caseId: 3, channel: 'paper', dossier: {
    '3-0': { status: 'generated', files: [new File(['demo'], 'CT01.docx')], values },
    '3-1': { status: 'verified', files: [file] },
  },
};

test('bản lưu mã hóa cả tên tệp, khôi phục tờ khai ở dạng nháp và tệp ở trạng thái chờ đối chiếu', async () => {
  const sealed = await saveBackup(sample, pass);
  const buf = Buffer.from(await sealed.arrayBuffer());
  assert.match(sealed.name, /^Ho-so-\d{4}-\d{2}-\d{2}\.hoso$/);
  for (const text of [item.id, item.name, item.code, ...Object.values(values), file.name, 'manifest']) assert(!buf.includes(text));
  assert(!buf.includes(Buffer.from(bytes)));
  const loaded = await openBackup(sealed, pass.normalize('NFD'), async code => {
    assert.equal(code, item.code);
    return { ...item, detail: { ...item.detail!, fetchedAt: new Date().toISOString() } };
  });
  assert.equal(loaded.caseId, 3);
  const a = loaded.dossier['3-0'], b = loaded.dossier['3-1'];
  assert.equal(a.status, 'draft');
  assert.equal(a.files.length, 0);
  assert.equal(a.values?.request, values.request);
  assert(!a.values?.ownerName && !a.values?.applicantQrAddress && !a.values?.applicantQrOldId);
  assert.equal(b.status, 'attached');
  assert.equal(b.files[0].name, 'Giay-to-1.png');
  assert.deepEqual(new Uint8Array(await b.files[0].arrayBuffer()), bytes);
  assert.equal(progress(planFor(item, 3, 'paper').rows, loaded.dossier).done, 0);
  const changed = updateField('ct01', a.values!, 'applicantId', '000000000001');
  assert(!changed.applicantName && !changed.request);
});

test('sai mật khẩu, tệp lạ và tệp đã bị sửa đều dừng trước khi tra cứu thủ tục', async () => {
  await assert.rejects(saveBackup(sample, '123'), /12 ký tự/);
  const saved = await saveBackup(sample, pass);
  const lookup = async () => { assert.fail('không tra cứu khi chưa giải mã được'); };
  await assert.rejects(openBackup(saved, pass + '!', lookup), /Mật khẩu chưa đúng/);
  await assert.rejects(openBackup(file, pass, lookup), /không hợp lệ/);
  const data = new Uint8Array(await saved.arrayBuffer());
  data[data.length - 1] ^= 1;
  await assert.rejects(openBackup(new File([data], saved.name), pass, lookup), /đã bị thay đổi/);
});

test('từ chối gắn lại khi thay tờ khai, điều kiện hoặc trường hợp, không nhận tệp hỏng', async () => {
  const saved = await saveBackup(sample, pass);
  const changed = structuredClone(item);
  changed.detail!.dossiers[3].documents[0].name += ' thay đổi';
  await assert.rejects(openBackup(saved, pass, async () => changed), /đã thay đổi/);
  const next = { ...item, detail: { ...item.detail!, requirements: 'Đã thay đổi' } };
  await assert.rejects(openBackup(saved, pass, async () => next), /đã thay đổi/);
  await assert.rejects(openBackup(saved, pass, async () => ({ ...item, code: '1.001193' })), /đã thay đổi/);
  await assert.rejects(saveBackup({ ...sample, caseId: 1 }, pass), /đã thay đổi/);
  await assert.rejects(saveBackup({ ...sample, dossier: {
    '3-1': { status: 'attached', files: [new File(['html'], 'loi.jpg')] },
  } }, pass), /định dạng/);
});

test('cả tám mẫu hộ tịch trực tuyến phải được xác nhận đúng kênh và không thể bỏ qua', () => {
  for (const code of ['1.001193', '1.000894', '1.000656', '1.004884', '1.004746', '1.005461', '2.000635', '1.004873']) {
    const item = lookup(code);
    const { rows } = planFor(item, null, 'online');
    assert.equal(rows.filter(r => r.portal).length, 1, code);
    const row = rows[0];
    assert(row.portal && !row.canSkip && !row.form);
    assert(!planFor(item, null, 'paper').rows.some(r => r.portal));
    for (const status of ['paper', 'verified', 'generated', 'skipped'] as const) {
      assert(!progress([row], { [row.key]: { status, reason: 'đã làm', files: [file] } }).ready);
    }
    assert(progress([row], { [row.key]: { status: 'portal', files: [] } }).ready);
    assert(!rows.some(r => /^Trường hợp các thông tin cá nhân/i.test(r.label)));
  }
});

test('xác nhận trên cổng, bản giấy và lý do đã bỏ qua được mở lại để người dùng kiểm tra', async () => {
  const item = lookup('1.001193');
  const { rows } = planFor(item, null, 'online');
  const [first, second, third] = rows;
  assert(third.canSkip);
  const dossier: Dossier = {
    [first.key]: { status: 'portal', files: [] },
    [second.key]: { status: 'paper', files: [] },
    [third.key]: { status: 'skipped', files: [], reason: 'Lý do thử' },
  };
  const saved = await saveBackup({ item, caseId: null, channel: 'online', dossier }, pass);
  const result = await openBackup(saved, pass, async () => item);
  assert.equal(result.channel, 'online');
  assert(Object.values(result.dossier).every(d => d.status === 'recheck'));
  assert.equal(result.dossier[third.key].reason, 'Lý do thử');
  assert.equal(progress(rows, result.dossier).skipped, 0);
  const changed = amend(dossier, first, { status: 'missing', files: [] });
  assert(!changed[first.key] && changed[second.key].status === 'recheck' && changed[third.key].status === 'recheck');
});

test('đổi thông tin tờ khai, gỡ hoặc thay bằng bản giấy đều phải đối chiếu lại chứng từ', () => {
  const { rows } = planFor(item, 3, 'paper');
  assert(progress(rows, sample.dossier).ready);
  for (const status of ['paper', 'generated', 'draft', 'missing'] as const) {
    const after = amend(sample.dossier, rows[0], { status, files: status === 'generated' ? [file] : [] });
    assert.equal(after['3-1'].status, 'attached');
    assert.equal(after['3-1'].files[0], file);
    assert(!progress(rows, after).ready);
  }
  assert(progress(rows, sample.dossier).ready);
});

test('Cổng công bố lại chỉ đổi định danh thì bản lưu vẫn mở được, trừ thủ tục có cách chia trường hợp phải rà lại', async () => {
  const id = '01a2966c-53cb-7678-bdfc-2be9d9342cfd', birth = lookup('1.001193');
  const { key } = planFor(birth, null, 'paper').rows.find(row => !row.form && !row.portal && !row.alternatives)!;
  const saved = await saveBackup({ item: birth, caseId: null, channel: 'paper', dossier: { [key]: { status: 'paper', files: [] } } }, pass);
  const opened = await openBackup(saved, pass, async () => ({ ...birth, id }));
  assert.equal(opened.item.id, id);
  assert.equal(opened.dossier[key].status, 'recheck');
  await assert.rejects(openBackup(await saveBackup(sample, pass), pass, async () => ({ ...item, id })), /yêu cầu giấy tờ đã thay đổi/);
});
