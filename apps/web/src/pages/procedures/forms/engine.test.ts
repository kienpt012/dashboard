import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CitizenIdentity } from '../identity/card';
import { applyCard, calculate, changeValue, decide, evaluate, matches, parseForm } from './engine';
import { span, type Condition, type Field } from './schema';

const person = (key: string): Field[] => [
  { key: key + 'Name', label: 'Họ và tên', kind: 'name', required: true },
  { key: key + 'Date', label: 'Ngày sinh', kind: 'date', partial: true, required: true },
  { key: key + 'Id', label: 'Số định danh', kind: 'id' },
];
const source = {
  id: 'thu-1', version: '2026-01-01', title: 'Tờ khai thử', number: 'Mẫu số 1',
  issuedBy: { code: '1/2026/TT-BTC', annex: 'Phụ lục', url: 'https://congbao.chinhphu.vn/thu' },
  validFrom: '2026-01-01', validTo: null, files: { source: 'a'.repeat(64), template: 'b'.repeat(64) },
  uses: [{ procedure: '1.001612', title: 'Thử', row: 'Tờ khai' }],
  people: [
    { key: 'old', label: 'Người khai', card: true, scope: 'passport', addresses: ['oldHome'] },
    { key: 'head', label: 'Chủ hộ', card: true, share: { when: { eq: ['same', 'Có'] }, fields: { headName: 'oldName', headDate: 'oldDate' } } },
  ],
  sections: [
    { id: 'old', title: 'Người khai', person: 'old', fields: [...person('old'),
      { key: 'oldIssued', label: 'Ngày cấp', kind: 'date' }, { key: 'oldHome', label: 'Nơi cư trú', kind: 'address' },
      { key: 'signDate', label: 'Ngày lập', kind: 'date' },
      { key: 'same', label: 'Người khai là chủ hộ?', kind: 'choice', choices: ['Có', 'Không'] }] as Field[] },
    { id: 'head', title: 'Chủ hộ', person: 'head', fields: person('head') },
    { id: 'adult', title: 'Người lớn', when: { ageAtLeast: ['oldDate', 18, 'signDate'] },
      fields: [{ key: 'job', label: 'Nghề nghiệp', kind: 'text', required: true }] as Field[] },
  ],
  checks: [
    { field: 'oldIssued', unless: { not: { before: ['oldIssued', 'oldDate'] } }, message: 'Cấp trước ngày sinh.' },
    { field: 'signDate', when: { filled: 'signDate' }, unless: { ageAtLeast: ['oldDate', 14, 'signDate'] }, message: 'Chưa đủ 14 tuổi.' },
  ],
  fill: { birthDay: { datePart: ['oldDate', 'day'], blank: '....' }, headBirth: { date: 'headDate' } },
};
const form = parseForm(source);
const base = { oldName: 'Nguyễn Văn Thử', oldDate: '1950', same: 'Có', signDate: '2026-12-24', job: 'Nghỉ hưu' };

test('ngày khai thiếu trải đúng từ ngày đầu đến ngày cuối', () => {
  assert.deepEqual(span('1950'), ['1950-01-01', '1950-12-31']);
  assert.deepEqual(span('1952-02'), ['1952-02-01', '1952-02-29']);
  assert.deepEqual(span('1950-02-03'), ['1950-02-03', '1950-02-03']);
  for (const bad of ['', '195', '1950-13', '1950-00', '-02', '1950-02-30', '1950-2']) assert.equal(span(bad), undefined, bad);
});

test('tuổi và thứ tự ngày chỉ kết luận khi mọi ngày có thể đều cho cùng kết quả', () => {
  const age = (birth: string, years: number, at = '2026-12-24') => decide({ ageAtLeast: ['a', years, 'b'] }, { a: birth, b: at });
  assert.deepEqual(['1950', '1951', '1952'].map(y => age(y, 75)), [true, undefined, false]);
  assert.deepEqual(['1951-11', '1951-12', '1952-01'].map(y => age(y, 75)), [true, undefined, false]);
  assert.equal(age('1951', 75, '2026-12-31'), true);
  assert.equal(age('1951', 75, '2026'), undefined);
  assert.deepEqual([age('1951-12-24', 75), age('1951-12-25', 75), age('', 75)], [true, false, false]);
  const before = (a: string, b: string) => decide({ before: ['a', 'b'] }, { a, b });
  assert.deepEqual([before('1950', '1951-01-01'), before('1950', '1950-06-01'), before('1950', '1950-01-01'), before('1950', '')],
    [true, undefined, false, false]);
  // Điều kiện ghép giữ nguyên phần chưa rõ, trừ khi vế còn lại đã đủ quyết định.
  const unsure: Condition = { ageAtLeast: ['a', 75, 'b'] };
  const v = { a: '1951', b: '2026-12-24' };
  assert.equal(decide({ not: unsure }, v), undefined);
  assert.equal(decide({ all: [unsure, { filled: 'c' }] }, v), false);
  assert.equal(decide({ any: [unsure, { filled: 'a' }] }, v), true);
  assert.equal(decide({ any: [unsure, { filled: 'c' }] }, v), undefined);
  assert.equal(matches({ not: unsure }, v), false);
});

test('ô ngày cho khai thiếu nhận tháng, năm hoặc năm; ô ngày thường vẫn đòi đủ ngày', () => {
  const error = (value: string) => evaluate(form, { ...base, oldDate: value }).errors.get('oldDate');
  for (const ok of ['1950', '1950-02', '1950-02-03']) assert.equal(error(ok), undefined, ok);
  for (const bad of ['195', '-02', '1950-13', '1799', '9999', '1950-02-30', 'abcd']) assert.match(error(bad)!, /^Kiểm tra/, bad);
  assert.equal(error(''), 'Cần điền ô này.');
  assert(evaluate(form, { ...base, signDate: '2026' }).errors.has('signDate'));
  assert.deepEqual(evaluate(form, base).issues, []);
});

test('chưa rõ tuổi thì vẫn cho khai nhưng không bắt buộc và không báo sai', () => {
  const view = (oldDate: string) => evaluate(form, { ...base, oldDate, job: '' });
  assert(view('1950').needed.has('job'));
  const unsure = view('2008');
  assert.equal(decide({ ageAtLeast: ['oldDate', 18, 'signDate'] }, { ...base, oldDate: '2008' }), undefined);
  assert(unsure.fields.some(f => f.key === 'job') && !unsure.needed.has('job'));
  assert(!view('2009').fields.some(f => f.key === 'job'));
  assert(!view('2012').errors.has('signDate'));
  assert.equal(view('2013').errors.get('signDate'), 'Chưa đủ 14 tuổi.');
  assert.equal(evaluate(form, { ...base, oldIssued: '1949-05-06' }).errors.get('oldIssued'), 'Cấp trước ngày sinh.');
  assert(!evaluate(form, { ...base, oldIssued: '1950-05-06' }).errors.has('oldIssued'));
});

test('phần ngày không có thì giữ chỗ trống của mẫu', () => {
  const fill = (m: Parameters<typeof calculate>[0], a: string) => calculate(m, { a });
  const parts = (a: string) => (['day', 'month', 'year'] as const).map(p => fill({ datePart: ['a', p], blank: '....' }, a));
  assert.deepEqual(parts('1950'), ['....', '....', '1950']);
  assert.deepEqual(parts('1950-02'), ['....', '02', '1950']);
  assert.deepEqual(['1950', '1950-02', '1950-02-03'].map(a => fill({ date: 'a' }, a)), ['1950', '02/1950', '03/02/1950']);
  assert.equal(fill({ dateText: 'a' }, '1950'), 'ngày …… tháng …… năm 1950');
  assert.equal(fill({ dateWords: 'a' }, '1950'), 'Năm một nghìn chín trăm năm mươi');
  assert.equal(fill({ dateWords: 'a' }, '1950-02'), 'Tháng hai năm một nghìn chín trăm năm mươi');
});

const card: CitizenIdentity = { idNumber: '000000000031', oldIdNumber: '', fullName: 'Nguyễn Văn Thử', dateOfBirth: '1950-05-06',
  gender: 'Nam', address: 'Địa chỉ trên thẻ', issueDate: '' };

test('quét thẻ, đổi địa chỉ, sửa số định danh và dùng lại người khai đều đúng khi chỉ có năm sinh', () => {
  assert.equal(evaluate(form, base).values.headDate, '1950');
  const old = evaluate(form, base).sections[0].person!;
  const scanned = applyCard(form, { ...base, oldIssued: '2024-01-02' }, old, card);
  assert.equal(scanned.oldDate, '1950-05-06');
  // Thẻ gửi kèm phạm vi hẹp không xoá nội dung đã khai của đúng người đó.
  assert.equal(scanned.oldIssued, '2024-01-02');
  assert.equal(applyCard(form, base, old, { ...card, dateOfBirth: '' }).oldDate, '1950');
  assert.equal(applyCard(form, { ...base, oldId: '000000000099' }, old, { ...card, dateOfBirth: '' }).oldDate, '');
  const typed = changeValue(form, changeValue(form, scanned, 'oldDate', '1950'), 'oldHome', card.address);
  assert.deepEqual([typed.oldDate, typed.oldHome], ['1950', card.address]);
  assert.equal(changeValue(form, typed, 'oldHome', 'Nơi khác').oldDate, '1950');
  const other = changeValue(form, typed, 'oldId', '000000000032');
  assert.deepEqual([other.oldDate, other.oldName, other.oldHome], [undefined, undefined, undefined]);
});

const extra = parseForm({ ...source, people: [], checks: [], fill: { monthText: { date: 'worked' }, yearText: { text: 'since' } }, sections: [
  { id: 'more', title: 'Mục', fields: [
    { key: 'worked', label: 'Làm việc từ', kind: 'month' }, { key: 'since', label: 'Hưởng từ năm', kind: 'year' },
    { key: 'until', label: 'Đến năm', kind: 'year', allowFuture: true }, { key: 'pay', label: 'Thu nhập', kind: 'money' },
    { key: 'people', label: 'Số người', kind: 'count', allowZero: true },
    { key: 'proof', label: 'Nguồn thu', kind: 'text', when: { atLeast: ['pay', 1500000] } }] }] });

test('ô tháng, năm và ô năm chỉ nhận giá trị đủ và hợp lý', () => {
  const error = (key: string, value: string) => evaluate(extra, { [key]: value }).errors.get(key);
  for (const [key, value] of [['worked', '2020-07'], ['since', '1999'], ['until', '2030']]) assert.equal(error(key, value), undefined, value);
  for (const [key, value] of [['worked', '2020'], ['worked', '2020-13'], ['worked', '2020-07-01'], ['worked', '2999-01'], ['since', '99'],
    ['since', '1799'], ['since', '2999'], ['since', '2020-07'], ['until', '2999']]) assert.match(error(key, value)!, /^Kiểm tra/, value);
  assert.equal(calculate(extra.fill.monthText, { worked: '2020-07' }), '07/2020');
  assert.equal(calculate(extra.fill.yearText, { since: '1999' }), '1999');
  assert.equal(calculate({ datePart: ['worked', 'month'] }, { worked: '2020-07' }), '07');
});

test('so sánh số tiền và số lượng bằng giá trị số', () => {
  const shown = (pay: string) => evaluate(extra, { pay }).fields.some(f => f.key === 'proof');
  assert.deepEqual(['1500000', '1.500.000', '12000000', '1499999', '900000', '', 'abc'].map(shown), [true, true, true, false, false, false, false]);
  assert.equal(matches({ atLeast: ['people', 0] }, { people: '0' }), true);
  assert.equal(matches({ atLeast: ['people', 0] }, {}), false);
});

test('khai báo sai loại ô bị từ chối', () => {
  const broken = (change: (d: typeof source) => void) => {
    const d = structuredClone(source);
    change(d);
    return () => parseForm(d);
  };
  assert.throws(broken(d => { d.sections[0].fields[0].partial = true; }), /oldName/);
  assert.throws(broken(d => { d.sections[0].fields[1].partial = undefined; }), /dùng chung/);
  const wrong = (when: Condition) => () => parseForm({ ...source, checks: [{ field: 'oldName', unless: when, message: 'Sai.' }] });
  for (const c of [{ atLeast: ['oldName', 1] }, { atLeast: ['oldName'] }]) assert.throws(wrong(c as Condition), /atLeast/);
  const amount = (n: number) => () => parseForm({ ...extra, checks: [{ field: 'pay', unless: { atLeast: ['pay', n] }, message: 'Sai.' }] });
  assert.doesNotThrow(amount(1));
  for (const n of [-1, 1.5, NaN]) assert.throws(amount(n), /atLeast/);
});

test('tách họ với chữ đệm và tên, họ ghép theo số chữ đã chọn', () => {
  const split = (name: string, count = '') => (['family', 'given'] as const).map(part =>
    calculate({ namePart: ['name', part, 'count'] }, { name, count }));
  assert.deepEqual(split('Nguyễn Thị  Mẫu'), ['NGUYỄN', 'THỊ MẪU']);
  assert.deepEqual(split('Tôn Nữ Mẫu Giả', '2'), ['TÔN NỮ', 'MẪU GIẢ']);
  assert.deepEqual(split('Mẫu', '2'), ['', 'MẪU']);
  assert.deepEqual(split(''), ['', '']);
  const fill = (name: string) => () => parseForm({ ...source, fill: { ...source.fill, family: { namePart: [name, 'family'] } } });
  assert.doesNotThrow(fill('oldName'));
  assert.throws(fill('oldDate'), /namePart/);
});
