import type { CitizenIdentity } from '../identity/card';
import { isoDate, span } from './schema';

// Chữ của mười mẫu đã so với bản đăng Công báo. Căn cứ ban hành để theo dõi và khoá mẫu ở apps/api/data/mapped-forms.json.
export const formSource = 'https://congbao.chinhphu.vn/van-ban/thong-tu-so-04-2024-tt-btp-42054.htm';
export const residenceSource = 'https://congbao.chinhphu.vn/van-ban/thong-tu-so-116-2026-tt-bca-470078.htm';
export const passportSource = 'https://congbao.chinhphu.vn/van-ban/thong-tu-so-69-2026-tt-bca-469711.htm';
export const templates = [
  ['tk01', '1.001456', 'Cấp hộ chiếu phổ thông ở trong nước (thực hiện tại cấp tỉnh)'],
  ['tk01', '1.001471', 'Cấp hộ chiếu phổ thông ở trong nước (thực hiện tại cấp trung ương)'],
  ['ct01', '1.116789', 'Đăng ký tạm trú'],
  ['ct01', '1.116788', 'Đăng ký thường trú'],
  ['ct01', '1.010041', 'Xác nhận thông tin về cư trú'],
  ['ct01', '1.010040', 'Khai báo thông tin về cư trú đối với người chưa đủ điều kiện đăng ký thường trú, đăng ký tạm trú'],
  [1, '1.001193', 'Đăng ký khai sinh'],
  [2, '1.000894', 'Đăng ký kết hôn'],
  [3, '1.000656', 'Đăng ký khai tử'],
  [14, '1.004884', 'Đăng ký lại khai sinh'],
  [15, '1.004746', 'Đăng ký lại kết hôn'],
  [16, '1.005461', 'Đăng ký lại khai tử'],
  [18, '2.000635', 'Cấp bản sao Trích lục hộ tịch, bản sao Giấy khai sinh'],
  [19, '1.004873', 'Cấp Giấy xác nhận tình trạng hôn nhân'],
] as const;
export type Template = typeof templates[number][0] | 0;
export type Values = Record<string, string>;
export type Person = 'applicant' | 'subject' | 'mother' | 'father' | 'wife' | 'husband' | 'owner' | `member${number}`;
type Field = {
  key: string;
  label: string;
  kind?: 'date' | 'count' | 'time' | 'long' | 'id';
  choices?: string[];
  hint?: string;
  wide?: boolean;
  partial?: boolean;
};
export type Group = { title: string; person?: Person; fields: Field[]; note?: string };

function normalize(title: string) {
  return title.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g, ' ').replace(/^thủ tục /, '');
}

export function formId(code: string, title: string): Template {
  return templates.find(([, id, name]) => id === code.trim() && normalize(name) === normalize(title))?.[0] ?? 0;
}

export function hasOfficialForm(code: string, title: string) {
  return formId(code, title) !== 0;
}

const date = (key: string, label: string): Field => ({ key, label, kind: 'date' });
/** Ngày trên giấy tờ hộ tịch cũ có thể chỉ có năm, hoặc tháng và năm. */
const oldDate = (key: string, label: string): Field => ({ ...date(key, label), partial: true });
const long = (key: string, label: string, hint?: string): Field => ({ key, label, kind: 'long', wide: true, hint });
const gender = (key: string): Field => ({ key, label: 'Giới tính', choices: ['Nam', 'Nữ'] });

export function sharedRole(id: Template, v: Values): Person | 'child' | undefined {
  if (id === 'ct01' && v.role === 'Là chủ hộ') return 'owner';
  if (id === 15) return v.role === 'Vợ' ? 'wife' : v.role === 'Chồng' ? 'husband' : undefined;
  if (id === 1 || id === 14) {
    if (id === 14 && v.role === 'Bản thân') return 'child';
    return v.role === 'Mẹ' ? 'mother' : v.role === 'Cha' ? 'father' : undefined;
  }
  if ((id === 18 || id === 19) && v.role === 'Bản thân') return 'subject';
}

function identified(v: Values, prefix: string, id: Template) {
  return /^\d{12}$/.test(v[prefix + 'Id'] || '') && (![1, 3, 14, 16].includes(Number(id)) || isoDate(v[prefix + 'Date'] || ''));
}

function personGroup(id: Template, v: Values, person: Person, title: string): Group {
  const shared = sharedRole(id, v) === person;
  const simplified = identified(v, shared ? 'applicant' : person, id);
  const fields: Field[] = [];
  if (!shared) {
    fields.push({ key: person + 'Name', label: 'Họ, chữ đệm và tên' }, (id ? oldDate : date)(person + 'Date', 'Ngày sinh'),
      { key: person + 'Id', label: 'Số định danh cá nhân', kind: 'id' });
    if (v[person + 'Id']) {
      fields.push(date(person + 'Issued', 'Ngày cấp thẻ'),
        { key: person + 'Issuer', label: 'Cơ quan cấp thẻ (nếu ghi)', wide: true });
    } else if (id) {
      fields.push({ key: person + 'Other', label: 'Hộ chiếu hoặc giấy tờ khác (nếu có)',
        hint: 'Ghi loại giấy tờ, số, nơi cấp và ngày cấp.' });
    }
    // Các mục có chú thích (2) hoặc (4) chỉ dùng khi thiếu thông tin định danh.
    if (!id || !simplified) {
      fields.push({ key: person + 'Address', wide: true,
        label: person === 'subject' && (id === 3 || id === 16) ? 'Nơi cư trú cuối cùng' : 'Nơi cư trú' });
      if (!id || person === 'subject') fields.push(gender(person + 'Gender'));
      if (person !== 'applicant') fields.push({ key: person + 'Ethnicity', label: 'Dân tộc' },
        { key: person + 'Nationality', label: 'Quốc tịch' });
    }
  }
  if (shared && !simplified) {
    if (person === 'subject') fields.push(gender(person + 'Gender'));
    fields.push({ key: person + 'Ethnicity', label: 'Dân tộc' }, { key: person + 'Nationality', label: 'Quốc tịch' });
  }
  if (id === 2) fields.push({ key: person + 'Order', label: 'Kết hôn lần thứ mấy', kind: 'count' });
  return {
    title, person: shared ? undefined : person, fields,
    note: shared ? 'Dùng thông tin người yêu cầu ở trên.'
      : id && simplified ? 'Đã có thông tin định danh. Các mục kê khai có điều kiện được để trống theo chú thích của mẫu.' : undefined,
  };
}

function residenceGroups(v: Values): Group[] {
  const personFields = (prefix: string): Field[] => [
    { key: prefix + 'Name', label: 'Họ, chữ đệm và tên khai sinh' },
    date(prefix + 'Date', 'Ngày sinh'),
    { key: prefix + 'Id', label: 'Số định danh cá nhân', kind: 'id' }, gender(prefix + 'Gender'),
  ];
  const owner = sharedRole('ct01', v);
  const result: Group[] = [
    { title: 'Người thay đổi thông tin cư trú', person: 'applicant', fields: [
      ...personFields('applicant'), { key: 'phone', label: 'Số điện thoại liên hệ' }, { key: 'email', label: 'Email' },
      { key: 'role', label: 'Vai trò trong hộ', choices: ['Là chủ hộ', 'Là thành viên'] },
    ] },
  ];
  if (!owner) result.push({ title: 'Chủ hộ', person: 'owner', fields: [
    { key: 'ownerName', label: 'Họ, chữ đệm và tên' },
    { key: 'ownerId', label: 'Số định danh cá nhân', kind: 'id' },
    { key: 'relationship', label: 'Quan hệ của người kê khai với chủ hộ', wide: true },
  ] });
  result.push({ title: 'Nội dung thay đổi', fields: [
    { key: 'agency', label: 'Cơ quan đăng ký cư trú', hint: 'Ví dụ Công an phường Lái Thiêu.', wide: true },
    long('request', 'Nội dung đề nghị', 'Ghi việc cần làm và địa chỉ, ví dụ Đăng ký tạm trú tại số nhà, đường, khu phố, phường Lái Thiêu. Địa chỉ trên thẻ có thể khác nơi cần đăng ký.'),
    { key: 'members', label: 'Số thành viên cùng thay đổi', hint: 'Không tính người kê khai ở trên. Mỗi người có một phần riêng để điền.', choices: Array.from({ length: 10 }, (_, i) => String(i)) },
  ] });
  for (let i = 1; i <= Math.min(9, Number(v.members)); i++) {
    result.push({ title: 'Thành viên thứ ' + i, person: `member${i}`, fields: [
      ...personFields('member' + i), { key: 'member' + i + 'Relation', label: 'Quan hệ với chủ hộ' },
    ] });
  }
  return result;
}

export const addressFields = [
  { key: 'applicantPermanent', label: 'Nơi thường trú' },
  { key: 'applicantTemporary', label: 'Nơi tạm trú' },
  { key: 'applicantCurrent', label: 'Nơi ở hiện tại' },
] as const;

function passportGroups(): Group[] {
  return [
    { title: 'Người đề nghị cấp hộ chiếu', person: 'applicant',
      note: 'Dành cho người từ đủ 14 tuổi. Kiểm tra cách tách họ và phần tên, nhất là với họ ghép.',
      fields: [
        { key: 'applicantSurname', label: 'Họ' }, { key: 'applicantName', label: 'Chữ đệm và tên' },
        gender('applicantGender'), date('applicantDate', 'Ngày sinh'),
        { key: 'applicantId', label: 'Số định danh cá nhân', kind: 'id' },
        { key: 'birthPlace', label: 'Nơi sinh', hint: 'Tỉnh, thành phố hoặc tên quốc gia nếu sinh ở nước ngoài.' },
        { key: 'ethnicity', label: 'Dân tộc' }, { key: 'religion', label: 'Tôn giáo' },
        { key: 'phone', label: 'Số điện thoại liên hệ' },
      ] },
    { title: 'Địa chỉ cư trú', note: 'Nếu các địa chỉ khác nhau, ghi riêng từng nơi.',
      fields: addressFields.map(field => ({ ...field, wide: true })) },
    { title: 'Nghề nghiệp và người thân', fields: [
      { key: 'occupation', label: 'Nghề nghiệp' }, { key: 'employer', label: 'Tên và địa chỉ cơ quan (nếu có)', wide: true },
      { key: 'fatherName', label: 'Họ tên cha' }, date('fatherDate', 'Ngày sinh của cha'),
      { key: 'motherName', label: 'Họ tên mẹ' }, date('motherDate', 'Ngày sinh của mẹ'),
      { key: 'spouseName', label: 'Họ tên vợ hoặc chồng' }, date('spouseDate', 'Ngày sinh của vợ hoặc chồng'),
    ] },
    { title: 'Thông tin đề nghị', fields: [
      { key: 'passportNumber', label: 'Số hộ chiếu gần nhất (nếu có)' }, date('passportIssued', 'Ngày cấp hộ chiếu'),
      long('request', 'Nội dung đề nghị', 'Ghi rõ cấp lần đầu, cấp lại hoặc đề nghị khác.'),
      { key: 'signPlace', label: 'Nơi lập tờ khai' }, date('signDate', 'Ngày lập'),
    ], note: 'Trên bản Word, bổ sung ảnh, đánh dấu lựa chọn gắn chíp và điền tài khoản hoàn lệ phí nếu có.' },
  ];
}

export function groups(id: Template, v: Values): Group[] {
  if (id === 'tk01') return passportGroups();
  if (id === 'ct01') return residenceGroups(v);
  const result: Group[] = [];
  if (id !== 2) result.push(personGroup(id, v, 'applicant', 'Người yêu cầu'));
  if (!id) return [...result, { title: 'Thông tin cần chuẩn bị', fields: [long('notes', 'Ghi chú về hồ sơ')] }];
  if (id !== 2) {
    const choices = id === 15 ? ['Vợ', 'Chồng', 'Khác']
      : id === 1 || id === 14 ? [...(id === 14 ? ['Bản thân'] : []), 'Mẹ', 'Cha', 'Khác']
      : id === 18 || id === 19 ? ['Bản thân', 'Người khác'] : undefined;
    const fields: Field[] = [];
    if (choices) fields.push({ key: 'role', choices, label: id === 15 ? 'Người yêu cầu là' :
      id === 1 || id === 14 ? 'Quan hệ với người được khai sinh' : 'Làm thủ tục cho' });
    if (id !== 15 && (!choices || v.role === 'Khác' || v.role === 'Người khác')) {
      fields.push({ key: 'relationship', label: id === 3 || id === 16 ? 'Quan hệ với người đã mất' : 'Ghi rõ mối quan hệ',
        hint: id === 1 || id === 14 ? 'Ví dụ ông nội, bà ngoại.' : undefined });
    }
    if (id === 14 && v.role === 'Bản thân') fields.push(gender('applicantGender'));
    result[0].fields.push(...fields);
  }
  if (id === 1 || id === 14) {
    const self = sharedRole(id, v) === 'child';
    const fields: Field[] = self ? [] : [{ key: 'childName', label: 'Họ, chữ đệm và tên' }, oldDate('childDate', 'Ngày sinh'), gender('childGender')];
    fields.push({ key: 'childWords', label: 'Ngày sinh ghi bằng chữ', wide: true },
      { key: 'childEthnicity', label: 'Dân tộc' }, { key: 'childNationality', label: 'Quốc tịch' },
      { key: 'birthPlace', label: 'Nơi sinh', hint: 'Ghi cả tên và địa chỉ cơ sở y tế nếu sinh tại đó.', wide: true },
      { key: 'homeTown', label: 'Quê quán', wide: true });
    result.push({ title: 'Người được khai sinh', fields,
      note: self ? 'Dùng họ tên, ngày sinh và giới tính của người yêu cầu.' : undefined },
      personGroup(id, v, 'mother', 'Người mẹ'), personGroup(id, v, 'father', 'Người cha'));
  }
  if (id === 2 || id === 15) {
    result.push(personGroup(id, v, 'wife', id === 2 ? 'Bên nữ' : 'Người vợ'),
      personGroup(id, v, 'husband', id === 2 ? 'Bên nam' : 'Người chồng'));
  }
  if (id === 18 || id === 19 || id === 3 || id === 16) {
    result.push(personGroup(id, v, 'subject', id === 18 ? 'Người được cấp bản sao' : id === 19 ? 'Người được xác nhận' : 'Người đã mất'));
  }
  if (id === 3 || id === 16) {
    result.push({ title: 'Thông tin khai tử', fields: [oldDate('deathDate', 'Ngày mất'),
      { key: 'deathTime', label: 'Giờ mất', kind: 'time' }, { key: 'deathPlace', label: 'Nơi mất' },
      { key: 'deathCause', label: 'Nguyên nhân (nếu biết)' }] });
  }
  if (id === 19) {
    const fields: Field[] = [];
    if (!identified(v, sharedRole(id, v) === 'subject' ? 'applicant' : 'subject', id)) {
      fields.push(long('maritalStatus', 'Tình trạng hôn nhân', 'Xem chú thích (4) của mẫu gốc.'));
    }
    fields.push(long('purpose', 'Mục đích sử dụng giấy xác nhận', 'Nếu để kết hôn, ghi rõ họ tên, ngày sinh, quốc tịch, giấy tờ tùy thân, nơi cư trú của người dự định kết hôn và nơi đăng ký.'));
    result.push({ title: 'Nội dung xác nhận', fields });
  } else if (id !== 2) {
    const fields: Field[] = [];
    if (id === 18) fields.push({ key: 'eventKind', label: 'Việc hộ tịch đã đăng ký', hint: 'Ví dụ như khai sinh, kết hôn hoặc khai tử.', wide: true });
    fields.push({ key: 'regAgency', label: id === 3 ? 'Cơ quan cấp' : 'Cơ quan đã đăng ký', wide: true },
      oldDate('regDate', id === 3 ? 'Ngày cấp' : 'Ngày đăng ký'), { key: 'regNumber', label: id === 3 ? 'Tên, số giấy báo tử hoặc giấy thay thế' : 'Số giấy tờ' });
    if (id !== 3) fields.push({ key: 'regBook', label: 'Quyển số' });
    if (id === 18) fields.push(long('otherInfo', 'Thông tin khác nếu không rõ nơi đã đăng ký'));
    result.push({ title: id === 1 ? 'Giấy chứng nhận kết hôn của cha mẹ (nếu có)' :
      id === 3 ? 'Giấy báo tử hoặc giấy thay thế (nếu có)' : 'Thông tin đăng ký trước đây', fields,
      note: id === 3 ? 'Khi in, gạch phần không áp dụng theo chú thích (4).' : undefined });
  }
  const final: Field[] = [{ key: 'agency', label: 'Kính gửi', hint: 'Ghi tên cơ quan tiếp nhận hồ sơ, ví dụ UBND phường Lái Thiêu.', wide: true },
    { key: 'signPlace', label: 'Nơi lập tờ khai' }, date('signDate', 'Ngày lập')];
  if (id !== 19) final.push({ key: 'copyCount', label: 'Số bản sao đề nghị cấp', kind: 'count',
    hint: id === 18 ? undefined : 'Nhập 0 nếu không đề nghị cấp bản sao.' });
  result.push({ title: 'Nơi nhận và ngày lập', fields: final });
  return result;
}

/** Địa chỉ đăng ký có thể khác địa chỉ trên thẻ. Chỉ gọi sau khi người dùng chọn. */
export function insertResidence(code: string, prev: Values): Values {
  const address = prev.applicantQrAddress;
  if (!address || prev.request?.includes(address)) return prev;
  const action = code === '1.116789' ? 'Đăng ký tạm trú tại ' : code === '1.116788' ? 'Đăng ký thường trú tại ' : '';
  const before = (prev.request || '').trim();
  const inserted = (before ? '' : action) + address;
  return { ...prev, request: before ? before + '\n' + inserted : inserted, applicantQrLine: inserted };
}

function removeResidence(v: Values) {
  if (!v.applicantQrLine || !v.request) return;
  const text = v.request.replace(v.applicantQrLine, '');
  v.request = (v.applicantQrAddress ? text.replaceAll(v.applicantQrAddress, '') : text).trim();
  delete v.applicantQrLine;
}

export function applyIdentity(id: Template, prev: Values, person: Person, card: CitizenIdentity): Values {
  const primary = person === 'applicant' || (id === 2 && person === 'wife');
  const previousId = prev[person + 'Id'];
  const oldName = [prev[person + 'Surname'], prev[person + 'Name']].filter(Boolean).join(' ').trim().toLocaleLowerCase('vi');
  const changed = previousId ? previousId !== card.idNumber : oldName && oldName !== card.fullName.toLocaleLowerCase('vi');
  const v = changed && primary ? {} : { ...prev };
  if (person === 'applicant' && v.applicantQrAddress !== card.address) removeResidence(v);
  const inserted = v.applicantQrLine;
  for (const key of Object.keys(v)) if (key.startsWith(person)) delete v[key];
  if (inserted) v.applicantQrLine = inserted;
  v[person + 'Name'] = card.fullName;
  v[person + 'Id'] = card.idNumber;
  // Khu vực đối chiếu chỉ tồn tại trong phiên, không chèn thông tin thừa vào Word.
  v[person + 'QrAddress'] = card.address;
  v[person + 'QrIssued'] = card.issueDate;
  v[person + 'QrGender'] = card.gender;
  v[person + 'QrBirth'] = card.dateOfBirth;
  v[person + 'QrOldId'] = card.oldIdNumber.slice(-4);
  if (person === 'owner') return v;
  v[person + 'Date'] = card.dateOfBirth;
  if (id === 'tk01') {
    const [surname, ...rest] = card.fullName.toLocaleUpperCase('vi').split(/\s+/);
    // Preserve a manually typed address or a previous selection for the same person.
    if (!changed) {
      for (const { key } of addressFields) {
        if (prev[key] && (prev[key] !== prev.applicantQrAddress || prev[key] === card.address)) v[key] = prev[key];
      }
    }
    v.applicantSurname = surname;
    v.applicantName = rest.join(' ');
    v.applicantGender = card.gender;
    return v;
  }
  if (id === 'ct01') {
    v[person + 'Gender'] = card.gender;
    return v;
  }
  v[person + 'Issued'] = card.issueDate;
  v[person + 'Address'] = card.address;
  if (!id || id === 14 && person === 'applicant') v[person + 'Gender'] = card.gender;
  return v;
}

export function updateField(id: Template, prev: Values, key: string, value: string): Values {
  const v = { ...prev, [key]: value };
  if (key === 'members') {
    for (let n = Number(value) + 1; n <= 9; n++) {
      for (const k of Object.keys(v)) if (k.startsWith('member' + n)) delete v[k];
    }
  }
  if (key === 'childDate' || key === 'applicantDate' && v.role === 'Bản thân') delete v.childWords;
  if (key === 'role') {
    delete v.childWords;
    delete v.relationship;
    const linked = sharedRole(id, v);
    if (linked) {
      for (const name of Object.keys(v)) {
        if (name.startsWith(linked) && (linked !== 'child' || !['childNationality', 'childEthnicity'].includes(name))) delete v[name];
      }
    }
    delete v.maritalStatus;
  }
  if (key.endsWith('Id') && prev[key] !== value) {
    const person = key.slice(0, -2);
    const restored = v[person + 'Restored'] === '1';
    if (restored || person + 'QrAddress' in v) {
      if (restored && person === 'applicant' && id === 'ct01') delete v.request;
      if (person === 'applicant') removeResidence(v);
      if (id === 'tk01') {
        delete v.applicantSurname;
        for (const field of addressFields) if (restored || v[field.key] === v.applicantQrAddress) delete v[field.key];
      }
      for (const suffix of ['Name', 'Date', 'Address', 'Gender', 'Restored', 'QrLine', 'QrAddress', 'QrIssued', 'QrGender', 'QrBirth', 'QrOldId']) {
        delete v[person + suffix];
      }
    }
    for (const suffix of ['Issued', 'Issuer', 'Other']) delete v[person + suffix];
  }
  return v;
}

export function today() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}

export function errorFor(id: Template, field: Field, v: Values) {
  const { key, kind } = field;
  const value = v[key]?.trim();
  if (!value) return;
  if (key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Kiểm tra lại địa chỉ email.';
  if (key === 'phone' && !/^\+?[\d .()-]{6,20}$/.test(value)) return 'Kiểm tra lại số điện thoại.';
  if (kind === 'id' && !/^\d{12}$/.test(value)) return 'Số định danh phải có đúng 12 chữ số.';
  if (kind === 'date') {
    const range = field.partial || isoDate(value) ? span(value) : undefined;
    if (!range || value < '1800' || range[0] > today()) {
      return 'Kiểm tra ngày, tháng và năm. Ngày không được sau hôm nay.';
    }
    const before = (other: string) => range[1] < (span(v[other])?.[0] ?? '');
    if (key.endsWith('Issued') && before(key.replace(/Issued$/, 'Date'))) return 'Ngày cấp trước ngày sinh.';
    if (key === 'deathDate' && before('subjectDate')) return 'Ngày mất trước ngày sinh.';
    if (id === 'tk01' && key === 'applicantDate') {
      const now = today();
      const cutoff = (Number(now.slice(0, 4)) - 14) + now.slice(4);
      if (value > cutoff) return 'Mẫu TK01 dùng cho người từ đủ 14 tuổi. Hãy chọn mẫu TK01a trong hồ sơ cho người dưới 14 tuổi.';
    }
  }
  if (kind === 'count' && !/^[1-9]\d{0,3}$/.test(value) && !(value === '0' && key === 'copyCount' && id !== 18)) {
    return 'Kiểm tra lại số lượng.';
  }
  if (kind === 'id') {
    const match = groups(id, v).flatMap(g => g.fields).some(f => f.kind === 'id' && f.key !== key && v[f.key] === value);
    if (match) return 'Số này đã có ở một người khác. Hãy kiểm tra vai trò người yêu cầu.';
  }
}
