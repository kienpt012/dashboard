export type PdfHit = { page: number; start: number; end: number };

export const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').replace(/\s+/g, ' ').trim();

// PDF.js can split a word into separate runs, or split one phrase across lines.
// Keep a map back to UTF-16 offsets in the original text layer so selection and
// copying still use the exact source, including Vietnamese combining marks.
export function findMatches(
  page: number, items: readonly ({ str: string; hasEOL: boolean } | { type: string })[], query: string, limit: number,
) {
  let offset = 0;
  const offsets: number[] = [];
  let text = '';
  let spaceAt: number | undefined;
  for (const item of items) {
    if (!('str' in item)) continue;
    for (const char of item.str) {
      if (/\s/u.test(char)) spaceAt ??= offset;
      else {
        const normalized = fold(char);
        if (normalized) {
          if (spaceAt !== undefined && text) {
            text += ' ';
            offsets.push(spaceAt);
          }
          spaceAt = undefined;
          text += normalized;
          for (let i = 0; i < normalized.length; i++) offsets.push(offset);
        }
      }
      offset += char.length;
    }
    if (item.hasEOL) spaceAt ??= offset;
  }
  offsets.push(spaceAt ?? offset);
  const matches: PdfHit[] = [];
  const needle = fold(query);
  let start = 0;
  while (needle && matches.length < limit) {
    start = text.indexOf(needle, start);
    if (start === -1) break;
    const end = start + needle.length;
    matches.push({ page, start: offsets[start], end: offsets[end] });
    start = end;
  }
  return { matches, hasText: !!text };
}

export function highlight(runs: HTMLElement[], matches: PdfHit[], active?: PdfHit) {
  let offset = 0;
  let next = 0;
  let target: HTMLElement | undefined;
  for (const run of runs) {
    const text = run.textContent || '';
    if (!text) continue;
    if (run.childElementCount) run.textContent = text;
    const end = offset + text.length;
    let cursor = offset;
    while (next < matches.length && matches[next].start < end) {
      const hit = matches[next];
      const from = Math.max(hit.start, offset);
      const to = Math.min(hit.end, end);
      if (to > from) {
        if (cursor === offset) run.replaceChildren();
        if (from > cursor) run.append(text.slice(cursor - offset, from - offset));
        const mark = document.createElement('mark');
        mark.textContent = text.slice(from - offset, to - offset);
        if (hit === active) {
          mark.className = 'pc-pdf-match';
          target ??= mark;
        }
        run.append(mark);
        cursor = to;
      }
      if (hit.end > end) break;
      next++;
    }
    if (cursor !== offset && cursor < end) run.append(text.slice(cursor - offset));
    offset = end;
  }
  return target;
}
