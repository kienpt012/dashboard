import { clean } from './shared';

const lookalikes: Record<string, string> = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X' };
/** Một số nguồn gõ nhầm chữ Kirin trông giống chữ Latinh trong số hiệu. */
export const latin = (value: string) => value.replace(/[АВЕКМНОРСТХ]/g, char => lookalikes[char]);

export function legalCode(value: string) {
  return latin(value).normalize('NFC').toUpperCase().replace(/\s/g, '').replace(/[–—]/g, '-').replace(/^0+(?=\d)/, '');
}

export type Relation = { action: 'AMEND' | 'REPLACE' | 'REPEAL' | 'CHECK'; code: string; evidence: string };

/** Số hiệu trong câu; nghị quyết của Chính phủ có số dạng 66.7/2025/NQ-CP. */
export const number = /(?<![\d.])\d{1,5}(?:\.\d{1,3})?\s*\/\s*(?:\d{4}\s*\/\s*)?[\p{L}][\p{L}\d.-]*(?:\/[\p{L}\d.-]+)*/gu;

const names = '(?:(?:bộ\\s+)?luật|pháp lệnh|nghị quyết|nghị định|quyết định|thông tư(?:\\s+liên\\s+(?:tịch|bộ))?|chỉ thị)';
const kind = new RegExp('(?:các\\s+)?' + names + '(?:\\s+(?:số|sổ))?\\s*$', 'iu');
const joined = new RegExp('(?:,|\\svà)\\s+' + names + '\\s+(?:số|sổ)\\s', 'iu');
const named = new RegExp('(?:^|\\s)' + names + '(?=\\s)', 'iu');
const piece = /(?:^|\s)(?:điều|khoản|điểm|chương|mục|thứ tự|gạch đầu dòng|danh mục|phụ lục|biểu mẫu|mẫu(?:\s+số)?|nội dung|cụm từ|thủ tục|tthc|một phần|một số|ban hành kèm(?:\s+theo)?)(?=\s|$)/iu;
/** Đoạn nối số hiệu đứng trước với số hiệu đang xét cho thấy số sau chỉ nằm trong tên của văn bản đứng trước. */
const cited = (between: string) => /(?:quy định (?:tại|của|chi tiết)|(?<!kèm\s)theo|hướng dẫn|thi hành|thực hiện)(?=\s|$)[^,;:]*$/iu.test(between) && !/(?:^|\s)(?:và|hoặc)\s*$/iu.test(between);

export function relationships(own: string, ...texts: string[]) {
  const found = new Map<string, Relation>();
  for (const text of texts) {
    for (const part of text.normalize('NFC').split(/[\n;]|[.]\s+(?=[A-ZĐ0-9])/u)) {
      const clause = clean(part);
      // "đã được sửa đổi bởi…" kể lại lịch sử của văn bản khác, không phải tác động của văn bản này.
      const verbs = [...clause.matchAll(/(?<!văn bản\s(?:sửa đổi[,\s]*)?|quy định (?:nội dung |việc |nội dung việc )?)(?:(?:đã\s+)?(?:được|bị)\s+)?(?:sửa đổi(?:,?\s*bổ sung)?|bổ sung|thay thế|bãi bỏ)(?!\s+(?:đó|\(nếu có\)))/giu)]
        .map(match => ({ index: match.index!, word: match[0].replace(/^(?:đã\s+)?(?:được|bị)\s+/iu, ''), passive: /^(?:đã\s+)?(?:được|bị)\s/iu.test(match[0]) }));
      if (!verbs.length) continue;
      const refs = [...clause.matchAll(number)];
      for (const [i, ref] of refs.entries()) {
        const code = legalCode(ref[0].replace(/[.,-]+$/, ''));
        if (code === legalCode(own)) continue;
        const verb = verbs.filter(v => v.index < ref.index!).at(-1);
        if (!verb || verb.passive || ref.index! - verb.index > 240) continue;
        const phrase = clause.slice(Math.max(0, verb.index - 30), ref.index);
        const amend = /^(?:sửa|bổ)/iu.test(verb.word);
        const previous = refs[i - 1], end = previous ? previous.index! + previous[0].length : 0;
        if (previous && end > verb.index && cited(clause.slice(end, ref.index).replace(kind, ''))) continue;
        // "Bãi bỏ Nghị định A của Chính phủ sửa đổi, bổ sung Nghị định B": B chỉ chịu tác động gián tiếp.
        const title = previous && end <= verb.index && legalCode(previous[0].replace(/[.,-]+$/, '')) !== legalCode(own)
          && verbs.some(v => v.index < previous.index!) && /^(?:\s+ngày\s+[\d/ ]+(?:tháng\s+\d+\s+)?(?:năm\s+\d+)?)?(?:\s+của\s+[^,;:(]+)?(?:\s+về(?:\s+việc)?)?\s*$/iu.test(clause.slice(end, verb.index));
        // Chỉ xét phần đứng trước tên văn bản đầu tiên.
        const head = clause.slice(verb.index, refs.find(item => item.index! > verb.index)!.index).split(named)[0];
        const uncertain = /(không|chưa|dự kiến|đề nghị)\s+(thay thế|bãi bỏ|sửa đổi|bổ sung)/iu.test(phrase) ||
          title || !amend && (piece.test(head) || /điều\s+\d|khoản\s+\d|một phần|một số|điểm\s+\p{L}\b|phụ lục|cụm từ/iu.test(phrase));
        const action = uncertain ? 'CHECK' : amend ? 'AMEND' : /^thay/iu.test(verb.word) ? 'REPLACE' : 'REPEAL';
        const start = Math.max(0, verb.index - 50);
        const item = { action, code, evidence: clause.slice(start, start + 400) } as Relation;
        const prior = found.get(code);
        if (!prior || prior.action === 'CHECK' && action !== 'CHECK') found.set(code, item);
      }
    }
  }
  return [...found.values()];
}

const article = /^Điều\s+\d+[a-zđ]?\s*[.:]/iu;
const enforcing = /hiệu lực|thi hành|bãi bỏ|thay thế|tổ chức thực hiện/iu;
const listed = /^(?:\p{L}{1,2}\)|[-–+•])\s*/u;

const opening = /^(?:\d{1,3}[.)]\s|\p{L}{1,2}[.)]\s|[-–+•]\s|(?:điều\s+\d|chương\s|mục\s+\d|phần\s|phụ lục|nơi nhận|(?:tm|kt)\.))/iu;
/** Đầu trang của Công báo Thành phố chen vào giữa câu. */
const header = /(?:\d+\s+)?CÔNG BÁO\s*\/?\s*TP\.?\s*HCM\s*\/\s*Số [\d+ ]+\/\s*Ngày [\d-]+(?:\s+\d+)?/gu;
/** Bản chữ lấy từ PDF ngắt dòng theo khổ giấy: nối lại thành đoạn để số hiệu không rời khỏi câu. Bản Word mỗi đoạn một dòng nên giữ nguyên. */
function paragraphs(text: string) {
  const lines = text.normalize('NFC').split('\n').map(line => clean(line.replace(header, ' '))).filter(Boolean);
  const widths = lines.map(line => line.length).sort((a, b) => a - b);
  if (widths[Math.floor(widths.length * 0.95)] > 120) return lines;
  const result: string[] = [];
  for (const line of lines) {
    if (/^\d{1,3}$/.test(line)) continue;
    const last = result.at(-1);
    if (last && !/[.;:][”"]?$/.test(last) && !opening.test(line) && !(article.test(last) && last.length < 60)) result[result.length - 1] += ' ' + line;
    else result.push(line);
  }
  return result;
}

/** Các câu về thay thế, bãi bỏ, hết hiệu lực trong điều khoản thi hành và tên các điều sửa đổi. */
export function provisions(text: string) {
  const result: string[] = [];
  let inside = false, lead = '';
  for (const line of paragraphs(text)) {
    if (/^(?:phụ lục|nơi nhận|(?:tm|kt)\.)/iu.test(line)) { inside = false; continue; }
    if (article.test(line)) {
      inside = enforcing.test(line);
      lead = '';
      const heading = line.replace(article, '').trim();
      if (/^(?:sửa đổi|bổ sung|bãi bỏ|thay thế)/iu.test(heading)) { result.push(heading); continue; }
    }
    if (!inside) continue;
    // Một câu dẫn kết thúc bằng dấu hai chấm áp dụng cho từng dòng liệt kê bên dưới.
    if (lead && listed.test(line)) { result.push(lead + line.replace(listed, '')); continue; }
    lead = '';
    const ending = /(?:hết|chấm dứt) hiệu lực/iu.exec(line);
    const verb = /bãi bỏ|thay thế/iu.exec(line);
    if (line.endsWith(':') && (ending || verb)) {
      lead = /trừ|một phần/iu.test(line) ? 'Bãi bỏ một phần ' : verb && !ending ? verb[0] + ' ' : 'Bãi bỏ ';
      continue;
    }
    if (verb) result.push(line);
    if (ending) {
      for (const sentence of line.split(/[;]|[.]\s+(?=[A-ZĐ0-9])/u)) {
        const at = /(?:hết|chấm dứt) hiệu lực/iu.exec(sentence);
        if (!at) continue;
        const partial = /^\S*\s*\S*\s*một phần|trừ/iu.test(sentence.slice(at.index + 12)) || /điều\s+\d|khoản\s+\d/iu.test(sentence.slice(0, at.index));
        const subject = sentence.slice(0, at.index), amending = /sửa đổi|bổ sung/iu.exec(subject)?.index ?? subject.length;
        result.push((partial ? 'Bãi bỏ một phần ' : 'Bãi bỏ ') + subject.slice(0, amending));
        // Văn bản được sửa đổi nhắc trong câu này không hết hiệu lực; văn bản nối thêm phía sau thì không chắc nên chỉ để rà.
        const more = subject.slice(amending).search(joined);
        if (more >= 0) result.push('Bãi bỏ một phần ' + subject.slice(amending + more));
      }
    }
  }
  return result;
}
