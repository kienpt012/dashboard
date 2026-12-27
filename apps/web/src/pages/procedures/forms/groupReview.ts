import type { Procedure } from '../types';
import { catalogueVersion } from './caseGroups';
import versions from './groupVersions.json';

// Scope is pinned to the snapshot of the original 826 records. Newly imported
// procedures and changed groups go back through the audit queue.
export type GroupSelection = { version: number; included: number[]; reason: string };
export type Section = {
  index: number;
  label: string;
  title: string;
  role: 'fixed' | 'main' | 'extra';
};
export type GroupReview = {
  version: number;
  mode: 'one' | 'combine' | 'steps';
  sections: Section[];
  proxies?: number[];
  house?: House;
};

/** Nguồn nhắc nhà ở riêng lẻ ở tên và thời hạn nhưng không có nhóm giấy tờ riêng. Danh sách lấy từ nhóm công trình chung,
 * bỏ mục chỉ dành cho dự án và ghi bản vẽ theo Điều 60, Điều 61 Nghị định 217/2026/NĐ-CP. */
type House = { group: number; papers: Record<number, string | undefined>; at: string };
const drawings = 'bản vẽ mặt bằng công trình trên lô đất kèm sơ đồ vị trí; mặt bằng các tầng, các mặt đứng và mặt cắt chính; mặt bằng móng và mặt cắt móng kèm sơ đồ đấu nối cấp nước, thoát nước, cấp điện; bản cam kết bảo đảm an toàn cho công trình liền kề. Kết quả thủ tục phòng cháy, chữa cháy và báo cáo thẩm tra thiết kế chỉ nộp khi pháp luật có yêu cầu.';
const land = 'Một trong các giấy tờ hợp pháp về đất đai theo Điều 55 Nghị định 217/2026/NĐ-CP';
const houses: Record<string, House> = {
  '1.013225': { group: 0, at: 'Điều 60 Nghị định 217/2026/NĐ-CP',
    papers: { 0: undefined, 1: land, 3: 'Bộ bản vẽ thiết kế xây dựng, gồm ' + drawings } },
  '1.013229': { group: 0, at: 'Điều 60 và Điều 61 Nghị định 217/2026/NĐ-CP',
    papers: { 0: undefined, 1: land, 2: undefined, 4: 'Hồ sơ thiết kế sửa chữa, cải tạo, gồm ' + drawings } },
};
export const houseReason = 'Nhà ở riêng lẻ của hộ gia đình, cá nhân';
export const houseChoice = ({ house, version }: GroupReview): GroupSelection | undefined =>
  house && { version, included: [house.group], reason: houseReason };
export const chosenHouse = (review?: GroupReview, choice?: GroupSelection) =>
  choice?.reason === houseReason && choice.included.length === 1 && choice.included[0] === review?.house?.group ? review?.house : undefined;

const single: [RegExp, RegExp, string, string][] = [
  [/^cấp lại giấy chứng nhận (?:đã cấp do |do )?bị mất$/u, /^mất trang bổ sung$/u,
    'Mất Giấy chứng nhận', 'Mất Trang bổ sung của Giấy chứng nhận'],
  [/^đất để thực hiện dự án chưa được cấp giấy chứng nhận$/u, /^đất để thực hiện dự án đã được cấp giấy chứng nhận$/u,
    'Đất dự án chưa có Giấy chứng nhận', 'Đất dự án đã có Giấy chứng nhận'],
  [/^chủ đầu tư dự án nộp hồ sơ đăng ký, cấp giấy chứng nhận cho người nhận chuyển nhượng/u,
    /^người nhận chuyển nhượng quyền sử dụng đất.*trực tiếp thực hiện$/u,
    'Chủ đầu tư dự án nộp cho người nhận chuyển nhượng', 'Người nhận chuyển nhượng trực tiếp thực hiện'],
  [/^người đang sử dụng đất do nhận chuyển quyền.*chỉ có hợp đồng.*không trao giấy chứng nhận/u,
    /^bên nhận chuyển quyền.*chỉ có giấy chứng nhận.*không có hợp đồng/u,
    'Có hợp đồng hoặc văn bản chuyển quyền, chưa được trao Giấy chứng nhận',
    'Chỉ có Giấy chứng nhận của bên chuyển quyền, thiếu hợp đồng hoặc văn bản chuyển quyền'],
  [/^thửa đất gốc đã có giấy chứng nhận.*tăng thêm do nhận chuyển quyền.*đã được cấp giấy chứng nhận/u,
    /^thửa đất gốc đã có giấy chứng nhận.*tăng thêm.*chưa được cấp giấy chứng nhận/u,
    'Diện tích tăng thêm do nhận chuyển quyền từ thửa đã có Giấy chứng nhận',
    'Phần diện tích tăng thêm chưa được cấp Giấy chứng nhận'],
  [/^xử lý bình thường$/u, /^xử lý ưu tiên$/u, 'Xử lý bình thường', 'Xử lý ưu tiên'],
  [/^hàng hóa nhập khẩu đã có giấy chứng nhận hợp quy$/u, /^hàng hóa nhập khẩu chưa có giấy chứng nhận hợp quy$/u,
    'Hàng nhập khẩu đã có Giấy chứng nhận hợp quy', 'Hàng nhập khẩu chưa có Giấy chứng nhận hợp quy'],
];

const shortcuts: [RegExp, string][] = [
  [/^đổi tên hoặc thay đổi thông tin về người sử dụng đất/u, 'Đổi tên hoặc thông tin của người sử dụng đất, chủ sở hữu tài sản'],
  [/^thay đổi số hiệu hoặc địa chỉ của thửa đất/u, 'Đổi số hiệu hoặc địa chỉ thửa đất'],
  [/^thay đổi hạn chế quyền sử dụng đất/u, 'Thay đổi hạn chế về quyền hoặc quyền đối với thửa đất liền kề'],
  [/^giảm diện tích thửa đất do sạt lở/u, 'Diện tích giảm do sạt lở tự nhiên'],
  [/^thay đổi quyền sử dụng đất.*do chia, tách, hợp nhất, sáp nhập tổ chức/u, 'Chia, tách, hợp nhất, sáp nhập hoặc chuyển đổi tổ chức'],
  [/^điều chỉnh quy hoạch xây dựng chi tiết$/u, 'Điều chỉnh quy hoạch xây dựng chi tiết'],
  [/^cấp giấy chứng nhận cho từng thửa đất theo quy hoạch/u, 'Cấp Giấy chứng nhận từng thửa theo quy hoạch cho chủ đầu tư'],
  [/^thay đổi quyền sử dụng đất.*theo thỏa thuận của các thành viên hộ gia đình/u, 'Thỏa thuận của các thành viên hộ gia đình hoặc vợ chồng'],
  [/^thay đổi quyền sử dụng đất xây dựng công trình.*công trình ngầm/u, 'Quyền sử dụng đất, sở hữu công trình ngầm'],
  [/^bán tài sản, điều chuyển.*tài sản công/u, 'Bán, điều chuyển hoặc chuyển nhượng tài sản công'],
  [/^nhận quyền sử dụng đất.*giải quyết tranh chấp/u, 'Nhận quyền theo kết quả giải quyết tranh chấp, bản án hoặc quyết định'],
  [/^nhận quyền sử dụng đất.*xử lý tài sản thế chấp/u, 'Nhận quyền khi xử lý tài sản thế chấp'],
  [/ủy quyền cho đơn vị cung cấp dịch vụ bưu chính không phải/u, 'Ủy quyền qua dịch vụ bưu chính khác'],
  [/ủy quyền cho đơn vị cung cấp dịch vụ bưu chính công ích/u, 'Ủy quyền qua dịch vụ bưu chính công ích'],
  [/ủy quyền cho cá nhân thực hiện/u, 'Ủy quyền cho cá nhân'],
  [/ủy quyền cho tổ chức thực hiện/u, 'Ủy quyền cho tổ chức'],
];

// Repeated paragraphs differ in the lead condition and the final action.
function household(index: number) {
  if (index === 0) return 'Cấp lại bản giấy đã mất, cháy, rách, nát hoặc bị tiêu hủy';
  if (index === 13) return 'Mua bán, tặng cho, thừa kế trước khi Nghị định 168/2025/NĐ-CP có hiệu lực';
  if (index > 12) return;
  const action = ['Đổi tên, trụ sở, vốn, ngành nghề hoặc thông tin đăng ký thuế',
    'Ủy quyền thành viên khác làm chủ hộ', 'Đổi chủ hộ do chủ hộ chết, mất tích hoặc thay đổi năng lực hành vi',
    'Hộ có hai thành viên, thành viên còn lại làm chủ hộ', 'Thay đổi thành viên',
    'Tạm ngừng hoặc tiếp tục kinh doanh trước thời hạn'][(index - 1) % 6];
  return (index <= 6 ? 'Giấy cấp trước Nghị định 168/2025/NĐ-CP' : 'Dùng mã định danh thay mã số thuế') + ' · ' + action;
}

export function hasGroupReview(code: string) {
  return Object.hasOwn(versions, code);
}

function normalized(label: string) {
  return label.toLowerCase().replace(/\s+/g, ' ').replace(/^[*•+\s–-]+|[.:]+$/g, '').trim()
    .replace(/^(?:[a-đ]|\d+)[.)]\s*|^\(\d+\)\s*/u, '')
    .replace(/^hồ sơ đăng ký biến động /u, '').replace(/^đối với /u, '').replace(/^trường hợp /u, '').trim();
}

export function reviewGroups(item: Procedure): GroupReview | undefined {
  if (!item.detail || !hasGroupReview(item.code)) return;
  const version = versions[item.code as keyof typeof versions];
  if (catalogueVersion(item) !== version) return;
  const sections: Section[] = [];
  const steps = item.detail.dossiers.every(group => /^bước\s+\d/iu.test(group.name));
  item.detail.dossiers.forEach((group, index) => {
    if (!group.documents.length) return;
    const label = group.name.trim() || 'Nhóm ' + (index + 1) + ' · Nguồn không ghi tiêu đề';
    const name = normalized(label);
    const title = (item.code === '2.000575' && household(index)) || shortcuts.find(([re]) => re.test(name))?.[1] || label;
    // Never drop a shared, unlabelled, procedural or unresolved group. Extra
    // evidence cannot by itself constitute the principal application.
    const fixed = steps || !/trường hợp|đối với|^TH\s*\d/iu.test(group.name) ||
      /^(?:bước\s+\d|lưu ý|ghi chú|giấy tờ phải xuất trình|hồ sơ chung|hồ sơ khai nghĩa vụ tài chính)/iu.test(name) ||
      group.documents.some(d => !/[\p{L}\p{N}].*[\p{L}\p{N}]/su.test(d.name));
    const extra = /^(?:ngoài |ủy quyền |uỷ quyền |kèm theo |bổ sung thêm )|ngoài (?:những |các )?giấy tờ|ủy quyền cho (?:cá nhân|tổ chức|đơn vị)/iu.test(name);
    sections.push({ index, label, title, role: fixed ? 'fixed' : extra ? 'extra' : 'main' });
  });
  const choices = sections.filter(s => s.role !== 'fixed');
  if (choices.length === 2 && choices.every(s => s.role === 'main')) {
    const pair = single.find(([a, b]) => a.test(normalized(choices[0].label)) && b.test(normalized(choices[1].label)));
    if (pair) {
      choices[0].title = pair[2];
      choices[1].title = pair[3];
      return { version, mode: 'one', sections };
    }
  }
  // If every group refers to other material, retain the whole source.
  if (!sections.some(s => s.role !== 'extra')) sections.forEach(s => { s.role = 'fixed'; });
  const proxies = sections.filter(s => s.role === 'extra' && s.title.startsWith('Ủy quyền'));
  return { version, house: houses[item.code], mode: sections.every(s => s.role === 'fixed') ? 'steps' : 'combine', sections,
    proxies: proxies.length === 4 && new Set(proxies.map(s => s.title)).size === 4 ? proxies.map(s => s.index) : undefined };
}

export function accessory(s: Section) {
  return s.role === 'extra' || /^[*•\s-]*(?:lưu ý|ghi chú|hồ sơ khai nghĩa vụ tài chính|các giấy tờ phải xuất trình)/iu.test(s.label);
}

export function hasPrincipal(review: GroupReview, chosen: Set<number>) {
  return review.sections.some(s => chosen.has(s.index) && !accessory(s));
}

export function validGroups(review: GroupReview, choice?: GroupSelection): choice is GroupSelection {
  if (review.mode !== 'combine' || !choice || choice.version !== review.version || !Array.isArray(choice.included)
    || typeof choice.reason !== 'string' || choice.reason.length > 180 || /[\p{Cc}\p{Cf}]/u.test(choice.reason)) return false;
  const chosen = new Set(choice.included);
  if (chosen.size !== choice.included.length || !chosen.size || chosen.size > review.sections.length) return false;
  if (chosen.size < review.sections.length ? !choice.reason.trim() : !!choice.reason) return false;
  const expected = review.sections.filter(s => chosen.has(s.index));
  return expected.length === chosen.size && expected.every((s, i) => s.index === choice.included[i]) &&
    review.sections.every(s => s.role !== 'fixed' || chosen.has(s.index)) &&
    hasPrincipal(review, chosen) && (review.proxies?.filter(i => chosen.has(i)).length ?? 0) <= 1;
}

export function groupSummary(review: GroupReview, selection: GroupSelection) {
  const omitted = review.sections.filter(s => !selection.included.includes(s.index));
  const house = chosenHouse(review, selection);
  if (house) return { title: houseReason, omitted, detail: ['Bản công bố chưa có nhóm giấy tờ riêng cho nhà ở. Danh sách bên dưới đối chiếu theo ' + house.at + '.'] };
  const title = 'Đã giữ ' + selection.included.length + '/' + review.sections.length + ' nhóm giấy tờ';
  const detail = review.sections.map(s => (omitted.includes(s) ? 'Không áp dụng' : 'Giữ lại') + ' · ' + (s.index + 1) + '. ' + s.label);
  if (omitted.length) detail.push('Lý do loại nhóm · ' + selection.reason);
  return { title, detail, omitted };
}
