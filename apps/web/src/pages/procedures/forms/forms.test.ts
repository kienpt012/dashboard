import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import JSZip from 'jszip';
import { applyIdentity, errorFor, formId, groups, insertResidence, templates, updateField, type Values } from './model';
import { fillTemplate, mergeValues } from './word';

const sample = {
  idNumber: '000000000001', oldIdNumber: '', fullName: 'VÍ DỤ', address: 'Địa chỉ thử',
  gender: 'Nam', dateOfBirth: '1990-07-01', issueDate: '2022-05-30',
};

test('maps the card only to the selected role, resets on a new applicant', () => {
  const applicant = applyIdentity(1, { childName: 'Tên trẻ', applicantOther: 'Cũ' }, 'applicant', sample);
  assert.equal(applicant.applicantId, sample.idNumber);
  assert.equal(applicant.applicantQrAddress, sample.address);
  assert.equal(mergeValues(1, applicant).applicantAddress, undefined);
  assert.equal(updateField(1, applicant, 'applicantId', '').applicantQrAddress, undefined);
  const resident = applyIdentity('ct01', {}, 'applicant', sample);
  assert.equal(resident.applicantQrAddress, sample.address);
  assert(!mergeValues('ct01', resident).request);
  assert.equal(mergeValues(0, applyIdentity(0, {}, 'applicant', sample)).applicantAddress, sample.address);
  assert.equal(applicant.applicantOther, undefined);
  assert.equal(applicant.childName, 'Tên trẻ');
  assert.equal(mergeValues(1, applicant).fatherName, '');
  const next = applyIdentity(1, applicant, 'applicant', { ...sample, idNumber: '000000000002' });
  assert(!next.childName);
  assert(!updateField(1, applicant, 'applicantId', '').applicantIssued);
  assert.equal(formId('1.001193', 'đăng ký lại khai sinh'), 0);
});

test('CT01 chỉ chèn địa chỉ khi được chọn, không giữ dữ liệu quét cũ khi đổi người', () => {
  const card = { ...sample, oldIdNumber: '000000123' };
  const scanned = applyIdentity('ct01', {}, 'applicant', card);
  assert(!JSON.stringify(scanned).includes(card.oldIdNumber));
  const next = insertResidence('1.116789', scanned);
  assert.equal(next.request, 'Đăng ký tạm trú tại ' + card.address);
  assert.equal(insertResidence('1.116789', next), next);
  const same = applyIdentity('ct01', next, 'applicant', card);
  assert.equal(same.request, next.request);
  const edited = updateField('ct01', same, 'applicantId', '000000000003');
  assert(!edited.applicantName && !edited.applicantDate && !edited.applicantGender && !edited.applicantQrAddress);
  assert(!mergeValues('ct01', edited).request);
  const manual = insertResidence('1.116789', { ...scanned, request: 'Ghi chú riêng' });
  const another = applyIdentity('ct01', manual, 'applicant', { ...card, address: 'Khác' });
  assert.equal(another.request, 'Ghi chú riêng');
  assert(!JSON.stringify(another).includes(card.address));
});

test('TK01 phân biệt ba địa chỉ, giữ 12 số định danh và kiểm tra độ tuổi', () => {
  const scanned = applyIdentity('tk01', {}, 'applicant', sample);
  assert.equal(scanned.applicantSurname, 'VÍ');
  assert.equal(scanned.applicantName, 'DỤ');
  assert.equal(scanned.applicantQrAddress, sample.address);
  assert(!scanned.applicantPermanent && !scanned.applicantTemporary && !scanned.applicantCurrent);
  const manual = applyIdentity('tk01', { applicantCurrent: 'Đã nhập tay' }, 'applicant', sample);
  assert.equal(manual.applicantCurrent, 'Đã nhập tay');
  const picked = { ...scanned, applicantTemporary: scanned.applicantQrAddress };
  assert.equal(applyIdentity('tk01', picked, 'applicant', sample).applicantTemporary, sample.address);
  assert(!applyIdentity('tk01', picked, 'applicant', { ...sample, address: 'Thay đổi' }).applicantTemporary);
  const out = mergeValues('tk01', picked);
  assert.equal(out.applicantTemporary, sample.address);
  assert(!out.applicantPermanent && !out.applicantCurrent);
  assert.equal(Array.from({ length: 12 }, (_, i) => out['digit' + i]).join(''), sample.idNumber);
  const changed = updateField('tk01', picked, 'applicantId', '000000000002');
  assert(!changed.applicantSurname && !changed.applicantTemporary);
  const birth = groups('tk01', scanned).flatMap(g => g.fields).find(f => f.key === 'applicantDate')!;
  assert.match(errorFor('tk01', birth, { applicantDate: new Date().toISOString().slice(0, 10) })!, /TK01a/);
  assert.equal(errorFor('tk01', birth, scanned), undefined);
});

test('all packaged Word templates match public procedures and produce safe text, with no leftover tokens', async () => {
  const snapshot = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString());
  for (const [id, code] of templates) {
    const item = snapshot.items.find((i: {code: string}) => i.code === code);
    assert.equal(formId(code, item.name), id, code);
    const name = typeof id === 'string' ? id : 'ht-' + id;
    const template = readFileSync('apps/web/public/procedure-forms/' + name + '.docx');
    const values: Values = { [id === 'tk01' ? 'applicantPermanent' : 'agency']: 'Kiểm thử & <đối chiếu>' };
    const filled = await fillTemplate(new Uint8Array(template).buffer, id, values);
    const zip = await JSZip.loadAsync(filled);
    const xml = await zip.file('word/document.xml')!.async('string');
    assert(!xml.includes('{{'), name);
    assert(xml.includes('Kiểm thử &amp; &lt;đối chiếu&gt;'), name);
  }
});
