import type { Detail } from '../types';
import { consistencyIssues } from './consistency';
import { addressFields, errorFor, formId, groups, type Template, type Values } from './model';

// A positive match is an invitation to prepare the paper form for ONE selected case.
// It says nothing about identity, signatures, supporting evidence or filing online.
const descriptions: Record<Exclude<Template, 0>, RegExp> = {
  // A CT01/CT02 alternative is eligible only through the CT01 clause. A list
  // requiring one declaration per person cannot be satisfied by one generated file.
  ct01: /^tờ khai thay đổi thông tin cư trú \(mẫu ct01 ban hành kèm theo thông tư số 116\/2026\/tt-bca\)/,
  // The shared TK01/TK01a row must itself specify the adult option and version.
  // reviewIssues also requires the applicant's date and applies errorFor's age check.
  tk01: /^tờ khai đề nghị cấp hộ chiếu phổ thông ở trong nước \(mẫu tk01 dành cho người từ 14 tuổi trở lên[;)].*thông tư số 69\/2026\/tt-bca\b/,
  1: /^tờ khai đăng ký khai sinh theo mẫu/,
  2: /^tờ khai đăng ký kết hôn theo mẫu/,
  3: /^tờ khai đăng ký khai tử theo mẫu/,
  14: /^tờ khai đăng ký lại khai sinh theo mẫu/,
  15: /^tờ khai đăng ký lại kết hôn theo mẫu/,
  16: /^tờ khai đăng ký lại khai tử theo mẫu/,
  // Template 18 is the personal request, never the organisation's letter.
  18: /^tờ khai đề nghị bản sao trích lục hộ tịch theo mẫu trong trường hợp người yêu cầu là cá nhân/,
  19: /^tờ khai cấp giấy xác nhận tình trạng hôn nhân/,
};

function normalize(text: string) {
  return text.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/g, ' ').replace(/^[ *•+\-–]+/, '').trim();
}

export function matchingRows(code: string, title: string, dossiers: Detail['dossiers']): string[] {
  const id = formId(code, title);
  if (!id) return [];
  const result: string[] = [];
  dossiers.forEach((group, i) => {
    const heading = normalize(group.name);
    if (/lưu ý|ghi chú|phải xuất trình|theo danh sách/.test(heading)) return;
    const matches: string[] = [];
    group.documents.forEach((doc, j) => {
      const text = normalize(doc.name);
      if (doc.original !== 1 || doc.copy !== 0 || !descriptions[id].test(text)) return;
      // The interactive online declaration is a different deliverable.
      if (typeof id === 'number' && !text.includes('hình thức trực tiếp')) return;
      matches.push(i + '-' + j);
    });
    // A changed source with two indistinguishable targets needs manual selection.
    if (matches.length === 1) result.push(matches[0]);
  });
  return result;
}

type ReviewIssue = { key: string; label: string };

/**
 * Check the main fields before attaching the Word file to a checklist. These
 * are preparation checks, not legal requirements. Always allow a draft.
 * Only visible fields can raise an issue, just as only visible fields are
 * exported by mergeValues. In particular a shared role reuses its applicant.
 */
export function reviewIssues(code: string, title: string, values: Values, groupName = ''): ReviewIssue[] {
  const id = formId(code, title);
  if (!id) return [];
  const sections = groups(id, values);
  const value = (key: string) => values[key]?.trim() ?? '';
  const required = new Set<string>();
  const need = (...keys: string[]) => keys.forEach(key => required.add(key));
  const reasons = consistencyIssues(id, values, sections);

  if (id === 'ct01') {
    need('applicantName', 'applicantId', 'applicantDate', 'applicantGender', 'agency', 'request');
    // CT01 note (2) concerns the new household when registering or splitting it.
    if (['1.116788', '1.116789'].includes(code.trim()) && !/gia hạn|xóa đăng ký|điều chỉnh/.test(normalize(groupName))) {
      need('role');
    }
    if (values.role === 'Là thành viên') need('ownerName', 'ownerId', 'relationship');
    for (const section of sections) {
      if (section.person?.startsWith('member')) need(...section.fields.map(f => f.key));
    }
  } else if (id === 'tk01') {
    need('applicantSurname', 'applicantName', 'applicantId', 'applicantDate', 'applicantGender',
      'birthPlace', 'request', 'signPlace', 'signDate');
    if (!addressFields.some(({ key }) => value(key))) {
      reasons.set('applicantPermanent', 'Chọn hoặc nhập ít nhất một địa chỉ cư trú');
    }
    if (value('passportNumber') || value('passportIssued')) need('passportNumber', 'passportIssued');
  } else {
    need('role', 'relationship', 'agency', 'signPlace', 'signDate', 'copyCount');
    for (const { person, fields } of sections) {
      if (!person) continue;
      // A parent can be unknown. A partially filled parent still needs a name.
      if (person === 'father' || person === 'mother') {
        if (fields.some(f => value(f.key))) need(person + 'Name');
        continue;
      }
      need(person + 'Name', person + 'Date', person + 'Address');
      if (!value(person + 'Id')) need(person + 'Other');
    }
    if (id === 1 || id === 14) {
      need('childName', 'childDate', 'childGender', 'applicantGender', 'childEthnicity', 'childNationality',
        'birthPlace', 'homeTown');
    }
    if (id === 2) need('wifeOrder', 'husbandOrder');
    if (id === 3 || id === 16) need('deathDate', 'deathPlace');
    if (id === 14 || id === 15 || id === 16) need('regAgency');
    if (id === 18) {
      need('eventKind');
      if (!value('regAgency') && !value('otherInfo')) {
        reasons.set('regAgency', 'Ghi cơ quan đã đăng ký hoặc bổ sung thông tin khác để tra cứu');
      }
    }
    if (id === 19) need('purpose', 'maritalStatus');
  }

  const issues: ReviewIssue[] = [];
  for (const section of sections) {
    for (const field of section.fields) {
      const { key, choices } = field;
      const entered = value(key);
      const issue = errorFor(id, field, values) || reasons.get(key);
      const invalidChoice = choices && entered && !choices.includes(values[key]);
      if (!issue && !invalidChoice && (!required.has(key) || entered)) continue;
      const label = section.person ? field.label + ' (' + section.title + ')' : field.label;
      issues.push({ key, label: issue ? label + ' – ' + issue : label });
    }
  }
  return issues;
}
