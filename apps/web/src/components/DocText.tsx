import { Fragment, type ReactNode } from 'react';

type Range = { start: number; end: number } | null;
type Line = { text: string; start: number };
type TextKind = 'title' | 'heading' | 'item' | 'sub' | 'para' | 'sheet';
type Block = { kind: TextKind; lines: Line[] } | { kind: 'table'; rows: Line[] };

// Mục đánh số: "1.", "1.2.", "a)", gạch đầu dòng, hoặc dòng bảng PDF bắt đầu bằng số thứ tự ("2 Tổng vốn…").
const ITEM = /^(?:\d+(?:\.\d+)*[.)]\s+|\d{1,3}\s+(?=\p{Lu})|[a-zđ][.)]\s+|[-–•+*]\s+)/u;
const HEADING = /^(?:phần|chương|mục|điều)\s+[\dIVXLC]+(?:\s|[.:]|$)/iu;
const ROMAN = /^[IVXLC]+(?:\.(?:\s|$)|\s+(?=\p{Lu}))/u;
const SHEET = /^\[Bảng: .*\]$/u;
// Dòng bị ngắt giữa câu (văn bản Word, PDF xuống dòng theo khổ giấy): dòng trước chưa hết câu, dòng sau viết thường.
const OPEN_END = /[^.:;!?…)\]"”]$/u;
const LOWER_START = /^\p{Ll}/u;

function isUpper(text: string) {
  return text.replace(/[^\p{L}]/gu, '').length >= 4 && text === text.toLocaleUpperCase('vi');
}

/** Vị trí câu trích trong văn bản; khoảng trắng, xuống dòng khác nhau vẫn khớp. */
export function findQuote(text: string, quote?: string | null): Range {
  const words = (quote ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.join(' ').length < 8) return null;
  const pattern = new RegExp(words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'iu');
  const match = pattern.exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

function marked(text: string, start: number, range: Range): ReactNode {
  if (!range || range.end <= start || range.start >= start + text.length) return text;
  const from = Math.max(0, range.start - start);
  const to = Math.min(text.length, range.end - start);
  return (
    <>
      {text.slice(0, from)}
      <mark className="quote-mark">{text.slice(from, to)}</mark>
      {text.slice(to)}
    </>
  );
}

function trimmed(line: Line): Line {
  const lead = line.text.length - line.text.trimStart().length;
  return { text: line.text.trim(), start: line.start + lead };
}

function kindOf(value: string): TextKind {
  if (SHEET.test(value)) return 'sheet';
  if ((HEADING.test(value) || ROMAN.test(value)) && value.length <= 160) return 'heading';
  if (ITEM.test(value)) return 'item';
  return isUpper(value) && value.length <= 90 ? 'title' : 'para';
}

function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let table: Line[] | null = null;
  let offset = 0;
  for (const raw of text.split('\n')) {
    const line = { text: raw.replace(/\r$/, ''), start: offset };
    offset += raw.length + 1;
    if (line.text.includes('\t')) {
      if (!table) {
        table = [];
        blocks.push({ kind: 'table', rows: table });
      }
      table.push(line);
      continue;
    }
    table = null;
    const value = trimmed(line);
    if (!value.text) continue;
    const last = blocks[blocks.length - 1];
    if (last && (last.kind === 'para' || last.kind === 'item' || last.kind === 'sub') && OPEN_END.test(last.lines[last.lines.length - 1].text) && LOWER_START.test(value.text)) {
      last.lines.push(value);
      continue;
    }
    const kind = kindOf(value.text);
    // Đoạn thường nằm ngay sau một mục đánh số là phần chi tiết của mục đó (đơn vị chủ trì, kỳ báo cáo…).
    blocks.push({ kind: kind === 'para' && last && (last.kind === 'item' || last.kind === 'sub') ? 'sub' : kind, lines: [value] });
  }
  return blocks;
}

function cellsOf(line: Line): Line[] {
  const cells: Line[] = [];
  let start = line.start;
  for (const part of line.text.split('\t')) {
    cells.push(trimmed({ text: part, start }));
    start += part.length + 1;
  }
  while (cells.length > 1 && !cells[cells.length - 1].text) cells.pop();
  return cells;
}

/** Chữ hệ thống đã đọc từ văn bản, trình bày theo cấu trúc: đề mục, mục đánh số, đoạn liền mạch, bảng (ô cách nhau bằng tab). */
export function DocText({ text, quote }: { text: string; quote?: string | null }) {
  const range = findQuote(text, quote);
  return (
    <div className="doc-structured">
      {blocksOf(text).map((block, index) => {
        if (block.kind !== 'table') {
          const lines = block.kind === 'sheet' ? block.lines.map(line => ({ text: line.text.slice(7, -1), start: line.start + 7 })) : block.lines;
          return (
            <p key={index} className={`dt-${block.kind}`}>
              {lines.map((line, position) => (
                <Fragment key={position}>
                  {position ? ' ' : ''}
                  {marked(line.text, line.start, range)}
                </Fragment>
              ))}
            </p>
          );
        }
        const rows = block.rows.map(cellsOf);
        const columns = Math.max(...rows.map(cells => cells.length));
        return (
          <div className="dt-table-wrap" key={index}>
            <table className="dt-table">
              <tbody>
                {rows.map((cells, row) => {
                  const filled = cells.filter(cell => cell.text);
                  if (filled.length === 1 && columns > 1) {
                    return (
                      <tr key={row} className="dt-caption">
                        <td colSpan={columns}>{marked(filled[0].text, filled[0].start, range)}</td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={row}>
                      {cells.map((cell, column) => (
                        <td key={column} colSpan={column === cells.length - 1 && cells.length < columns ? columns - cells.length + 1 : undefined}>
                          {marked(cell.text, cell.start, range)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

/** Cuộn phần tử vào giữa khung cuộn gần nhất mà không kéo cả trang theo. */
export function scrollIntoBox(element: Element | null | undefined) {
  if (!element) return;
  let box = element.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box) return;
  const delta = element.getBoundingClientRect().top - box.getBoundingClientRect().top;
  const behavior: ScrollBehavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  box.scrollBy({ top: delta - box.clientHeight / 2 + element.getBoundingClientRect().height / 2, behavior });
}
