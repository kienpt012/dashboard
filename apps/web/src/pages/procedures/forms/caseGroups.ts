import type { Procedure } from '../types';

// The labels below shorten the source headings for navigation. They never
// classify a person. Group indices refer to the published order, starting at 0.
const identityData = [
  'Thông tin của công dân',
  'Thông tin của người gốc Việt Nam chưa xác định được quốc tịch',
] as const;
const nationality = [
  'Chưa có giấy tờ chứng minh quốc tịch Việt Nam',
  'Đã có giấy tờ chứng minh quốc tịch Việt Nam',
] as const;
const inspections = [
  'Kiểm định lần đầu',
  'Kiểm định định kỳ',
  'Xe có chứng nhận đăng ký tạm thời',
] as const;
const weatherPermits = [
  'Cá nhân đề nghị cấp phép',
  'Tổ chức đề nghị cấp phép',
] as const;

const cases: Record<string, [number, readonly string[]]> = {
  '1.116414': [0xe862a656, [
    'Cấp giấy chứng nhận căn cước và thu thập, cập nhật thông tin',
    'Cấp đổi giấy chứng nhận căn cước',
    'Cấp lại giấy chứng nhận căn cước',
  ]],
  '1.116409': [0x19a0cebe, identityData],
  '1.116411': [0xc51a1036, identityData],
  '1.116412': [0xa1ba7666, identityData],
  '1.005136': [0x25e923c0, nationality],
  '1.005137': [0xaf458114, nationality],
  '1.116612': [0x6a1b187f, [
    'Nộp trực tiếp hoặc qua bưu chính',
    'Nộp trực tuyến',
  ]],
  '2.000406': [0x55cfacf6, [
    'Chứng nhận lãnh sự giấy tờ Việt Nam để sử dụng ở nước ngoài',
    'Hợp pháp hóa lãnh sự giấy tờ nước ngoài để sử dụng ở Việt Nam',
  ]],
  '1.010103': [0x38836a64, [
    'Có quyết định trục xuất bằng văn bản và không có hộ chiếu',
    'Ra nước ngoài có thời hạn, mất hộ chiếu và muốn về nước ngay',
    'Vì lý do quốc phòng, an ninh',
  ]],
  '1.003425': [0x99e03333, [
    'Cá nhân bảo lãnh cho thân nhân',
    'Cơ quan, tổ chức đề nghị',
  ]],
  '1.012786': [0x79277a9c, [
    'Mất Giấy chứng nhận',
    'Mất Trang bổ sung của Giấy chứng nhận',
  ]],
  '1.012781': [0xff604926, [
    'Diện tích tăng thêm do nhận chuyển quyền từ thửa đất đã có Giấy chứng nhận',
    'Diện tích tăng thêm chưa được cấp Giấy chứng nhận',
  ]],
  '1.012785': [0x6857b3af, [
    'Có hợp đồng hoặc văn bản chuyển quyền nhưng chưa được trao Giấy chứng nhận',
    'Chỉ có Giấy chứng nhận của bên chuyển quyền, thiếu hợp đồng hoặc văn bản chuyển quyền',
  ]],
  '1.012787': [0xd41ce6e4, [
    'Chủ đầu tư dự án nộp hồ sơ',
    'Người nhận chuyển nhượng trực tiếp nộp hồ sơ',
  ]],
  '1.013965': [0xa63220e5, [
    'Đề nghị phê duyệt phương án sử dụng đất kết hợp đa mục đích',
    'Gia hạn phương án sử dụng đất kết hợp đa mục đích',
  ]],
  '1.013978': [0xc3dc2516, [
    'Đăng ký, cấp Giấy chứng nhận cho hộ gia đình, cá nhân, cộng đồng dân cư',
    'Đăng ký, cấp lần đầu cho người gốc Việt Nam định cư ở nước ngoài',
    'Đã có Thông báo xác nhận kết quả đăng ký đất đai',
  ]],
  '1.115971': [0x2ad2162a, [
    'Xe hết niên hạn, hỏng không sử dụng được, bị thải bỏ hoặc mất không tìm được',
    'Xe chuyển quyền sở hữu, tái xuất, hết hạn đăng ký hoặc tháo máy để đăng ký cho xe khác',
  ]],
  '1.013101': [0x7c5b1e9b, inspections],
  '1.005103': [0xd260f90e, inspections],
  '1.004993': [0x558d7d02, [
    'Giấy chứng nhận bị mất hoặc hỏng',
    'Thay đổi nội dung trên Giấy chứng nhận',
  ]],
  '1.013071': [0xf10b9d0d, [
    'Chứng chỉ bị hỏng hoặc sai thông tin',
    'Mất chứng chỉ',
    'Chứng chỉ bị thu hồi theo trường hợp nêu ở nguồn',
    'Chứng chỉ hết hiệu lực sau ngày 01/07/2026',
    'Chứng chỉ hết hiệu lực trước ngày 01/07/2026',
  ]],
  '2.001212': [0xa807d7d9, [
    'Giấy chứng nhận đăng ký bị hỏng',
    'Mất Giấy chứng nhận đăng ký',
  ]],
  '2.001218': [0x5d76a22e, [
    'Vùng hoạt động có dự án đầu tư xây dựng',
    'Vùng hoạt động không có dự án đầu tư xây dựng',
  ]],
  '1.005098': [0xb6a02d6c, [
    'Vận động viên thuộc diện xét đặc cách',
    'Tai nạn, ốm hoặc có việc đột xuất đặc biệt sau khi đã thi ít nhất một bài',
    'Không thể dự thi vì tai nạn, ốm hoặc việc đột xuất đặc biệt trong 10 ngày trước kỳ thi hoặc buổi thi đầu tiên',
  ]],
  '1.001714': [0x019eb9d7, [
    'Học tại cơ sở giáo dục công lập',
    'Học tại cơ sở giáo dục ngoài công lập',
  ]],
  '1.013817': [0x07e7e41e, [
    'Cấp giấy chứng nhận đăng ký hành nghề',
    'Cấp lại giấy chứng nhận đăng ký hành nghề',
  ]],
  '1.013034': [0xc28ccb49, [
    'Cấp mới thẻ nhân viên tiếp cận cộng đồng',
    'Cấp lại thẻ nhân viên tiếp cận cộng đồng',
  ]],
  '2.002633': [0x5aba22ff, [
    'Chưa có thẻ thẩm định viên về giá',
    'Đã có thẻ thẩm định giá tài sản và muốn thi thẻ thẩm định giá doanh nghiệp',
  ]],
  '1.005100': [0x14ef7d29, [
    'Cá nhân tư vấn',
    'Tổ chức tư vấn',
  ]],
  '1.003099': [0x25dc04ed, weatherPermits],
  '1.000987': [0xc1e12461, weatherPermits],
  '1.013746': [0xf2fe652f, [
    'Đại diện thân nhân hoặc người hưởng trợ cấp thờ cúng liệt sĩ',
    'Tổ chức, cá nhân được ủy quyền',
  ]],
  '1.013194': [0x2a6c45b1, [
    'Chuyển hồ sơ giữa các cơ quan, đơn vị trực thuộc Bộ',
    'Chuyển hồ sơ ra ngoài Quân đội, Ban Cơ yếu Chính phủ',
  ]],
};

// Only these registrations have one common group followed by exactly four
// alternative authorization routes. Never select away the common group.
const authorizations: Record<string, number> = {
  '1.001612': 0x87a32e7e,
  '1.001570': 0x8c77e28b,
  '1.001266': 0x7a062f92,
  '1.014035': 0x79b24f4d,
  '2.002045': 0xc7ede6a2,
  '2.002018': 0x60495c78,
  '2.002008': 0x085150a3,
  '2.000416': 0x39b00fac,
  '1.010029': 0x639f2444,
  '1.005169': 0x87940c80,
};

// FNV-1a change detector for the reviewed catalogue, not an authenticity check.
// A sync date may change. Any change to the decision, title, group order,
// documents or counts disables grouping until that procedure is reviewed again.
// To add an entry, review every source group and record catalogueVersion(item) above.
export function catalogueVersion(item: Procedure): number {
  const detail = item.detail;
  if (!detail) return -1;
  const data = JSON.stringify([item.id, item.code, item.name, detail.decision,
    detail.dossiers.map(g => [g.name, g.documents.map(d => [d.name, d.original, d.copy])]),
  ]);
  let value = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) value = Math.imul(value ^ data.charCodeAt(i), 0x01000193);
  return value >>> 0;
}

export function reviewedCase(code: string): boolean {
  return Object.hasOwn(cases, code) || Object.hasOwn(authorizations, code);
}

export function caseLabels(item: Procedure): Map<number, string> {
  const result = new Map<number, string>();
  if (!item.detail || !Object.hasOwn(cases, item.code)) return result;
  const [expected, labels] = cases[item.code];
  if (catalogueVersion(item) !== expected) return result;
  // For 1.115971 only groups 0 and 1 are distinct cases. Groups 2 and 3
  // without documents remain as common notes for both selections.
  labels.forEach((label, index) => result.set(index, label));
  return result;
}

export function caseGroups(item: Procedure): Set<number> {
  return new Set(caseLabels(item).keys());
}

export function authorizationGroups(item: Procedure): Map<number, string> {
  if (!item.detail || !Object.hasOwn(authorizations, item.code) || catalogueVersion(item) !== authorizations[item.code]) {
    return new Map();
  }
  return new Map([
    [1, 'Ủy quyền cho cá nhân'],
    [2, 'Ủy quyền cho tổ chức'],
    [3, 'Ủy quyền cho đơn vị cung cấp dịch vụ bưu chính công ích'],
    [4, 'Ủy quyền cho đơn vị cung cấp dịch vụ bưu chính khác'],
  ]);
}
