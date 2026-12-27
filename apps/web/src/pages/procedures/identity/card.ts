export interface CitizenIdentity {
  idNumber: string;
  oldIdNumber: string;
  fullName: string;
  dateOfBirth: string;
  gender: string;
  address: string;
  issueDate: string;
  additional?: string[];
}

// Phạm vi gửi tối thiểu nếu người dùng chọn chỉ chuyển những ô biểu mẫu cần.
export const scopes = {
  owner: { birth: false, gender: false, issued: false, address: false },
  resident: { birth: true, gender: true, issued: false, address: false },
  passport: { birth: true, gender: true, issued: false, address: true },
  civil: { birth: true, gender: false, issued: true, address: false },
  civilGender: { birth: true, gender: true, issued: true, address: false },
  birth: { birth: true, gender: false, issued: false, address: false },
  address: { birth: false, gender: false, issued: false, address: true },
  issued: { birth: false, gender: false, issued: true, address: true },
  parent: { birth: true, gender: false, issued: true, address: true },
  all: { birth: true, gender: true, issued: true, address: true },
};
export type CardScope = keyof typeof scopes;

export function forForm(person: CitizenIdentity, scope: CardScope): CitizenIdentity {
  const required = scopes[scope];
  return {
    idNumber: person.idNumber, fullName: person.fullName, oldIdNumber: '',
    dateOfBirth: required.birth ? person.dateOfBirth : '',
    gender: required.gender ? person.gender : '',
    issueDate: required.issued ? person.issueDate : '',
    address: required.address ? person.address : '',
  };
}

function parseDate(value: string) {
  value = value.replace(/^(\d{2})[/-](\d{2})[/-](\d{4})$/, '$1$2$3');
  if (!/^\d{8}$/.test(value)) return null;
  const iso = [value.slice(4), value.slice(2, 4), value.slice(0, 2)].join('-');
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso || iso < '1800-01-01') return null;
  return iso;
}

/** Đọc bố cục 7 trường phân cách bằng |. Không suy đoán dữ liệu bị thiếu,
 * không chuyển tiếp phần mở rộng (VD thông tin người thân) sang máy khác. */
export function parseCard(raw: string, scope: CardScope = 'all'): CitizenIdentity | null {
  if (!raw || raw.length > 2048) return null;
  const payload = raw.trim().normalize('NFC');
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD<>]/u.test(payload)) return null;
  const parts = payload.split('|').map(value => value.trim().replace(/ {2,}/g, ' '));
  if (parts.length < 7 || parts.length > 10) return null;
  const [idNumber, oldIdNumber, fullName, dob, sex, address, issued] = parts;
  if (!/^\d{12}$/.test(idNumber) || (oldIdNumber && !/^(?:\d{9}|\d{12})$/.test(oldIdNumber))) return null;
  if (fullName.length > 150 || !/^\p{L}[\p{L}\p{M} .’'\-]*$/u.test(fullName) || address.length > 600) return null;
  const required = scopes[scope];
  const gender = !required.gender && !sex ? '' : /^nam$/i.test(sex) ? 'Nam' : /^(nữ|nu)$/iu.test(sex) ? 'Nữ' : null;
  const dateOfBirth = !required.birth && !dob ? '' : parseDate(dob);
  const issueDate = !required.issued && !issued ? '' : parseDate(issued);
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  if (gender == null || dateOfBirth == null || issueDate == null || dateOfBirth > today
    || (issueDate && (issueDate < dateOfBirth || issueDate > today))) return null;
  return { idNumber, oldIdNumber, fullName, dateOfBirth, gender, address, issueDate };
}

/** Hiện phần mở rộng ngay trên thiết bị đọc. Không gán tên trường khi chưa biết quy ước của thẻ. */
export function readLocalCard(raw: string): CitizenIdentity | null {
  if (!raw || raw.length > 2048) return null;
  const parts = raw.trim().normalize('NFC').split('|');
  // Một số đầu đọc bỏ hẳn ô số cũ trống. Chỉ đổi bố cục khi ô thứ hai là tên
  // và cả hai ngày, giới tính, số định danh đều vượt qua kiểm tra của parseCard.
  if (/^\p{L}/u.test(parts[1]?.trim() || '') && parts.length >= 6 && parts.length <= 10) {
    const previous = parts[6]?.trim();
    const oldId = previous && /^(?:\d{9}|\d{12})$/.test(previous) ? parts.splice(6, 1)[0] : '';
    parts.splice(1, 0, oldId);
  }
  const parsed = parseCard(parts.join('|'));
  if (!parsed) return null;
  const additional = parts.slice(7).map(s => s.trim()).filter(Boolean);
  return additional.length ? { ...parsed, additional } : parsed;
}

const compactDate = (iso: string) => iso.split('-').reverse().join('');

export function cardPayload(person: CitizenIdentity) {
  return [person.idNumber, person.oldIdNumber, person.fullName, compactDate(person.dateOfBirth),
    person.gender, person.address, compactDate(person.issueDate)].join('|');
}
