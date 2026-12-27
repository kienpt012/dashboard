import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseCard } from '../identity/card';
import { applyIdentity, groups, templates, type Template, type Values } from './model';
import { reviewIssues } from './readiness';
import { dateWords } from './word';

function problem(id: Exclude<Template, 0>, values: Values, key: string) {
  const [, code, title] = templates.find(([form]) => id === form)!;
  const fields = groups(id, values).flatMap(section => section.fields.map(field => field.key));
  const issues = reviewIssues(code, title, values);
  assert(issues.every(issue => fields.includes(issue.key)));
  assert.equal(new Set(issues.map(issue => issue.key)).size, issues.length);
  return issues.find(issue => issue.key === key)?.label;
}

const qr = parseCard('000000000000|000000000|NGƯỜI THỬ NGHIỆM|29022000|Nữ|Phường Thử Nghiệm|02022022')!;
const resident = applyIdentity('ct01', {
  role: 'Là chủ hộ', agency: 'Công an phường Thử Nghiệm', request: 'Đăng ký tạm trú tại địa chỉ thử',
}, 'applicant', qr);

test('CT01 giữ dữ liệu QR thử nghiệm và không dùng số để suy đoán ngày sinh hay giới tính', () => {
  const [, code, title] = templates.find(([, c]) => c === '1.116789')!;
  assert.deepEqual(reviewIssues(code, title, resident, 'Đăng ký tạm trú tại chỗ ở do thuê, mượn'), []);
  assert(problem('ct01', { ...resident, request: '… …' }, 'request'));
  assert(problem('ct01', { ...resident, agency: '{{agency}}' }, 'agency'));
  assert(problem('ct01', { ...resident, applicantName: 'Họ và tên' }, 'applicantName'));
  assert(problem('ct01', { ...resident, applicantName: '1234' }, 'applicantName'));
  assert(!problem('ct01', { ...resident, applicantName: 'H’Mai' }, 'applicantName'));
});

test('CT01 không cho khai hai chủ hộ hoặc dùng cùng số định danh cho hai người', () => {
  const values = { ...resident, role: 'Là thành viên', ownerName: 'Người thứ hai', ownerId: '000000000001' };
  assert(problem('ct01', { ...values, relationship: 'Là chủ hộ' }, 'relationship'));
  assert(!problem('ct01', { ...values, relationship: 'Con chủ hộ' }, 'relationship'));
  assert(problem('ct01', { ...values, ownerId: ' 000000000000 ' }, 'ownerId'));
  assert(problem('ct01', { ...resident, members: '1', member1Relation: 'Chủ hộ' }, 'member1Relation'));
  assert(!problem('ct01', { ...resident, members: '0', member1Relation: 'Chủ hộ' }, 'member1Relation'));
});

test('TK01 đối chiếu tuổi ở ngày lập và thời điểm cấp hộ chiếu cũ', () => {
  const values = { applicantDate: '2001-01-02', signDate: '2015-01-01' };
  assert.match(problem('tk01', values, 'signDate')!, /14 tuổi/);
  assert(!problem('tk01', { ...values, signDate: '2015-01-02' }, 'signDate'));
  assert(problem('tk01', { ...values, passportIssued: '2001-01-01' }, 'passportIssued'));
  assert(problem('tk01', { ...values, signDate: '2016-01-02', passportIssued: '2016-02-01' }, 'signDate'));
  assert(problem('tk01', { ...values, fatherDate: '1970-02-02' }, 'fatherName'));
  assert(problem('tk01', { ...values, motherDate: '2002-12-12' }, 'motherDate'));
});

test('ngày sinh của con dùng đúng vai trò và không lẫn ngày đăng ký kết hôn của cha mẹ', () => {
  const birth = { role: 'Mẹ', applicantDate: '1981-01-01', childDate: '2013-09-26', regDate: '2009-05-01' };
  assert(!problem(1, birth, 'regDate'));
  assert(problem(14, birth, 'regDate'));
  assert(problem(1, { ...birth, applicantDate: birth.childDate }, 'applicantDate'));
  assert(problem(1, { ...birth, fatherDate: '2019-10-01' }, 'fatherDate'));
  const self = { ...birth, role: 'Bản thân', childDate: '1901-01-01' };
  assert(!problem(14, self, 'regDate'));
  assert(problem(14, { ...self, motherDate: '1990-10-01' }, 'motherDate'));
  assert(problem(14, { ...self, childWords: dateWords(self.childDate) }, 'childWords'));
  assert(!problem(14, { ...self, childWords: dateWords(self.applicantDate) }, 'childWords'));
});

test('ngày bằng chữ chấp nhận để trống hoặc cách viết tương đương', () => {
  const entered = (childWords: string) => problem(1, { childDate: '2005-04-04', childWords }, 'childWords');
  assert(!entered(''));
  assert(!entered('Ngày mùng bốn tháng bốn năm hai ngàn không trăm linh năm.'));
  assert(!entered('Ngày bốn tháng bốn năm hai nghìn lẻ năm'));
  assert(!entered(dateWords('2005-04-04')));
  assert(entered(dateWords('2005-04-05')));
  assert(entered('04/04/2005'));
});

test('khai tử đối chiếu ngày mất, giấy báo tử và thời điểm lập hồ sơ', () => {
  for (const id of [3, 16] as const) {
    const death = { subjectDate: '1930-12-14', deathDate: '2018-05-10', subjectId: '000000000002' };
    assert(problem(id, { ...death, subjectIssued: '2018-05-11' }, 'subjectIssued'));
    assert(problem(id, { ...death, regDate: '2018-05-09' }, 'regDate'));
    assert(!problem(id, { ...death, regDate: death.deathDate }, 'regDate'));
    assert(problem(id, { ...death, signDate: '2018-05-09' }, 'signDate'));
    assert(problem(id, { ...death, deathTime: '25:00' }, 'deathTime'));
    assert(problem(id, { ...death, relationship: 'Bản thân' }, 'relationship'));
  }
});

test('mẫu kết hôn, trích lục và xác nhận dùng ngày của đúng người đang kê khai', () => {
  assert(problem(2, { wifeDate: '1985-02-12', signDate: '1980-03-03' }, 'signDate'));
  const married = { role: 'Chồng', applicantDate: '1985-02-12', wifeDate: '1980-03-03', regDate: '1983-05-05' };
  assert(problem(15, married, 'regDate'));
  assert(!problem(15, { ...married, regDate: '2018-05-11', husbandDate: '2023-05-11' }, 'regDate'));
  assert(problem(18, { ...married, role: 'Bản thân' }, 'regDate'));
  assert(!problem(18, { ...married, role: 'Người khác', subjectDate: '1960-12-10' }, 'regDate'));
  assert(problem(19, { role: 'Người khác', relationship: 'Bản thân' }, 'relationship'));
  assert(!problem(19, { role: 'Bản thân', relationship: 'Bản thân' }, 'relationship'));
  assert(problem(19, { applicantId: qr.idNumber, applicantIssued: '2024-01-02', signDate: '2023-12-31' }, 'signDate'));
});
