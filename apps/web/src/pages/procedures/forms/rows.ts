import type { Values } from './model';

const token = /\{\{(\w+)\}\}/g;
const stop = /<w:tab w:val="left" w:leader="dot" w:pos="(\d+)"\/>/g;

/** Bề rộng gần đúng của chữ Times New Roman, tính bằng phần nghìn cỡ chữ. Lấy dư một ít để không bỏ sót dòng sắp tràn. */
function width(text: string) {
  let sum = 0;
  for (const c of text.normalize('NFD').replace(/\p{M}/gu, '')) {
    sum += /[ijlt.,:;/'\s]/.test(c) ? 278 : /[-frIJ()[\]!]/.test(c) ? 350 : /[acesz?]/.test(c) ? 444
      : /[mwMW@%]/.test(c) ? 900 : /\p{Lu}/u.test(c) ? 722 : 500;
  }
  return sum;
}

/**
 * Dòng nhiều ô có một mốc chấm cho mỗi ô. Nội dung dài quá mốc của ô mình thì Word đẩy các ô sau ra ngoài tờ giấy,
 * nên dòng đó chỉ giữ hàng chấm cuối, các ô viết nối tiếp nhau.
 */
export function fitRows(xml: string, values: Values) {
  return xml.replace(/<w:p[ >](?:(?!<w:p[ >])[\s\S])*?<\/w:p>/g, p => {
    const stops = Array.from(p.matchAll(stop), m => Number(m[1]));
    const parts = p.split('<w:tab/>');
    if (stops.length < 2 || parts.length !== stops.length + 1) return p;
    const text = (part: string) => part.replace(/<[^>]+>/g, '').replace(token, (_, key) => values[key] ?? '');
    const size = Math.max(...Array.from(p.matchAll(/<w:sz w:val="(\d+)"/g), m => Number(m[1])), 0) || 28;
    const indent = ['left', 'firstLine'].reduce((sum, side) => sum + Number(p.match(`<w:ind [^>]*w:${side}="(\\d+)"`)?.[1] ?? 0), 0);
    if (stops.every((end, i) => (stops[i - 1] ?? indent) + width(text(parts[i])) * size / 100 <= end)) return p;
    let left = stops.length, at = 0;
    return p.replace(stop, tab => --left ? '' : tab).replace('<w:jc w:val="both"/>', '<w:jc w:val="left"/>').replace(/<w:tab\/>/g, tab => {
      const key = Array.from(parts[at++].matchAll(token)).at(-1)?.[1];
      if (at === stops.length) return tab;
      const next = text(parts[at]);
      const gap = /^\s*\p{Lu}/u.test(next) ? '  ' : /^[\s,.;]/.test(next) ? '' : ' ';
      return `<w:t xml:space="preserve">${key && !values[key] ? '………' : ''}${gap}</w:t>`;
    });
  });
}
