import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import JSZip from 'jszip';
import { checkUpload, makeBundle } from './localFiles';
import { fillTemplate } from './word';

const MiB = 1024 * 1024;
// A one-page blank PDF with a real xref table. Change the comment to vary the file bytes.
function pdf(name: string, text = 'Sample') {
  let body = '%PDF-1.7\n% ' + text + '\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
  ];
  let table = 'xref\n0 4\n0000000000 65535 f \n';
  objects.forEach((obj, i) => {
    table += String(Buffer.byteLength(body)).padStart(10, '0') + ' 00000 n \n';
    body += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  });
  return new File([body + table + 'trailer\n<< /Root 1 0 R /Size 4 >>\nstartxref\n' + Buffer.byteLength(body) + '\n%%EOF\n'],
    name, { type: 'application/pdf' });
}

const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAAUSURBVAiZYxS3CP3PwMDAwMQABQAYKgGnFYiFkAAAAABJRU5ErkJggg==', 'base64'));
const jpg = Uint8Array.from(Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/' +
  '2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAACAAIDASIAAhEBAxEB/8Q' +
  'AFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIsANQx//9k=', 'base64'));

test('kiểm tra định dạng thực, loại tệp và dung lượng trước khi đọc', async () => {
  await checkUpload(pdf('Hồ sơ.PDF'), []);
  await checkUpload(new File([jpg], 'ảnh.JPEG'), []);
  await checkUpload(new File([png], 'ảnh.png', { type: 'image/png' }), []);
  await assert.rejects(checkUpload(new File([], 'x.pdf'), []), /trống/);
  await assert.rejects(checkUpload(pdf('x.pdf.exe'), []), /Chỉ nhận/);
  await assert.rejects(checkUpload(new File(['%PDF-1.7'], 'x.pdf', { type: 'text/html' }), []), /Loại tệp/);
  for (const ext of ['pdf', 'docx', 'jpg', 'jpeg', 'png']) {
    await assert.rejects(checkUpload(new File(['nội dung sai'], 'mẫu.' + ext), []), /định dạng/);
  }
  const oversized = new File([new ArrayBuffer(15 * MiB + 1)], 'lon.pdf');
  await assert.rejects(checkUpload(oversized, []), /15 MB/);
  const part = new File([oversized.slice(0, 13 * MiB)], 'phần.pdf');
  await assert.rejects(checkUpload(part, [part, part, part]), /50 MB/);
  await assert.rejects(checkUpload(pdf('Đổi tên.pdf'), [pdf('Gốc.pdf')]), /trùng/);
  await checkUpload(pdf('Cùng tên.pdf', 'A'), [pdf('Cùng tên.pdf', 'B')]);
});

test('không nhận ảnh có chữ ký tệp nhưng thiếu khung, bị cắt, lỗi CRC hoặc vượt giới hạn điểm ảnh', async () => {
  const broken = png.slice();
  broken[broken.length - 22] ^= 1;
  const huge = jpg.slice();
  const frame = huge.findIndex((b, pos) => b === 0xc0 && huge[pos - 1] === 0xff);
  assert(frame > 0);
  huge.fill(0x7f, frame + 4, frame + 8);
  for (const bad of [png.slice(0, 9), png.slice(0, -4), broken]) {
    await assert.rejects(checkUpload(new File([bad], 'bị lỗi.png'), []), /Ảnh/);
  }
  for (const bad of [Uint8Array.of(255, 216, 255, 224, 255, 217), jpg.slice(0, -1), huge]) {
    await assert.rejects(checkUpload(new File([bad], 'bị lỗi.jpg'), []), /Ảnh/);
  }
});

test('kiểm tra vị trí bảng tham chiếu và cây trang PDF cả khi tệp có đuôi EOF', async () => {
  const full = await pdf('đủ.pdf').text();
  for (const bad of [
    '%PDF-1.7\n%%EOF', full.slice(0, -7), full.replace(/startxref\n\d+/, 'startxref\n5'),
    full.replace('/Root 1 0 R', '/Root 4 0 R'),
  ]) {
    await assert.rejects(checkUpload(new File([bad], 'bị lỗi.pdf'), []), /PDF/);
  }
});

test('nhận tất cả mẫu Word của hệ thống, phát hiện nội dung hỏng dù kích thước đúng', async () => {
  const dir = 'apps/web/public/procedure-forms/';
  for (const name of readdirSync(dir).filter(name => name.endsWith('.docx'))) {
    await checkUpload(new File([new Uint8Array(readFileSync(dir + name))], name), []);
  }
  const original = await JSZip.loadAsync(readFileSync(dir + 'ct01.docx'));
  const raw = await original.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
  const pos = Buffer.from(raw).indexOf('<w:body>');
  assert(pos > 0);
  new Uint8Array(raw)[pos + 5] ^= 1;
  await assert.rejects(checkUpload(new File([raw], 'lỗi.docx'), []), /DOCX/);

  const streamed = await original.generateAsync({ type: 'arraybuffer', streamFiles: true, compression: 'DEFLATE' });
  await checkUpload(new File([streamed], 'hợp lệ.docx'), []);
  const documentXml = await original.file('word/document.xml')!.async('string');
  original.file('word/document.xml', documentXml.slice(0, -24));
  const incomplete = await original.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  await assert.rejects(checkUpload(new File([incomplete], 'thiếu nội dung.docx'), []), /DOCX/);
});

test('nhận tờ khai Word đã tạo, loại DOCX giả, bị cắt hoặc có kích thước giải nén sai', async () => {
  const original = new Uint8Array(readFileSync('apps/web/public/procedure-forms/ct01.docx'));
  const filled = await fillTemplate(original.buffer, 'ct01', { applicantName: 'Tên mẫu' });
  await checkUpload(new File([filled], 'Tờ khai.docx'), []);
  await assert.rejects(checkUpload(new File([filled.slice(0, -13)], 'x.docx'), []), /DOCX/);
  const zip = new JSZip();
  zip.file('word/document.xml', 'không phải Word');
  const bogus = await zip.generateAsync({ type: 'arraybuffer' });
  await assert.rejects(checkUpload(new File([bogus], 'x.docx'), []), /DOCX/);

  for (const size of [51 * MiB, 1]) {
    const copy = filled.slice(0);
    const view = new DataView(copy);
    const central = view.getUint32(copy.byteLength - 6, true);
    view.setUint32(central + 24, size, true);
    await assert.rejects(checkUpload(new File([copy], 'x.docx'), []), size > MiB ? /50 MB/ : /DOCX/);
  }
});

test('gói hồ sơ giữ đúng tiếng Việt và từng nội dung, không ghi đè hoặc thoát khỏi thư mục', async () => {
  const summary = 'Đã chuẩn bị\n1. Tờ khai\n2. Giấy tờ kèm theo';
  const bundle = await makeBundle('1.116789', summary, [
    { row: '0-1', file: pdf('Tờ khai.pdf', 'A') },
    { row: '0-1', file: pdf('Tờ khai.PDF', 'B') },
    { row: '0-1', file: pdf('Tờ khai (2).pdf', 'C') },
    { row: '../../nơi:ở', file: pdf('..\\..\\mẫu.pdf', 'D') },
    { row: '../../nơi:ở', file: pdf('CON.pdf', 'E') },
  ]);
  assert.equal(bundle.name, 'Ho-so-1.116789.zip');
  assert.equal(bundle.type, 'application/zip');
  const archive = await JSZip.loadAsync(await bundle.arrayBuffer());
  assert.equal(await archive.file('Danh-sach.txt')!.async('string'), summary);
  assert.equal(await archive.file('01-0-1/Tờ khai.pdf')!.async('string'), await pdf('x.pdf', 'A').text());
  assert.equal(await archive.file('01-0-1/Tờ khai (2).pdf')!.async('string'), await pdf('x.pdf', 'B').text());
  const files = Object.values(archive.files).filter(item => !item.dir && item.name.endsWith('.pdf'));
  assert.equal(files.length, 5);
  for (const entry of files) {
    assert.match(entry.name, /^\d{2}-[^/]+\/[^/]+\.pdf$/);
    assert.doesNotMatch(entry.unsafeOriginalName!, /\.\.|\\|:|\/CON\.pdf/i);
  }
  await assert.rejects(makeBundle('1', '', [
    { row: '0-1', file: pdf('x.pdf') }, { row: '1-1', file: pdf('y.pdf') },
  ]), /trùng/);
});
