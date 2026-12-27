import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import JSZip from 'jszip';
import type { CitizenIdentity } from '../identity/card';
import type { Procedure } from '../types';
import { openBackup, saveBackup } from './backup';
import { applicable } from './declarations';
import { amend, planFor, type Row } from './dossier';
import { declaredEditor } from './editor';
import { applyCard, calculate, changeValue, checkKeys, evaluate, fillWord, mergeXml, parseForm } from './engine';
import type { Declaration } from './schema';
import type { Values } from './model';
import { moneyWords } from './word';

const root = fileURLToPath(new URL('../../../../../api/data', import.meta.url));
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const buffer = (data: Buffer) => Uint8Array.from(data).buffer;
const xml = async (data: Buffer | ArrayBuffer) => (await JSZip.loadAsync(data)).file('word/document.xml')!.async('string');
const words = (source: string) => source.replace(/<w:p\b[^>]*>/g, '\n').replace(/<[^>]+>/g, '')
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
/** Chỉ còn chữ in sẵn, bỏ hàng chấm và khoảng trắng. */
const printed = (source: string) => words(source).replace(/[.…\s]+/g, '');

const forms = readdirSync(join(root, 'forms')).flatMap(id => readdirSync(join(root, 'forms', id)).map(version => {
  const dir = join(root, 'forms', id, version);
  return {
    id, version, dir,
    form: parseForm(JSON.parse(readFileSync(join(dir, 'form.json'), 'utf8'))),
    samples: JSON.parse(readFileSync(join(dir, 'samples.json'), 'utf8')) as Values[],
    source: readFileSync(join(dir, 'source.docx')), template: readFileSync(join(dir, 'template.docx')),
  };
}));
const get = (id: string) => forms.find(f => f.id === id)!;
const catalog: Procedure[] = JSON.parse(gunzipSync(readFileSync(join(root, 'procedures/catalog.json.gz'))).toString('utf8')).items;
const procedure = (code: string) => catalog.find(item => item.code === code)!;

for (const { id, version, form, samples, source, template } of forms) {
  test(id + ' ' + version + ' khớp mẫu gốc, đủ khoá và điền được trọn vẹn', async () => {
    assert.equal(form.id, id);
    assert.equal(form.version, version);
    assert.equal(form.files.source, sha256(source));
    assert.equal(form.files.template, sha256(template));
    const document = await xml(template);
    checkKeys(form, document);
    const original = await xml(source);
    assert.equal(printed(await xml(await fillWord(form, buffer(template), {}))), printed(original));
    // Bỏ mọi giá trị đã điền thì chữ còn lại phải trùng mẫu gốc.
    assert.equal(printed(document.replace(/\{\{\w+(?:\{i\}\w*)?\}\}/g, '')), printed(original));
    assert(samples.length >= 2);
    for (const values of samples) {
      const result = evaluate(form, values);
      assert.deepEqual(result.issues, []);
      assert.deepEqual(Object.keys(values).filter(k => !Object.hasOwn(result.values, k)), [], 'Dữ liệu thử có ô không dùng');
      const filled = await xml(await fillWord(form, buffer(template), values));
      assert(!filled.includes('{{'));
      const text = printed(filled).toLocaleLowerCase('vi');
      for (const { key, kind } of result.fields) {
        const value = result.values[key];
        if (!value || kind === 'choice' || kind === 'date' || kind === 'money') continue;
        assert(text.includes(value.replace(/[.…\s]+/g, '').toLocaleLowerCase('vi')), key + ' không có trong tệp Word');
      }
      // Thiếu bất kỳ ô bắt buộc nào cũng phải bị chặn.
      for (const key of result.needed) {
        assert(evaluate(form, { ...values, [key]: '' }).errors.has(key), key + ' bị bỏ trống');
      }
    }
    assert(evaluate(form, {}).issues.length > 0);
  });
}

test('mỗi mẫu gắn đúng dòng giấy tờ của danh mục', () => {
  const rows = (code: string, id: string) => procedure(code).detail!.dossiers.flatMap((g, i) =>
    g.documents.map((_, j) => i + '-' + j)).filter(key => applicable(get(id).form, procedure(code), key));
  assert.deepEqual(rows('1.001612', 'hkd-1'), ['0-0']);
  assert.deepEqual(rows('2.000720', 'hkd-2'), ['0-0', '1-0', '2-0', '3-0', '4-0']);
  assert.deepEqual(rows('1.001570', 'hkd-3'), ['0-0']);
  assert.deepEqual(rows('1.001266', 'hkd-4'), ['0-0']);
  assert.deepEqual(rows('2.000575', 'hkd-5'), ['0-0']);
  assert.deepEqual(rows('2.000575', 'hkd-3'), ['6-1', '12-1']);
  const changes = rows('2.000575', 'hkd-2');
  assert.equal(changes.length, 13);
  for (const key of changes) assert.match(procedure('2.000575').detail!.dossiers[Number(key.split('-')[0])].documents[Number(key.split('-')[1])].name, /Mẫu số 2/);
  for (const { form } of forms) for (const use of form.uses) assert(procedure(use.procedure), use.procedure);
});

test('đọc số tiền bằng chữ và không nhận số tiền sai', () => {
  assert.equal(moneyWords('150.000.000'), 'một trăm năm mươi triệu đồng');
  assert.equal(moneyWords('1000005'), 'một triệu không trăm lẻ năm đồng');
  assert.equal(moneyWords('21000'), 'hai mươi mốt nghìn đồng');
  assert.equal(moneyWords('999.999.999.999').split(' ').at(-1), 'đồng');
  for (const bad of ['', '0', '01', '1,5', '1000000000000', '-1']) assert.equal(moneyWords(bad), '');
  assert.equal(calculate({ money: 'a' }, { a: '1500000' }), '1.500.000');
  const { form, samples } = get('hkd-1');
  for (const bad of ['0', '15,5', '1.50.000', '10 triệu']) assert(evaluate(form, { ...samples[0], capital: bad }).errors.has('capital'), bad);
});

test('hkd-3 chỉ hỏi phần đã chọn và chặn ngày kết thúc trước ngày bắt đầu', () => {
  const { form, samples: [v] } = get('hkd-3');
  assert(evaluate(form, { ...v, to: '2027-01-03' }).errors.has('to'));
  assert(!evaluate(form, { ...v, to: v.from }).errors.has('to'));
  const next = changeValue(form, v, 'action', 'Tiếp tục kinh doanh trước thời hạn');
  assert.equal(next.from, undefined);
  assert.deepEqual([...evaluate(form, next).needed].filter(k => k.startsWith('resume')), ['resume', 'resumeReason']);
});

test('hkd-2 chỉ hỏi nội dung đã chọn, dùng lại chủ hộ và không ghép danh sách trước với danh sách sau', () => {
  const { form, samples: [first, second] } = get('hkd-2');
  const base = { business: first.business, code: first.code, agency: first.agency, oldCert: 'Không' };
  assert.deepEqual(evaluate(form, base).issues.map(i => i.key), ['chName']);
  assert.deepEqual(evaluate(form, { ...base, oldCert: 'Có' }).issues.some(i => i.key === 'chName'), false);
  // Chủ hộ cũ vẫn có thể là thành viên sau khi thay đổi.
  assert.equal(second.oldId, second.member1Id);
  assert.equal(evaluate(form, second).errors.size, 0);
  assert(evaluate(form, { ...second, member2Id: second.member1Id }).errors.has('member2Id'));
  assert(evaluate(form, { ...second, member1Id: second.newId }).errors.has('member1Id'));
  assert.equal(evaluate(form, second).values.headName, second.newName);
  assert(!evaluate(form, second).fields.some(f => f.key === 'headName'));
  assert(evaluate(form, { ...first, addMain: '3' }).errors.has('addMain'));
  assert(evaluate(form, { ...first, add1Code: '' }).errors.has('add1Code'));
  assert(!evaluate(form, { ...first, addMain: 'Không có', add1Code: '' }).errors.has('add1Code'));
});

test('dữ liệu nhập không tạo được khoá, thẻ XML hoặc ký tự điều khiển trong tệp Word', async () => {
  const { form, samples: [v], template } = get('hkd-5');
  const out = mergeXml(form, await xml(template), { ...v, reason: '{{code}} <w:br/> & \u0007\u202e' });
  assert(out.includes('{{code}} &lt;w:br/&gt; &amp;'));
  assert(!/[\u0007\u202e]/.test(out));
});

const card: CitizenIdentity = {
  idNumber: '000000000031', oldIdNumber: '', fullName: 'Lê Thị Thử Nghiệm', dateOfBirth: '1990-05-06', gender: 'Nữ',
  address: 'Địa chỉ giả', issueDate: '2024-01-02',
};

test('quét thẻ điền đúng người, sửa số định danh thì bỏ thông tin của thẻ cũ', () => {
  const { form, samples: [v] } = get('hkd-1');
  const owner = evaluate(form, v).sections.find(s => s.person)!.person!;
  const next = applyCard(form, {}, owner, card);
  assert.equal(next.ownerName, card.fullName);
  assert.equal(next.ownerId, card.idNumber);
  assert.equal(next.ownerDate, card.dateOfBirth);
  const edited = changeValue(form, next, 'ownerId', '000000000032');
  assert.equal(edited.ownerName, undefined);
  assert.equal(edited.ownerQrAddress, undefined);
  const editor = declaredEditor(form, '1.001612');
  assert.equal(editor.view(editor.scan({}, 'owner', card)).sections.find(s => s.person)!.person!.scope, owner.scope);
});

test('ô thiếu chỉ được nhắc khi kiểm tra, ô sai được báo ngay', () => {
  const { form } = get('hkd-1');
  const editor = declaredEditor(form, '1.001612');
  assert.match(editor.source!.label, /^Mẫu số 1, Phụ lục II, Thông tư số 68\/2025\/TT-BTC$/);
  const { sections, error, missing } = editor.view({ ownerId: '123' });
  const fields = sections.flatMap(s => s.fields);
  const id = fields.find(f => f.key === 'ownerId')!;
  const name = fields.find(f => f.key === 'ownerName')!;
  assert.equal(error(id), 'Số định danh phải có đúng 12 chữ số.');
  assert.equal(error(name), undefined);
  assert.equal(missing(name), 'Cần điền ô này.');
});

test('bản lưu .hoso của mẫu khai báo mở lại được, đổi phiên bản mẫu thì từ chối', async () => {
  const item = procedure('1.001612');
  const { form, samples: [v] } = get('hkd-1');
  const load = (d: Declaration) => async () => ({ forms: new Map([['0-0', d]]), locked: new Map<string, string>(), reasons: [] });
  const password = 'mat-khau-thu-2026';
  const saved = await saveBackup({ item, caseId: -1, channel: 'paper',
    dossier: { '0-0': { status: 'draft', files: [], values: { ...v, ownerQrAddress: 'x', thua: 'y' }, declaration: form } } }, password);
  const opened = await openBackup(saved, password, async () => item, load(form));
  const { values, status, declaration } = opened.dossier['0-0'];
  assert.equal(status, 'draft');
  assert.equal(declaration, form);
  assert.equal(values!.ownerRestored, '1');
  assert.equal(values!.thua, undefined);
  assert.equal(values!.ownerQrAddress, undefined);
  assert.deepEqual(evaluate(form, values!).values, evaluate(form, v).values);
  await assert.rejects(openBackup(saved, password, async () => item, load({ ...form, version: '2027-01-01' })), /đã thay đổi/);
  await assert.rejects(openBackup(saved, password, async () => item,
    async () => ({ forms: new Map(), locked: new Map(), reasons: [] })), /đã thay đổi/);
});

test('bản lưu .hoso giữ nguyên ngày sinh chỉ có năm hoặc tháng, năm', async () => {
  const item = procedure('1.001612');
  const { form: original, samples: [v] } = get('hkd-1');
  const form: Declaration = structuredClone(original);
  for (const field of form.sections.flatMap(s => s.fields)) if (field.label === 'Ngày sinh') field.partial = true;
  const values = { ...v, ownerDate: '1950' };
  const load = async () => ({ forms: new Map([['0-0', form]]), locked: new Map<string, string>(), reasons: [] });
  for (const ownerDate of ['1950', '1950-02']) {
    const saved = await saveBackup({ item, caseId: -1, channel: 'paper',
      dossier: { '0-0': { status: 'draft', files: [], values: { ...values, ownerDate }, declaration: form } } }, 'mat-khau-thu-2026');
    const restored = (await openBackup(saved, 'mat-khau-thu-2026', async () => item, load)).dossier['0-0'].values!;
    assert.equal(restored.ownerDate, ownerDate);
    assert.deepEqual(evaluate(form, restored).issues, []);
    assert.equal(changeValue(form, restored, 'ownerId', '000000000099').ownerDate, undefined);
  }
});

test('hai tờ khai riêng trong một hồ sơ không làm mất hiệu lực của nhau', () => {
  const item = procedure('2.000575');
  const planned = planFor(item, 6, 'paper').rows;
  const rows: Row[] = planned.map(r => r.key === '6-0' ? { ...r, form: true, declaration: get('hkd-2').form } :
    r.key === '6-1' ? { ...r, form: true, declaration: get('hkd-3').form } : r);
  const [a, b] = ['6-0', '6-1'].map(key => rows.find(r => r.key === key)!);
  assert(a && b);
  const file = new File(['x'], 'a.docx');
  const start = amend({}, a, { status: 'generated', files: [file], values: {}, declaration: a.declaration }, rows);
  const both = amend(start, b, { status: 'generated', files: [file], values: {}, declaration: b.declaration }, rows);
  assert.deepEqual([both['6-0'].status, both['6-1'].status], ['generated', 'generated']);
  const paper = amend(amend({}, a, { status: 'paper', files: [] }, rows), b, { status: 'paper', files: [] }, rows);
  assert.equal(paper['6-0'].status, 'paper');
  const other = amend({ '9-9': { status: 'verified', files: [file] } }, a, { status: 'paper', files: [] }, rows);
  assert.equal(other['9-9'].status, 'attached');
});
