import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Procedure } from '../types';
import { openBackup, saveBackup } from './backup';
import { choiceLabel, complete, listing, planFor, progress, type Dossier } from './dossier';
import { suggestedCase } from './scenarios';

const { items }: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString());
const lookup = (code: string) => items.find(i => i.code === code)!;
const plan = (code: string, index: number | null = null) => planFor(lookup(code), index, 'paper');

test('gợi ý theo nhu cầu, không tự gắn hồ sơ vào trường hợp đầu tiên', () => {
  for (const [code, search, expected] of [
    ['1.116789', 'muốn thuê trọ', 3], ['1.116789', 'Gia hạn tạm trú theo danh sách', 8],
    ['1.116788', 'tach ho khau sau ly hon', 10], ['1.116788', 'đổi chủ hộ', 11],
    ['1.002759', 'Thẻ BHYT của mẹ bị mất', 1], ['1.002759', 'gộp hai sổ BHXH', 17],
    ['1.012786', 'mất sổ hồng', 0], ['1.115971', 'thu hồi biển khi bán xe', 1],
  ] as const) {
    const { groupOptions, rows } = plan(code);
    assert.equal(suggestedCase(groupOptions, search), expected, search);
    assert.equal(suggestedCase(groupOptions, ''), undefined);
    assert.equal(rows.length, 0);
  }
});

test('đổi thông tin, cấp lại thẻ, gộp sổ và điều chỉnh quyền lợi BHYT giữ đúng nhóm', () => {
  assert.equal(plan('1.002759').groupOptions.length, 8);
  const lost = plan('1.002759', 1);
  assert.deepEqual(lost.rows.map(r => r.key), ['1-0']);
  assert(!lost.rows[0].canSkip);
  const edit = plan('1.002759', 3);
  assert.equal(edit.rows.length, 1);
  assert(edit.attention.some(a => a.includes('Đơn vị sử dụng lao động')));
  assert.deepEqual(plan('1.002759', 17).rows.map(r => r.key), ['17-0', '17-1']);
  const benefit = plan('1.002759', 6);
  assert.equal(benefit.references.length, 8);
  assert.equal(benefit.rows.length, 2);
  assert(benefit.notes.some(n => n.includes('giấy tờ chứng minh')));
  assert.equal(plan('1.001939', 13).rows.length, 1);
  assert.equal(plan('1.001939', 1).references.length, 8);
  assert(plan('2.000693', 14).rows.some(r => r.group === 13));
  assert(!plan('2.000693', 14).rows.some(r => r.group === 0));
});

test('tự nộp hoặc ủy quyền đều giữ nhóm chung, mục cốt lõi không thể bỏ qua', () => {
  const direct = plan('1.001612', -1), proxy = plan('1.001612', 2);
  assert.equal(direct.rows.length, 2);
  assert(!direct.rows[0].canSkip);
  assert.deepEqual(proxy.rows.slice(0, 2), direct.rows);
  assert.deepEqual(proxy.rows.map(r => r.group), [0, 0, 2, 2]);
  assert(proxy.rows.slice(2).every(r => !r.canSkip));
  assert.equal(plan('1.012786', 0).rows.filter(r => r.canSkip).length, 1);
  assert(plan('1.115971', 0).notes.some(n => n.includes('ngoại giao')));
});

test('một trong bốn giấy tờ chỉ tính một lần, phải chọn đúng loại và có minh chứng', () => {
  const selected = plan('1.001667', 1);
  const [row] = selected.rows;
  assert.equal(selected.rows.length, 1);
  assert.equal(row.alternatives?.length, 4);
  assert(!row.canSkip);
  for (const choice of [undefined, -1, 4, 0.5]) assert(!complete(row, { status: 'paper', choice, files: [] }));
  assert(!complete(row, { status: 'selected', choice: 1, files: [] }));
  const data: Dossier = { [row.key]: { status: 'paper', choice: 1, files: [] } };
  assert(progress([row], data).ready);
  assert.equal(choiceLabel(row, data[row.key]), 'Giấy ra viện');
  const summary = listing('Thử', '1.001667', '', '', selected.rows, data, selected.attention);
  assert.match(summary, /Giấy ra viện/);
  assert.match(summary, /01B-HSB/);
  assert.doesNotMatch(summary, /Tóm tắt hồ sơ bệnh án/);
});

test('khôi phục đúng phương án và đúng giấy tờ đã chọn nhưng yêu cầu xác nhận lại', async () => {
  const item = lookup('1.001667');
  const password = 'Test-kich-ban-2026';
  const [row] = planFor(item, 1, 'paper').rows;
  for (const status of ['selected', 'paper'] as const) {
    const dossier: Dossier = { [row.key]: { status, choice: 0, files: [] } };
    const saved = await saveBackup({ item, channel: 'paper', caseId: 1, dossier }, password);
    const result = await openBackup(saved, password, async () => item);
    assert.equal(result.caseId, 1);
    assert.equal(result.dossier[row.key].choice, 0);
    assert.equal(result.dossier[row.key].status, status === 'paper' ? 'recheck' : 'selected');
    assert(!progress([row], result.dossier).ready);
  }
  await assert.rejects(saveBackup({ item, channel: 'paper', caseId: 1, dossier: {
    [row.key]: { status: 'paper', choice: 8, files: [] },
  } }, password));
});

test('lỗi ở nguồn bị chặn hoặc cảnh báo, mẫu cũ không được áp dụng khi đổi thứ tự nguồn', () => {
  const item = structuredClone(lookup('1.002759'));
  item.detail!.dossiers.reverse();
  const old = planFor(item, 1, 'paper');
  assert(old.outdated && old.attention.length);
  assert(!old.groupOptions.length);
  const identity = plan('3.000228', 0);
  assert(identity.notes.some(n => n.includes('mẫu con dấu')));
  assert(!identity.rows.some(r => r.label.includes('con dấu')));
  assert(identity.attention.length);
  for (const code of ['1.116027', '1.014396', '1.014565', '1.010826']) {
    const row = plan(code).rows.find(r => r.blocked)!;
    assert(row && !row.canSkip);
    assert(!complete(row, { status: 'paper', files: [] }));
  }
});
