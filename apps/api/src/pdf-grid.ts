import type { StructuredElement, StructuredTableCell } from './ocr-service';
import type { LayoutSpan } from './source-locator';
import { readTable, renderTableRows } from './table-extraction';

type Matrix = [number, number, number, number, number, number];
type Box = [number, number, number, number];
type Operators = { fnArray: number[]; argsArray: number[][] };
export interface GridPage {
  getViewport(options: { scale: number }): { width: number; height: number; convertToViewportPoint(x: number, y: number): number[] };
  getOperatorList?(): Promise<Operators>;
}

// pdf.js OPS.save, restore, transform và constructPath. Tọa độ có thể tương đối với khung bảng.
const SAVE = 10, RESTORE = 11, TRANSFORM = 12, PATH = 91, END_PATH = 28;
function multiply([a,b,c,d,e,f]: Matrix, [g,h,i,j,k,l]: number[]): Matrix {
  return [a*g+c*h, b*g+d*h, a*i+c*j, b*i+d*j, a*k+c*l+e, b*k+d*l+f];
}

function borders(page: GridPage, ops: Operators) {
  const viewport = page.getViewport({ scale: 1 });
  const stack: Matrix[] = [];
  let matrix: Matrix = [1,0,0,1,0,0];
  const lines: Box[] = [];
  function point(x: number, y: number) {
    const [a,b,c,d,e,f] = matrix;
    return viewport.convertToViewportPoint(a*x+c*y+e, b*x+d*y+f);
  }
  for (let index = 0; index < ops.fnArray.length; index++) {
    const op = ops.fnArray[index], args = ops.argsArray[index];
    if (op === SAVE) stack.push(matrix);
    if (op === RESTORE) matrix = stack.pop() ?? matrix;
    if (op === TRANSFORM) matrix = multiply(matrix, args);
    if (op !== PATH || args[0] === END_PATH) continue;
    const bounds = args[2] as unknown as ArrayLike<number> | undefined;
    if (bounds?.length !== 4) continue;
    const [x, y] = point(bounds[0], bounds[1]);
    const [X, Y] = point(bounds[2], bounds[3]);
    if (Math.min(Math.abs(x-X), Math.abs(y-Y)) > 1.6 || Math.max(Math.abs(x-X), Math.abs(y-Y)) < 5) continue;
    lines.push([Math.min(x,X), Math.min(y,Y), Math.max(x,X), Math.max(y,Y)]);
  }
  const axis = (vertical: boolean) => {
    const size = vertical ? viewport.width : viewport.height;
    const groups: { pos: number; length: number }[] = [];
    for (const [x,y,X,Y] of lines) {
      if (vertical ? X-x > 1.6 : Y-y > 1.6) continue;
      const pos = vertical ? (x+X)/2 : (y+Y)/2;
      const length = vertical ? Y-y : X-x;
      const found = groups.find(g => Math.abs(g.pos-pos) < 1.5);
      if (found) found.length += length;
      else groups.push({ pos, length });
    }
    return groups.filter(g => g.length >= (vertical ? 24 : viewport.width * 0.4))
      .map(g => g.pos / size).sort((a,b) => a-b);
  };
  return { xs: axis(true), ys: axis(false) };
}

// Chỉ dùng khi có lưới thực, hàng tiêu đề hợp lệ và bộ đọc nghiệp vụ nhận ra các dòng.
export async function pdfIndicatorGrid(page: GridPage, number: number, spans: LayoutSpan[]): Promise<StructuredElement | null> {
  if (!page.getOperatorList || !spans.some(s => /^(?:stt|tt|số tt)$/iu.test(s[4].trim()))) return null;
  const { xs, ys } = borders(page, await page.getOperatorList());
  if (xs.length < 4 || xs.length > 32 || ys.length < 3 || ys.length > 160) return null;
  const table = gridFromSpans(number, spans, xs, ys, 'pdf_text');
  return readTable(table).recognized ? table : null;
}

export function gridFromSpans(number: number, spans: LayoutSpan[], xs: number[], ys: number[], source: string) {
  const grid = Array.from({ length: ys.length-1 }, () => Array.from({ length: xs.length-1 }, () => [] as LayoutSpan[]));
  for (const span of spans) {
    const x = (span[0]+span[2])/2, y = (span[1]+span[3])/2;
    const row = ys.findIndex(v => v > y)-1, col = xs.findIndex(v => v > x)-1;
    if (row >= 0 && col >= 0) grid[row][col].push(span);
  }
  const cells: StructuredTableCell[] = [];
  const texts = grid.map((line,row) => line.map((items,col) => {
    items.sort((a,b) => Math.abs(a[1]-b[1]) < 0.003 ? a[0]-b[0] : a[1]-b[1]);
    const text = items.map(item => item[4]).join(' ').replace(/\s+/g, ' ').trim();
    cells.push({ row, col, rowSpan: 1, colSpan: 1, text, header: row === 0, source,
      bbox: [xs[col],ys[row],xs[col+1],ys[row+1]], confidence: null, flags: [] });
    return text;
  }).join(' | '));
  const table: StructuredElement = {
    id: 'p' + number + '-grid', page: number, type: 'table', label: 'table', text: texts.join('\n'),
    bbox: [xs[0],ys[0],xs[xs.length-1],ys[ys.length-1]], source, confidence: null, flags: [],
    table: { numRows: grid.length, numCols: xs.length-1, cells },
  };
  return table;
}

// Câu trích từ bảng bao gồm cả hàng trải qua nhiều cột, dùng các khung ô đã lưu để tô đúng hàng.
export function locateGridRow(elements: unknown, query: string) {
  if (!Array.isArray(elements)) return null;
  const normalize = (value: string) => value.normalize('NFC').replace(/[|\s]+/gu, ' ').trim();
  const wanted = normalize(query);
  if (wanted.length < 6) return null;
  for (const element of elements as StructuredElement[]) {
    if (element?.type !== 'table' || !element.table || (element.source !== 'pdf_text' && !element.table.gridFallback)) continue;
    for (const line of renderTableRows(element)) {
      const text = normalize(line.text);
      if (line.header || (text !== wanted && !(wanted.length >= 590 && wanted.endsWith('...') && text.startsWith(wanted.slice(0,-3))))) continue;
      const cells = element.table.cells.filter(c => c.row === line.row && c.bbox);
      if (!cells.length) continue;
      const box: Box = [Math.min(...cells.map(c => c.bbox![0])), Math.min(...cells.map(c => c.bbox![1])),
        Math.max(...cells.map(c => c.bbox![2])), Math.max(...cells.map(c => c.bbox![3]))];
      if (!box.every(x => x >= 0 && x <= 1)) continue;
      const name = cells.find(c => c.col === 1);
      return { box, matchBox: name?.bbox ?? box, quote: line.text, score: 1 };
    }
  }
  return null;
}
