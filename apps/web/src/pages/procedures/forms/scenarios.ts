import type { Procedure } from '../types';
import { paperSource } from './paperEvidence';
import { hasGroupReview, reviewGroups } from './groupReview';
import { authorizationGroups, caseLabels, catalogueVersion, reviewedCase } from './caseGroups';

export type CaseChoice = { index: number; label: string; title: string; aliases?: string[] };
export const clean = (v: string) => v.trim().replace(/^[*•–\-]+\s*|\s*:\s*$/g, '');
export function caseName(label: string) {
  return clean(label).replace(/,?\s*hồ sơ gồm$/i, '').replace(/^Đối với trường hợp\s*/i, '').replace(/[“”]/g, '');
}

// Keys refer to positions in a particular published list. Disable the shortcuts
// when even a single heading, document or quantity changes. This checksum is for
// catalogue drift only, never authentication or decisions about eligibility.
const reviewed: Record<string, number> = {
  '1.116788': 0xa7913012, '1.116789': 0xa1b3b8d2, '3.000228': 0xa04730c1,
  '1.002759': 0xc62d2ea4, '1.001939': 0x02d83fa6, '1.001667': 0x58a985f5, '2.000693': 0xc1c90ca3,
  '1.014752': 0xc2354e72, '3.000179': 0x64b8a1b9, '1.115483': 0xce6ff350, '1.013332': 0xfcf3bb01, '2.000829': 0x5f587469,
};

type Route = [index: number, title: string, included: number[], aliases?: string[]];
const range = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, i) => i + start);
const routes: Record<string, Route[]> = {
  '1.002759': [
    [1, 'Cấp lại sổ hoặc thẻ, giữ nguyên thông tin', [0, 1, 28], ['mất thẻ', 'mất sổ', 'thẻ bị hỏng', 'thẻ bị mất', 'xin cấp lại thẻ', 'làm lại thẻ', 'sổ bị mất', 'bị mất', 'cấp lại thẻ', 'cấp lại sổ']],
    [3, 'Sửa thông tin cá nhân', [0, 2, 3, 27, 28], ['đổi tên', 'sai họ tên', 'sai ngày sinh', 'sửa ngày sinh']],
    [4, 'Điều chỉnh chức danh nghề, nơi làm việc', [0, 2, 4, 28], ['đổi chỗ làm']],
    [5, 'Đổi nơi khám chữa bệnh ban đầu', [0, 2, 5, 28], ['đổi bệnh viện', 'chuyển nơi khám', 'đổi nơi khám', 'đổi nơi đăng ký kcb']],
    [6, 'Điều chỉnh quyền lợi BHYT cao hơn', [0, 2, ...range(6, 16), 28], ['đổi quyền lợi']],
    [17, 'Gộp nhiều sổ BHXH', [0, 17, 28], ['gộp sổ', 'hai sổ', '2 sổ']],
    [18, 'Xác nhận thời gian đóng khi đơn vị không còn khả năng đóng', [0, 18, 28]],
    [19, 'Tính thời gian công tác cũ, kể cả trường hợp cán bộ xã', [0, ...range(19, 26), 28]],
  ],
  '1.001939': [
    [1, 'Cá nhân đăng ký đóng, cấp thẻ BHYT', range(0, 10).concat(14), ['tham gia bhyt lần đầu']],
    [11, 'Cơ quan quản lý hoặc tổ chức phối hợp', [0, ...range(2, 11), 14]],
    [12, 'Tổ chức hỗ trợ phát triển đối tượng dịch vụ', [0, 12, 14]],
    [13, 'Cá nhân đề nghị hoàn trả tiền đóng', [13, 14], ['hoàn tiền', 'hoàn trả tiền']],
  ],
  '1.001667': [
    [1, 'Ốm đau · Điều trị nội trú', [0, 1, 27], ['nằm viện']],
    [2, 'Ốm đau · Điều trị ngoại trú', [0, 2, 27]],
    [3, 'Ốm đau · Khám chữa bệnh ở nước ngoài', [0, 3, 27]],
    [4, 'Ốm đau · Giấy tờ thay thế khi bất khả kháng', [0, 4, 27]],
    [6, 'Thai sản · Đang tham gia BHXH bắt buộc', [...range(5, 20), 24, 25, 27]],
    // Group 21 explicitly refers back to 1.2, 1.3 and 1.7.
    [21, 'Thai sản · Bảo lưu thời gian đóng và các trường hợp tại mục 2', [5, ...range(10, 16), 20, 21, 24, 25, 27]],
    [22, 'Thai sản · BHXH tự nguyện', [5, 22, 23, 24, 25, 27]],
    [26, 'Dưỡng sức, phục hồi sức khỏe', [26, 27]],
  ],
  '2.000693': [
    [0, 'Đang tham gia BHXH bắt buộc', [...range(0, 13), 17, 18]],
    [14, 'Bảo lưu thời gian đóng và các trường hợp tại mục 2', [...range(4, 9), 13, 14, 17, 18]],
    [15, 'Tham gia BHXH tự nguyện', range(15, 18)],
  ],
  '3.000228': [
    [0, 'Đã có thẻ gắn chip hoặc thẻ căn cước còn hiệu lực', [0]],
    [1, 'Chưa có thẻ hoặc thẻ đã hết hiệu lực', [1]],
  ],
};

const permanent = ['Nhà thuộc sở hữu của mình', 'Chỗ ở không thuộc sở hữu của mình', 'Thuê, mượn, ở nhờ',
  'Cơ sở tín ngưỡng, tôn giáo · Điểm a, b, c', 'Cơ sở tín ngưỡng, tôn giáo · Điểm d', 'Được chăm sóc, nuôi dưỡng hoặc trợ giúp',
  'Sinh sống hoặc làm nghề trên phương tiện', 'Nơi đóng quân hoặc nhà ở công vụ', 'Xóa đăng ký thường trú',
  'Tách hộ, vẫn ở cùng địa chỉ', 'Tách hộ sau ly hôn, vẫn ở cùng địa chỉ', 'Điều chỉnh thông tin cư trú'];
const temporary = ['Nhà thuộc sở hữu của mình', 'Chủ hộ và chủ sở hữu đồng ý · Điểm a', 'Về với hộ gia đình · Điểm b, c',
  'Thuê, mượn, ở nhờ', 'Nơi đóng quân hoặc nhà ở công vụ', 'Đăng ký theo danh sách', 'Gia hạn tạm trú',
  'Gia hạn tại nơi đóng quân', 'Gia hạn theo danh sách', 'Xóa đăng ký tạm trú'];

function residence(code: string): Route[] {
  const temp = code === '1.116789';
  return (temp ? temporary : permanent).map((title, i) => {
    const aliases: string[] = [];
    if (!i) aliases.push('nhà mình', 'nhà riêng', 'chính chủ');
    if (i === (temp ? 3 : 2)) aliases.push('thuê trọ', 'ở trọ', 'thuê nhà', 'thuê phòng', 'nhà trọ', 'phòng trọ', 'mướn nhà', 'ở nhờ');
    if (temp && i === 6) aliases.push('sắp hết hạn', 'gia hạn', 'kéo dài');
    if (temp && i === 8) aliases.push('gia hạn tạm trú theo danh sách');
    if (temp && i === 9) aliases.push('xóa tạm trú', 'hủy đăng ký tạm trú');
    if (!temp && i === 8) aliases.push('xóa thường trú', 'xóa khẩu');
    if (!temp && i === 9) aliases.push('tách sổ', 'tách hộ');
    if (!temp && i === 10) aliases.push('ly hôn', 'hộ khẩu sau ly hôn', 'tách hộ sau ly hôn');
    if (!temp && i === 11) aliases.push('sửa thông tin cư trú', 'đổi chủ hộ');
    return [i, title, [i], aliases];
  });
}

export function scenario(item: Procedure, selected: number | null) {
  const { dossiers: groups, evidence, changed } = paperSource(item);
  const code = item.code;
  const checked = Object.hasOwn(reviewed, code) && reviewed[code] === catalogueVersion(item);
  const labels = caseLabels(item);
  const authorization = authorizationGroups(item);
  evidence?.cases?.forEach((c, i) => labels.set(i + 1, c.name));
  const review = reviewGroups(item);
  if (review?.mode === 'one') {
    for (const section of review.sections) if (section.role === 'main') labels.set(section.index, section.title);
  }
  const outdated = changed || hasGroupReview(code) && !review || Object.hasOwn(reviewed, code) && !checked || reviewedCase(code) && !labels.size && !authorization.size;
  const choices: CaseChoice[] = [];
  let included: Set<number> | undefined;
  let refs: number[] = [];
  const mapped = checked && (code === '1.116788' || code === '1.116789' ? residence(code) : routes[code]);
  if (mapped) {
    for (const [index, title, indices, aliases] of mapped) {
      choices.push({ index, title, aliases, label: caseName(groups[index].name) });
      if (selected === index) included = new Set(indices);
    }
    if (code === '1.002759' && selected === 6) refs = range(8, 15);
    if (code === '1.001939' && (selected === 1 || selected === 11)) refs = range(2, 9);
  } else if (!outdated) {
    const titles = authorization.size ? authorization : labels;
    const exclusive = new Set(titles.keys());
    if (exclusive.size) {
      if (authorization.size) choices.push({ index: -1, title: 'Tự thực hiện', label: 'Tự thực hiện, không ủy quyền' });
      for (const index of exclusive) {
        const label = caseName(groups[index].name);
        const aliases = (code === '1.012786' || /Mất (?:Giấy chứng nhận|Trang bổ sung)/u.test(titles.get(index) ?? '')) ? (index ? ['mất trang bổ sung'] : ['mất sổ đỏ', 'mất sổ hồng']) :
          code === '1.115971' ? (index ? ['sang tên xe', 'bán xe'] : ['xe hết niên hạn', 'xe bị mất']) : undefined;
        choices.push({ index, title: titles.get(index) || label, label, aliases });
      }
      if (choices.some(c => c.index === selected)) included = new Set(groups.map((_, i) => i).filter(i => !exclusive.has(i) || i === selected));
    }
  }
  return { choices, checked, outdated, review, evidence, documents: groups, authorization: !!authorization.size, refs,
    applies: (index: number) => !choices.length || !!included?.has(index) };
}

export const normalizeCase = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replaceAll('đ', 'd').replace(/[^\p{L}\d]+/gu, ' ').trim();

export function suggestedCase(options: CaseChoice[], search: string) {
  const q = ' ' + normalizeCase(search) + ' ';
  const matched = options.flatMap(option => [option.title, ...option.aliases ?? []].flatMap(phrase => {
    const key = normalizeCase(phrase);
    return key.includes(' ') && q.includes(' ' + key + ' ') ? [{ index: option.index, score: key.length }] : [];
  })).sort((a, b) => b.score - a.score);
  const top = matched[0];
  if (!top || matched.some(m => m.score === top.score && m.index !== top.index)) return undefined;
  return top.index;
}
