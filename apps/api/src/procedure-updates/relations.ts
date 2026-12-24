import { clean } from './shared';

const lookalikes: Record<string, string> = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X' };
/** Một số nguồn gõ nhầm chữ Kirin trông giống chữ Latinh trong số hiệu. */
export const latin = (value: string) => value.replace(/[АВЕКМНОРСТХ]/g, char => lookalikes[char]);

export function legalCode(value: string) {
  return latin(value).normalize('NFC').toUpperCase().replace(/\s/g, '').replace(/[–—]/g, '-').replace(/^0+(?=\d)/, '');
}

export type Relation = { action: 'AMEND' | 'REPLACE' | 'REPEAL' | 'CHECK'; code: string; evidence: string };

const number = /\d{1,5}\s*\/\s*(?:\d{4}\s*\/\s*)?[\p{L}][\p{L}\d.-]*(?:\/[\p{L}\d.-]+)*/gu;

export function relationships(own: string, ...texts: string[]) {
  const found = new Map<string, Relation>();
  for (const text of texts) {
    for (const part of text.normalize('NFC').split(/[\n;]|[.]\s+(?=[A-ZĐ0-9])/u)) {
      const clause = clean(part);
      // "đã được sửa đổi bởi…" kể lại lịch sử của văn bản khác, không phải tác động của văn bản này.
      const verbs = [...clause.matchAll(/(?:(?:đã\s+)?(?:được|bị)\s+)?(?:sửa đổi(?:,?\s*bổ sung)?|bổ sung|thay thế|bãi bỏ)/giu)]
        .map(match => ({ index: match.index!, word: match[0].replace(/^(?:đã\s+)?(?:được|bị)\s+/iu, ''), passive: /^(?:đã\s+)?(?:được|bị)\s/iu.test(match[0]) }));
      if (!verbs.length) continue;
      for (const ref of clause.matchAll(number)) {
        const code = legalCode(ref[0].replace(/[.,-]+$/, ''));
        if (code === legalCode(own)) continue;
        const verb = verbs.filter(v => v.index < ref.index!).at(-1);
        if (!verb || verb.passive || ref.index! - verb.index > 240) continue;
        const phrase = clause.slice(Math.max(0, verb.index - 30), ref.index);
        const amend = /^(?:sửa|bổ)/iu.test(verb.word);
        const uncertain = /(không|chưa|dự kiến|đề nghị)\s+(thay thế|bãi bỏ|sửa đổi|bổ sung)/iu.test(phrase) ||
          !amend && /điều\s+\d|khoản\s+\d|một phần|một số|điểm\s+\p{L}\b|phụ lục|cụm từ/iu.test(phrase);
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

/** Các câu về thay thế, bãi bỏ, hết hiệu lực trong điều khoản thi hành và tên các điều sửa đổi. */
export function provisions(text: string) {
  const result: string[] = [];
  let inside = false, lead = '';
  for (const raw of text.normalize('NFC').split('\n')) {
    const line = clean(raw);
    if (!line) continue;
    if (/^(?:phụ lục|nơi nhận)/iu.test(line)) { inside = false; continue; }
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
        // Văn bản đứng sau "sửa đổi, bổ sung" trong cùng câu không chắc đã hết hiệu lực.
        const subject = sentence.slice(0, at.index).split(/(?:sửa đổi|bổ sung|quy định|hướng dẫn|ban hành)/iu)[0];
        result.push((partial ? 'Bãi bỏ một phần ' : 'Bãi bỏ ') + subject);
      }
    }
  }
  return result;
}
