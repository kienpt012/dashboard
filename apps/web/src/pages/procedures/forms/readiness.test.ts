import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { Detail, Procedure } from '../types';
import { formId, groups, templates, today, type Template, type Values } from './model';
import { matchingRows, reviewIssues } from './readiness';

const expected: Record<string, string[]> = {
  '1.001456': ['0-1'], '1.001471': ['1-6'],
  '1.116789': ['0-0', '1-0', '2-0', '3-0', '4-0', '6-0', '7-0', '9-0'],
  '1.116788': ['0-0', '1-0', '2-0', '3-0', '4-0', '5-0', '6-0', '7-3', '8-0', '9-0', '10-0', '11-0'],
  '1.010041': ['0-0'], '1.010040': ['0-1'],
  '1.001193': ['3-1'], '1.000894': ['2-2'], '1.000656': ['3-1'],
  '1.004884': ['2-2'], '1.004746': ['2-0'], '1.005461': ['2-1'],
  '2.000635': ['3-0'], '1.004873': ['3-2'],
};

test('đối chiếu dòng tờ khai theo từng trường hợp của 14 thủ tục trong dữ liệu đã đóng gói', () => {
  const data: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString());
  const mapped = data.items.filter(item => formId(item.code, item.name));
  assert.equal(mapped.length, templates.length);
  for (const { code, name, detail } of mapped) {
    assert(detail);
    const rows = matchingRows(code, name, detail.dossiers);
    assert.deepEqual(rows, expected[code], code);
    assert(!matchingRows('0.000000', name, detail.dossiers).length);
    assert(!matchingRows(code, name + ' đã đổi tên', detail.dossiers).length);
    for (const row of rows) {
      const [i, j] = row.split('-').map(Number);
      type Paper = Detail['dossiers'][number]['documents'][number];
      const doc: Paper = detail.dossiers[i].documents[j];
      const edited = (changes: Partial<Paper> = {}, heading = ''): Detail['dossiers'] =>
        [{ name: heading, documents: [{ ...doc, ...changes }] }];
      assert.deepEqual(matchingRows(code, name, edited({ name: doc.name.normalize('NFD') })), ['0-0']);
      for (const group of [
        edited({ name: 'Giấy tờ kèm theo ' + doc.name }), edited({}, 'Lưu ý'),
        edited({ original: 2 }), edited({ original: null }), edited({ copy: 1 }),
        [{ name: '', documents: [doc, doc] }],
        edited({ name: doc.name.replace('hình thức trực tiếp', 'hình thức trực tuyến')
          .replace(/CT01/i, 'CT02').replace('TK01 ', 'TK01a ') }),
      ]) assert.deepEqual(matchingRows(code, name, group), [], code + ' ' + row);
    }
  }
});

const identity = { applicantName: 'NGƯỜI MẪU', applicantId: '000000000001', applicantDate: '1990-01-01' };
const signing = { signPlace: 'Nơi lập mẫu', signDate: '2024-11-23' };
const civil = { ...signing, agency: 'Cơ quan mẫu', copyCount: '0' };
const spouse = { husbandName: 'Người thứ hai', husbandId: '000000000002', husbandDate: '1990-02-01' };
const birth = { childEthnicity: 'Kinh', childNationality: 'Việt Nam', birthPlace: 'Nơi sinh', homeTown: 'Quê quán' };
const death = { ...identity, ...civil, relationship: 'Người thân', subjectName: 'Người được khai tử',
  subjectDate: '1930-01-01', subjectId: '000000000002', deathDate: '2024-02-02', deathPlace: 'Nơi mất' };
const samples: Record<Exclude<Template, 0>, Values> = {
  ct01: { ...identity, applicantGender: 'Nữ', agency: 'Cơ quan mẫu', request: 'Đăng ký tạm trú tại địa chỉ mẫu', role: 'Là chủ hộ' },
  tk01: { ...identity, ...signing, applicantSurname: 'HỌ', applicantGender: 'Nữ',
    birthPlace: 'Nơi sinh', applicantCurrent: 'Nơi ở', request: 'Cấp lần đầu' },
  1: { ...identity, ...civil, ...birth, role: 'Mẹ', childName: 'Tên con', childDate: '2024-11-10', childGender: 'Nam' },
  2: { ...civil, ...spouse, wifeId: identity.applicantId, wifeDate: identity.applicantDate,
    wifeName: identity.applicantName, wifeOrder: '1', husbandOrder: '1' },
  3: death,
  14: { ...identity, ...civil, ...birth, applicantGender: 'Nam', role: 'Bản thân', regAgency: 'Nơi đã đăng ký' },
  15: { ...identity, ...civil, ...spouse, role: 'Vợ', regAgency: 'Nơi đã đăng ký' },
  16: { ...death, regAgency: 'Nơi đã đăng ký' },
  18: { ...identity, ...civil, role: 'Bản thân', copyCount: '1', eventKind: 'Khai sinh', otherInfo: 'Thông tin tra cứu' },
  19: { ...identity, ...signing, agency: 'Cơ quan mẫu', role: 'Bản thân', purpose: 'Bổ sung hồ sơ' },
};

function keys(id: Exclude<Template, 0>, values: Values, groupName?: string) {
  const [, code, title] = templates.find(([template]) => template === id)!;
  const visible = groups(id, values).flatMap(g => g.fields.map(f => f.key));
  return reviewIssues(code, title, values, groupName).map(({ key, label }) => {
    assert(visible.includes(key) && label.trim(), key);
    return key;
  });
}

test('từng mẫu cần nội dung chính và chỉ báo lỗi tại ô đang hiển thị', () => {
  for (const [id, code, title] of templates) {
    assert(keys(id, {}).length, code);
    assert.deepEqual(reviewIssues(code, title, samples[id]), [], code);
    const name = id === 2 ? 'wifeName' : 'applicantName';
    assert(keys(id, { ...samples[id], [name]: '   ' }).includes(name));
    const number = id === 2 ? 'wifeId' : 'applicantId';
    assert(keys(id, { ...samples[id], [number]: '12' }).includes(number));
  }
});

test('CT01 chỉ kiểm tra người thuộc trường hợp đang khai', () => {
  const data = { ...samples.ct01, role: '' };
  assert.deepEqual(keys('ct01', data), ['role']);
  assert.deepEqual(keys('ct01', data, 'Hồ sơ gia hạn tạm trú'), []);
  assert.deepEqual(keys('ct01', { ...data, role: 'Là thành viên' }), ['ownerName', 'ownerId', 'relationship']);
  const member = { ...samples.ct01, members: '1', member1Name: 'Thành viên', member1Date: '1999-01-01',
    member1Gender: 'Nam', member1Id: '000000000002', member1Relation: 'Em' };
  assert.deepEqual(keys('ct01', member), []);
  assert.deepEqual(keys('ct01', { ...member, member1Id: identity.applicantId }), ['applicantId', 'member1Id']);
  assert.deepEqual(keys('ct01', { ...member, members: '0', member1Id: '12', ownerId: '12' }), []);
  assert.deepEqual(keys('ct01', { ...member, member1Relation: '', phone: 'abc' }), ['phone', 'member1Relation']);
});

test('TK01 không dùng địa chỉ đối chiếu chưa chọn hoặc thông tin người chưa đủ 14 tuổi', () => {
  const data = { ...samples.tk01, applicantCurrent: '', applicantQrAddress: 'Địa chỉ trên thẻ' };
  assert.deepEqual(keys('tk01', data), ['applicantPermanent']);
  assert.deepEqual(keys('tk01', { ...data, applicantTemporary: 'Địa chỉ đã chọn' }), []);
  assert.deepEqual(keys('tk01', { ...samples.tk01, applicantDate: today() }), ['applicantDate']);
  assert.deepEqual(keys('tk01', { ...samples.tk01, passportIssued: '1980-10-10', passportNumber: 'A' }), ['passportIssued']);
});

test('hộ tịch dùng đúng vai trò, giấy tờ thay thế, số bản và dữ liệu người liên quan', () => {
  assert.deepEqual(keys(1, { ...samples[1], role: 'Khác', fatherDate: '1995-01-02' }), ['relationship', 'fatherName']);
  assert.deepEqual(keys(14, { ...samples[14], childGender: 'không dùng', applicantGender: '' }), ['applicantGender']);
  assert.deepEqual(keys(15, { ...samples[15], wifeId: 'cũ' }), []);
  assert.deepEqual(keys(3, { ...samples[3], deathDate: '1929-01-01' }), ['deathDate']);
  assert.deepEqual(keys(18, { ...samples[18], copyCount: '0', otherInfo: '' }), ['regAgency', 'copyCount']);
  assert(keys(19, { ...samples[19], role: 'Người khác' }).includes('subjectName'));
  const manual = { ...samples[19], applicantId: '', applicantOther: 'Giấy tờ thay thế', applicantAddress: 'Nơi ở' };
  assert.deepEqual(keys(19, manual), ['maritalStatus']);
  assert.deepEqual(keys(19, { ...manual, maritalStatus: 'Chưa đăng ký kết hôn' }), []);
});
