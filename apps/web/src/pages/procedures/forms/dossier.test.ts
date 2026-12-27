import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { caseCount, listing, planFor, progress, situational, type Dossier } from './dossier';
import type { Procedure } from '../types';
import type { Declaration } from './schema';
import { attachForms } from './useDeclarations';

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
  for (const row of others) if (/trường hợp|nếu có/.test(row.label) && !row.always) assert(situational(row), row.label);
  assert(others.some(row => !situational(row)));
  // Mỗi nhóm một đơn riêng thì người khai vẫn được loại nhóm không dùng.
  const split = planFor(lookup('1.001699'), null, 'paper').rows;
  assert.equal(caseCount(split), 2);
  assert(split.every(row => row.canSkip));
});

test('sang tên nhà đất: đơn, giấy chứng nhận và hợp đồng là giấy chính, giấy khác ghi rõ khi nào nộp', () => {
  const { rows } = planFor(lookup('1.115924'), null, 'paper');
  assert.deepEqual(rows.filter(row => !situational(row)).map(row => row.label.split(' ').slice(0, 4).join(' ')),
    ['Đơn đăng ký biến', 'Giấy chứng nhận đã', 'Hợp đồng hoặc văn']);
  for (const start of ['Giấy chứng nhận đăng ký doanh nghiệp', 'Mảnh trích đo', 'Văn bản của cơ quan có thẩm quyền']) {
    assert(rows.find(row => row.label.startsWith(start))?.audience, start);
  }
});

test('câu quy định cho một hoàn cảnh không biến giấy chính thành giấy tùy trường hợp', () => {
  const flagged = (code: string, start: string) => {
    const row = planFor(lookup(code), null, 'paper').rows.find(item => item.label.startsWith(start));
    assert(row, code + ' ' + start);
    return situational(row);
  };
  for (const [code, start] of [['1.115978', 'Giấy khám sức khỏe'], ['2.000884', '+ Giấy tờ, văn bản'], ['1.014036', 'Bản chính tờ khai']]) {
    assert.equal(flagged(code, start), false, code);
  }
  for (const [code, start] of [['3.000333', 'Văn bản ủy quyền'], ['2.000575', 'Bản sao văn bản ủy quyền'], ['2.000806', 'Công dân Việt Nam là công chức']]) {
    assert.equal(flagged(code, start), true, code);
  }
});

test('câu nói rõ không phải nộp là ghi chú, không phải giấy tờ', () => {
  const { rows, notes } = planFor(lookup('1.007695'), null, 'paper');
  assert(!rows.some(row => /không phải nộp/.test(row.label)) && notes.some(note => /không phải nộp Giấy chứng nhận/.test(note)));
});

test('phiếu lý lịch tư pháp chỉ hiện mẫu của cách nộp đang chọn', () => {
  const forms = (channel: 'paper' | 'online') => planFor(lookup('3.000333'), null, channel).rows.filter(row => /^(?:Tờ khai|Mẫu điện tử)/.test(row.label));
  const [own, proxy, ...rest] = forms('paper');
  assert(/Mẫu số 01/.test(own.label) && !situational(own) && situational(proxy) && !rest.length);
  const online = forms('online');
  assert(online.length === 1 && online[0].portal && online[0].alternatives?.length === 2);
});

test('giấy chứng sinh và giấy báo tử là giấy tờ chính dù nguồn kèm cách thay thế', () => {
  const find = (code: string, start: string) => planFor(lookup(code), null, 'paper').rows.find(row => row.label.startsWith(start))!;
  assert(!situational(find('1.001193', 'Giấy chứng sinh')));
  assert(!situational(find('1.000656', 'Giấy báo tử')));
  assert(situational(find('1.001193', 'Văn bản ủy quyền')));
  assert.match(planFor(lookup('1.001193'), null, 'paper').rows[1].label, /^Giấy chứng sinh/);
  assert(situational(find('1.001193', 'Giấy tờ có giá trị chứng minh thông tin về cư trú')));
});

test('trợ cấp xã hội có hai tờ khai cho hai người, chỉ cần tờ của mình', () => {
  const item = lookup('1.116909');
  const { rows } = planFor(item, null, 'paper');
  const forms = new Map(rows.map((row, i) => [row.key, { id: 'tgxh-' + (i + 1) } as Declaration]));
  const attached = attachForms(rows, { forms, locked: new Map(), reasons: [], failed: false }, {}, {}, false, item.code);
  assert.equal(attached.length, 2);
  assert(attached.every(row => row.form && row.canSkip && row.audience && situational(row)));
  assert(attachForms(rows, { forms, locked: new Map(), reasons: [], failed: false }, {}).every(row => !row.canSkip));
});
