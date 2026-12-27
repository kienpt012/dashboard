import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Procedure, ProcedureCatalog } from '../../apps/api/src/procedures-source';
import type { WardScope } from '../../apps/api/src/procedure-ward';

export const places = ['phuong', 'cong-an-phuong', 'quan-su-phuong', 'cong-chung', 'truc-tuyen', 'thanh-pho', 'trung-uong', 'tinh-khac', 'nuoc-ngoai', 'noi-bo'] as const;
export const audiences = ['ca-nhan', 'ho-kinh-doanh', 'to-chuc'] as const;
export type Place = typeof places[number];
type Audience = typeof audiences[number];
type Field = 'issuer' | 'departments' | 'steps' | 'methods' | 'reviewed';
type Basis = { field: Field; quote: string };
export type Review = { place: Place; who: Audience[]; missed?: string[]; border?: boolean; note?: string; reason: string };
export type Scope = Omit<Review, 'reason'> & { basis: Basis; at?: WardScope['at'] };
export const dir = join(__dirname, '../../apps/api/data/ward');
export function readData<T>(name: string): T {
  return JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
}

export function catalogue(): Procedure[] {
  const source: ProcedureCatalog = JSON.parse(gunzipSync(readFileSync(join(dir, '../procedures/catalog.json.gz'))).toString('utf8'));
  if (!source.items.length || new Set(source.items.map(x => x.code)).size !== source.total || source.total !== source.items.length) {
    throw new Error('Danh mục thiếu mã hoặc có mã trùng.');
  }
  return source.items;
}

function audience(item: Procedure): Audience[] {
  const groups: Audience[] = [];
  const targets = item.targets.join(' ');
  if (/công dân|người |cá nhân|cán bộ|đảng viên/i.test(targets) || /cá nhân|hộ gia đình/i.test(item.name)) groups.push('ca-nhan');
  if (/hộ kinh doanh|cá nhân kinh doanh|hộ, cá nhân kinh doanh|hộ sản xuất, kinh doanh/i.test(
    [targets, item.name, item.detail?.requirements, ...(item.detail?.steps ?? [])].join(' '))) groups.push('ho-kinh-doanh');
  if (!groups.length || /tổ chức|doanh nghiệp|hợp tác xã|cơ quan/i.test(targets)) groups.push('to-chuc');
  return groups;
}

// Phân loại theo đầu mối nhận hồ sơ. Cơ quan ban hành có thể khác cấp tiếp nhận.
export function excluded(item: Procedure): 'tinh-khac' | 'noi-bo' | undefined {
  if (item.type === 'STANDARD_INTERNAL') return 'noi-bo';
  if ((item.type === 'SPECIFIC' || /^(UBND|Ủy ban nhân dân|Uỷ ban nhân dân|Sở |Trung tâm phục vụ hành chính công)/i.test(item.issuer))
    && !/Hồ Chí Minh|TP\.?\s*HCM/i.test(item.issuer)) return 'tinh-khac';
}

const borderOnly = /(?:tại|ở|trú (?:tại|ở)) khu vực biên giới|cư dân biên giới|chợ biên giới|thương mại biên giới|thông hành (?:xuất, nhập cảnh vùng )?biên giới|cửa khẩu biên giới đất liền|tại (?:các )?xã (?:khu vực biên giới|hải đảo)/i;
const commune = /(?:ủy ban nhân dân|uỷ ban nhân dân|ubnd|đăng ký kinh doanh|phục vụ hành chính công|bộ phận một cửa|tư pháp.{0,4}hộ tịch) (?:cấp )?(?:xã|phường|đặc khu)/i;
const police = /công an (?:cấp )?(?:xã|phường|đặc khu)/i;
const army = /(?:ban chỉ huy quân sự|ban chqs) (?:cấp )?(?:xã|phường|đặc khu)/i;
const province = /cấp (?:tỉnh|huyện)|(?:UBND|nhân dân|công an) (?:tỉnh|thành phố)|(?:^|[\s,])sở (?:tư pháp|xây dựng|nông nghiệp|lao động|khoa học|công thương|nội vụ|tài chính|kế hoạch|giao thông|văn hoá|văn hóa|giáo dục|y tế|du lịch|thông tin|an toàn|tài nguyên|dân tộc)|văn phòng đăng ký (?:quyền sử dụng )?đất|cơ quan thuế|thuế (?:cơ sở|tỉnh)|bảo hiểm xã hội (?:cơ sở|tỉnh)|cơ quan (?:bảo hiểm xã hội|bhxh)|cơ sở giáo dục|trường (?:trung học|tiểu học)|phòng (?:cảnh sát|quản lý xuất nhập cảnh|xuất nhập cảnh)|ngân hàng nhà nước (?:chi nhánh|khu vực)|trung tâm dịch vụ việc làm|tổ chức dịch vụ việc làm công|phòng công chứng|tòa án nhân dân (?:khu vực|tỉnh)|hải quan (?:khu vực|cửa khẩu)|kho bạc nhà nước (?:khu vực|các cấp)|đơn vị điện lực|công ty điện lực|các tỉnh, thành phố|cơ quan đăng ký kinh doanh cấp tỉnh/i;
const ministry = /(?:^|\s)(?:bộ (?:công an|quốc phòng|tài chính|tư pháp|y tế|giáo dục|nông nghiệp|xây dựng|khoa học|nội vụ|công thương|văn hóa)|cục |vụ |trung ương|ngân hàng nhà nước Việt Nam|thủ tướng chính phủ)/i;
const embassy = /cơ quan đại diện (?:của )?Việt Nam (?:ở|tại) nước ngoài|đại sứ quán Việt Nam/i;
const intake = /(?:gửi|nộp|đến|tiếp nhận|trực tiếp|liên hệ)[^.;\n]{0,150}$/i;

function snippet(field: Field, raw: string, offset = 0): Basis {
  const start = Math.max(0, offset - 38);
  const text = raw.slice(start, start + 170);
  const quote = (start ? text.replace(/^\S*\s/, '') : text).trim();
  return { field, quote: quote || raw.trim().slice(0, 170) };
}

function locate(item: Procedure): Pick<Scope, 'place' | 'basis'> {
  const { issuer, departments, detail } = item;
  const byIssuer = (place: Place) => ({ place, basis: snippet('issuer', issuer) });
  if (/Bộ Ngoại giao/i.test(issuer)) return byIssuer('nuoc-ngoai');
  const passages: [Field, string][] = [
    ...(detail?.steps ?? []).map((s): [Field, string] => ['steps', s]),
    ...(detail?.methods ?? []).map((m): [Field, string] => ['methods', m.description]),
  ];
  const candidates: [Place, RegExp][] = [
    ['quan-su-phuong', army], ['cong-an-phuong', police], ['phuong', commune],
    ['nuoc-ngoai', embassy], ['thanh-pho', province], ['trung-uong', ministry],
  ];
  function match(field: Field, raw: string, place: Place, pattern: RegExp, receiving = false) {
    const value = raw.replace(/\s+/g, ' ').trim();
    const offset = value.search(pattern);
    if (offset < 0 || (receiving && !intake.test(value.slice(Math.max(0, offset - 180), offset)))) return;
    return { place, basis: snippet(field, value, offset) };
  }
  // Tránh coi nơi xác nhận giấy tờ hoặc địa chỉ cư trú là nơi nộp hồ sơ.
  for (const [place, pattern] of candidates) {
    for (const department of departments) {
      const hit = match('departments', department, place, pattern);
      if (hit) return hit;
    }
    if (place === 'trung-uong') continue;
    for (const [field, raw] of passages) {
      const hit = match(field, raw, place, pattern, true);
      if (hit) return hit;
    }
  }
  if (/Hồ Chí Minh|TP\.?\s*HCM|Điện lực Việt Nam|Tòa án nhân dân/i.test(issuer)) return byIssuer('thanh-pho');
  for (const [place, pattern] of candidates) {
    for (const [field, raw] of passages) {
      const hit = match(field, raw, place, pattern);
      if (hit) return hit;
    }
  }
  return byIssuer('trung-uong');
}

export const receives = (steps: string[] = [], quote: string) => steps.join(' ').replace(/\s+/g, ' ').includes(quote);

export function classify(item: Procedure, review?: Review): Scope {
  const fixed = excluded(item);
  const border = (review?.border ?? borderOnly.test(item.name)) ? { border: true as const } : {};
  if (fixed) return { place: fixed, who: audience(item), basis: snippet('issuer', item.issuer), ...border };
  if (review) {
    return { place: review.place, who: review.who, basis: snippet('reviewed', review.reason), ...border, ...(review.missed && { missed: review.missed }),
      ...(review.note && { note: review.note }) };
  }
  return { ...locate(item), who: audience(item), ...border };
}

export function generate(items: Procedure[], reviews: Record<string, Review>): Record<string, Scope> {
  return Object.fromEntries(items.map(item => [item.code, classify(item, reviews[item.code])]).sort(([a], [b]) => String(a).localeCompare(String(b))));
}

if (require.main === module) {
  const items = catalogue(), scope = generate(items, readData('scope-reviewed')), before = readData<Record<string, Scope>>('scope');
  // Nơi nhận riêng ghi tay: giữ lại khi trình tự đang công bố vẫn còn câu trích.
  for (const { code, detail } of items) {
    const at = before[code]?.at;
    if (at && receives(detail?.steps, at.quote)) scope[code].at = at;
    else if (at) console.log('Bỏ nơi nhận của %s: trình tự không còn câu "%s"', code, at.quote);
  }
  writeFileSync(join(dir, 'scope.json'), JSON.stringify(scope, null, 2) + '\n');
  console.log('Đã phân loại %d thủ tục.', Object.keys(scope).length);
}
