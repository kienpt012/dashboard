import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonFromInk, scanBorders, scanTableFromPixels } from '../src/scan-grid';
import type { LayoutSpan } from '../src/source-locator';
import { resolveSourceElements } from '../src/extraction-worker';
import { readTable } from '../src/table-extraction';

function raster(width: number, height: number) {
  const data = new Uint8ClampedArray(width*height*4).fill(255);
  const ink = (x: number, y: number) => data.fill(0,4*(y*width+x),4*(y*width+x)+3);
  return { width, height, data, ink };
}

test('Nhìn dấu so sánh trên hình, không cắt một chữ số nếu không có nét tương ứng', () => {
  const img = raster(78,46);
  for (const x of [40,55]) for (let y=10; y<30; y++) for(let dx=0; dx<5; dx++) img.ink(x+dx,y);
  const read = (raw: string) => comparisonFromInk(img,[0,0,1,1],raw);
  assert.equal(read('50'), null);
  assert.equal(read('5.90%'), null);
  for(let y=0;y<=20;y++) {
    const x=10+2*(10-Math.abs(y-10));
    for (let dx=0; dx<4; dx++) img.ink(x+dx,y+8);
  }
  assert.equal(read('250'), '> 50');
  assert.equal(read('50'), '> 50');
  for(let y=32;y<35;y++) for(let x=10;x<34;x++) img.ink(x,y);
  assert.equal(read('250'), '≥ 50');
  assert.equal(read('5.90%'), null);
  assert.equal(read('2500'), null);
  assert.equal(read('Số 250'), null);
});

test('Bảng scan cần lưới và tiêu đề. Chỉnh S/5 có điều kiện, giữ cả cách đọc trước khi sửa', () => {
  const img = raster(500,300);
  assert.equal(scanBorders(img), null);
  for(let y=20; y<=270; y+=50) for(let x=20; x<=480; x++) img.ink(x,y);
  assert.equal(scanBorders(img), null);
  for(const x of [20,80,270,350,480]) for(let y=20; y<=270; y++) img.ink(x,y);
  assert.equal(scanTableFromPixels(img,1,[]), null);
  const spans = [
    ['STT','Chỉ tiêu chủ yếu','Đơn vị tính','Kế hoạch'],
    ['24','[Tỷ lệ hồ sơ đúng hạn','%','9s'],
    ['2s','Tỷ lệ hồ sơ [trực tuyến]','%','Trên S0%'],
    ['26','Diện tích đất','ha','đến năm 2030 phát triển 02 ha'],
    ['2s','Thời gian xử lý','s','9s'],
  ].flatMap((row,r)=>row.map((text,c): LayoutSpan => {
    const x=[30,100,280,360][c]/500, y=(30+r*50)/300;
    return [x,y,x+.04,y+.04,text];
  }));
  const table=scanTableFromPixels(img,1,spans)!;
  assert.ok(table?.table?.gridFallback);
  const cell = (row: number,col: number) => table.table!.cells[row*4+col];
  assert.deepEqual(cell(1,3).readings,{vietocr:'9s',second:'95'});
  assert.ok(cell(1,3).flags.includes('can_ra_soat'));
  assert.equal(cell(2,0).text,'25');
  assert.equal(cell(2,3).text,'Trên 50%');
  assert.equal(cell(4,0).text,'2s');
  assert.equal(cell(4,3).text,'9s');
  const rows=readTable(table,{defaultYear:2026}).records;
  assert.deepEqual(rows.slice(0,3).map(r=>r.targetValue),[95,50,null]);
  assert.equal(rows[0].name, 'Tỷ lệ hồ sơ đúng hạn');
  assert.equal(rows[1].name, 'Tỷ lệ hồ sơ [trực tuyến]');
  const source = resolveSourceElements({ pageFrom: 1, pageTo: 1, elementIds: [table.id] },
    { sourceQuote: rows[0].line, targetValue: 95 }, new Map([[table.id,table]]), new Map());
  assert.ok(source.ocr?.flags.includes('can_ra_soat'));
  assert.ok(source.readings.some(item => item.vietocr === '9s'));
  assert.ok(source.readings.every(item => item.vietocr !== 'Trên S0%'));
  assert.match(rows[2].targetText!, /2030/);
});
