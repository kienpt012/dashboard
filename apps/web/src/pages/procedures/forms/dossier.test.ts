import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { caseCount, listing, planFor, progress, situational, type Dossier } from './dossier';
import type { Procedure } from '../types';

const { items }: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString());
const lookup = (code: string) => items.find(i => i.code === code)!;
const residence = lookup('1.116789');
const blank = planFor(residence, null, 'paper');

test('chỉ chọn nhóm tạm trú phù hợp, tách trường hợp khai theo danh sách', () => {
  assert.equal(blank.rows.length, 0);
  assert.equal(blank.groupOptions.length, 10);
  const rent = planFor(residence, 3, 'paper');
  assert.equal(rent.target?.key, '3-0');
  assert.deepEqual(rent.rows.map(r => r.key), ['3-0', '3-1']);
  assert(!rent.rows.some(r => r.canSkip));
  assert(!planFor(residence, 5, 'paper').target);
  assert(!planFor(residence, 8, 'paper').target);
  assert.equal(planFor(residence, 6, 'paper').target?.key, '6-0');
});

test('nháp, gắn tệp chưa xác nhận, bỏ qua mục chính hoặc tệp bị gỡ không được tính đủ', () => {
  const { rows } = planFor(residence, 3, 'paper');
  const file = new File(['file'], 'mau.docx');
  const data: Dossier = { '3-0': { status: 'draft', files: [] }, '3-1': { status: 'attached', files: [file] } };
  assert.equal(progress(rows, data).done, 0);
  data['3-0'] = { status: 'generated', files: [file] };
  assert.equal(progress(rows, data).done, 1);
  data['3-1'] = { status: 'skipped', files: [], reason: 'thử' };
  assert(!progress(rows, data).ready);
  data['3-1'] = { status: 'paper', files: [] };
  assert(progress(rows, data).ready);
  data['3-0'].files = [];
  assert(!progress(rows, data).ready);
  assert(!progress([], data).ready);
  assert.equal(progress(planFor(residence, 1, 'paper').rows, data).done, 0);
});

test('tờ khai hộ tịch trực tiếp và trực tuyến loại trừ nhau, ghi chú riêng khỏi giấy tờ', () => {
  const item = lookup('1.001193');
  const a = planFor(item, null, 'paper');
  const b = planFor(item, null, 'online');
  assert(a.notes.length >= 19);
  assert(a.target && a.channels && b.channels);
  assert(!b.target);
  assert(!a.rows.some(r => r.label.startsWith('Mẫu hộ tịch điện tử')));
  assert(b.rows.some(r => r.label.startsWith('Mẫu hộ tịch điện tử')));
  assert(!b.rows.some(r => r.key === a.target?.key));
  assert(!a.rows.some(r => /giấy tờ sau$/.test(r.label)));
  const row = a.rows.find(r => r.canSkip)!;
  const d: Dossier = { [row.key]: { status: 'skipped', files: [], reason: '  ' } };
  assert.equal(progress([row], d).skipped, 0);
  d[row.key].reason = 'Đã kiểm tra';
  assert.equal(progress([row], d).skipped, 1);
  assert(!progress([row], d).ready);
});

test('danh sách tự kiểm tra chỉ xuất tệp và ghi chú của các mục hiện tại', () => {
  const rows = planFor(residence, 3, 'paper').rows;
  const dossier: Dossier = {
    '3-0': { status: 'generated', files: [new File(['a'], 'CT01.docx')], values: { applicantName: 'Dữ liệu thử' } },
    '1-0': { status: 'verified', files: [new File(['b'], 'Khac.docx')] },
  };
  const summary = listing(residence.name, residence.code, residence.url, 'Thuê nhà', rows, dossier);
  assert(summary.includes('CT01.docx') && summary.includes('Chưa chuẩn bị'));
  assert(!summary.includes('Dữ liệu thử') && !summary.includes('Khac.docx'));
});

test('đơn duy nhất luôn phải nộp, giấy tờ có điều kiện được ghi là tùy trường hợp', () => {
  const { rows } = planFor(lookup('1.115924'), null, 'paper');
  const [request, ...others] = rows;
  assert.match(request.label, /^Đơn đăng ký biến động/);
  assert(!request.canSkip && !situational(request));
  assert.equal(progress(rows, { [request.key]: { status: 'skipped', files: [], reason: 'thử' } }).skipped, 0);
  for (const row of others) if (/trường hợp|nếu có/.test(row.label)) assert(situational(row), row.label);
  assert(others.some(row => !situational(row)));
  // Mỗi nhóm một đơn riêng thì người khai vẫn được loại nhóm không dùng.
  const split = planFor(lookup('1.001699'), null, 'paper').rows;
  assert.equal(caseCount(split), 2);
  assert(split.every(row => row.canSkip));
});
