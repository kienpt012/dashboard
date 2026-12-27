import { groups, sharedRole, type Template, type Values } from './model';

function formatDate(iso?: string) {
  if (!iso) return '';
  return iso.split('-').reverse().join('/');
}

function calendarDate(iso?: string) {
  const [year, month, day] = iso?.split('-') ?? [];
  return 'ngày ' + (day || '……') + ' tháng ' + (month || '……') + ' năm ' + (year || '………');
}

const unit = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readNumber(n: number, full = false): string {
  if (n >= 1000) return unit[Math.floor(n / 1000)] + ' nghìn' + (n % 1000 ? ' ' + readNumber(n % 1000, true) : '');
  if (n >= 100 || full) {
    const tail = n % 100;
    return unit[Math.floor(n / 100)] + ' trăm' + (tail && tail < 10 ? ' lẻ' : '') + (tail ? ' ' + readNumber(tail) : '');
  }
  if (n < 10) return unit[n];
  const last = n % 10;
  return (n < 20 ? 'mười' : unit[Math.floor(n / 10)] + ' mươi')
    + (!last ? '' : last === 1 && n > 20 ? ' mốt' : last === 5 ? ' lăm' : ' ' + unit[last]);
}

/** Số tiền dưới một nghìn tỷ đồng, đọc theo từng nhóm ba chữ số. */
export function moneyWords(value: string) {
  const digits = value.replace(/\./g, '');
  if (!/^[1-9]\d{0,11}$/.test(digits)) return '';
  const groups = digits.replace(/\B(?=(?:\d{3})+$)/g, '.').split('.').map(Number);
  const units = ['', ' nghìn', ' triệu', ' tỷ'];
  const words = groups.map((n, i) => n ? readNumber(n, i > 0) + units[groups.length - 1 - i] : '').filter(Boolean).join(' ');
  return words + ' đồng';
}

export function dateWords(iso?: string) {
  if (!iso || !/^\d{4}(?:-\d{2}){0,2}$/.test(iso)) return '';
  const [year, month, day] = iso.split('-').map(Number);
  const words = (day ? 'ngày ' + readNumber(day) + ' ' : '') + (month ? 'tháng ' + readNumber(month) + ' ' : '') + 'năm ' + readNumber(year);
  return words[0].toUpperCase() + words.slice(1);
}

/** Chỉ xuất giá trị thuộc các ô đang hiển thị và vai trò được chọn rõ ràng. */
export function mergeValues(id: Template, values: Values): Values {
  const v: Values = {};
  for (const field of groups(id, values).flatMap(group => group.fields)) {
    v[field.key] = values[field.key]?.trim() ?? '';
  }
  if (id === 'tk01') {
    const out: Values = { ...v, birthDate: calendarDate(v.applicantDate), signDate: calendarDate(v.signDate),
      applicantName: v.applicantName.toLocaleUpperCase('vi'), applicantSurname: v.applicantSurname.toLocaleUpperCase('vi'),
      male: v.applicantGender === 'Nam' ? '☒' : '□', female: v.applicantGender === 'Nữ' ? '☒' : '□',
    };
    for (const key of ['fatherDate', 'motherDate', 'spouseDate', 'passportIssued']) out[key] = formatDate(v[key]);
    for (let i = 0; i < 12; i++) out['digit' + i] = v.applicantId[i] || ' ';
    return out;
  }
  const role = sharedRole(id, v);
  if (role) {
    for (const key of ['Name', 'Date', 'Id', 'Other', 'Issued', 'Issuer', 'Address']) {
      v[role + key] = v['applicant' + key];
    }
    if (role === 'child') v.childGender = v.applicantGender;
  }
  if (id === 'ct01') {
    const result: Values = { ...v, applicantDate: formatDate(v.applicantDate), relation: role ? 'Chủ hộ' : v.relationship };
    for (let i = 1; i <= Math.min(9, Number(v.members)); i++) {
      result['member' + i + 'Seq'] = String(i);
      result['member' + i + 'Date'] = formatDate(v['member' + i + 'Date']);
    }
    return result;
  }
  const out: Values = {
    ...v,
    relation: v.relationship || (v.role === 'Khác' || v.role === 'Người khác' ? '' : v.role),
    signDate: calendarDate(v.signDate),
    regDate: calendarDate(v.regDate),
    deathDate: calendarDate(v.deathDate),
    deathTime: v.deathTime ? v.deathTime.replace(':', ' giờ ') + ' phút' : '…… giờ …… phút',
    childWords: v.childWords || dateWords(v.childDate),
    childDate: formatDate(v.childDate),
    copyCount: v.copyCount === '0' ? '' : v.copyCount,
    yes: Number(v.copyCount) > 0 ? 'X' : '   ',
    no: v.copyCount === '0' ? 'X' : '   ',
  };
  for (const prefix of ['applicant', 'wife', 'husband', 'mother', 'father', 'subject']) {
    const number = v[prefix + 'Id'];
    const issuer = v[prefix + 'Issuer'];
    const issued = v[prefix + 'Issued'];
    const card = issuer || issued
      ? ' (thẻ' + (issuer ? ' do ' + issuer : '') + ' cấp' + (issued ? ' ngày ' + formatDate(issued) : '') + ')'
      : '';
    out[prefix + 'Paper'] = number
      ? 'Số định danh cá nhân ' + number + card
      : v[prefix + 'Other'];
    out[prefix + 'Date'] = formatDate(v[prefix + 'Date']);
  }
  return out;
}

function textForWord(value: string) {
  return value.normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFE\uFFFF]/gu, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Chỉ nhận tệp mẫu đóng gói sẵn, không giải nén tệp do người dùng cung cấp.
export async function fillTemplate(template: ArrayBuffer, id: Template, values: Values) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(template);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml?.includes(id === 'tk01' ? '{{applicantSurname}}' : '{{agency}}')) throw new Error('Không đọc được mẫu tờ khai.');
  const out = mergeValues(id, values);
  const filled = xml.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (key.startsWith('member')) return textForWord(out[key] || '');
    if (id === 'tk01') return textForWord(out[key] || (key.endsWith('Date') ? '…/…/……' : '………………'));
    const blank = /Ethnicity|Gender|Nationality|copyCount|regNumber|regBook|Order/.test(key) ? '………' : '……………………';
    return textForWord(out[key] || blank);
  });
  zip.file('word/document.xml', filled);
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
