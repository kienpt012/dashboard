import assert from 'node:assert/strict';
import test from 'node:test';
import { locateGridRow, pdfIndicatorGrid } from '../src/pdf-grid';
import { readTable } from '../src/table-extraction';
import { numberedIndicators } from '../src/extraction-rules';
import type { LayoutSpan } from '../src/source-locator';

test('Bảng PDF có dịch chuyển, tiêu đề lặp và hàng dài được đọc và định vị đúng ô', async () => {
  const boxes = [
    ...[0,10,55,70,100].map(x => [x,0,x,80]),
    ...[0,20,50,80].map(y => [0,y,100,y]),
  ];
  const page = {
    getViewport: () => ({ width: 100, height: 100, convertToViewportPoint: (x: number, y: number) => [x,y] }),
    getOperatorList: async () => ({
      fnArray: [10,12,...boxes.map(() => 91),11],
      argsArray: [[],[1,0,0,1,0,10],...boxes.map(b => [20,[],b]),[]] as unknown as number[][],
    }),
  };
  const spans: LayoutSpan[] = [];
  for (const [i, line] of [
    ['TT','Chỉ tiêu','Đơn vị tính','Kế hoạch 2026'],
    ['1','Tỷ lệ hồ sơ','%','96,88'],
    ['2','Tỷ lệ tiêm chủng','%','≥ 95'],
  ].entries()) {
    const y = [0.15,0.36,0.7][i];
    line.forEach((v,j) => { const x = [0.02,0.12,0.56,0.72][j]; spans.push([x,y,x+0.05,y+0.02,v]); });
  }
  spans.push([0.12,0.44,0.42,0.48,'đúng hạn']);
  const table = await pdfIndicatorGrid(page, 8, spans);
  assert.ok(table);
  const records = readTable(table).records;
  assert.equal(records[0].name, 'Tỷ lệ hồ sơ đúng hạn');
  assert.equal(records[0].targetValue, 96.88);
  assert.deepEqual(locateGridRow([table], records[0].line)?.box, [0,0.3,1,0.6]);
  assert.equal(locateGridRow([table], 'Dòng khác'), null);
  assert.equal(await pdfIndicatorGrid(page, 9, spans.slice(1)), null);
});

test('Văn xuôi nhiều mức cùng số mục giữ khoảng, mẫu số và xếp hạng', () => {
  const rows = numberedIndicators('(1) Chi nghiên cứu đạt 2 - 3% GDP, bố trí ít nhất 4 - 5% ngân sách. (2) Đạt 35 giường bệnh/10.000 dân, 18 bác sĩ/10.000 dân. (3) Chỉ số PCI từ hạng 10 trở lên.', 2026);
  assert.ok(rows);
  assert.deepEqual(rows.map(r => r.targetValue), [2,4,35,18,10]);
  assert.deepEqual(rows.map(r => r.ordinal), ['1','1','2','2','3']);
  assert.match(rows[1].name, /bố trí ngân sách/iu);
  assert.equal(rows[2].unit, 'giường bệnh/10.000 dân');
  assert.equal(rows[4].direction, 'LOWER_IS_BETTER');
  assert.equal(numberedIndicators('Văn bản có nhắc (1) trong một câu.', 2026), null);
});

test('Quyết định của phường tách lời dẫn và mức giao, không lấy số liệu năm gốc', () => {
  const rows = numberedIndicators('Phòng Kinh tế chủ trì. (1) Giảm ít nhất 5% số hộ so với năm 2025. Số liệu nền năm 2025 là 80 hộ. '
    + '(2) Tỷ lệ trẻ dưới một tuổi tiêm chủng đạt 98%. (3) Thời gian chờ không quá 15 phút/lượt. '
    + '(4) Thu nhập đạt 96 triệu đồng/người/năm. (5) Tỷ lệ thanh toán đạt từ 70% đến 75%.', 2026)!;
  assert.deepEqual(rows.map(row=>row.targetValue),[5,98,15,96,70]);
  assert.deepEqual(rows.map(row=>row.direction[0]),['H','H','L','H','H']);
  assert.equal(rows[2].unit,'phút/lượt');
  assert.equal(rows[3].unit,'triệu đồng/người/năm');
  assert.equal(rows[4].targetText,'70% đến 75%');
});

test('OCR văn xuôi giữ bác sĩ trên dân số và cảnh báo dấu so sánh chưa rõ', () => {
  const rows = numberedIndicators('(7) Đạt 18 bác si/10.000 dân. (8) Tỷ lệ bảo hiểm 2 95%.',2026)!;
  assert.equal(rows[0].unit,'bác sĩ/10.000 dân');
  assert.equal(rows[1].targetValue,95);
  assert.match(rows[1].warnings.join(' '),/dấu so sánh/);
});
