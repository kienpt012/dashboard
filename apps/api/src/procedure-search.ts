import { needsExactCode, type Procedure } from './procedures-source';
import { foreigner, overseas } from './procedure-search-words';
import { summarize } from './procedure-summary';
import type { LifeEvent, Match, WardLayer } from './procedure-ward';

export function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

// Specific cases take precedence. The codes identify candidates in the national catalogue.
// A synonym affects ranking only. It never changes the contents of the dossier.
const phrases: [RegExp, string, string, string][] = [
  [/\bchuyen truong\b/, 'chuyển trường và tiếp nhận học sinh', '2.002854', 'giáo dục'],
  [/\b(doi ten|doi ho|doi ho ten|sua ten)\b.*\b(cho con|cho be|cho chau|con toi|cho tre)\b/, 'thay đổi thông tin hộ tịch', '1.004859', 'hộ tịch'],
  [/\b(chao doi|moi co (em be|con)|sinh be|vua sinh (chau|con)|vua de (con|be))\b/, 'đăng ký khai sinh', '1.001193', 'hộ tịch'],
  [/\b(ba|bo|cha|me|ong|chong|vo|nguoi than|nguoi nha)( toi)? (vua |moi )?(qua doi|tu tran|mat)$/, 'đăng ký khai tử', '1.000656', 'hộ tịch'],
  [/\b(cap lai|lam lai)\b.*\b(so do|so hong|so dat)\b/, 'cấp lại hoặc cấp đổi giấy chứng nhận', '1.012786 1.012783', 'đất đai'],
  [/\b(nghi ban hang|dong cua hang|dong quan|nghi kinh doanh|ngung buon ban|giai the ho kinh doanh)\b/, 'chấm dứt hoặc tạm ngừng hộ kinh doanh', '1.001266 1.001570', 'hộ kinh doanh'],
  [/\b(sua|dinh chinh|cai chinh|doi ten|doi ho|sai (ten|ngay sinh|ho))\b.*\b(khai sinh|ho tich)\b|\bkhai sinh\b.*\b(bi sai|sai ten|doi ho)\b/, 'cải chính hộ tịch', '1.004859', 'hộ tịch'],
  [/\b(nhan cha|nhan con|nhan me|nhan bo|them ten (cha|bo))\b.*\bkhai sinh\b|\bkhai sinh\b.*\bnhan cha\b/, 'đăng ký khai sinh kết hợp đăng ký nhận cha mẹ con', '1.000689 1.001022', 'hộ tịch'],
  [/(?<!\b(xac|than|ca) )\b(nhan (cha|con|me|bo)(?! nuoi)|nhan lai con)\b/, 'đăng ký nhận cha mẹ con', '1.001022', 'hộ tịch'],
  [/\b(chung thuc chu ky|xac nhan chu ky|cong chung chu ky)\b/, 'chứng thực chữ ký', '1.001590', 'chứng thực'],
  [/\b(tro cap nguoi gia|tro cap nguoi cao tuoi|huu tri xa hoi|tro cap tuoi gia)\b/, 'trợ cấp hưu trí xã hội', '1.014027', 'hưu trí xã hội'],
  [/\b(sua nha|cai tao nha|sua chua nha)\b/, 'giấy phép xây dựng sửa chữa', '1.013229', 'xây dựng'],
  [/\b(tam ngung|tam nghi|tam dung)\b.*\b(buon ban|ho kinh doanh|kinh doanh|cua hang|quan)\b/, 'tạm ngừng kinh doanh', '1.001570', 'hộ kinh doanh'],
  [/\b(khai sinh|giay sinh)\b.*\b(ban sao|trich luc|bi mat|mat ban|xin lai)\b|\b(mat|sao|trich luc|xin lai)\b.*\bkhai sinh\b/, 'bản sao giấy khai sinh', '2.000635', 'hộ tịch'],
  [/\bdang ky lai khai sinh\b/, 'đăng ký lại khai sinh', '1.004884', 'hộ tịch'],
  [/\b(khai sinh|ket hon|khai tu)\b.*\b(nuoc ngoai|ngoai quoc|bien gioi|nguoi nuoc)\b/, '', '', 'hộ tịch'],
  [/\b(khai sinh|giay sinh|be moi sinh|moi sinh (em be|con)|sinh em be|con (toi )?moi (de|sinh)|em be moi (de|sinh)|tre so sinh|lam giay cho be|sinh con xong)\b/, 'đăng ký khai sinh', '1.001193', 'hộ tịch'],
  [/\b(trich luc ho tich|ban sao ho tich|trich luc ket hon|trich luc khai tu)\b/, 'cấp bản sao trích lục hộ tịch', '2.000635', 'hộ tịch'],
  [/\bdang ky lai ket hon\b/, 'đăng ký lại kết hôn', '1.004746', 'hộ tịch'],
  [/\bdang ky lai khai tu\b/, 'đăng ký lại khai tử', '1.005461', 'hộ tịch'],
  [/\b(ket hon|hon thu|dang ky cuoi|lam dam cuoi|lay vo|lay chong|giay cuoi|dang ki cuoi|cuoi nhau)\b/, 'đăng ký kết hôn', '1.000894', 'hộ tịch'],
  [/\b(khai tu|bao tu|chung tu nguoi mat|nguoi than (qua doi|moi mat)|nguoi nha mat)\b/, 'đăng ký khai tử', '1.000656', 'hộ tịch'],
  [/\b(tam tru|nha tro|thue tro|o tro|phong tro|thue nha|kt3)\b/, 'đăng ký tạm trú', '1.116789', 'cư trú'],
  [/\b(nhap khau (cho|vao|ve|con|vo|chong)|nhap ho khau|chuyen khau|chuyen ho khau|thuong tru|nhap ho|ho khau)\b/, 'đăng ký thường trú', '1.116788', 'cư trú'],
  [/\b(vneid|dinh danh dien tu|can cuoc dien tu)\b/, 'định danh điện tử', '3.000228', 'định danh điện tử'],
  [/\b(cccd|cc cd|the can cuoc|cmnd|chung minh (nhan dan|thu)|lam can cuoc|doi can cuoc|mat can cuoc|can cuoc cong dan)\b/, 'cấp đổi cấp lại thẻ căn cước', '1.116410 1.116407 1.116405', 'căn cước'],
  [/\b(tach thua|tach so|chia dat|gop thua|hop thua)\b/, 'tách thửa hợp thửa đất', '1.012784', 'đất đai'],
  [/\b(sang ten|mua ban|chuyen nhuong|ban dat|mua dat|cho tang|tang cho)\b.*\b(so do|so hong|dat|nha)\b|\b(mua dat|ban dat|sang ten so)\b/, 'đăng ký biến động quyền sử dụng đất', '1.013831', 'đất đai'],
  [/\b(chuyen nha|chuyen den day|doi cho o|moi chuyen den)\b/, 'đăng ký nơi cư trú', '1.116788 1.116789', 'cư trú'],
  [/\b(so do|so hong|so dat|giay dat|giay to dat|dang ky dat dai)\b/, 'giấy chứng nhận quyền sử dụng đất', '1.013978', 'đất đai'],
  [/\b(xay nha|cat nha|phep xay dung)\b/, 'cấp giấy phép xây dựng', '1.013225', 'xây dựng'],
  [/\b(tien that nghiep|tro cap that nghiep|bao hiem that nghiep|bhtn)\b/, 'hưởng trợ cấp thất nghiệp', '1.014748', 'bảo hiểm thất nghiệp'],
  [/\b(sao y|photo cong chung|cong chung (giay to|ban sao|photo)|chung thuc ban sao)\b/, 'chứng thực bản sao từ bản chính', '2.000815', 'chứng thực'],
];

const fillers = /\b(toi muon|toi can|thu tuc|xin hoi|cho minh hoi|nhu the nao|lam the nao|o dau|can nhung gi|can gi|giay to gi|nhung gi|phai lam gi|mat bao lau|het bao nhieu tien|bao nhieu tien|cach lam|lam sao|lam gi|cho toi|toi|minh|muon|can phai|xin|vui long)\b/g;
// Recognize the action independently of word order. Specific actions take precedence
// over broad personal circumstances (e.g. someone renting a room who lost a passport).
type Suggestion = [intent: string, codes: string, law: string];

// A form can cover several tasks. Prefer an action the citizen can recognize
// in that form's case picker, while retaining the parent catalogue code.
function insurance(q: string, loss: boolean, central: boolean): Suggestion | undefined {
  const social = /\b(bhxh|bao hiem xa hoi)\b/.test(q);
  const health = /\b(bhyt|bao hiem y te)\b/.test(q);
  const bhxh = 'bảo hiểm xã hội';
  const bhyt = 'bảo hiểm y tế';
  if (/\b(duong suc (sau|phuc hoi)|che do om dau|nghi om (huong )?bhxh)\b/.test(q)) {
    return ['chế độ ốm đau, dưỡng sức', '1.001667', bhxh];
  }
  if (/\b(che do thai san|(huong|lanh|nhan) thai san|tien thai san|nghi thai san|tro cap thai san|bhxh thai san)\b/.test(q)) {
    return ['giải quyết hưởng chế độ thai sản', '2.000693 1.001667', bhxh];
  }
  if (!social && !health) {
    if (/\bbao (tang|giam) bao hiem\b/.test(q) && /\b(nhan vien|nguoi lao dong|cong ty)\b/.test(q)) {
      return ['đăng ký, điều chỉnh đóng BHXH bắt buộc và BHYT', '1.002051', bhxh];
    }
    return;
  }
  const again = loss || /\b(cap lai|lam lai|xin lai|that lac)\b/.test(q);
  const edit = /\b(doi the|cap doi|sua|sai|cap nhat|dinh chinh|dieu chinh thong tin|thay doi thong tin|rach|hong|hu hai)\b/.test(q);
  if (social && /\b(gop so|gop hai so|gop 2 so|hai so bhxh|2 so bhxh|trung so)\b/.test(q)) {
    return ['gộp sổ BHXH', '1.002759', bhxh];
  }
  if (social && /\b(rut|linh mot lan|huong mot lan|1 lan|mot lan)\b/.test(q) && !/\b(ho so dang ky|rut ho so|dong (1|mot) lan)\b/.test(q)) {
    return ['hưởng BHXH một lần', '1.001613', bhxh];
  }
  if (health && /\b(noi (dang ky )?(kham|kcb)|doi benh vien|chuyen noi kham|quyen loi cao hon)\b/.test(q)) {
    return ['điều chỉnh nơi khám chữa bệnh hoặc quyền lợi BHYT', '1.002759', bhyt];
  }
  // The separate police workflows are for that sector, not everyone who
  // mentions the name or administrative level of a local police office.
  if (health && /\b(than nhan (cua )?(can bo |chien si |si quan )?cong an|chien si cong an|trong cong an nhan dan|nganh cong an)\b/.test(q)) {
    if (again) return ['cấp lại thẻ BHYT trong Công an nhân dân', central ? '1.001327' : '1.001294 1.001327', bhyt];
    if (edit) return ['cấp đổi thẻ BHYT trong Công an nhân dân', central ? '1.001321' : '1.002438 1.001321', bhyt];
    return ['cấp thẻ BHYT trong Công an nhân dân', central ? '1.003116' : '2.000639 1.003116', bhyt];
  }
  if (again || edit || /\bdoi (so bhxh|bhyt|the bao hiem)\b/.test(q)) {
    if (social && !health) return [again ? 'cấp lại sổ BHXH' : 'điều chỉnh thông tin trên sổ BHXH', '1.002759', bhxh];
    return [again ? 'cấp lại thẻ BHYT' : 'đổi, điều chỉnh thông tin trên thẻ BHYT', '1.002759', bhyt];
  }
  if (social && /\btu nguyen\b/.test(q)) return ['đăng ký, điều chỉnh đóng BHXH tự nguyện', '1.002179', bhxh];
  if (/\b(bat buoc|bao tang|bao giam|cho nhan vien|cho nguoi lao dong|don vi su dung lao dong)\b/.test(q)) {
    return ['đăng ký, điều chỉnh đóng BHXH bắt buộc và BHYT', '1.002051', bhxh];
  }
  if (health && /\b(ho gia dinh|ca nha|tu nguyen|gia han|mua|tham gia|dong tiep|chi dong|het han|hoan tra tien dong)\b/.test(q)) {
    return ['đăng ký đóng, cấp thẻ cho người chỉ tham gia BHYT', '1.001939 1.014137', bhyt];
  }
  if (health && /\b(lam the|cap the|dang ky)\b/.test(q)) return ['cấp thẻ bảo hiểm y tế', '1.014137 1.001939', bhyt];
  if (social && /\b(dang ky|dong|tham gia|lam so|cap so)\b/.test(q)) return ['tham gia BHXH', '1.002051 1.002179', bhxh];
}

// "Chứng", "sao y" là việc cần làm; loại giấy tờ đi kèm chỉ là đối tượng.
function certify(q: string): Suggestion | undefined {
  const law = 'chứng thực';
  const verb = /\b(cong chung|chung thuc|chung giay|co chung|ra chung|chung (o|tai) phuong)\b/.test(q);
  if (/\b(sao y|photo cong chung|chung thuc ban sao|cong chung (ban sao|giay to|photo))\b/.test(q) || verb && /\b(photo|ban sao|can cuoc|cccd|cmnd|bang (cap|dai hoc|tot nghiep)|hoc ba)\b/.test(q)) {
    return /\bban sao (hop dong|giao dich)\b/.test(q) ? undefined : ['chứng thực bản sao từ bản chính', '2.000815', law];
  }
  if (/\b(cong tac vien|ctv|phien dich)\b/.test(q) && /\bchu ky\b/.test(q)) return ['chứng thực chữ ký người dịch', '2.000992', law];
  if (/\b(chung|chung thuc|xac nhan) chu ky\b/.test(q) || /\bso yeu ly lich\b/.test(q)) {
    return ['chứng thực chữ ký', /\b(dich|tieng (anh|trung|nhat|han|phap))\b/.test(q) ? '2.001008' : '2.000884', law];
  }
  if (verb && /\b(hop dong|mua ban|tang cho|cho tang|chuyen nhuong)\b/.test(q) && !/\b(xong|ban sao|sao|sua|huy|nham|thieu|them|dieu chinh|xe)\b/.test(q)) return ['chứng thực giao dịch', '2.001035', law];
}

function scenario(q: string): Suggestion | undefined {
  const certified = certify(q);
  if (certified) return certified;
  if (/\b(an toan (ve sinh )?thuc pham|ve sinh thuc pham|vsattp|attp)\b/.test(q)) return ['giấy chứng nhận an toàn thực phẩm', /\b(nong san|thuy san|rau|thit)\b/.test(q) ? '2.001827 1.013855' : '1.013855', 'an toàn thực phẩm'];
  if (/\b(the chap|cam (co )?so|giai chap)\b/.test(q)) {
    return /\b(xoa|go|giai chap|tat toan|tra (het|xong))\b/.test(q) ? ['xóa đăng ký thế chấp', '1.011443', 'đất đai']
      : /\b(thay|doi|sua|bo sung|dieu chinh|rut bot)\b/.test(q) ? ['thay đổi đăng ký thế chấp', '1.011442', 'đất đai']
      : /\bhop dong mua\b/.test(q) ? undefined : ['đăng ký thế chấp', '1.011441', 'đất đai'];
  }
  if (/\b(mai tang|ma chay|dam tang|chon cat|an tang|hoa tang|thieu xac)\b/.test(q) && !/\bvia he\b/.test(q)) {
    const money = 'bảo trợ xã hội';
    if (/\bhuu tri xa hoi|tuoi gia\b/.test(q)) return ['mai táng người hưởng trợ cấp hưu trí xã hội', '1.014028', money];
    if (/\b(bao tro|tro cap xa hoi|khuyet tat)\b/.test(q)) return ['mai táng đối tượng bảo trợ xã hội', '1.116910', money];
    if (/\bcuu chien binh\b/.test(q)) return ['mai táng cựu chiến binh', '2.002307', 'người có công'];
    if (/\b(hoa tang|thieu xac)\b/.test(q)) return ['hỗ trợ chi phí hỏa táng', '1.014036', money];
  }
  if (/\b(that nghiep|bhtn)\b/.test(q)) {
    const work = 'bảo hiểm thất nghiệp';
    if (/\b(hoc nghe|doi nghe|dao tao|ky nang)\b/.test(q)) return ['hỗ trợ học nghề', '1.014747', work];
    if (/\b(gioi thieu viec|tu van|nho tim viec|tuyen dung|ket noi viec)\b/.test(q)) return ['tư vấn, giới thiệu việc làm', '1.014746', work];
    if (/\b(chuyen|doi) (noi|tinh|ve|sang)\b/.test(q)) return ['chuyển nơi hưởng trợ cấp thất nghiệp', '1.014753', work];
    if (/\b(cham dut|thoi (huong|nhan)|co viec (moi|lai))\b/.test(q)) return ['chấm dứt hưởng trợ cấp thất nghiệp', '1.014752', work];
    if (/\b(tiep tuc|nhan lai|huong lai)\b/.test(q)) return ['tiếp tục hưởng trợ cấp thất nghiệp', '1.014751', work];
    if (/\b(tam dung|bi cat|bi dung)\b/.test(q)) return ['tạm dừng hưởng trợ cấp thất nghiệp', '1.014750', work];
    if (/\b(hang thang|moi thang|thang thu)\b/.test(q) && /\b(bao|khai|ky|trinh dien|tim viec)\b/.test(q) || /\b(trinh dien|den hen)\b/.test(q)) return ['thông báo tìm việc làm hằng tháng', '1.014749', work];
    return ['hưởng trợ cấp thất nghiệp', '1.014748', work];
  }
  if (/\b(via he|le duong|long duong)\b/.test(q)) return ['sử dụng tạm thời lòng đường, vỉa hè', '1.013274', 'đường bộ'];
  if (/\bdi chuc\b/.test(q) && !/\bkhong (de lai|co) di chuc\b/.test(q)) return ['chứng thực di chúc', '2.001019', 'chứng thực'];
  if (/\b(tu choi|khong (muon )?nhan)\b/.test(q) && /\b(thua ke|di san|tai san)\b/.test(q)) return ['chứng thực văn bản từ chối nhận di sản', '2.001016', 'chứng thực'];
  if (/\b(chia|phan chia|thoa thuan)\b/.test(q) && /\b(thua ke|di san|tai san)\b/.test(q)) return ['chứng thực văn bản phân chia di sản', '2.001406', 'chứng thực'];
  if (/\b(liet si|thuong binh|benh binh|nguoi co cong|lao thanh cach mang)\b/.test(q) && /\b((vua|moi|da) (mat|qua doi|chet)|qua doi|chet|mai tang)\b/.test(q)) return ['trợ cấp khi người có công từ trần', '1.010824', 'người có công'];
  if (/\bthue (nha dat|dat)\b/.test(q) && /\b(dong|khai|nop|mien|giam|phi nong nghiep)\b/.test(q)) return ['khai thuế đất', '1.007695', 'thuế'];
  if (/\bmo coi\b/.test(q) && /\b(tien|tro cap|ho tro)\b/.test(q)) return ['trợ cấp xã hội hằng tháng', '1.116909', 'bảo trợ xã hội'];
  if (/\bnghia vu( quan su)?\b/.test(q) && !/\bcong an\b/.test(q)) {
    if (/\b(vang mat|tam vang|bao vang|di hoc xa|di xa|xuat khau lao dong)\b/.test(q)) return ['đăng ký nghĩa vụ quân sự tạm vắng', '1.013138', 'nghĩa vụ quân sự'];
    if (/\b(chuyen|doi)\b/.test(q) && /\b(den|len|ve) (day|phuong)\b/.test(q)) return ['đăng ký nghĩa vụ quân sự chuyển đến', '1.013137', 'nghĩa vụ quân sự'];
    if (/\bchuyen (di|noi|cho)\b/.test(q)) return ['đăng ký nghĩa vụ quân sự khi chuyển nơi cư trú', '1.013134 1.013137', 'nghĩa vụ quân sự'];
  }
  const foreign = foreigner(q), abroad = overseas(q);
  const central = /\b(trung uong|tai cuc|o cuc|len cuc|cuc quan ly xuat nhap canh)\b/.test(q);
  const provincial = /\b(cap tinh|tai tinh|o tinh|cong an tinh|tai phong)\b/.test(q);
  const loss = /\b(mat|that lac|danh roi|lam roi|bi roi|bi trom|bi lay cap|bi (giat|giut|cuop|lac)|rot|lam lac)\b/.test(q.replace(/\b(khong (bi )?mat|mat (bao lau|may ngay|bao nhieu|phi|thoi gian|may tien))\b/g, ''));
  if (/\b(ho chieu|passport|tk01a?|tk04|tk05)\b/.test(q)) {
    if (abroad) return ['hộ chiếu tại cơ quan đại diện ở nước ngoài', '1.010094 1.010103', 'xuất cảnh'];
    if (/\b(khoi phuc|tim lai|tim thay|nhat lai|tk04)\b/.test(q)) {
      return ['khôi phục giá trị sử dụng hộ chiếu', central ? '1.010382' : '1.010384 1.010382', 'xuất cảnh'];
    }
    if (loss || /\btk05\b/.test(q)) return ['trình báo mất hộ chiếu',
      central ? '2.000539' : provincial ? '1.001445' : '1.010386 1.001445 2.000539', 'xuất cảnh'];
    return ['cấp hộ chiếu phổ thông', central ? '1.001471' : '1.001456 1.001471', 'xuất cảnh'];
  }
  if (/\b(bang lai|gplx|bang xe may|bang o to|giay phep lai xe|bang (a1|a2|b1|b2))\b/.test(q)) {
    if (/\b(quoc te|idp)\b/.test(q)) return ['cấp giấy phép lái xe quốc tế', '3.000353', 'giấy phép lái xe'];
    if (/\bnuoc ngoai\b/.test(q)) return ['đổi giấy phép lái xe của người nước ngoài', '3.000351', 'giấy phép lái xe'];
    if (/\b(quan su|quan doi|lai xe cong an)\b/.test(q)) return ['đổi giấy phép lái xe quân sự, công an', '1.115979', 'giấy phép lái xe'];
    if (/\bthu hoi\b/.test(q)) return ['thu hồi giấy phép lái xe', '3.000352', 'giấy phép lái xe'];
    if (loss || /\b(doi|cap lai|lam lai|het han|gia han|hong|rach)\b/.test(q)) return ['đổi, cấp lại giấy phép lái xe', '1.115978', 'giấy phép lái xe'];
    return ['cấp giấy phép lái xe', '3.000346 1.115978', 'giấy phép lái xe'];
  }
  if (/\b(thu hoi|rut ho so|rut bien so|nop lai bien so)\b/.test(q) && /\b(xe|o to|ca vet|cavet|bien so)\b/.test(q)) return ['thu hồi đăng ký xe, biển số xe', '1.115971', 'đăng ký xe'];
  const transfer = /\b(xe( may)?|o to|mo to)\b/.test(q) && /\b(sang ten|chuyen ten|doi chu|chuyen quyen so huu)\b/.test(q);
  if ((transfer || /\b(ca vet|cavet|dang ky (xe|o to|mo to)|giay to xe|giay xe|bien so (xe|o to)|bien xe|bam bien|mua (xe|o to)( may)? (moi|cu))\b/.test(q))
    && !/\b(dang kiem|kiem dinh|le phi truoc ba|khai thue|dau gia|xe kinh doanh van tai)\b/.test(q)) {
    if (transfer || /\b(sang ten|doi chu|chuyen quyen so huu|mua (xe|o to)( may)? cu)\b/.test(q)) return ['đăng ký sang tên xe', '1.115970', 'đăng ký xe'];
    if (loss || /\b(lam lai|cap lai)\b/.test(q)) return ['cấp lại đăng ký xe, biển số xe', '1.115970', 'đăng ký xe'];
    if (/\b(doi|hong|rach)\b/.test(q)) return ['đổi đăng ký xe, biển số xe', '1.115970', 'đăng ký xe'];
    if (/\btam thoi\b/.test(q)) return ['đăng ký xe tạm thời', '1.115970', 'đăng ký xe'];
    return ['đăng ký xe', '1.115970', 'đăng ký xe'];
  }
  if (/\b(ho kinh doanh|kinh doanh ca the|mo quan|mo tiem|mo cua hang|buon ban nho|kinh doanh quan an|quan ca phe)\b/.test(q)
    && !/\b(bhxh|bhyt|bao hiem xa hoi|bao hiem y te)\b/.test(q)) {
    const business = 'hộ kinh doanh';
    if (/\b(dung (thuc hien )?thu tuc|rut (lai )?ho so|huy (ho so|don) dang ky)\b/.test(q)) return ['dừng thực hiện thủ tục đăng ký hộ kinh doanh', '1.014035', business];
    if (/\b(khai thue|thong bao doanh thu)\b/.test(q)) return ['khai thuế hộ kinh doanh', '1.011022', business];
    if (/\b(tam ngung|tam nghi|tam dung|nghi tam|dong cua (tiem )?(\d+|may|vai) (ngay|tuan|thang)|kinh doanh tro lai|tiep tuc kinh doanh|mo lai|hoat dong tro lai|hoat dong lai)\b/.test(q)) return ['tạm ngừng hoặc tiếp tục kinh doanh', '1.001570', business];
    if (/\b(dong cua|cham dut|giai the|dong ho|ngung han|dung han|nghi han|nghi luon|xoa ho|tra (lai )?giay|khong (ban|lam|kinh doanh) nua)\b/.test(q)) return ['chấm dứt hoạt động hộ kinh doanh', '1.001266', business];
    if (/\b(chuyen doi|doi tu)\b/.test(q) && /\b(doanh nghiep|cong ty)\b/.test(q)) return ['chuyển đổi hộ kinh doanh thành doanh nghiệp', '2.001999', business];
    if (loss || /\b(cap lai|cap doi|lam lai)\b/.test(q)) return ['cấp lại, cấp đổi giấy chứng nhận đăng ký hộ kinh doanh', '2.000575', business];
    if (/\b(sai|hieu din|hieu dinh|dinh chinh|cap nhat|bo sung (thong tin|email|so dien thoai)|khai bo sung)\b/.test(q)) return ['hiệu đính, cập nhật thông tin đăng ký hộ kinh doanh', '1.014034', business];
    if (/\b(thay doi|doi thong tin|(sua|doi) noi dung|doi ten|doi chu|doi dia chi|chuyen dia diem|chuyen dia chi|doi dia diem|doi nganh|them nganh|bo sung nganh|tang von|giam von|doi von|doi tru so|chuyen tru so)\b/.test(q)) return ['thay đổi nội dung đăng ký hộ kinh doanh', '2.000720', business];
    return ['đăng ký thành lập hộ kinh doanh', '1.001612', business];
  }
  if (/\b(so do|so hong|giay dat|so dat|giay to dat|quyen su dung dat|dang ky dat dai)\b/.test(q)) {
    if (/\b(tach thua|tach so|chia dat|gop thua|hop thua)\b/.test(q)) return ['tách thửa, hợp thửa đất', '1.012784', 'đất đai'];
    if (/\b(ghi sai|bi sai|sai ten|sai thong tin|sai dien tich|dinh chinh)\b/.test(q)) return ['đính chính giấy chứng nhận đã cấp', '1.012790 1.012796', 'đất đai'];
    if (/\b(thua ke|duoc tang|tang cho|cho tang|bo me cho|sang ten|chuyen nhuong)\b/.test(q)) return ['đăng ký biến động quyền sử dụng đất', '1.013831', 'đất đai'];
    if (/\b(doi ten|thay doi thong tin|cap nhat thong tin)\b/.test(q)) return ['thay đổi thông tin người sử dụng đất', '1.013833', 'đất đai'];
    if (/\b(lan dau|chua (co|lam|duoc cap) (so|giay))\b/.test(q) && !/\b(cong ty|doanh nghiep|to chuc)\b/.test(q)) return ['đăng ký đất đai lần đầu', '1.013978', 'đất đai'];
    if (loss) return ['cấp lại giấy chứng nhận do bị mất', '1.012786', 'đất đai'];
    if (/\b(doi|rach|hong|hu hai|o nhoe|mo chu|cu nat)\b/.test(q)) return ['cấp đổi giấy chứng nhận quyền sử dụng đất', '1.012783', 'đất đai'];
    if (/\b(cong ty|doanh nghiep|to chuc)\b/.test(q) && /\blan dau\b/.test(q)) return ['đăng ký đất đai lần đầu cho tổ chức', '1.012753', 'đất đai'];
  }
  if (/\b(giay phep xay (dung|nha)|phep xay (dung|nha)|gp xay dung|gpxd)\b/.test(q)) {
    if (/\b(gia han|het han)\b/.test(q)) return ['gia hạn giấy phép xây dựng', '1.013227', 'xây dựng'];
    if (loss || /\bcap lai\b/.test(q)) return ['cấp lại giấy phép xây dựng', '1.013228', 'xây dựng'];
    if (/\b(dieu chinh|thay doi|(sua|doi|chinh) (ban ve|thiet ke|giay phep|noi dung))\b/.test(q)) return ['điều chỉnh giấy phép xây dựng', '1.013226', 'xây dựng'];
  }

  if (/\b(co tien an|tien an tien su|an tich|(khong|chua) pham toi|ly lich tu phap|lltp|giay tu phap)\b/.test(q)) {
    if (/\bkhong xac dinh\b/.test(q)) return ['lý lịch tư pháp khi không xác định được nơi cư trú', '3.000330', 'lý lịch tư pháp'];
    return ['cấp phiếu lý lịch tư pháp', '3.000333', 'lý lịch tư pháp'];
  }
  const civil = 'hộ tịch';
  const birth = /\b(khai sinh|giay sinh|tre so sinh|moi sinh con|be moi sinh|chao doi|moi sinh em be|vua sinh con|tre (em )?duoi (6|sau) tuoi)\b/.test(q);
  const death = /\b(khai tu|bao tu|qua doi|tu tran)\b/.test(q);
  if (!birth && /\b(chu lot|ten lot|ten dem)\b/.test(q)) return ['cải chính, thay đổi hộ tịch', '1.004859', civil];
  const marriage = /\b(ket hon|hon thu|lay chong|lay vo|dang ky cuoi|giay cuoi)\b/.test(q);
  const visit = /\b(luu dong|ngoai tru so|kho di lai|khong (the |the nao )?(den|len|ra) (phuong|xa|uy ban)( \w+)? duoc|khong the (den|len|ra)|tai noi o|tan (noi|nha)|(toi|den|xuong) (tan )?nha|(lam|dang ky|nhan) .*\btai nha)\b/.test(q) && !/\b(ve|do) (toi|den) nha\b/.test(q);
  if (visit && (birth || death || marriage)) return birth ? ['đăng ký khai sinh lưu động', '1.003583', civil]
    : death ? ['đăng ký khai tử lưu động', '1.000419', civil] : ['đăng ký kết hôn lưu động', '1.000593', civil];
  if (birth || death || marriage) {
    if (birth && !loss && /\b(lien thong|3 trong 1|bhyt|bao hiem y te|nhap ho khau|nhap khau|dang ky thuong tru)\b/.test(q)
      && !/\b(cap lai|mat the|doi the|lam lai the|sua thong tin)\b/.test(q)) return ['liên thông khai sinh, thường trú và cấp thẻ cho trẻ', '3.000722', civil];
    if (death && /\b(lien thong|mai tang phi|tu tuat|xoa (dang ky )?thuong tru)\b/.test(q)) return ['liên thông khai tử, xóa thường trú, mai táng phí, tử tuất', '2.002913', civil];
    if (birth && loss && /\b(so goc|so bo|(khong|cung khong|chang) con (so|luu)|khong (tim|thay) (ra |thay )?so|lan so)\b/.test(q)) return ['đăng ký lại khai sinh', foreign ? '2.000522' : '1.004884', civil];
    if ((marriage || death) && !foreign && /\b(mat (ca )?so|(khong|chang) con (so|luu|ho so)|khong trich luc duoc|dang ky lai|lap lai)\b/.test(q)) {
      return marriage ? ['đăng ký lại kết hôn', '1.004746', civil] : ['đăng ký lại khai tử', '1.005461', civil];
    }
    if (/\b(trich luc|ban sao|sao luc)\b/.test(q) || (birth && /\bcap lai giay khai sinh\b/.test(q))) return ['bản sao trích lục hộ tịch', '2.000635', civil];
    if (/\b(sai|ghi lon|lon (ten|chu|ngay|nam)|dinh chinh|cai chinh|sua (ten|ngay|lai|ho|chu)|doi ho|doi ten|chu lot|ten dem|bo sung (que quan|thong tin))\b/.test(q)) return ['cải chính, thay đổi hộ tịch', foreign ? '2.000748' : '1.004859', civil];
    if (birth && /\b(chua (tung |bao gio )?(co |lam |dang ky )?(giay )?khai sinh|khai sinh lan dau)\b/.test(q) && /\b(giay to|cmnd|can cuoc|cccd|ho so|hoc ba|di hoc|nguoi lon|lon tuoi)\b/.test(q)) {
      return ['khai sinh cho người đã có hồ sơ, giấy tờ cá nhân', foreign || /\bnuoc ngoai\b/.test(q) ? '1.000893' : '1.004772', civil];
    }
    if (birth && /\b(nhan (cha|con|me|ba|bo)|(co|them|ghi|du) (ca )?(ten )?(cha|ba|bo)(?! (quoc tich|nguoi|tay|la|me|ma))|ngoai gia thu|(chua|khong) (dang ky|co giay|co) ket hon)\b/.test(q)) return ['khai sinh kết hợp nhận cha, mẹ, con', foreign ? '1.001695' : '1.000689 1.001022', civil];
    if (marriage && (/\bnuoc ngoai\b/.test(q) || abroad) && /\b(ghi chu|ghi (vao |vo )?so|ve (viet nam|vn|nuoc))\b/.test(q)) return ['ghi vào sổ việc kết hôn đã giải quyết ở nước ngoài', '2.002189 1.000736', civil];
    if (marriage && /\b(doc than|tinh trang hon nhan)\b/.test(q)) return ['xác nhận tình trạng hôn nhân', '1.004873', civil];
    if (abroad && !foreign) {
      if (birth) return ['khai sinh cho trẻ sinh ra ở nước ngoài', '1.001020 2.000528', civil];
      if (death) return ['khai tử cho công dân Việt Nam ở nước ngoài', '2.000527', civil];
      return ['đăng ký kết hôn tại cơ quan đại diện ở nước ngoài', '2.000682', civil];
    }
    if (foreign || /\b(bien gioi|chong tay|vo tay)\b/.test(q)) {
      const border = /\bbien gioi\b/.test(q);
      const again = /\b(dang ky lai|lam lai|lap lai|tai lap|khoi phuc|mat ca|(khong|chang) con (luu|so))\b/.test(q);
      if (birth) return ['khai sinh có yếu tố nước ngoài', border ? '1.000110' : again ? '2.000522' : '2.000528', civil];
      if (death) return ['khai tử có yếu tố nước ngoài', border ? '1.004827' : again ? '2.000497' : '1.001766', civil];
      return ['kết hôn có yếu tố nước ngoài', border ? '1.000094' : again ? '2.000513' : '2.000806', civil];
    }
  }
  if (/\bly (hon|di)\b/.test(q) && (abroad || /\bnuoc ngoai\b/.test(q))) return ['ghi vào sổ việc ly hôn đã giải quyết ở nước ngoài', '2.000554', civil];
  if (/\bgiam ho\b/.test(q)) {
    const end = /\b(cham dut|ket thuc|thoi|ngung|dung|xoa|huy|khong (lam|can)|du tuoi|du 18)\b/.test(q), other = foreign || /\b(nuoc ngoai|khac quoc tich)\b/.test(q);
    if (/\bgiam sat\b/.test(q)) return ['giám sát việc giám hộ', end ? '3.000322' : '3.000323', civil];
    if (end) return ['chấm dứt giám hộ', other ? '2.000756' : '1.004845', civil];
    return ['đăng ký giám hộ', other ? '1.001669' : '1.004837', civil];
  }
  const benefits = insurance(q, loss, central);
  if (benefits) return benefits;
  if (/\b(doc than|chua (co |ket )?(vo|chong|hon)|tinh trang hon nhan|giay xac nhan hon nhan)\b/.test(q)) {
    return ['xác nhận tình trạng hôn nhân', abroad ? '2.000689' : '1.004873', civil];
  }
  if (/\bcan cuoc dien tu\b/.test(q) && /\bkhoa\b/.test(q)) return /\b(mo|bi|nham) (khoa|lai)\b/.test(q)
    ? ['mở khóa căn cước điện tử', '3.000286', 'căn cước'] : ['khóa căn cước điện tử', '3.000285', 'căn cước'];
  if (/\b(vneid|dinh danh dien tu|can cuoc dien tu)\b/.test(q)) {
    if (/\b(mo khoa|bi khoa|khoa nham)\b/.test(q)) return ['mở khóa tài khoản định danh điện tử', '3.000284 3.000275', 'định danh điện tử'];
    if (/\bkhoa\b/.test(q)) return ['khóa tài khoản định danh điện tử', '3.000283 3.000274', 'định danh điện tử'];
    if (/\b(cong ty|co quan|to chuc|doanh nghiep)\b/.test(q)) return ['định danh điện tử cho cơ quan, tổ chức', '3.000498', 'định danh điện tử'];
    if (foreign) return ['định danh điện tử cho người nước ngoài', '3.000226', 'định danh điện tử'];
    if (/\bmuc (do )?(0?1|mot)\b/.test(q)) return ['định danh điện tử mức độ 01', '1.011410', 'định danh điện tử'];
    if (/\bmuc (do )?(0?2|hai)\b/.test(q)) return ['định danh điện tử mức độ 02', '3.000228', 'định danh điện tử'];
  }
  if (/\bxac nhan (so )?(chung minh nhan dan|cmnd|so dinh danh)\b/.test(q) || /\b(cmnd|chung minh (nhan dan|cu))\b/.test(q) && /\b(xac nhan|khong khop|(la|cung) (1|mot) nguoi|doi chieu|noi so|truoc day|quen so)\b/.test(q)) return ['xác nhận số chứng minh nhân dân, số định danh cá nhân', '1.012566', 'căn cước'];
  const card = /\b(cccd|can cuoc|cmnd)\b/.test(q) && !/\bcan cuoc dien tu\b/.test(q);
  if (card && /\b(tich hop|dieu chinh|cap nhat|dua|gan)\b/.test(q) && /\b(tren the|(tren|vo|vao|len) (the )?(cccd|can cuoc))\b/.test(q)) return ['cập nhật thông tin trên thẻ căn cước', '1.014060', 'căn cước'];
  if (card && (loss || /\b(tray|mo|gay|nut|hu|hong|rach|het han|cap lai|cap doi|lam lai|lan dau|lam cccd|doi cccd|lam (the )?can cuoc|doi (the )?can cuoc|doi ten tren)\b/.test(q))) {
    return ['cấp, cấp đổi, cấp lại thẻ căn cước', central ? '1.116405' : provincial ? '1.116407' : '1.116410 1.116407 1.116405', 'căn cước'];
  }
  const residence = 'cư trú';
  if (/\b(tach (so )?(ho khau|khau|ho)|tach rieng (ho|khau))\b/.test(q) && !/\bho kinh doanh\b/.test(q)) return ['tách hộ', '1.116788', residence];
  // When a person mentions their current address as background, keep the civil action.
  if (birth || marriage || death) return undefined;
  if (/\b(tam tru|thuong tru|luu tru|o tro|thue tro|phong tro|nha tro|chu tro|khach san|nha nghi|homestay|o lai|qua dem)\b/.test(q) && (foreign || /\bthe (tam|thuong) tru\b/.test(q))) {
    const levels = (province: string, ministry: string) => central ? ministry : provincial ? province : province + ' ' + ministry;
    if (/\bthuong tru\b/.test(q)) {
      if (loss || /\b(cap lai|lam lai)\b/.test(q)) return ['cấp lại thẻ thường trú', levels('2.000460', '1.116248'), 'người nước ngoài'];
      if (/\b(cap doi|doi the)\b/.test(q)) return ['cấp đổi thẻ thường trú', levels('2.000473', '1.116247'), 'người nước ngoài'];
      return ['cấp thẻ thường trú', levels('1.001010', '1.003290'), 'người nước ngoài'];
    }
    if (/\bgia han\b/.test(q)) return ['gia hạn tạm trú cho người nước ngoài', levels('1.001146', '1.003326'), 'người nước ngoài'];
    if (/\bthe tam tru\b/.test(q)) return ['cấp thẻ tạm trú cho người nước ngoài', levels('1.003460', '1.003358'), 'người nước ngoài'];
    return ['khai báo tạm trú cho người nước ngoài', '1.000253', 'người nước ngoài'];
  }
  if (/\bkhong (co )?(noi |dang ky )?(thuong tru|ho khau|tam tru)\b/.test(q) && /\b(khong (co )?(noi )?tam tru|hay tam tru|duoc|khai (o dau|sao|bao))\b/.test(q)) return ['khai báo thông tin về cư trú', '1.010040', residence];
  if (/\b(thay|khong con|bo) (cuon )?so ho khau\b/.test(q)) return ['xác nhận thông tin về cư trú', '1.010041', residence];
  if (/\b(ct07|giay cu tru)\b/.test(q) || (/\b(xac nhan|xac minh)\b/.test(q) && /\b(tam tru|thuong tru|cu tru|noi o|ho khau|o dia phuong|dang (o|song|sinh song))\b/.test(q))) return ['xác nhận thông tin về cư trú', '1.010041', residence];
  if (/\b(chua du dieu kien|khong du dieu kien)\b/.test(q) && /\b(tam tru|thuong tru|cu tru)\b/.test(q)) return ['khai báo thông tin về cư trú', '1.010040', residence];
  if (/\btam vang\b/.test(q) && !/\btam tru\b/.test(q)) return ['khai báo tạm vắng', '1.003677', residence];
  if (/\b(luu tru|khach ngu qua dem|khach o qua dem|o nho qua dem)\b/.test(q)) return ['thông báo lưu trú', '2.001159', residence];
  if (/\b(xoa|huy|cat) (dang ky )?(thuong tru|(ho )?khau)\b/.test(q)) return ['xóa đăng ký thường trú', '1.116788', residence];
  if (/\b(xoa|huy|cat) (dang ky )?(tam tru|kt3)\b/.test(q)) return ['xóa đăng ký tạm trú', '1.116789', residence];
  if (/\b(dieu chinh|sua|cap nhat|dinh chinh|bi sai|sai dia chi)\b/.test(q) && /\b(thong tin (ve )?cu tru|thuong tru|du lieu (ve )?cu tru|dia chi cu tru|ho khau)\b/.test(q)
    || /\b(thay doi|doi) (chu ho|thong tin (ve )?cu tru)\b/.test(q)) return ['điều chỉnh thông tin về cư trú', '1.116788', residence];
  if (/\b(dang ky thuong tru|chuyen ho khau|nhap ho khau|chuyen khau|nhap khau (cho|vao|ve) (nha|ho|gia dinh|con|vo|chong))\b/.test(q)
    || (/\bthuong tru\b/.test(q) && !/\btam tru\b/.test(q))) return ['đăng ký thường trú', '1.116788', residence];
  if (/\b(tam tru|kt3)\b/.test(q) && /\b(gia han|het han|sap het han|keo dai|dang ky tiep)\b/.test(q)) return ['gia hạn tạm trú', '1.116789', residence];
  if (/\b(tam tru|thue phong|dang ky tro|o ky tuc xa|thue nha|thue tro|phong tro|kt3)\b/.test(q)) return ['đăng ký tạm trú', '1.116789', residence];
  if (/\bct0?1\b/.test(q)) return ['tờ khai thay đổi thông tin cư trú', '1.116789 1.116788 1.010041 1.010040', residence];
}

// Keep the original normalized words for legal full-text queries. Expand only the
// procedure matcher, using complete words rather than rewriting parts of names.
function aliases(raw: string) {
  return raw.replace(/\b(dang ki|dk|dky)\b/g, 'dang ky')
    .replace(/\b(hkd|ho kd)\b/g, 'ho kinh doanh')
    .replace(/\b(bh yt|bh y te|baohiem y te|bhy t)\b/g, 'bhyt')
    .replace(/\b(bh xh|bh xa hoi|baohiem xa hoi)\b/g, 'bhxh')
    .replace(/\bkt 3\b/g, 'kt3')
    .replace(/\b(pasport|passort|pass port|passpord|ho chiu|ho chieuu|hochieu)\b/g, 'ho chieu')
    .replace(/\b(giay khai sanh|khai sanh|khaisinh|khai sin|khai snh)\b/g, 'khai sinh')
    .replace(/\b(tamtru|tam truu|tam truo|tam chu)\b/g, 'tam tru')
    .replace(/\b(thuongtru|thuong truu)\b/g, 'thuong tru')
    .replace(/\b(ct 0?7|ct7)\b/g, 'ct07').replace(/\bct 01\b/g, 'ct01')
    .replace(/\b(vn eid|vne id|vnid)\b/g, 'vneid')
    .replace(/\b(sohong|sodo|so hong)\b/g, 'so do')
    .replace(/\b(banglai|bang lai xe may|bang dieu khien xe)\b/g, 'bang lai')
    .replace(/\boto\b/g, 'o to')
    .replace(/\b(nguoi han quoc|nguoi nhat ban|nguoi my|nguoi trung quoc|nguoi dai loan|nguoi phap)\b/g, 'nguoi nuoc ngoai');
}

export function interpret(query: string) {
  const raw = normalize(query).replace(/\bdang ki\b/g, 'dang ky');
  const terms = aliases(raw);
  const text = terms.replace(fillers, ' ').replace(/ +/g, ' ').trim();
  const selected = scenario(terms);
  const rule = selected ? undefined : phrases.find(([test]) => test.test(terms));
  const [intent, codes, law] = selected ?? (rule ? [rule[1], rule[2], rule[3]] : ['', '', '']);
  return { raw, text, intent, codes: codes.split(' ').filter(Boolean), law, broad: Boolean(rule) };
}

export interface SearchInput {
  q: string;
  page: number;
  category: string;
  issuer: string;
  audience: string;
  status: string;
  scope: string;
  area: string;
}

const popular = ['1.001193', '1.004873', '1.116789', '1.000894', '2.000635', '1.116410', '1.010041', '1.001456', '1.001612', '1.000656'];
export const PAGE_SIZE = 10;

export class ProcedureSearch {
  readonly byId = new Map<string, Procedure>();
  readonly byCode = new Map<string, Procedure>();
  private readonly entries: {item: Procedure; exactOnly: boolean; code: string; title: string; terms: Set<string>; extra: Set<string>}[] = [];
  private readonly frequency = new Map<string, number>();
  private readonly dictionary = new Map<string, Set<string>>();
  readonly categories: string[];
  readonly issuers: string[];

  constructor(items: Procedure[]) {
    const ordered = (list: string[]) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
    this.categories = ordered(items.flatMap(item => item.categories));
    this.issuers = ordered(items.map(item => item.issuer));
    for (const item of items) {
      this.byId.set(item.id, item);
      this.byCode.set(item.code, item);
      const title = normalize(item.name).replace(/^thu tuc /, '');
      const terms = new Set(title.split(' '));
      const extra = new Set(normalize([...item.categories, ...item.departments, item.issuer, ...(item.detail?.results ?? [])].join(' ')).split(' '));
      for (const t of terms) this.frequency.set(t, (this.frequency.get(t) || 0) + 1);
      this.entries.push({ item, exactOnly: needsExactCode(item), code: normalize(item.code).replaceAll(' ', ''), title, terms, extra });
    }
    for (const word of this.frequency.keys()) {
      if (word.length < 4 || word.length > 10 || /[0-9]/.test(word)) continue;
      const variants = this.dictionary.get(word.split('').sort().join('')) ?? new Set();
      variants.add(word);
      this.dictionary.set(word.split('').sort().join(''), variants);
    }
  }

  // Repair only one repeated letter or transposition, never changing known words or codes.
  private correct(word: string) {
    if (this.frequency.has(word) || word.length < 4 || word.length > 10) return word;
    const reduced = word.replace(/([a-z])\1/, '$1');
    if (reduced !== word && this.frequency.has(reduced)) return reduced;
    const set = this.dictionary.get(word.split('').sort().join(''));
    if (set?.size !== 1) return word;
    const [candidate] = set;
    const i = [...word].findIndex((ch, index) => ch !== candidate[index]);
    return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2) === candidate ? candidate : word;
  }

  /** `said` là câu đã dùng để tạo véc-tơ. Có lớp của phường thì chỉ xét thủ tục áp dụng tại phường, trừ khi chọn cơ quan công bố hoặc gõ mã. */
  search(input: SearchInput, ward?: WardLayer, vector?: Int8Array, said = input.q) {
    const fixed = normalize(input.q).split(' ').map(w => this.correct(w)).join(' ');
    const { raw, text, intent, codes: listed, broad } = interpret(fixed);
    const codes = ward ? listed.map(code => ward.current(code)) : listed;
    // Codes may be prefixed with "mã TTHC" or pasted alongside a title.
    // Keep digits intact and support the few legacy suffixed identifiers in the snapshot.
    const codeQuery = raw.match(/(?:^| )(\d ?\d{6}(?:\d{3}|\d| xoa)?)(?: |$)/)?.[1]?.replaceAll(' ', '');
    const words = [...new Set((text || raw).split(' ').filter(Boolean))];
    const national = !input.issuer && codes.length > 0;
    const weights = words.map(word => Math.log(1 + this.entries.length / (1 + (this.frequency.get(word) || 0))));
    const candidates: { item: Procedure; score: number; named: boolean }[] = [];
    const target = normalize(intent);
    const citizen = ({ code, targets }: Procedure) => targets.includes('Công dân Việt Nam') || Boolean(ward?.scope[code]?.missed);
    for (const { item, exactOnly, code, title, terms, extra } of this.entries) {
      if (exactOnly && code !== codeQuery) continue;
      if (input.issuer && input.issuer !== item.issuer) continue;
      if (input.category && !item.categories.includes(input.category)) continue;
      if (input.audience === 'citizen' && !citizen(item)) continue;
      if (input.audience === 'local' && !item.departments.some(d => /(?:cấp|công an|ủy ban nhân dân|ubnd) (?:xã|phường|đặc khu)/i.test(d))) continue;
      if (input.audience !== 'all' && item.type === 'STANDARD_INTERNAL' && !codeQuery) continue;
      if (ward && input.audience !== 'all' && !input.issuer && !codeQuery && !(ward.applies(item.code) && ward.current(item.code) === item.code)) continue;
      const exactCode = codeQuery && code === codeQuery;
      if (codeQuery && !exactCode) continue;
      const order = (raw ? codes : popular).indexOf(item.code);
      let score = order >= 0 ? 500 - order * 40 : 0, named = true;
      if (raw && !exactCode) {
        if (!words.length) continue;
        let matches = 0;
        let relevance = 0;
        for (let i = 0; i < words.length; i++) {
          const word = words[i];
          if (terms.has(word)) { matches++; relevance += weights[i]; }
          else if (extra.has(word)) { matches++; relevance += weights[i] * .48; }
        }
        const phrase = text && (' ' + title + ' ').includes(' ' + text + ' ');
        const synonym = target && (' ' + title + ' ').includes(' ' + target + ' ');
        if (order < 0 && title !== raw && !synonym && !phrase && (national || matches < Math.ceil(words.length * .82))) continue;
        score += relevance * (matches / words.length) * (1.5 / (1 + terms.size / 20));
        named = Boolean(phrase || synonym || title === raw);
        if (phrase) score += 30;
        if (synonym) score += 20;
        if (title === text || title === raw) score += 600;
      }
      if (item.type === 'STANDARD') score += 3;
      if (item.targets.includes('Công dân Việt Nam')) score += 2;
      candidates.push({ item, score, named });
    }
    candidates.sort((a, b) => b.score - a.score);
    let items = candidates.map(c => c.item);
    let match: Match = 'sure', event: (LifeEvent & { whole: boolean }) | undefined;
    if (ward && raw && !codeQuery && !input.category && !input.issuer && input.audience !== 'all' && input.audience !== 'local') {
      const ranked = ward.rank(input.q, vector, codes, said, broad);
      match = ranked.match;
      event = ranked.event;
      if (event?.whole && !event.group && !event.ask) {
        // Việc nơi khác giải quyết: chỉ nêu nơi cần đến, không kèm thủ tục na ná.
        items = [];
      } else if (match === 'none' && !event?.ask) {
        // Câu lạ chỉ giữ thủ tục có đúng cụm từ đó trong tên.
        items = candidates.filter(c => c.named).map(c => c.item);
        if (items.length) match = 'near';
      } else {
        const first = ranked.codes.flatMap(code => this.byCode.get(code) ?? [])
          .filter(item => ward.applies(item.code) && (input.audience !== 'citizen' || citizen(item)));
        // Câu chung chung thì các trường hợp cần phân biệt đứng đầu.
        if (event?.ask) {
          first.unshift(...event.items.flatMap(({ code }) => this.byCode.get(ward.current(code)) ?? []));
          match = 'sure';
        }
        const seen = new Set(first);
        items = [...seen, ...items.filter(item => !seen.has(item))];
      }
    }
    return {
      total: items.length, page: input.page, intent: codeQuery ? '' : intent, match: items.length ? match : 'none' as Match,
      items: items.slice((input.page - 1) * PAGE_SIZE, input.page * PAGE_SIZE)
        .map(({ detail, ...info }) => ({ ...info, ...ward?.describe(info.code, info.departments, info.targets) })),
      ...(ward && !event?.whole && !codeQuery && input.page === 1 && match !== 'none' && this.choices(items, ward)),
      ...(ward && event && input.page === 1 && { event: { ...this.situation(event, ward), whole: event.whole, ...(event.ask && { ask: true }) } }),
    };
  }

  /** Thủ tục đầu dễ nhầm với một trong hai thủ tục kế tiếp thì trả kèm câu phân biệt đã rà của phường. */
  private choices(items: Procedure[], ward: WardLayer) {
    const [first, ...next] = items.slice(0, 3), told = ({ code }: Procedure, other: Procedure) =>
      ward.everyday[code]?.confuse?.find(c => ward.current(c.code) === other.code)?.why;
    if (!first) return {};
    const near = next.flatMap(item => { const why = told(first, item); return why ? [{ item, why }] : []; });
    if (!near.length) return {};
    return { choices: [{ item: first, why: near.map(({ item }) => told(item, first)).find(Boolean) }, ...near]
      .map(({ item, why }) => ({ id: item.id, code: item.code, name: ward.name(item.code), ...(why && { why }) })) };
  }

  /** Các thủ tục của một việc trong đời sống, giữ thứ tự người dân cần làm. */
  situation({ id, title, note, link, basis, items }: LifeEvent, ward: WardLayer) {
    const brief = (values: string[]) => values.length < 3 ? values.join(' hoặc ') : '';
    return { id, title, note, link, basis, items: items.flatMap(({ code, when, short }) => {
      const item = this.byCode.get(ward.current(code));
      if (!item) return [];
      const summary = item.detail && summarize(item.detail, item.code, ward.supplement);
      return [{ id: item.id, code: item.code, name: item.name, when, ...ward.describe(item.code), ...(short && { short }),
        time: brief(summary?.time.rows.map(r => r.value) ?? []), fee: brief(summary?.fee.rows.map(r => r.value) ?? []) }];
    }) };
  }
}
