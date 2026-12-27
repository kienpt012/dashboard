import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { Procedure } from '../types';
import { openBackup, saveBackup } from './backup';
import { applicable, arrange, narrow } from './declarations';
import { amend, complete, planFor, type Row } from './dossier';
import { declaredEditor } from './editor';
import { changeValue, evaluate, mergeXml, only, parseForm } from './engine';
import type { Declaration, Use } from './schema';
import type { Values } from './model';

const root = fileURLToPath(new URL('../../../../../api/data', import.meta.url));
const { items }: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync(join(root, 'procedures/catalog.json.gz'))).toString('utf8'));
const lookup = (code: string) => items.find(i => i.code === code)!;
const read = (id: string, name: string) => {
  const [version] = readdirSync(join(root, 'forms', id));
  return JSON.parse(readFileSync(join(root, 'forms', id, version, name), 'utf8'));
};
const password = 'mat-khau-thu-2026';

const item = lookup('1.001612');
const row = '0-0';
const { documents: [doc] } = item.detail!.dossiers[0];
const use: Use = { procedure: item.code, title: item.name, row: doc.name };
const kinds = ['Việc một', 'Việc hai', 'Việc ba'];
const make = (uses: object[], id = 'thu') => parseForm({
  id, version: '2025-07-01', title: 'Tờ khai thử', number: 'Mẫu số 1', issuedBy: { code: '1/2025/TT-BTP', annex: 'Phụ lục', url: 'https://vanban.chinhphu.vn/' },
  validFrom: '2025-07-01', validTo: null, files: { source: '0'.repeat(64), template: '0'.repeat(64) },
  uses, people: [], checks: [], fill: { kindText: { text: 'kind' }, oneText: { text: 'one' }, noteText: { text: 'note' } },
  sections: [{ id: 'main', title: 'Nội dung', fields: [
    { key: 'kind', label: 'Loại việc', kind: 'choice', choices: kinds, required: true },
    { key: 'one', label: 'Chi tiết việc một', kind: 'text', required: true, when: { eq: ['kind', 'Việc một'] } },
    { key: 'extra', label: 'Việc kèm theo', kind: 'choice', choices: kinds },
    { key: 'note', label: 'Ghi chú', kind: 'text' },
  ] }],
} satisfies Record<keyof Declaration, unknown>);
const limited = (...list: (string[] | undefined)[]) =>
  narrow(make(list.map(kind => ({ ...use, ...(kind ? { limits: { kind } } : {}) }))), item, row);
const field = (d: Declaration, key = 'kind') => d.sections[0].fields.find(f => f.key === key)!;

test('giới hạn lựa chọn và tên loại việc phải hợp với khai báo', () => {
  assert(make([{ ...use, option: 'Khai sinh', limits: { kind: ['Việc hai'] } }]));
  for (const limits of [{}, [], { kind: [] }, { kind: 'Việc hai' }, { kind: ['Việc hai', 'Việc hai'] }, { kind: ['Việc bốn'] },
    { note: ['Việc hai'] }, { thieu: ['Việc hai'] }, { constructor: ['Việc hai'] }]) {
    assert.throws(() => make([{ ...use, limits }]), JSON.stringify(limits));
  }
  for (const option of ['', ' ', 5, 'a'.repeat(61)]) assert.throws(() => make([{ ...use, option }]));
  const source = JSON.parse(JSON.stringify(make([use])));
  source.sections[0].fields[0].dropped = ['Việc một'];
  assert.throws(() => parseForm(source));
});

test('chỉ giữ lựa chọn của thủ tục đang mở, dòng khai báo trùng thì gộp', () => {
  assert.equal(limited(undefined).sections[0].fields[0].dropped, undefined);
  assert.deepEqual(field(limited(['Việc hai'])).choices, ['Việc hai']);
  assert.deepEqual(field(limited(['Việc hai'])).dropped, ['Việc một', 'Việc ba']);
  assert.deepEqual(field(limited(['Việc ba'], ['Việc một'])).choices, ['Việc một', 'Việc ba']);
  assert.deepEqual(field(limited(['Việc ba'], undefined)).choices, kinds);
  assert.deepEqual(field(limited(['Việc hai']), 'extra').choices, kinds);
  const form = make([{ ...use, limits: { kind: ['Việc hai'] } }]);
  assert.equal(narrow(form, lookup('1.001266'), row), form);
  assert.deepEqual(field(form).choices, kinds);
});

test('còn một lựa chọn thì điền sẵn, ghi vào Word và hiện dạng chữ', () => {
  const form = limited(['Việc một']);
  const { values, issues } = evaluate(form, {});
  assert.equal(values.kind, 'Việc một');
  assert.deepEqual(issues.map(i => i.key), ['one']);
  assert.equal(mergeXml(form, '{{kindText}}|{{oneText}}|{{noteText}}', { one: 'Chi tiết' }), 'Việc một|Chi tiết|');
  const view = declaredEditor(form, item.code).view({});
  assert.equal(view.sections[0].fields[0].fixed, 'Việc một');
  assert.equal(view.sections[0].fields[1].fixed, undefined);
  assert.equal(changeValue(form, { one: 'a' }, 'note', 'b').one, 'a');
  // Còn từ hai lựa chọn, hoặc ô không bắt buộc, thì người khai tự chọn.
  assert.equal(evaluate(limited(['Việc một', 'Việc hai']), {}).values.kind, '');
  const optional = narrow(make([{ ...use, limits: { extra: ['Việc hai'] } }]), item, row);
  assert.equal(only(field(optional, 'extra')), '');
  assert.equal(evaluate(optional, {}).values.extra, '');
});

test('giá trị cũ nay không còn được chọn thì báo ngay tại ô, chọn lại mới bỏ phần phụ thuộc', () => {
  const form = limited(['Việc hai', 'Việc ba']);
  const old = { kind: 'Việc một', one: 'Chi tiết', note: 'Giữ lại' };
  const view = declaredEditor(form, item.code).view(old);
  const [kind, one] = view.sections[0].fields;
  assert.match(view.error(kind)!, /không thuộc thủ tục này/);
  assert.equal(one.key, 'one');
  assert.deepEqual(view.issues.map(i => i.key), ['kind']);
  assert.deepEqual(changeValue(form, old, 'kind', 'Việc hai'), { kind: 'Việc hai', note: 'Giữ lại' });
  const single = declaredEditor(limited(['Việc hai']), item.code);
  assert.equal(single.view(old).sections[0].fields[0].fixed, undefined);
  assert.equal(single.view({ note: 'x' }).error(single.view({}).sections[0].fields[0]), undefined);
});

const store = async (declaration: Declaration, values: Values, open: Declaration | { id: string; label: string; declaration?: Declaration }[]) => {
  const saved = await saveBackup({ item, caseId: -1, channel: 'paper', dossier: {
    [row]: { status: 'draft', files: [], values, declaration },
  } }, password);
  const empty = { locked: new Map<string, string>(), reasons: [] };
  const result = await openBackup(saved, password, async () => item, async () => Array.isArray(open)
    ? { ...empty, forms: new Map(), options: new Map([[row, open]]) } : { ...empty, forms: new Map([[row, open]]) });
  return result.dossier[row];
};

test('bản lưu cũ mở được khi lựa chọn đã thu hẹp, không mất ô nào và lưu lại được', async () => {
  const full = make([use]);
  const old = { kind: 'Việc một', one: 'Chi tiết', note: 'Giữ lại' };
  for (const form of [limited(['Việc hai', 'Việc ba']), limited(['Việc hai'])]) {
    const state = await store(full, old, form);
    assert.deepEqual(state.values, old);
    assert.equal(state.declaration, form);
    assert.deepEqual(evaluate(form, state.values!).issues.map(i => i.key), ['kind']);
    assert.deepEqual((await store(form, state.values!, form)).values, old);
  }
  // Ô điền sẵn đi cùng bản lưu để giữ các ô phụ thuộc.
  const fixed = limited(['Việc một']);
  assert.deepEqual((await store(fixed, { one: 'Chi tiết' }, fixed)).values, { kind: 'Việc một', one: 'Chi tiết' });
  // Bản nháp cũ chưa chọn loại việc vẫn mở được dù ô nay đã có sẵn giá trị.
  assert.deepEqual((await store(full, { note: 'a' }, fixed)).values, { note: 'a' });
  // Giá trị không có trong mẫu vẫn bị từ chối.
  await assert.rejects(store(fixed, { kind: 'Việc lạ' }, fixed), /không hợp lệ/);
});

test('nhiều mẫu cùng dòng chỉ cho chọn khi mẫu nào cũng có tên loại việc riêng', () => {
  const a = make([{ ...use, option: 'Khai tử' }], 'mau-a');
  const b = make([{ ...use, option: 'Khai sinh', limits: { kind: ['Việc hai'] } }], 'mau-b');
  const plain = make([use], 'mau-c');
  const closed = { id: 'mau-d', title: 'Tờ khai khác', rows: [row], reason: 'Mẫu đang chờ rà soát.' };
  const of = (list: Declaration[], locked: typeof closed[] = []) => arrange(item, new Map([[row, list]]), locked);
  assert(applicable(a, item, row));
  const both = of([a, b]);
  assert.equal(both.forms.size, 0);
  assert.deepEqual(both.options.get(row)!.map(o => [o.id, o.label]), [['mau-a', 'Khai tử'], ['mau-b', 'Khai sinh']]);
  assert.deepEqual(field(both.options.get(row)![1].declaration!).choices, ['Việc hai']);
  for (const list of [[a, plain], [plain, plain], [a, { ...a, id: 'mau-e' }]]) {
    const result = of(list);
    assert.deepEqual([result.forms.size, result.options.size, result.unclear], [0, 0, [row]]);
  }
  assert.equal(of([a]).forms.get(row), a);
  assert.equal(of([plain], [closed]).forms.get(row), plain);
  // Mẫu bị khoá vẫn hiện kèm lý do, tránh khai nhầm sang mẫu còn lại.
  assert.deepEqual(of([a], [closed]).options.get(row)!.map(o => [o.id, o.locked]), [['mau-a', undefined], ['mau-d', 'Mẫu đang chờ rà soát.']]);
});

test('bản lưu của dòng nhiều mẫu mở lại đúng mẫu đã chọn', async () => {
  const [a, b] = [make([{ ...use, option: 'Khai tử' }], 'mau-a'), make([{ ...use, option: 'Khai sinh' }], 'mau-b')];
  const options = arrange(item, new Map([[row, [a, b]]]), []).options.get(row)!;
  const state = await store(b, { note: 'x' }, options);
  assert.equal(state.declaration!.id, 'mau-b');
  await assert.rejects(store(b, { note: 'x' }, options.slice(0, 1)), /đã thay đổi/);
  // Chọn mẫu ở dòng này không làm mất hiệu lực tờ khai khác trong hồ sơ.
  const line = (key: string): Row => ({ key, group: 0, groupName: '', label: '', counts: '', form: true, portal: false, canSkip: false, options });
  const file = new File(['x'], 'a.docx');
  const done = amend({ '1-0': { status: 'generated', files: [file], values: {}, declaration: a } }, line(row),
    { status: 'generated', files: [file], values: {}, declaration: b }, [line(row), line('1-0')]);
  assert.equal(done['1-0'].status, 'generated');
});

test('nhóm có cả tờ khai giấy và mẫu điện tử tương tác thì chỉ chuẩn bị một loại theo cách nộp', () => {
  const digital = /^[\s*•–-]*(?:mẫu (?:hộ tịch )?|tờ khai [^.;(]*)điện tử tương tác/iu;
  const written = (label: string) => /^[\s*•–-]*tờ khai/iu.test(label) && !digital.test(label);
  const shared = (rows: Row[]) => rows.slice(1).filter(r => !written(r.label)).map(r => r.key);
  let paired = 0;
  for (const each of items) {
    const both = each.detail?.dossiers.some(g => g.documents.some(d => digital.test(d.name)) && g.documents.some(d => written(d.name)));
    const paper = planFor(each, null, 'paper');
    assert.equal(paper.channels, !!both, each.code);
  
    if (!both) continue;
    const online = planFor(each, null, 'online');
    paired++;
    assert(!paper.rows.some(r => r.portal || digital.test(r.label)), each.code);
    assert.equal(online.rows.filter(r => r.portal).length, 1, each.code);
    assert(!online.rows.some(r => /^tờ khai/iu.test(r.label)), each.code);
    const [lead] = paper.rows;
    assert.match(lead.label, /^Tờ khai/, each.code);
    assert(online.rows[0].portal && !online.rows[0].canSkip, each.code);
    assert.deepEqual(shared(paper.rows), shared(online.rows), each.code);
    assert.deepEqual(paper.notes, online.notes, each.code);
    // Tờ khai giấy là mục chính. Riêng cấp bản sao trích lục, tổ chức dùng văn bản thay tờ khai; phiếu lý lịch tư pháp có tờ khai riêng cho người được ủy quyền.
    if (!['2.000635', '3.000330', '3.000333'].includes(each.code)) assert(!lead.canSkip, each.code);
  }
  assert(paired >= 10);
});

test('ghi vào sổ hộ tịch việc khác: năm mẫu điện tử là năm lựa chọn, chỉ kê khai một', () => {
  const each = lookup('2.000547');
  const [first] = planFor(each, null, 'online').rows;
  assert.equal(first.alternatives!.length, 5);
  assert(first.alternatives!.every(a => /^Mẫu hộ tịch điện tử tương tác/.test(a.label)));
  assert(!complete(first, { status: 'portal', files: [] }));
  assert(complete(first, { status: 'portal', files: [], choice: 2 }));
  assert.equal(planFor(each, null, 'paper').rows.filter(r => /^Tờ khai/.test(r.label)).length, 1);
});

test('các mẫu dùng chung chỉ hiện diện của đúng thủ tục', () => {
  const at = (id: string, code: string) => {
    const form = parseForm(read(id, 'form.json'));
    const each = lookup(code);
    const key = each.detail!.dossiers.flatMap((g, i) => g.documents.map((_, j) => i + '-' + j)).find(k => applicable(form, each, k))!;
    return narrow(form, each, key);
  };
  const choices = (id: string, code: string, key: string) => at(id, code).sections.flatMap(s => s.fields).find(f => f.key === key)!.choices!;
  assert.deepEqual(choices('tgxh-1', '1.014027', 'group'), ['Người cao tuổi xin trợ cấp hưu trí xã hội']);
  assert.equal(choices('tgxh-1', '1.116909', 'group').length, 7);
  assert.equal(choices('tgxh-3', '1.014028', 'group').length, 1);
  assert.equal(choices('tgxh-3', '1.116910', 'group').length, 5);
  assert.deepEqual(choices('tgxh-4', '1.116908', 'group'), ['Người cần bảo vệ khẩn cấp']);
  assert(!choices('tgxh-4', '1.116907', 'group').includes('Người cần bảo vệ khẩn cấp'));
  assert(!choices('kt-1', '1.001699', 'kind').includes('Cấp đổi Giấy xác nhận khuyết tật'));
  assert.deepEqual(choices('kt-1', '1.001653', 'kind'), ['Cấp lại Giấy xác nhận khuyết tật', 'Cấp đổi Giấy xác nhận khuyết tật']);
  assert(choices('xd-1', '1.013225', 'work').every(c => !/sửa chữa|Di dời/.test(c)));
  assert(choices('xd-1', '1.013229', 'work').every(c => !/xây mới|Di dời/.test(c)));
  assert.deepEqual(choices('xd-1', '1.013232', 'work'), ['Di dời công trình']);
  for (const [i, code] of ['1.013226', '1.013227', '1.013228'].entries()) {
    assert.deepEqual(choices('xd-2', code, 'ask'), [['Điều chỉnh', 'Gia hạn', 'Cấp lại'][i] + ' giấy phép xây dựng']);
  }
  // Mỗi thủ tục của các mẫu có giới hạn đều còn ít nhất một bộ dữ liệu khai trọn được.
  for (const id of readdirSync(join(root, 'forms'))) {
    const form: Declaration = read(id, 'form.json');
    if (!form.uses.some(u => u.limits)) continue;
    const samples: Values[] = read(id, 'samples.json');
    for (const code of new Set(form.uses.map(u => u.procedure))) {
      const d = at(id, code);
      assert(samples.some(s => !evaluate(d, s).issues.length), id + ' ' + code);
    }
  }
});
