import { errorFor, sharedRole, type Group, type Template, type Values } from './model';
import { span } from './schema';
import { dateWords } from './word';

function phrase(value: string) {
  return value.normalize('NFC').toLocaleLowerCase('vi').replace(/[.,;:]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Match the application's own format and common regional variants. Do not
// require an exact spelling for unfamiliar ways of writing a date.
function canonicalDate(text: string) {
  return phrase(text)
    .replace(/^ngày (?:mùng|mồng) /, 'ngày ')
    .replace(/tháng giêng /, 'tháng một ')
    .replace(/tháng chạp /, 'tháng mười hai ')
    .replace(/ ngàn /g, ' nghìn ')
    .replace(/ linh /g, ' lẻ ')
    .replace(/ mươi tư(?= |$)/g, ' mươi bốn')
    .replace(/ mươi một(?= |$)/g, ' mươi mốt')
    .replace(/ mươi năm(?= tháng| năm|$)/g, ' mươi lăm')
    .replace(/ nghìn không trăm lẻ /g, ' nghìn ')
    .replace(/ nghìn lẻ /g, ' nghìn ')
    .replace(/ nghìn không trăm /g, ' nghìn ');
}

function birthWordsConflict(text: string, date: string) {
  if (!text || !date) return false; // Blank is filled automatically during export.
  const words = canonicalDate(text);
  if (words === canonicalDate(dateWords(date))) return false;
  if (/\d/.test(words)) return true;
  // Flag a conflicting date written in the same vocabulary as the generator.
  return /^ngày .+ tháng .+ năm .+$/.test(words) && words.split(' ').every(word =>
    /^(ngày|tháng|năm|không|một|mốt|hai|ba|bốn|lăm|sáu|bảy|tám|chín|mười|mươi|trăm|nghìn|lẻ)$/.test(word));
}

// Chỉ so phần cùng có, năm hoặc tháng trùng nhau cũng không thể là cha, mẹ.
function older(parent: string, child: string) {
  const shared = Math.min(parent.length, child.length);
  return parent.slice(0, shared) < child.slice(0, shared);
}

const nameKey = /(?:Name|Surname)$/;
const self = /^(?:là )?(?:bản thân|chính mình|chính tôi)$/;
const head = /^(?:là )?chủ hộ$/;

/**
 * Compare only fields that will be printed, ignoring stale data from another
 * role. A contradiction concerns this draft, never an eligibility decision.
 * Names, birth years and gender are not inferred from identification numbers.
 */
export function consistencyIssues(id: Template, values: Values, sections: Group[]) {
  const issues = new Map<string, string>();
  const fields = sections.flatMap(section => section.fields);
  const visible = new Set(fields.map(field => field.key));
  const get = (key: string) => visible.has(key) ? values[key]?.trim() || '' : '';
  const report = (key: string, reason: string) => {
    if (visible.has(key) && !issues.has(key)) issues.set(key, reason);
  };
  const dates = new Set<string>();
  const numbers = new Map<string, string>();
  for (const field of fields) {
    const { key, kind, choices } = field;
    const text = get(key);
    if (!text || choices) continue;
    if (kind === 'date') {
      // Avoid a second error on the signing date if a source date is already invalid.
      if (!errorFor(id, field, values)) dates.add(key);
      continue;
    }
    if (kind === 'time') {
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) report(key, 'Kiểm tra giờ và phút');
      continue;
    }
    if (kind === 'id') {
      // Compare the trimmed IDs that mergeValues actually places on the form.
      const existing = numbers.get(text);
      if (existing && /^\d{12}$/.test(text)) {
        const message = 'Số định danh trùng với người khác trên tờ khai';
        report(existing, message);
        report(key, message);
      }
      numbers.set(text, key);
      continue;
    }
    if (!/[\p{L}\p{N}]/u.test(text) || /^(?:x{3,}|tbd|\{\{[^{}]+\}\})$/i.test(text)) {
      report(key, 'Thay ký hiệu giữ chỗ bằng thông tin thực tế');
    } else if (nameKey.test(key) && (!/\p{L}/u.test(text) || /\p{N}/u.test(text) ||
      /^(?:họ (?:và )?tên|họ chữ đệm (?:và )?tên|chữ đệm và tên)$/.test(phrase(text)))) {
      report(key, 'Kiểm tra họ tên, không nhập số hoặc tên ô');
    }
  }

  const role = sharedRole(id, values);
  const born = (person: string) => (role === person ? 'applicant' : person) + 'Date';
  const earlier = (a: string, b: string) => dates.has(a) && dates.has(b) && span(get(a))![1] < span(get(b))![0];
  if (dates.has('signDate')) {
    for (const field of fields) {
      if (earlier('signDate', field.key)) {
        report('signDate', 'Ngày lập tờ khai trước ' + field.label.toLocaleLowerCase('vi'));
        break;
      }
    }
  }

  if (id === 'ct01') {
    if (values.role === 'Là thành viên' && (head.test(phrase(get('relationship'))) || self.test(phrase(get('relationship'))))) {
      report('relationship', 'Kiểm tra vai trò thành viên và quan hệ với chủ hộ');
    }
    for (const { person } of sections) {
      if (!person?.startsWith('member')) continue;
      const relation = person + 'Relation';
      if (head.test(phrase(get(relation))) && (role === 'owner' || get('ownerId'))) {
        report(relation, 'Đã có chủ hộ trong tờ khai');
      }
    }
    return issues;
  }

  if (id === 1 || id === 14 || id === 'tk01') {
    const child = id === 'tk01' ? 'applicantDate' : born('child');
    for (const parent of ['mother', 'father']) {
      const parentDate = born(parent);
      if (dates.has(parentDate) && dates.has(child) && !older(get(parentDate), get(child))) {
        report(parentDate, 'Ngày sinh của cha, mẹ phải trước ngày sinh của con');
      }
    }
    if (dates.has(child) && birthWordsConflict(get('childWords'), get(child))) {
      report('childWords', 'Kiểm tra ngày sinh ghi bằng chữ hoặc để trống để tự điền');
    }
    if (id === 14 && earlier('regDate', child)) report('regDate', 'Ngày đăng ký khai sinh trước ngày sinh');
  }

  if (id === 'tk01') {
    for (const person of ['mother', 'father', 'spouse']) {
      if (get(person + 'Date') && !get(person + 'Name')) report(person + 'Name', 'Đã có ngày sinh nhưng thiếu họ tên');
    }
    if (earlier('passportIssued', 'applicantDate')) report('passportIssued', 'Ngày cấp hộ chiếu trước ngày sinh');
    if (dates.has('applicantDate') && dates.has('signDate')) {
      const birth = get('applicantDate');
      const fourteenth = (Number(birth.slice(0, 4)) + 14) + birth.slice(4);
      if (get('signDate') < fourteenth) report('signDate', 'Người đề nghị chưa đủ 14 tuổi vào ngày lập TK01');
    }
    return issues;
  }

  if (self.test(phrase(get('relationship')))) {
    report('relationship', 'Quan hệ bản thân không phù hợp với vai trò đang khai');
  }
  if (id === 3 || id === 16) {
    if (earlier('regDate', 'deathDate')) report('regDate', 'Ngày cấp giấy hoặc đăng ký khai tử trước ngày mất');
    if (earlier('deathDate', 'subjectIssued')) report('subjectIssued', 'Ngày cấp thẻ sau ngày mất');
  }
  if (id === 15 && (earlier('regDate', born('wife')) || earlier('regDate', born('husband')))) {
    report('regDate', 'Ngày đăng ký kết hôn trước ngày sinh của một bên');
  }
  if (id === 18 && earlier('regDate', born('subject'))) {
    report('regDate', 'Ngày đăng ký trước ngày sinh của người được cấp bản sao');
  }
  return issues;
}
