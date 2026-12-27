/** Chuẩn hoá cách gõ của người dân: viết tắt, từ địa phương, câu không dấu. */

const strip = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D');

// Chữ gõ tắt, không trùng với tiếng nào khác sau khi bỏ dấu.
const SHORT: Record<string, string> = {
  dk: 'đăng ký', dky: 'đăng ký', dki: 'đăng ký', cccd: 'căn cước', cmnd: 'chứng minh nhân dân', cmt: 'chứng minh nhân dân', cmtnd: 'chứng minh nhân dân',
  nvqs: 'nghĩa vụ quân sự', gpxd: 'giấy phép xây dựng', gplx: 'bằng lái xe', hkd: 'hộ kinh doanh', dkkd: 'đăng ký kinh doanh', gpkd: 'giấy phép kinh doanh',
  gcn: 'giấy chứng nhận', attp: 'an toàn thực phẩm', vsattp: 'an toàn thực phẩm', atvstp: 'an toàn thực phẩm', mst: 'mã số thuế', tk: 'tài khoản',
  bhyt: 'bảo hiểm y tế', bhxh: 'bảo hiểm xã hội', bhtn: 'bảo hiểm thất nghiệp', lltp: 'lý lịch tư pháp', syll: 'sơ yếu lý lịch', ks: 'khai sinh', gks: 'giấy khai sinh', dkks: 'đăng ký khai sinh', dkkh: 'đăng ký kết hôn', dktt: 'đăng ký thường trú',
  shk: 'sổ hộ khẩu', qsdd: 'quyền sử dụng đất', nckt: 'khuyết tật', ubnd: 'ủy ban nhân dân', sv: 'sinh viên', hs: 'học sinh', gd: 'gia đình',
  ko: 'không', kg: 'không', hok: 'không', hong: 'không', dc: 'được', vs: 'với', ck: 'chồng', vk: 'vợ', cty: 'công ty', pasport: 'hộ chiếu', passport: 'hộ chiếu', pp: 'hộ chiếu',
  passpost: 'hộ chiếu', honda: 'xe máy',
};
// Cùng nghĩa, khác cách nói hoặc hay gõ sai; viết không dấu vì áp dụng sau khi bỏ dấu.
const SAME: [RegExp, string][] = [
  [/\bdang ki\b/g, 'dang ky'], [/\bsanh\b/g, 'sinh'], [/\bkhai (xinh|sin|snh)\b/g, 'khai sinh'], [/\bkhaisinh\b/g, 'khai sinh'],
  [/\bcan cuoc cong dan\b/g, 'can cuoc'], [/\b(cc|the) (gan )?chip\b/g, 'can cuoc'], [/\btan tat\b/g, 'khuyet tat'], [/\btam (chu|tru?u)\b/g, 'tam tru'],
  [/\bchung minh thu\b/g, 'chung minh nhan dan'], [/\bgiay phep lai xe\b|\bbang lai\b(?! xe)/g, 'bang lai xe'], [/\bca ?vet\b/g, 'ca vet'],
  [/\bpass port\b|\bho chiu\b/g, 'ho chieu'], [/\bhon thu\b/g, 'ket hon'], [/\bvn ?e ?id\b/g, 'vneid'], [/\bkt 3\b/g, 'kt3'],
];

/** Dạng không dấu dùng chung cho câu mẫu và câu hỏi khi tìm bằng từ khoá. */
export function plain(value: string) {
  const words = strip(value.toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
  // "sổ hồng" và "hông" (không) cùng dạng không dấu nên ở đây giữ nguyên.
  const text = words.map(w => w !== 'hong' && Object.hasOwn(SHORT, w) ? strip(SHORT[w]) : w).join(' ');
  return SAME.reduce((all, [from, to]) => all.replace(from, to), text);
}

const COUNTRY = '(?:han quoc|nhat|my|trung quoc|dai loan|phap|uc|anh quoc|duc|nga|canada|campuchia|lao(?! dong)|thai lan|singapore|malaysia|philippines|indonesia|an do)';
// "Chống Mỹ" và "chồng Mỹ" cùng dạng không dấu.
const PERSON = new RegExp('(?<!\\b(?:bo doi|khang chien|tham gia|quan nhan|thoi|dan quan|chien si|phuc vu|chinh sach|dien|tro cap|thanh nien xung phong|truoc|cong) )\\b((nguoi|khach|yeu to|quoc tich|chong|vo) (nuoc ngoai|ngoai quoc|nuoc khac|co quoc tich nuoc ngoai)|viet kieu|quoc tich khac|khac quoc tich|yeu to ngoai quoc|(ong|ba|nguoi|khach|chong|vo) tay|nguoi han|con lai (tay|viet|han|nhat|my|dai|trung)|(nguoi|khach|quoc tich|chong|vo) ' + COUNTRY + ')\\b');
const PLACE = new RegExp('\\b((o|ben|tai|tu) (nuoc ngoai|' + COUNTRY + ')|dai su quan|lanh su quan)\\b');
/** Câu hỏi không dấu có nhắc người nước ngoài, hoặc việc làm ở nước ngoài. */
export const foreigner = (said: string) => PERSON.test(said);
export const overseas = (said: string) => PLACE.test(said);

const split = (value: string) => value.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const marked = (word: string) => strip(word) !== word;

/** Câu gõ gần như không có dấu. */
export function bare(value: string) {
  const words = split(value).filter(w => /^\p{L}+$/u.test(w));
  return words.length > 1 && words.filter(marked).length < words.length * .2;
}

// Cách nói hằng ngày ít có trong tên thủ tục, dùng làm nền khi đoán dấu.
const TALK = ('ở đâu|làm ở đâu|nộp ở đâu|xin ở đâu|thì làm sao|làm lại ở đâu|cần giấy tờ gì|cần những gì|phải làm gì|được không|có được không|có phải|thế nào|bao lâu|mất bao lâu|'
  + 'ba má|ba tui|má tui|ông bà già|người già|cha mẹ|ba mẹ|ông ngoại|bà ngoại|ông nội|bà nội|vợ chồng tôi|cưới vợ|chưa vợ|có vợ|lấy chồng|con nít|trẻ con|chung một lần|chung luôn|'
  + 'bị hư|bị mất|bị rớt|mất tiêu rồi|cháy hết|xe cũ|sổ cũ|giấy tay|nhà trọ|ở trọ|chủ nhà|sổ đỏ|sổ hồng|gộp sổ|hai sổ|sổ đất|miếng đất|lô đất|ở phường|nhờ phường|phường mình|số điện thoại|hộ khẩu|'
  + 'ở nhà|đi làm|đi học|đi xa|mức một|mức hai|mức 1|mức 2|thẻ bảo hiểm|đổi thẻ|làm thẻ|nghỉ việc|làm móng|chuyển đi nơi khác|đi chỗ khác|đóng thuế|đóng tiền|tiền đất|vô sổ|vô trường|cho vô').split('|');

/**
 * Thêm dấu cho câu hỏi theo tần suất từ, cặp từ và bộ ba từ liền nhau trong bộ câu của phường.
 * Mô hình tìm theo nghĩa gần như không hiểu câu không dấu; câu có dấu chỉ được viết đủ chữ tắt.
 */
export class Accents {
  private readonly forms = new Map<string, Map<string, number>>();
  private readonly runs = new Map<string, number>();

  constructor(texts: string[]) {
    const add = (map: Map<string, number>, key: string, n: number) => map.set(key, (map.get(key) ?? 0) + n);
    const read = (text: string, weight: number) => {
      const words = ['', '', ...split(text)];
      for (let i = 2; i < words.length; i++) {
        const key = strip(words[i]);
        if (!this.forms.has(key)) this.forms.set(key, new Map());
        add(this.forms.get(key)!, words[i], weight);
        add(this.runs, words[i - 1] + ' ' + words[i], weight);
        add(this.runs, words[i - 2] + ' ' + words[i - 1] + ' ' + words[i], weight);
      }
    };
    for (const text of texts) if (!bare(text)) read(text, 1);
    for (const text of TALK) read(text, 5);
  }

  restore(text: string) {
    const typed = split(text);
    const words = typed.flatMap(word => word !== 'hong' && Object.hasOwn(SHORT, strip(word)) ? SHORT[strip(word)].split(' ') : [word]);
    if (!bare(text)) return words.length === typed.length && words.every((w, i) => w === typed[i]) ? text : words.join(' ');
    // Viterbi trên cặp từ: mỗi trạng thái là hai tiếng cuối.
    let paths = [{ score: 0, a: '', b: '', said: [] as string[] }];
    for (const word of words) {
      const known = marked(word) ? undefined : this.forms.get(word);
      const forms = [...known ?? [[word, 1] as const]], total = forms.reduce((sum, [, n]) => sum + n, 0), next = new Map<string, typeof paths[number]>();
      for (const [form, count] of forms) {
        for (const { score, a, b, said } of paths) {
          const single = b ? this.forms.get(strip(b))?.get(b) ?? 0 : 0, pair = this.runs.get(a + ' ' + b) ?? 0;
          const two = (this.runs.get(b + ' ' + form) ?? 0) / (single + 2), three = b ? (this.runs.get(a + ' ' + b + ' ' + form) ?? 0) / (pair + 2) : 0;
          const value = score + Math.log(.1 * count / total + two + three + 1e-6), key = b + ' ' + form, best = next.get(key);
          if (!best || value > best.score) next.set(key, { score: value, a: b, b: form, said: [...said, form] });
        }
      }
      paths = [...next.values()].sort((x, y) => y.score - x.score).slice(0, 40);
    }
    return paths[0].said.join(' ');
  }
}
