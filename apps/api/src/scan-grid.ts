import type { LayoutSpan } from './source-locator';
import type { StructuredTableCell } from './ocr-service';
import { gridFromSpans } from './pdf-grid';
import { readTable, renderTableRows } from './table-extraction';
import type { openPdf } from './document-processing';

type Pixels = { width: number; height: number; data: Uint8ClampedArray };
type Bounds = [number, number, number, number];

function segments(profile: Uint32Array, threshold: number, gap = 1) {
  const groups: [number,number][] = [];
  for (let i=0; i<profile.length; i++) {
    if (profile[i] < threshold) continue;
    const last = groups.at(-1);
    if (last && i-last[1] <= gap) last[1] = i;
    else groups.push([i,i]);
  }
  return groups;
}

// Chiếu các nét dài theo hai trục. Chỉ nhận lưới kẻ rõ, thẳng, phủ phần lớn chiều ngang.
export function scanBorders({ data, width, height }: Pixels) {
  const rows = new Uint32Array(height), cols = new Uint32Array(width);
  for (let y=0; y<height; y++) {
    for (let x=0; x<width; x++) if (data[4*(y*width+x)] < 200) rows[y]++;
  }
  const ys = segments(rows, width*.54, 3).map(([a,b]) => Math.round((a+b)/2));
  if (ys.length < 4 || ys.length > 160) return null;
  const top = ys[0], bottom = ys[ys.length-1];
  if (bottom-top < height*.2) return null;
  for (let y=top; y<=bottom; y++) {
    for (let x=0; x<width; x++) if (data[4*(y*width+x)] < 200) cols[x]++;
  }
  const xs = segments(cols, (bottom-top)*.55, 3).map(([a,b]) => Math.round((a+b)/2));
  if (xs.length < 5 || xs.length > 24) return null;
  if (xs[xs.length-1]-xs[0] < width*.55 || [xs, ys].some(arr => arr.some((v,i) => i && v-arr[i-1]<10))) return null;
  return { xs: xs.map(x => x/width), ys: ys.map(y => y/height) };
}

// Dấu > bị OCR đọc như chữ số. Chỉ sửa khi có hình chữ V nằm ngang và
// đếm được từng ký tự phía sau. Gạch ngang tách rời phía dưới biểu thị dấu ≥.
export function comparisonFromInk(image: Pixels, box: Bounds, raw: string) {
  // Dấu ≥ đôi khi bị tách thành một ký tự và một chấm. Chỉ dùng
  // phương án này nếu hình dạng nét và số ký tự cùng xác nhận.
  const value = raw.replace(/\s+/g, '').replace(/^([235])\.(?=\d{2}%$)/u,'$1');
  if (!/^[≥>0-9]\d{1,4}%?$/.test(value)) return null;
  const { width, height, data } = image;
  const x0 = Math.round(box[0]*width)+5, y0 = Math.round(box[1]*height)+5;
  const w = Math.round(box[2]*width)-5-x0, h = Math.round(box[3]*height)-5-y0;
  if (w<15 || h<10) return null;
  const dark = (x: number,y: number) => data[((y+y0)*width+x+x0)*4] < 155;
  const cols = new Uint32Array(w);
  for (let x=0;x<w;x++) for (let y=0;y<h;y++) if (dark(x,y)) cols[x]++;
  const chars = segments(cols,2).filter(([a,b]) => b-a>=2);
  if (chars.length < 2 || chars.length < value.length || chars.length > value.length + 1) return null;
  const [l,r] = chars[0], size = r-l+1;
  if (size < 7) return null;
  const rows = new Uint32Array(h);
  for (let y=0;y<h;y++) for(let x=l;x<=r;x++) if (dark(x,y)) rows[y]++;
  const parts = segments(rows,1);
  if (parts.length<1 || parts.length>2) return null;
  const [start,end] = parts[0];
  if ((end-start)/size < .55 || (end-start)/size > 1.2) return null;
  let good = 0;
  for (let y=start;y<=end;y++) {
    const expected = 1-Math.abs(2*(y-start)/(end-start)-1);
    let sum=0;
    for(let x=l;x<=r;x++) if(dark(x,y)) sum+=(x-l)/(size-1);
    if (rows[y] && rows[y]<size*.56 && Math.abs(sum/rows[y]-expected)<.21) good++;
  }
  if (good < .8*(end-start+1)) return null;
  if (parts[1] && !rows.slice(parts[1][0], parts[1][1]+1).some(n=>n>=.75*size)) return null;
  const body = chars.length === value.length ? value.slice(1) : value;
  if (!/^\d+%?$/.test(body)) return null;
  return (parts.length===2 ? '≥' : '>') + ' ' + body;
}

const key = (s: string) => s.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/giu,'d').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

function correct(cell: StructuredTableCell, text: string) {
  if (text === cell.text) return;
  cell.readings = { vietocr: cell.readings?.vietocr ?? cell.text, second: text };
  cell.flags = ['can_ra_soat'];
  cell.text = text;
}

export function scanTableFromPixels(image: Pixels, page: number, spans: LayoutSpan[]) {
  const bounds = scanBorders(image);
  if (!bounds) return null;
  const {xs,ys} = bounds;
  const element = gridFromSpans(page,spans,xs,ys,'merged');
  const table = element.table!;
  const headers = table.cells.slice(0,table.numCols);
  const labels = headers.map(c => key(c.text));
  const planHeader = /ke hoach|muc tieu|chi tieu.*ubnd/;
  if (!labels.some(t => planHeader.test(t)) || !labels.some(t => /don vi|dvt/.test(t))) return null;
  if (/^(?:stt )?chi tieu chu ye[ui]/.test(labels[1])) {
    correct(headers[1],'Chỉ tiêu chủ yếu');
    if (/^(1+|[ist]+|)$/.test(labels[0])) correct(headers[0],'STT');
  }
  const unitCol = labels.findIndex(t => /don vi|dvt/.test(t));
  for (const cell of table.cells) {
    if (cell.header || !cell.bbox) continue;
    // Nét dọc của lưới đôi lúc thành ngoặc vuông hoặc dấu nháy ở đầu dòng.
    // Giữ nguyên các cặp dấu và mọi ký hiệu trong cột số, mã hay đơn vị.
    if (cell.col === 1 && headers[1].text === 'Chỉ tiêu chủ yếu') {
      let name = cell.text;
      if (!name.includes(']')) name = name.replace(/(^|\s)\[(?=\p{L})/gu, '$1');
      if (!name.includes('[')) name = name.replace(/\s+\](?=\s)/gu, '');
      if (name.split('"').length === 2) name = name.replace(/(^|\s)"(?=\p{L})/u, '$1');
      correct(cell, name);
    }
    // Chỉ khôi phục STT khi hai hàng kề xác nhận số liên tiếp.
    if (cell.col === 0 && headers[0].text === 'STT' && /^\d*[sS]\d*$/.test(cell.text)) {
      const n = Number(cell.text.replace(/[sS]/,'5'));
      const adjacent = (offset: number) => table.cells[(cell.row+offset)*table.numCols]?.text;
      if (adjacent(-1) === String(n-1) && adjacent(1) === String(n+1)) correct(cell,String(n));
    }
    if (planHeader.test(labels[cell.col])) {
      const unit = table.cells[cell.row*table.numCols+unitCol].text;
      let text = cell.text.replace(/^Không đế xảy ra /iu,'Không để xảy ra ')
        .replace(/(so với (?:năm )?20\d)[sS]\b/giu, (_, prefix) => prefix + '5');
      // Không thay S trong mã, tên hoặc đơn vị giây. Cần dấu % hoặc cột ĐVT xác nhận.
      if ((unit === '%' || text.endsWith('%')) && /^(?:(?:trên|dưới|ít nhất)\s+|[<>≥≤]\s*)?(?:\d[sS]|[sS]\d)%?$/iu.test(text)) {
        text = text.replace(/[sS]/,'5');
      }
      correct(cell,text);
      const value = comparisonFromInk(image,cell.bbox,cell.text);
      if (value) correct(cell,value);
    }
  }
  table.gridFallback = true;
  element.flags = ['can_ra_soat'];
  element.text = renderTableRows(element).map(row => row.text).join('\n');
  const reading = readTable(element, {preferProvincialPlan:true});
  return reading.recognized ? element : null;
}

export async function scanIndicatorGrid(pdf: Awaited<ReturnType<typeof openPdf>>, page: number, spans: LayoutSpan[]) {
  const { renderPageAsImage } = await import('unpdf');
  const canvas = await import('@napi-rs/canvas');
  const viewport = (await pdf.getPage(page) as unknown as { getViewport(o:{scale:number}):{width:number;height:number} }).getViewport({scale:1});
  const scale = Math.min(250/72, Math.sqrt(8_000_000/(viewport.width*viewport.height)));
  const bytes = await renderPageAsImage(pdf as Parameters<typeof renderPageAsImage>[0],page,{scale,canvasImport:()=>Promise.resolve(canvas)});
  const img = await canvas.loadImage(Buffer.from(bytes));
  const surface = canvas.createCanvas(img.width,img.height);
  const ctx = surface.getContext('2d');
  ctx.drawImage(img,0,0);
  return scanTableFromPixels(ctx.getImageData(0,0,img.width,img.height), page, spans);
}

