import assert from 'node:assert/strict';
import test from 'node:test';
import { ConfigService } from '@nestjs/config';
import { ExtractionJobKind, ExtractionMethod } from '@prisma/client';
import { detectDocumentKind } from '../src/document-processing';
import {
  adjustedConfidence,
  dateAppearsIn,
  numbersInText,
  validateConsistency,
  validateRecord,
  yearOnlyFromComparison,
  type ValidationRecord,
} from '../src/extraction-validation';
import { ExtractionWorker, formIndicators, isRangeBoundDuplicate, resolveFrequency, resolveSourceElements, runLimited } from '../src/extraction-worker';
import { parseSectionHeader } from '../src/extraction-llm';
import {
  classifyMatch,
  cleanIndicatorName,
  embeddingText,
  IndicatorMatcher,
  normalizeVector,
  resolveMatchingConfig,
} from '../src/indicator-matching';
import {
  longRequestFetch,
  OcrServiceClient,
  OcrServiceUnavailableError,
  pageBatches,
  resolveOcrServiceConfig,
  type StructuredElement,
  type StructuredPage,
} from '../src/ocr-service';
import {
  chunkFallbackPages,
  chunkStructuredPages,
  classifyLine,
  joinLinesIntoParagraphs,
  looksLikeBody,
  resolveChunkingOptions,
  splitByNumberDensity,
  splitInlineStructure,
  stripWatermark,
} from '../src/structured-chunking';

const options = resolveChunkingOptions({});

function el(id: string, type: StructuredElement['type'], text: string, extra: Partial<StructuredElement> = {}): StructuredElement {
  return { id, type, text, page: 1, bbox: null, confidence: null, source: 'pdf_text', flags: [], ...extra };
}

// ---------------------------------------------------------------------------
// B7. Chia đoạn theo mục

test('B7: đề mục đánh số ngắn là đề mục, mục mang số liệu là đơn vị chia đoạn', () => {
  assert.deepEqual(classifyLine('Điều 2. Chỉ tiêu chủ yếu', 'paragraph'), { rank: 4, heading: true });
  assert.deepEqual(classifyLine('1. Chỉ tiêu về kinh tế', 'paragraph'), { rank: 6, heading: true });
  assert.deepEqual(classifyLine('1. Tỷ lệ hồ sơ trực tuyến đạt 95%.', 'paragraph'), { rank: 6, heading: false });
  assert.equal(classifyLine('Căn cứ Luật Tổ chức chính quyền địa phương', 'paragraph'), null);
});

test('B7: phần căn cứ đầu văn bản không thành câu đầu mục lặp ở mọi đoạn', () => {
  const chunks = chunkStructuredPages([{
    page: 1,
    elements: [
      el('p1-e0', 'heading', 'ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH'),
      el('p1-e1', 'paragraph', 'Căn cứ Luật Tổ chức chính quyền địa phương ngày 16 tháng 6 năm 2025; Căn cứ Nghị quyết số 01/NQ-CP ngày 08 tháng 01 năm 2026 của Chính phủ;'),
      el('p1-e2', 'heading', 'Điều 3. Chỉ tiêu phát triển kinh tế - xã hội'),
      el('p1-e3', 'paragraph', 'a) Chỉ tiêu về kinh tế'),
      el('p1-e4', 'list_item', '(1) Tốc độ tăng trưởng GRDP trên 10%.'),
    ],
  }], options);
  const withItem = chunks.find(chunk => chunk.elementIds.includes('p1-e4'))!;
  assert.equal(withItem.leadSentence, null);
  assert.ok(!withItem.text.includes('[Đầu mục:'));
});

test('B7: đoạn mang heading_path, câu đầu mục và id phần tử nguồn', () => {
  const chunks = chunkStructuredPages([{
    page: 1,
    elements: [
      el('p1-e0', 'heading', 'Điều 2. Chỉ tiêu chủ yếu năm 2026'),
      el('p1-e1', 'paragraph', '1. Chỉ tiêu về kinh tế'),
      el('p1-e2', 'paragraph', 'Phòng Kinh tế chủ trì theo dõi các chỉ tiêu sau:'),
      el('p1-e3', 'list_item', '(1) Tổng thu ngân sách trên địa bàn đạt 1.200 tỷ đồng.'),
      el('p1-e4', 'list_item', '(2) Tỷ lệ hộ nghèo giảm còn dưới 0,5%.'),
    ],
  }], options);
  const withItems = chunks.find(chunk => chunk.elementIds.includes('p1-e3'))!;
  assert.deepEqual(withItems.headingPath, ['Điều 2. Chỉ tiêu chủ yếu năm 2026', '1. Chỉ tiêu về kinh tế']);
  assert.equal(withItems.leadSentence, 'Phòng Kinh tế chủ trì theo dõi các chỉ tiêu sau:');
  assert.ok(withItems.text.startsWith('[Mục: Điều 2. Chỉ tiêu chủ yếu năm 2026 > 1. Chỉ tiêu về kinh tế]'));
  assert.ok(withItems.elementIds.includes('p1-e4'));
  assert.equal(withItems.hasDigits, true);
  // Bộ trích xuất LLM lấy đề mục gần nhất làm lĩnh vực.
  assert.equal(parseSectionHeader(withItems.text), '1. Chỉ tiêu về kinh tế');
});

test('B7: đoạn không có chữ số được đánh dấu để không gửi Qwen', () => {
  const chunks = chunkStructuredPages([{
    page: 1,
    elements: [el('p1-e0', 'paragraph', 'Căn cứ Luật Tổ chức chính quyền địa phương; Xét đề nghị của Trưởng phòng Văn hóa.')],
  }], options);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].hasDigits, false);
});

test('B7: bảng lớn tách theo hàng, lặp hàng tiêu đề, không cắt trước dòng thành phần "-"', () => {
  const cells = [
    { row: 0, col: 0, text: 'STT', header: true }, { row: 0, col: 1, text: 'Chỉ tiêu', header: true }, { row: 0, col: 2, text: 'Kế hoạch', header: true },
  ];
  for (let row = 1; row <= 9; row += 1) {
    cells.push({ row, col: 0, text: row === 9 ? '-' : String(row), header: false });
    cells.push({ row, col: 1, text: row === 9 ? 'Mầm non' : `Chỉ tiêu số ${row}`, header: false });
    cells.push({ row, col: 2, text: `${row * 10}%`, header: false });
  }
  const table = el('p1-e0', 'table', '', {
    table: {
      numRows: 10,
      numCols: 3,
      cells: cells.map(cell => ({ ...cell, rowSpan: 1, colSpan: 1, bbox: null, confidence: null, source: 'pdf_text', flags: [] })),
    },
  });
  const chunks = chunkStructuredPages([{ page: 1, elements: [table] }], { ...options, tableRowsPerChunk: 8 });
  assert.equal(chunks.length, 1, 'dòng "-" thứ 9 phải đi cùng 8 dòng trước');
  assert.ok(chunks[0].text.startsWith('STT Chỉ tiêu Kế hoạch'));
  assert.equal(chunks[0].kind, 'table');
});

test('B7: ô biểu mẫu thành đoạn form riêng', () => {
  const field = el('p1-e5', 'form_field', 'Số hộ nghèo: 12', {
    field: { template: 'bieu-01', name: 'ho_ngheo', label: 'Số hộ nghèo', value: '12', indicator: { name: 'Số hộ nghèo trên địa bàn', unit: 'hộ' } },
  });
  const chunks = chunkStructuredPages([{ page: 1, elements: [el('p1-e0', 'paragraph', 'Biểu báo cáo'), field] }], options);
  const form = chunks.find(chunk => chunk.kind === 'form')!;
  assert.deepEqual(form.elementIds, ['p1-e5']);
});

test('Bộ đọc dự phòng: ghép dòng PDF bị cắt đôi thành một đoạn', () => {
  const paragraphs = joinLinesIntoParagraphs('1. Tỷ lệ người dân tham gia bảo hiểm\ny tế đạt 95%.\n2. Thu ngân sách đạt 100 tỷ đồng.');
  assert.deepEqual(paragraphs, [
    '1. Tỷ lệ người dân tham gia bảo hiểm y tế đạt 95%.',
    '2. Thu ngân sách đạt 100 tỷ đồng.',
  ]);
  const chunks = chunkFallbackPages([{ pageNumber: 1, text: 'Điều 1. Giao chỉ tiêu\n1. Tỷ lệ người dân tham gia bảo hiểm\ny tế đạt 95%.', ocrUsed: false }], options);
  assert.ok(chunks[0].text.includes('bảo hiểm y tế đạt 95%'));
  assert.deepEqual(chunks[0].headingPath, ['Điều 1. Giao chỉ tiêu']);
});

// ---------------------------------------------------------------------------
// B10. Luật kiểm tra

const base: ValidationRecord = {
  name: 'Tỷ lệ người dân tham gia bảo hiểm y tế',
  unit: '%',
  targetValue: 95.5,
  targetYear: 2026,
  deadline: null,
  sourceQuote: 'Tỷ lệ người dân tham gia bảo hiểm y tế đạt 95,5% trong năm 2026.',
};

test('B10: bản ghi đúng không có cờ', () => {
  assert.deepEqual(validateRecord(base, `Đoạn: ${base.sourceQuote}`), []);
});

test('B10: số kiểu Việt và kiểu Anh đều được nhận', () => {
  assert.ok(numbersInText('đạt 3.450 người').includes(3450));
  assert.ok(numbersInText('đạt 95,5%').includes(95.5));
  assert.ok(numbersInText('1,200 households').includes(1200));
});

test('B10 Bám nguồn: giá trị không có nguyên văn trong câu trích bị gắn cờ', () => {
  const flags = validateRecord({ ...base, targetValue: 96 });
  assert.deepEqual(flags.map(flag => flag.rule), ['bam_nguon']);
  assert.equal(adjustedConfidence(0.9, flags), 0.4);
  const quoteMissing = validateRecord(base, 'Một đoạn khác hẳn.');
  assert.ok(quoteMissing.some(flag => flag.rule === 'bam_nguon'));
});

test('B10 Bám nguồn: hạn phải có trong câu trích', () => {
  assert.ok(dateAppearsIn('2026-09-30', 'hoàn thành trước ngày 30/9/2026'));
  assert.ok(dateAppearsIn('2026-09-30', 'trước ngày 30 tháng 9 năm 2026'));
  const flags = validateRecord({ ...base, deadline: '2026-06-30' });
  assert.ok(flags.some(flag => flag.rule === 'bam_nguon' && flag.message.includes('2026-06-30')));
});

test('B10 Cấu trúc, Đơn vị, Miền giá trị', () => {
  assert.ok(validateRecord({ ...base, unit: null }).some(flag => flag.rule === 'cau_truc'));
  assert.ok(validateRecord({ ...base, structureRepaired: true }).some(flag => flag.rule === 'cau_truc'));
  assert.ok(validateRecord({ ...base, expectedUnits: ['người'] }).some(flag => flag.rule === 'don_vi'));
  assert.equal(validateRecord({ ...base, expectedUnits: ['%'] }).length, 0);
  const over = validateRecord({ ...base, targetValue: 120, sourceQuote: 'Tỷ lệ người dân tham gia bảo hiểm y tế đạt 120%.' });
  assert.ok(over.some(flag => flag.rule === 'mien_gia_tri'));
});

test('B10 Năm và hạn: không lấy năm từ cụm "so với năm"', () => {
  assert.equal(yearOnlyFromComparison(2025, 'tăng 10% so với năm 2025'), true);
  assert.equal(yearOnlyFromComparison(2026, 'năm 2026 tăng 10% so với năm 2025'), false);
  const flags = validateRecord({ ...base, targetYear: 2025, sourceQuote: 'Tỷ lệ người dân tham gia bảo hiểm y tế đạt 95,5%, tăng so với năm 2025.' });
  assert.ok(flags.some(flag => flag.rule === 'nam_va_han'));
});

test('B10 Tên chỉ tiêu: dưới 4 từ hoặc bắt đầu bằng chữ thường thì hạ độ tin cậy', () => {
  const short = validateRecord({ ...base, name: 'Bảo hiểm y' });
  assert.ok(short.some(flag => flag.rule === 'ten_chi_tieu'));
  assert.equal(adjustedConfidence(0.9, short), 0.5);
  assert.ok(validateRecord({ ...base, name: 'tham gia bảo hiểm y tế toàn dân' }).some(flag => flag.rule === 'ten_chi_tieu'));
});

test('B10 Chất lượng OCR và người duyệt đã sửa', () => {
  assert.ok(validateRecord({ ...base, ocr: { flags: ['can_ra_soat'], minConfidence: 0.9 } }).some(flag => flag.rule === 'chat_luong_ocr'));
  assert.ok(validateRecord({ ...base, ocr: { flags: [], minConfidence: 0.62 } }).some(flag => flag.rule === 'chat_luong_ocr'));
  // Người duyệt đã sửa giá trị: không bắt bẻ bằng câu trích OCR có thể đọc sai, không gắn lại cờ OCR.
  const edited = validateRecord({ ...base, targetValue: 96, ocr: { flags: ['can_ra_soat'], minConfidence: 0.5 }, humanEditedFields: ['targetValue'] });
  assert.deepEqual(edited, []);
});

test('B10 Nhất quán: tổng thành phần phải bằng chỉ tiêu cha', () => {
  const records: ValidationRecord[] = [
    { ...base, name: 'Số phòng học xây mới', unit: 'phòng', targetValue: 30, parentName: null },
    { ...base, name: 'Mầm non', unit: 'phòng', targetValue: 10, parentName: 'Số phòng học xây mới' },
    { ...base, name: 'Tiểu học', unit: 'phòng', targetValue: 15, parentName: 'Số phòng học xây mới' },
  ];
  const flags = validateConsistency(records);
  assert.equal(flags.get(0)?.[0].rule, 'nhat_quan');
  assert.equal(flags.size, 3);
  records[2].targetValue = 20;
  assert.equal(validateConsistency(records).size, 0);
});

// ---------------------------------------------------------------------------
// B11–B14. So trùng

test('B11: chuỗi nhúng bỏ số thứ tự, giữ dấu, không chứa giá trị', () => {
  assert.equal(cleanIndicatorName('(9) Tỷ lệ  người dân'), 'Tỷ lệ người dân');
  assert.equal(cleanIndicatorName('1.2. Thu ngân sách'), 'Thu ngân sách');
  assert.equal(embeddingText('(9) Tỷ lệ người dân tham gia BHYT', '%', 'Phường Lái Thiêu'), 'Tỷ lệ người dân tham gia BHYT | % | Phường Lái Thiêu');
});

test('B14: xếp loại theo ngưỡng, đơn vị và kỳ', () => {
  const config = resolveMatchingConfig({});
  assert.equal(classifyMatch(0.97, true, true, config), 'TRUNG');
  assert.equal(classifyMatch(0.97, false, true, config), 'GAN_TRUNG');
  assert.equal(classifyMatch(0.9, true, true, config), 'GAN_TRUNG');
  assert.equal(classifyMatch(0.6, true, true, config), 'MOI');
  assert.equal(resolveMatchingConfig({ MATCH_DUPLICATE_THRESHOLD: '0.9', MATCH_NEAR_THRESHOLD: '0.8' }).nearThreshold, 0.8);
});

function fakeEmbeddingPrisma(targets: { id: string; code: string; title: string; unit: string; year: number; frequency: string }[]) {
  const store = new Map<string, { kind: string; refKey: string; model: string; textHash: string; vector: number[] }>();
  return {
    store,
    target: { findMany: async () => targets.map(target => ({ ...target, standardCode: null })) },
    indicatorEmbedding: {
      findMany: async ({ where, select }: any) => [...store.values()]
        .filter(row => row.model === where.model && (where.kind?.in ? where.kind.in.includes(row.kind) : row.kind === where.kind))
        .map(row => (select.vector ? { kind: row.kind, refKey: row.refKey, vector: row.vector } : { refKey: row.refKey, textHash: row.textHash })),
      upsert: async ({ create }: any) => { store.set(`${create.kind}:${create.refKey}`, create); },
      deleteMany: async ({ where }: any) => { for (const key of where.refKey.in) store.delete(`${where.kind}:${key}`); },
    },
    $queryRaw: async () => [],
  };
}

/** Nhúng giả: vector theo các từ khóa, đủ để kiểm cosine và xếp loại. */
function fakeOllama(fail = false) {
  const words = ['bảo hiểm', 'hộ nghèo', 'ngân sách', 'trường', 'rác'];
  return {
    embedModel: 'bge-m3',
    calls: 0,
    async embed(texts: string[]) {
      this.calls += 1;
      if (fail) throw new Error('Ollama tắt');
      return texts.map(text => normalizeVector(words.map(word => (text.toLowerCase().includes(word) ? 1 : 0.01))));
    },
  };
}

test('B12–B14: so trùng bằng vector trong bộ nhớ khi chưa có pgvector, gợi ý mã từ danh mục', async () => {
  const prisma = fakeEmbeddingPrisma([
    { id: 't1', code: 'CT-01', title: 'Tỷ lệ người dân tham gia bảo hiểm y tế', unit: '%', year: 2026, frequency: 'YEARLY' },
    { id: 't2', code: 'CT-02', title: 'Thu ngân sách nhà nước', unit: 'tỷ đồng', year: 2026, frequency: 'YEARLY' },
  ]);
  const ollama = fakeOllama();
  const matcher = new IndicatorMatcher(prisma as any, ollama as any);
  const { results, method } = await matcher.matchMany([
    { name: 'Tỷ lệ dân số tham gia bảo hiểm y tế', unit: '%', targetYear: 2026, frequency: null },
    { name: 'Số trường đạt chuẩn quốc gia', unit: 'trường', targetYear: 2026, frequency: null },
  ], { year: 2026 });
  assert.equal(method, 'memory');
  assert.equal(results[0].matchClass, 'TRUNG');
  assert.equal(results[0].best?.id, 't1');
  assert.equal(results[1].matchClass, 'MOI');
  assert.ok([...prisma.store.keys()].some(key => key.startsWith('CATALOG:')), 'danh mục chuẩn được nhúng sẵn');
  // Lần sau không nhúng lại chỉ tiêu, danh mục chưa đổi.
  const calls = ollama.calls;
  await matcher.matchMany([{ name: 'Thu ngân sách', unit: 'tỷ đồng', targetYear: 2026, frequency: null }], { year: 2026 });
  assert.equal(ollama.calls, calls + 1);
});

test('B14: Ollama tắt thì so theo chữ (Dice), không làm hỏng job', async () => {
  const prisma = fakeEmbeddingPrisma([
    { id: 't1', code: 'CT-01', title: 'Tỷ lệ người dân tham gia bảo hiểm y tế', unit: '%', year: 2026, frequency: 'YEARLY' },
  ]);
  const matcher = new IndicatorMatcher(prisma as any, fakeOllama(true) as any);
  const { results, method } = await matcher.matchMany([
    { name: 'Tỷ lệ người dân tham gia bảo hiểm y tế', unit: '%', targetYear: 2026, frequency: null },
  ], { year: 2026 });
  assert.equal(method, 'dice');
  assert.equal(results[0].matchClass, 'GAN_TRUNG');
  assert.equal(results[0].best?.id, 't1');
});

// ---------------------------------------------------------------------------
// ocr-service client, nhận diện tệp

test('ocr-service: cấu hình, chia lô trang, lỗi 503 là chưa sẵn sàng', async () => {
  assert.equal(resolveOcrServiceConfig({}).baseUrl, null);
  assert.equal(resolveOcrServiceConfig({ OCR_SERVICE_URL: 'http://ocr:8000/' }).baseUrl, 'http://ocr:8000');
  assert.deepEqual(pageBatches(17, 8), [{ from: 1, to: 8 }, { from: 9, to: 16 }, { from: 17, to: 17 }]);
  const requests: string[] = [];
  const client = new OcrServiceClient({ baseUrl: 'http://ocr:8000', pageBatch: 8, timeoutMs: 60_000 }, (async (url: string, init: RequestInit) => {
    requests.push(url);
    assert.ok(init.body instanceof FormData);
    return new Response('{}', { status: 503 });
  }) as typeof fetch);
  await assert.rejects(client.parse(Buffer.from('%PDF-1.7'), 'a.pdf', { from: 9, to: 16 }), OcrServiceUnavailableError);
  assert.equal(requests[0], 'http://ocr:8000/parse?pages=9-16');
});

test('ocr-service: gửi multipart qua node:http, thời gian chờ chỉ theo AbortSignal', async () => {
  const { createServer } = await import('node:http');
  let received = '';
  let contentType = '';
  const server = createServer((req, res) => {
    contentType = String(req.headers['content-type']);
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      received = Buffer.concat(chunks).toString('latin1');
      if (req.url?.startsWith('/slow')) return; // không trả lời: chỉ AbortSignal được ngắt
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ pageCount: 3, kind: 'pdf', pages: [] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    const client = new OcrServiceClient({ baseUrl: `http://127.0.0.1:${port}`, pageBatch: 4, timeoutMs: 60_000 });
    const inspected = await client.inspect(Buffer.from('%PDF-1.7 nội dung'), 'văn bản.pdf');
    assert.equal(inspected.pageCount, 3);
    assert.match(contentType, /^multipart\/form-data; boundary=/);
    assert.ok(received.includes('%PDF-1.7'));
    assert.ok(received.includes('name="filename"'));
    const controller = new AbortController();
    const pending = longRequestFetch(`http://127.0.0.1:${port}/slow`, { method: 'POST', body: 'x', signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(pending, (error: Error) => error.name === 'AbortError');
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.equal(resolveOcrServiceConfig({}).pageBatch, 4);
});

test('ocr-service: bản biên dịch CommonJS (không esModuleInterop) vẫn gọi được dịch vụ', async () => {
  // tsx tự xử lý import mặc định nên test thường không bắt được lỗi `import http from 'node:http'` trong bản build.
  const ts = await import('typescript');
  const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { createRequire } = await import('node:module');
  const { createServer } = await import('node:http');
  const config = ts.readConfigFile(join(__dirname, '..', 'tsconfig.json'), ts.sys.readFile).config;
  const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, join(__dirname, '..'));
  const source = readFileSync(join(__dirname, '..', 'src', 'ocr-service.ts'), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { ...options, module: ts.ModuleKind.CommonJS } }).outputText;
  const dir = mkdtempSync(join(__dirname, '..', '.tmp-ocr-'));
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(req.url === '/health' ? '{"status":"ok"}' : '{"pageCount":1,"kind":"pdf","pages":[]}');
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    writeFileSync(join(dir, 'ocr-service.js'), output);
    const compiled = createRequire(join(dir, 'index.js'))('./ocr-service.js') as typeof import('../src/ocr-service');
    const { port } = server.address() as { port: number };
    const client = new compiled.OcrServiceClient({ baseUrl: `http://127.0.0.1:${port}`, pageBatch: 4, timeoutMs: 60_000 });
    assert.equal(await client.isReady(), true);
    assert.equal((await client.inspect(Buffer.from('%PDF-1.7'), 'a.pdf')).pageCount, 1);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Nhận diện TIFF, .doc, .xls bằng chữ ký nội dung', () => {
  assert.equal(detectDocumentKind(Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]))?.mimeType, 'image/tiff');
  const ole = (name: string) => {
    const buffer = Buffer.alloc(1024);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buffer);
    Buffer.from(name, 'utf16le').copy(buffer, 600);
    return buffer;
  };
  assert.equal(detectDocumentKind(ole('WordDocument'))?.kind, 'doc');
  assert.equal(detectDocumentKind(ole('Workbook'))?.kind, 'xls');
  assert.equal(detectDocumentKind(ole('PowerPoint Document')), null);
});

// ---------------------------------------------------------------------------
// B9: nguồn tới phần tử, biểu mẫu

test('B9: bản ghi trỏ về đúng phần tử, mang cờ và hai bản đọc OCR', () => {
  const flagged = el('p2-e1', 'paragraph', 'Số hộ nghèo giảm còn 12 hộ.', {
    page: 2,
    source: 'merged',
    confidence: 0.55,
    flags: ['can_ra_soat'],
    readings: [{ text: 'Số hộ nghèo giảm còn 12 hộ.', vietocr: 'Số hộ nghèo giảm còn 12 hộ.', second: 'So ho ngheo giam con 12 ho.' }],
  });
  const other = el('p2-e0', 'paragraph', 'Tình hình chung của phường.', { page: 2, source: 'vietocr', confidence: 0.95 });
  const byId = new Map([[other.id, other], [flagged.id, flagged]]);
  const source = resolveSourceElements(
    { pageFrom: 2, pageTo: 2, elementIds: ['p2-e0', 'p2-e1'] },
    { sourceQuote: 'Số hộ nghèo giảm còn 12 hộ', targetValue: 12 },
    byId,
    new Map([[2, [other, flagged]]]),
  );
  assert.deepEqual(source.ids, ['p2-e1']);
  assert.equal(source.page, 2);
  assert.deepEqual(source.ocr, { flags: ['can_ra_soat'], minConfidence: 0.55 });
  assert.equal(source.readings[0].second, 'So ho ngheo giam con 12 ho.');
});

test('B8 không cần Qwen: ô biểu mẫu có chỉ tiêu tạo bản ghi bằng luật', () => {
  const field = el('p1-e3', 'form_field', 'Số hộ nghèo: 1.250', {
    field: { template: 'bieu-01', name: 'ho_ngheo', label: 'Số hộ nghèo', value: '1.250', indicator: { name: 'Số hộ nghèo trên địa bàn', unit: 'hộ' } },
  });
  const [record] = formIndicators({ pageFrom: 1, pageTo: 1, elementIds: ['p1-e3'] }, new Map([[field.id, field]]), 2026);
  assert.equal(record.payload.targetValue, 1250);
  assert.equal(record.payload.unit, 'hộ');
  assert.equal(record.payload.targetYear, 2026);
  assert.equal(record.template, 'bieu-01');
});

// ---------------------------------------------------------------------------
// Worker: đọc theo lô trang qua ocr-service; Qwen lỗi thì ghi rõ luật dự phòng

function workerWith(prisma: any, ollama: any) {
  const config = new ConfigService({ EXTRACTION_MAX_LLM_CHUNKS: '10' });
  const worker = new ExtractionWorker(prisma, ollama, config);
  return worker as any;
}

test('Worker B2–B7: ocr-service đọc theo lô trang, gia hạn lease sau mỗi lô, lưu phần tử và đoạn theo mục', async () => {
  const touches: { pagesDone?: number; pagesTotal?: number }[] = [];
  const saved: { pages?: any[]; chunks?: any[]; document?: any; completed?: any } = {};
  const tx = {
    documentPage: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { saved.pages = data; } },
    documentChunk: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { saved.chunks = data; } },
    sourceDocument: { updateMany: async ({ data }: any) => { saved.document = data; } },
    extractionJob: { create: async ({ data }: any) => { assert.equal(data.kind, ExtractionJobKind.INDICATOR_EXTRACT); } },
  };
  const prisma = {
    sourceDocument: {
      findUnique: async () => ({ id: 'doc-1', mimeType: 'application/pdf', originalName: 'qd.pdf', data: Buffer.from('%PDF-1.7'), status: 'UPLOADED', autoExtract: true }),
      updateMany: async () => ({ count: 1 }),
    },
    extractionJob: {
      updateMany: async ({ data }: any) => {
        if (data.status === 'COMPLETED') saved.completed = data;
        else if ('pagesDone' in data) touches.push(data);
        return { count: 1 };
      },
    },
    $transaction: async (fn: any) => fn(tx),
  };
  const worker = workerWith(prisma, {});
  const parsedPages: number[][] = [];
  const page = (n: number): StructuredPage => ({
    page: n, width: 595, height: 842, kind: n === 2 ? 'scan' : 'text', ocrUsed: n === 2, ocrConfidence: n === 2 ? 0.9 : null,
    text: `Trang ${n}`, spans: n === 2 ? [[0.1, 0.1, 0.5, 0.12, 'Trang 2']] : [[0.1, 0.1, 0.5, 0.12, `Trang ${n}`]],
    elements: n === 1
      ? [el('p1-e0', 'heading', 'Điều 1. Chỉ tiêu'), el('p1-e1', 'list_item', '1. Tỷ lệ hồ sơ trực tuyến đạt 95%.')]
      : [el(`p${n}-e0`, 'paragraph', `Nội dung trang ${n} có 3 mục.`, { page: n, source: n === 2 ? 'merged' : 'pdf_text', flags: n === 2 ? ['can_ra_soat'] : [] })],
  });
  worker.ocrClient = {
    enabled: true,
    config: { pageBatch: 2 },
    isReady: async () => true,
    inspect: async () => ({ kind: 'pdf', pageCount: 3, pages: [] }),
    parse: async (_buffer: Buffer, _name: string, range?: { from: number; to: number }) => {
      const pages = Array.from({ length: range!.to - range!.from + 1 }, (_, index) => range!.from + index);
      parsedPages.push(pages);
      return { parser: { name: 'ioc-ocr', version: '2.0.0', docling: '2.139.0' }, kind: 'pdf', pageCount: 3, pages: pages.map(page), warnings: [], elapsedMs: 5 };
    },
  };
  await worker.processParseJob({ id: 'job-1', documentId: 'doc-1', kind: ExtractionJobKind.DOCUMENT_PARSE, attempts: 1, createdById: 'u1' });
  assert.deepEqual(parsedPages, [[1, 2], [3]]);
  assert.deepEqual(touches.map(touch => touch.pagesDone), [0, 2, 3]);
  assert.equal(saved.pages?.length, 3);
  assert.equal(saved.pages?.[1].kind, 'scan');
  assert.equal(saved.pages?.[0].elements.length, 2);
  assert.ok(saved.chunks?.some(chunk => chunk.headingPath?.[0] === 'Điều 1. Chỉ tiêu'));
  assert.equal(saved.document.parserVersion, 'ioc-ocr 2.0.0 · docling 2.139.0');
  assert.equal(saved.completed.pagesTotal, 3);
  assert.equal(saved.completed.stats.ocrFlaggedElements, 1);
});

test('Worker: Qwen hỏng quá nửa số đoạn thì lượt được đánh dấu chưa đáng tin (mở rộng D-028)', async () => {
  const workerRef: { id?: string } = {};
  let completed: any;
  const economy = '[Mục: Điều 2 > 1. Chỉ tiêu kinh tế]\n(1) Phấn đấu thu ngân sách nhà nước đạt 1.200 tỷ đồng.';
  const society = '[Mục: Điều 2 > 2. Chỉ tiêu xã hội]\n(2) Tỷ lệ người dân tham gia bảo hiểm y tế đạt 95%.';
  const tx = {
    extractionJob: { updateMany: async ({ data }: any) => { completed = data; return { count: 1 }; }, findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async () => undefined },
  };
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
    },
    sourceDocument: { findUnique: async () => ({ id: 'doc-1', title: 'KH 15', docNumber: '15/KH-UBND', year: 2026, status: 'PROCESSED' }) },
    documentChunk: {
      findMany: async () => [
        { id: 'c0', chunkIndex: 0, pageFrom: 1, pageTo: 1, text: economy, kind: 'section', hasDigits: true, headingPath: ['Điều 2', '1. Chỉ tiêu kinh tế'], elementIds: ['p1-e0'], leadSentence: null },
        { id: 'c1', chunkIndex: 1, pageFrom: 1, pageTo: 1, text: society, kind: 'section', hasDigits: true, headingPath: ['Điều 2', '2. Chỉ tiêu xã hội'], elementIds: ['p1-e1'], leadSentence: null },
      ],
    },
    documentPage: {
      findMany: async () => [{
        pageNumber: 1,
        elements: [
          el('p1-e0', 'list_item', '(1) Phấn đấu thu ngân sách nhà nước đạt 1.200 tỷ đồng.'),
          el('p1-e1', 'list_item', '(2) Tỷ lệ người dân tham gia bảo hiểm y tế đạt 95%.'),
        ],
      }],
    },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [] },
    ...fakeEmbeddingPrisma([]),
    $transaction: async (fn: any) => fn(tx),
  };
  const ollama = {
    ...fakeOllama(),
    extractModel: 'qwen3:4b-instruct-2507-q4_K_M',
    numCtx: 8192,
    isAvailable: async () => true,
    chatStructured: async () => { throw new Error('Ollama trả lỗi 500: llama runner process has terminated'); },
  };
  const worker = workerWith(prisma, ollama);
  workerRef.id = worker.workerId;
  await worker.processExtractJob(
    { id: 'job-3', documentId: 'doc-1', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
    new AbortController().signal,
  );
  assert.equal(completed.status, 'COMPLETED');
  assert.equal(completed.stats.degraded, true);
  assert.match(completed.note, /^Kết quả chưa đáng tin: Qwen lỗi ở 2\/2 đoạn/);
  assert.doesNotMatch(completed.note, /Qwen lỗi ở 2\/2 đoạn: các đoạn này/, 'không lặp lại ghi chú lỗi thường');
});

test('Worker B8: Qwen hết giờ thì dùng luật, ghi rõ trên job và bản ghi, không ghi tên model', async () => {
  const workerRef: { id?: string } = {};
  let completed: any;
  let created: any[] = [];
  const chunkText = '[Mục: Điều 2 > 1. Chỉ tiêu kinh tế]\n(1) Phấn đấu thu ngân sách nhà nước đạt 1.200 tỷ đồng.';
  const tx = {
    extractionJob: { updateMany: async ({ data }: any) => { completed = data; return { count: 1 }; }, findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
  };
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
    },
    sourceDocument: { findUnique: async () => ({ id: 'doc-1', title: 'KH 15', docNumber: '15/KH-UBND', year: 2026, status: 'PROCESSED' }) },
    documentChunk: {
      findMany: async () => [
        { id: 'c0', chunkIndex: 0, pageFrom: 1, pageTo: 1, text: 'Căn cứ Luật Tổ chức chính quyền địa phương', kind: 'section', hasDigits: false, headingPath: null, elementIds: ['p1-e0'], leadSentence: null },
        { id: 'c1', chunkIndex: 1, pageFrom: 1, pageTo: 1, text: chunkText, kind: 'section', hasDigits: true, headingPath: ['Điều 2', '1. Chỉ tiêu kinh tế'], elementIds: ['p1-e2'], leadSentence: null },
      ],
    },
    documentPage: {
      findMany: async () => [{
        pageNumber: 1,
        elements: [
          el('p1-e0', 'paragraph', 'Căn cứ Luật Tổ chức chính quyền địa phương'),
          el('p1-e2', 'list_item', '(1) Phấn đấu thu ngân sách nhà nước đạt 1.200 tỷ đồng.'),
        ],
      }],
    },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [] },
    ...fakeEmbeddingPrisma([]),
    $transaction: async (fn: any) => fn(tx),
  };
  const ollama = {
    ...fakeOllama(),
    extractModel: 'qwen3:4b-instruct-2507-q4_K_M',
    numCtx: 8192,
    isAvailable: async () => true,
    chatStructured: async () => {
      const error = new Error('The operation was aborted due to timeout');
      error.name = 'TimeoutError';
      throw error;
    },
  };
  const worker = workerWith(prisma, ollama);
  workerRef.id = worker.workerId;
  await worker.processExtractJob(
    { id: 'job-2', documentId: 'doc-1', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
    new AbortController().signal,
  );
  assert.equal(completed.model, null, 'không ghi tên model khi Qwen không đọc được đoạn nào');
  assert.equal(completed.promptVersion, 'rule-v1');
  assert.match(completed.note, /Qwen lỗi ở 1\/1 đoạn \(1 đoạn hết giờ\)/);
  assert.equal(completed.stats.skippedNoDigits, 1);
  assert.equal(completed.stats.ruleFallbackChunks, 1);
  assert.ok(created.length >= 1);
  const record = created[0];
  assert.equal(record.extractionMethod, ExtractionMethod.RULE_BASED);
  assert.match(record.warnings[0], /Qwen hết giờ ở đoạn này/);
  assert.deepEqual(record.headingPath, ['Điều 2', '1. Chỉ tiêu kinh tế']);
  assert.deepEqual(record.sourceElementIds, ['p1-e2']);
  assert.equal(record.matchClass, 'MOI');
  // Bản ghi của luật dự phòng cũng có số thứ tự, nhóm, lĩnh vực và thứ tự đọc lấy từ văn bản.
  assert.equal(record.ordinal, '1');
  assert.equal(record.groupName, '1. Chỉ tiêu kinh tế');
  assert.equal(record.category, 'Kinh tế');
  assert.ok(record.documentOrder >= 10_000 && record.documentOrder < 20_000);
});

test('Worker: đề xuất theo thứ tự văn bản, số thứ tự và nhóm lấy từ văn bản, không theo độ tin cậy hay thứ tự model trả', async () => {
  const workerRef: { id?: string } = {};
  let created: any[] = [];
  const economy = '[Mục: QUYẾT ĐỊNH > Điều 3. Chỉ tiêu phát triển kinh tế - xã hội năm 2026 > 1. Chỉ tiêu về kinh tế]\n'
    + 'Bộ phận Kinh tế chủ trì. (1) Tổng thu ngân sách nhà nước đạt ít nhất 125,5 tỷ đồng. (2) Thành lập mới ít nhất 45 doanh nghiệp.';
  const health = '[Mục: QUYẾT ĐỊNH > Điều 3. Chỉ tiêu phát triển kinh tế - xã hội năm 2026 > 2. Chỉ tiêu về y tế và chăm sóc sức khỏe]\n'
    + '(9) Tỷ lệ người dân tham gia bảo hiểm y tế đạt ≥ 95,5%. Tỷ lệ cơ sở ăn uống được kiểm tra an toàn thực phẩm đạt 100%.';
  const llmItem = (name: string, value: number, unit: string, quote: string, confidence: number, category: string | null = null) => ({
    indicatorName: name, ordinalNumber: null, parentIndicator: null, description: null, category, targetValue: value, unit,
    valueDirection: 'HIGHER_IS_BETTER', reportingFrequency: 'YEARLY', deadline: null, targetYear: 2026,
    responsibleDepartment: null, coordinatingDepartments: null, legalBasis: null, sourceQuote: quote, confidence,
    fieldConfidence: { name: 0.9, targetValue: 0.9, unit: 0.9, frequency: 0.5, deadline: 0.5, responsibleDepartment: 0.5 },
  });
  const tx = {
    extractionJob: { updateMany: async () => ({ count: 1 }), findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
  };
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
    },
    sourceDocument: { findUnique: async () => ({ id: 'doc-2', title: 'QĐ 015', docNumber: '015/QĐ-UBND', year: 2026, status: 'PROCESSED' }) },
    documentChunk: {
      findMany: async () => [
        { id: 'c0', chunkIndex: 0, pageFrom: 1, pageTo: 1, text: economy, kind: 'section', hasDigits: true, headingPath: ['QUYẾT ĐỊNH', 'Điều 3. Chỉ tiêu phát triển kinh tế - xã hội năm 2026', '1. Chỉ tiêu về kinh tế'], elementIds: [], leadSentence: null },
        { id: 'c1', chunkIndex: 1, pageFrom: 2, pageTo: 2, text: health, kind: 'section', hasDigits: true, headingPath: ['QUYẾT ĐỊNH', 'Điều 3. Chỉ tiêu phát triển kinh tế - xã hội năm 2026', '2. Chỉ tiêu về y tế và chăm sóc sức khỏe'], elementIds: [], leadSentence: null },
      ],
    },
    documentPage: { findMany: async () => [] },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [] },
    ...fakeEmbeddingPrisma([]),
    $transaction: async (fn: any) => fn(tx),
  };
  const ollama = {
    ...fakeOllama(),
    extractModel: 'qwen3-chitieu',
    numCtx: 8192,
    isAvailable: async () => true,
    // Model trả ngược thứ tự văn bản, độ tin cậy tăng dần và gắn sai lĩnh vực cho chỉ tiêu an toàn thực phẩm.
    chatStructured: async (messages: { content: string }[]) => {
      const text = messages[messages.length - 1].content;
      const indicators = text.includes('bảo hiểm y tế')
        ? [
          llmItem('Tỷ lệ cơ sở ăn uống được kiểm tra an toàn thực phẩm', 100, '%', 'Tỷ lệ cơ sở ăn uống được kiểm tra an toàn thực phẩm đạt 100%', 0.95, 'an ninh - quốc phòng'),
          llmItem('Tỷ lệ người dân tham gia bảo hiểm y tế', 95.5, '%', 'Tỷ lệ người dân tham gia bảo hiểm y tế đạt ≥ 95,5%', 0.6),
        ]
        : [
          llmItem('Thành lập mới doanh nghiệp', 45, 'doanh nghiệp', 'Thành lập mới ít nhất 45 doanh nghiệp', 0.99),
          llmItem('Tổng thu ngân sách nhà nước', 125.5, 'tỷ đồng', 'Tổng thu ngân sách nhà nước đạt ít nhất 125,5 tỷ đồng', 0.7),
        ];
      return { content: JSON.stringify({ indicators }), model: 'qwen3-chitieu', durationMs: 1 };
    },
  };
  const worker = workerWith(prisma, ollama);
  workerRef.id = worker.workerId;
  await worker.processExtractJob(
    { id: 'job-3', documentId: 'doc-2', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
    new AbortController().signal,
  );
  const llm = created.filter(row => row.extractionMethod === ExtractionMethod.LLM);
  assert.deepEqual(llm.map(row => row.targetValue), [125.5, 45, 95.5, 100], 'đúng thứ tự xuất hiện trong văn bản');
  assert.deepEqual(llm.map(row => row.ordinal), ['1', '2', '9', '9'], 'số thứ tự lấy từ văn bản, hai chỉ tiêu cùng mục dùng chung số');
  assert.deepEqual(llm.map(row => row.groupName), ['1. Chỉ tiêu về kinh tế', '1. Chỉ tiêu về kinh tế', '2. Chỉ tiêu về y tế và chăm sóc sức khỏe', '2. Chỉ tiêu về y tế và chăm sóc sức khỏe']);
  assert.deepEqual(llm.map(row => row.category), ['Kinh tế', 'Kinh tế', 'Y tế', 'Y tế'], 'đề mục văn bản thắng gợi ý sai của model');
  const orders = created.map(row => row.documentOrder);
  assert.deepEqual([...orders].sort((a, b) => a - b), orders, 'bản ghi được ghi theo thứ tự đọc');
});

test('Ollama: kiểm tra sẵn sàng của job hỏi lại khi Ollama trả lời chậm, không rơi ngay về luật', async () => {
  const { OllamaService } = await import('../src/ollama');
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls < 3) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    return new Response('{"version":"0.40.14"}', { status: 200 });
  }) as typeof fetch;
  try {
    const ollama = new OllamaService(new ConfigService({ OLLAMA_HEALTH_TIMEOUT_MS: '20000' }));
    assert.equal(ollama.healthTimeoutMs, 20_000);
    assert.equal(await ollama.isAvailable(undefined, { attempts: 1 }), false);
    calls = 0;
    assert.equal(await ollama.isAvailable(undefined, { attempts: 3, retryDelayMs: 1 }), true);
    assert.equal(calls, 3);
    calls = -10;
    assert.equal(await ollama.isAvailable(undefined, { attempts: 2, retryDelayMs: 1 }), false);
    assert.equal(new OllamaService(new ConfigService({})).healthTimeoutMs, 10_000);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('kỳ báo cáo: mô hình bỏ trống thì đọc câu trích, chỉ tiêu năm kế hoạch mặc định Năm', () => {
  assert.equal(resolveFrequency('QUARTERLY' as any, 'đạt 10%', 2026), 'QUARTERLY');
  assert.equal(resolveFrequency(null, 'báo cáo hằng quý, đạt 10%', 2026), 'QUARTERLY');
  assert.equal(resolveFrequency(null, 'Tổng thu đạt ít nhất 125,5 tỷ đồng.', 2026), 'YEARLY');
  assert.equal(resolveFrequency(null, 'Sơ kết 6 tháng đạt 50%.', 2026), null);
  assert.equal(resolveFrequency(null, 'đạt 10%', null), null);
});

test('Ollama mất model (404 not found): báo lỗi riêng, job dừng thay vì dùng luật cho mọi đoạn', async () => {
  const { OllamaService, OllamaModelMissingError } = await import('../src/ollama');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"model \'qwen3-chitieu:v2-fix\' not found"}', { status: 404 })) as typeof fetch;
  try {
    const ollama = new OllamaService(new ConfigService({ OLLAMA_EXTRACT_MODEL: 'qwen3-chitieu:v2-fix' }));
    await assert.rejects(ollama.chatStructured([{ role: 'user', content: 'x' }], {}), (error: unknown) => {
      assert.ok(error instanceof OllamaModelMissingError);
      assert.match((error as Error).message, /qwen3-chitieu:v2-fix/);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const workerRef: { id?: string } = {};
  let written = false;
  const text = '[Mục: Điều 3 > 1. Chỉ tiêu về kinh tế]\n(1) Tổng thu ngân sách nhà nước đạt ít nhất 125,5 tỷ đồng.';
  const tx = {
    extractionJob: { updateMany: async () => ({ count: 1 }), findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async () => { written = true; } },
  };
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
    },
    sourceDocument: { findUnique: async () => ({ id: 'doc-9', title: 'QĐ', docNumber: null, year: 2026, status: 'PROCESSED' }) },
    documentChunk: { findMany: async () => [{ id: 'c0', chunkIndex: 0, pageFrom: 1, pageTo: 1, text, kind: 'section', hasDigits: true, headingPath: ['Điều 3', '1. Chỉ tiêu về kinh tế'], elementIds: [], leadSentence: null }] },
    documentPage: { findMany: async () => [] },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [] },
    ...fakeEmbeddingPrisma([]),
    $transaction: async (fn: any) => fn(tx),
  };
  const ollama = {
    ...fakeOllama(),
    extractModel: 'qwen3-chitieu:v2-fix',
    numCtx: 8192,
    isAvailable: async () => true,
    chatStructured: async () => { throw new OllamaModelMissingError('qwen3-chitieu:v2-fix'); },
  };
  const worker = workerWith(prisma, ollama);
  workerRef.id = worker.workerId;
  await assert.rejects(
    worker.processExtractJob({ id: 'job-9', documentId: 'doc-9', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' }, new AbortController().signal),
    /Chưa có model "qwen3-chitieu:v2-fix"/,
  );
  assert.equal(written, false, 'không ghi đè đề xuất cũ bằng kết quả của luật');

  // Máy hết RAM (Ollama 500 "out-of-memory during startup"): cũng là lỗi của cả lượt, không ra bản thiếu từ luật.
  const { OllamaOutOfMemoryError } = await import('../src/ollama');
  globalThis.fetch = (async () => new Response('{"error":"out-of-memory during startup: failed to allocate buffer of size 1765048320"}', { status: 500 })) as typeof fetch;
  try {
    const real = new OllamaService(new ConfigService({ OLLAMA_EXTRACT_MODEL: 'qwen3-chitieu:v2-fix' }));
    await assert.rejects(real.chatStructured([{ role: 'user', content: 'x' }], {}), (error: unknown) => error instanceof OllamaOutOfMemoryError);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const starved = workerWith(prisma, { ...ollama, chatStructured: async () => { throw new OllamaOutOfMemoryError('qwen3-chitieu:v2-fix'); } });
  workerRef.id = starved.workerId;
  await assert.rejects(
    starved.processExtractJob({ id: 'job-10', documentId: 'doc-9', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' }, new AbortController().signal),
    /không đủ RAM/,
  );
  assert.equal(written, false);
});

test('@Injectable() gắn ngay vào class service (chèn class khác vào giữa làm API sập khi khởi động)', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dir = join(__dirname, '../src');
  for (const file of readdirSync(dir).filter(name => name.endsWith('.ts'))) {
    const lines = readFileSync(join(dir, file), 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (line.trim() !== '@Injectable()') return;
      const next = lines.slice(index + 1).find(candidate => candidate.trim() && !candidate.trim().startsWith('//'));
      assert.match(next ?? '', /^export class \w+(Service|Worker|Controller|Guard|Gateway|Provider|Scheduler|Store|Client|Repository|Interceptor|Filter|Strategy|Registry|Runner|Processor|Monitor|Queue)?\b(?! extends \w*Exception)/, `${file}:${index + 1}`);
      assert.doesNotMatch(next ?? '', /extends \w*(Exception|Error)\b/, `${file}:${index + 1} gắn @Injectable() vào class lỗi`);
    });
  }
});

test('OLLAMA_NUM_GPU=0 gửi num_gpu cho Ollama (chạy chỉ CPU); bỏ trống thì không gửi', async () => {
  const { OllamaService } = await import('../src/ollama');
  const originalFetch = globalThis.fetch;
  const bodies: any[] = [];
  globalThis.fetch = (async (_url: string, init: any) => {
    bodies.push(JSON.parse(init.body));
    return new Response('{"message":{"content":"{}"},"done":true}\n', { status: 200 });
  }) as typeof fetch;
  try {
    await new OllamaService(new ConfigService({ OLLAMA_NUM_GPU: '0' })).chatStructured([{ role: 'user', content: 'x' }], {}).catch(() => undefined);
    await new OllamaService(new ConfigService({ OLLAMA_NUM_GPU: '' })).chatStructured([{ role: 'user', content: 'x' }], {}).catch(() => undefined);
    assert.equal(bodies[0].options.num_gpu, 0);
    assert.equal('num_gpu' in bodies[1].options, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('B7: đoạn ngắn nhưng dày chỉ tiêu (mục (1)–(13) liền nhau) được tách theo câu để Qwen trả lời kịp', async () => {
  const { splitByNumberDensity, countTargetNumbers, resolveChunkingOptions } = await import('../src/structured-chunking');
  const dense = '(1) Tốc độ tăng trưởng tổng sản phẩm trên địa bàn (GRDP) trên 10%; GRDP/người đạt 9.800 USD/người. '
    + '(2) Tổng vốn đầu tư xã hội chiếm bình quân khoảng 30% trong GRDP. (3) Tỷ trọng đóng góp của TFP vào GRDP đạt khoảng 60%. '
    + '(4) Tỷ trọng kinh tế số chiếm từ 30% GRDP. (5) Tổng chi cho R&D đạt 2 - 3% GRDP, bố trí ít nhất 4 - 5% tổng chi ngân sách cho khoa học. '
    + '(6) Tốc độ tăng năng suất lao động bình quân khoảng 7,5%/năm. '
    + '(7) Đạt 35 giường bệnh/10.000 dân, 18 bác sĩ/10.000 dân và 31 điều dưỡng/10.000 dân. '
    + '(8) Người dân được khám sức khỏe định kỳ ít nhất 01 lần. (9) Tỉ lệ người dân tham gia bảo hiểm y tế ≥ 95%. '
    + '(10) Tỉ lệ trường đạt chuẩn quốc gia: Mầm non 38%; Tiểu học 35,3%; Trung học cơ sở 42%; Trung học phổ thông 37,7%.';
  assert.equal(countTargetNumbers(dense), 22, "số thứ tự (n) và năm không tính");
  const parts = splitByNumberDensity(dense, 12);
  assert.ok(parts.length >= 2, `tách thành ${parts.length} đoạn`);
  assert.ok(parts.every(part => countTargetNumbers(part) <= 12));
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), dense.replace(/\s+/g, ' '), 'không mất chữ, giữ thứ tự');
  assert.deepEqual(splitByNumberDensity('Tổng thu đạt ít nhất 125,5 tỷ đồng so với năm 2025.', 12).length, 1);
  assert.equal(resolveChunkingOptions({}).maxNumbersPerChunk, 12);
  assert.equal(resolveChunkingOptions({ CHUNK_MAX_NUMBERS: '8' }).maxNumbersPerChunk, 8);
});


test('B7: đoạn văn bị bộ đọc gán nhầm là tiêu đề vẫn được gửi trích xuất (mục (22)–(26) QĐ 333)', () => {
  const misread = '(22) Chỉ số PAPI xếp hạng 5. e) Chỉ tiêu bảo đảm quốc phòng, an ninh (23) Hoàn thành 100% chỉ tiêu tuyển quân. (24) Kéo giảm 5% số vụ phạm tội về trật tự xã hội.';
  assert.equal(looksLikeBody(misread), true);
  assert.equal(looksLikeBody('Điều 3. Mục tiêu, chỉ tiêu chủ yếu đến năm 2030'), false);
  assert.equal(looksLikeBody('2. Phân công thực hiện'), false);
  const chunks = chunkStructuredPages([{
    page: 3,
    elements: [
      el('p3-e9', 'heading', 'Điều 3. Mục tiêu, chỉ tiêu'),
      el('p3-e10', 'heading', misread),
      el('p3-e11', 'heading', '2. Phân công thực hiện'),
      el('p3-e12', 'paragraph', 'Các sở, ngành tổ chức thực hiện.'),
    ],
  }], options);
  const all = chunks.map(chunk => chunk.text).join('\n');
  assert.match(all, /tuyển quân/);
  assert.match(all, /phạm tội/);
  assert.ok(chunks.some(chunk => chunk.elementIds.includes('p3-e10')));
  const security = chunks.find(chunk => /tuyển quân/.test(chunk.text))!;
  assert.match(security.headingPath.join(' > '), /e\) Chỉ tiêu bảo đảm quốc phòng, an ninh/);
});

test('B7: đề mục a)/b) viết liền trong đoạn văn tách thành nhóm riêng', () => {
  const text = '1. Chỉ tiêu chủ yếu: a) Chỉ tiêu về kinh tế (1) Tốc độ tăng trưởng GRDP đạt trên 10%. (2) GRDP bình quân đầu người đạt 9.800 USD. b) Chỉ tiêu văn hóa - xã hội (7) Tỷ lệ lao động qua đào tạo đạt 90%.';
  assert.deepEqual(splitInlineStructure(text), [
    '1. Chỉ tiêu chủ yếu:',
    'a) Chỉ tiêu về kinh tế',
    '(1) Tốc độ tăng trưởng GRDP đạt trên 10%.',
    '(2) GRDP bình quân đầu người đạt 9.800 USD.',
    'b) Chỉ tiêu văn hóa - xã hội',
    '(7) Tỷ lệ lao động qua đào tạo đạt 90%.',
  ]);
  // "điểm a) khoản 1" không phải đề mục.
  assert.deepEqual(splitInlineStructure('Theo điểm a) khoản 1 Điều 5 thì đạt 100%.'), ['Theo điểm a) khoản 1 Điều 5 thì đạt 100%.']);
  const chunks = chunkStructuredPages([{ page: 1, elements: [el('p1-e0', 'heading', 'Điều 3. Mục tiêu'), el('p1-e1', 'paragraph', text)] }], options);
  const growth = chunks.find(chunk => /GRDP đạt trên 10/.test(chunk.text))!;
  const labour = chunks.find(chunk => /lao động qua đào tạo/.test(chunk.text))!;
  assert.match(growth.headingPath.join(' > '), /a\) Chỉ tiêu về kinh tế$/);
  assert.match(labour.headingPath.join(' > '), /b\) Chỉ tiêu văn hóa - xã hội$/);
  assert.equal(growth.elementIds.filter(id => id === 'p1-e1').length, 1);
});

test('B7: mục bị tách theo mật độ số mang lại số thứ tự và tên ở phần sau', () => {
  const text = '(10) Tỷ lệ huy động trẻ trong độ tuổi đi học: mầm non 50%; tiểu học 100%; trung học cơ sở 99%; trung học phổ thông 37,7%.';
  const parts = splitByNumberDensity(text, 2);
  assert.ok(parts.length >= 2);
  for (const part of parts.slice(1)) assert.match(part, /^\(10\) Tỷ lệ huy động trẻ trong độ tuổi đi học …/);
  assert.match(parts[parts.length - 1], /37,7%/);
});


test('B7: chữ in mờ "MẪU - DỰ THẢO" không cắt mục (13) thành nhóm riêng', () => {
  assert.equal(stripWatermark('(13) Tỉ lệ học sinh MẪU - DỰ THẢO sinh viên'), '(13) Tỉ lệ học sinh sinh viên');
  assert.equal(stripWatermark('Ý kiến góp ý dự thảo nghị quyết'), 'Ý kiến góp ý dự thảo nghị quyết');
  assert.deepEqual(classifyLine('(13) Tỉ lệ học sinh, sinh viên', 'heading'), { rank: 8, heading: false });
  assert.deepEqual(classifyLine('(1) Chỉ tiêu về kinh tế', 'paragraph'), { rank: 8, heading: true });
  const chunks = chunkStructuredPages([{
    page: 2,
    elements: [
      el('p2-e0', 'paragraph', 'b) Chỉ tiêu văn hóa - xã hội'),
      el('p2-e1', 'paragraph', '(12) Tỷ lệ lao động qua đào tạo đạt 90%.'),
      el('p2-e2', 'heading', '(13) Tỉ lệ học sinh, sinh viên MẪU - DỰ THẢO'),
      el('p2-e3', 'paragraph', 'được học tiếng Anh đạt 80%.'),
    ],
  }], options);
  const item = chunks.find(chunk => /80%/.test(chunk.text))!;
  assert.match(item.headingPath.join(' > '), /b\) Chỉ tiêu văn hóa - xã hội$/);
  assert.doesNotMatch(item.text, /DỰ THẢO/);
});

test('bỏ bản ghi lẻ lấy cận trên của khoảng "2 - 3%"', () => {
  const range = { chunk: { id: 'c1' }, payload: { name: 'Tổng chi xã hội cho nghiên cứu phát triển', targetValue: 2, sourceQuote: 'Tổng chi xã hội cho nghiên cứu phát triển đạt 2 - 3% GRDP' } };
  const bound = { chunk: { id: 'c1' }, payload: { name: 'Tổng chi xã hội cho nghiên cứu phát triển', targetValue: 3, sourceQuote: 'đạt 2 - 3% GRDP' } };
  assert.equal(isRangeBoundDuplicate(range, bound), true);
  assert.equal(isRangeBoundDuplicate(bound, range), false);
  assert.equal(isRangeBoundDuplicate(range, { ...bound, chunk: { id: 'c2' } }), false);
});

test('Worker B8 (D-016): đoạn Qwen đọc được thì không thêm ứng viên luật, trừ khi bật EXTRACTION_RULE_FILL_IN', async () => {
  const chunkText = '[Mục: Điều 2 > 1. Chỉ tiêu kinh tế]\n(1) Phấn đấu thu ngân sách nhà nước đạt 1.200 tỷ đồng. (2) Tỷ lệ hộ nghèo giảm còn dưới 1,5%.';
  const llmItem = {
    indicatorName: 'Tỷ lệ hộ nghèo', ordinalNumber: '2', parentIndicator: null, description: null, category: 'kinh tế',
    targetValue: 1.5, unit: '%', valueDirection: 'LOWER_IS_BETTER', reportingFrequency: null, deadline: null, targetYear: 2026,
    responsibleDepartment: null, coordinatingDepartments: null, legalBasis: null,
    sourceQuote: '(2) Tỷ lệ hộ nghèo giảm còn dưới 1,5%.', confidence: 0.9,
    fieldConfidence: { name: 0.9, targetValue: 0.9, unit: 0.9, frequency: 0.5, deadline: 0.5, responsibleDepartment: 0.5 },
  };
  async function run(env: Record<string, string>) {
    const workerRef: { id?: string } = {};
    let created: any[] = [];
    const tx = {
      extractionJob: { updateMany: async () => ({ count: 1 }), findUnique: async () => null },
      indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
    };
    const prisma = {
      extractionJob: {
        findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
        updateMany: async () => ({ count: 1 }),
      },
      sourceDocument: { findUnique: async () => ({ id: 'doc-1', title: 'KH 15', docNumber: '15/KH-UBND', year: 2026, status: 'PROCESSED' }) },
      documentChunk: {
        findMany: async () => [
          { id: 'c1', chunkIndex: 0, pageFrom: 1, pageTo: 1, text: chunkText, kind: 'section', hasDigits: true, headingPath: ['Điều 2'], elementIds: ['p1-e2'], leadSentence: null },
        ],
      },
      documentPage: { findMany: async () => [{ pageNumber: 1, elements: [el('p1-e2', 'paragraph', chunkText.split('\n')[1])] }] },
      localityProfile: { findUnique: async () => null },
      department: { findMany: async () => [] },
      ...fakeEmbeddingPrisma([]),
      $transaction: async (fn: any) => fn(tx),
    };
    const ollama = {
      ...fakeOllama(),
      extractModel: 'qwen3-chitieu:v2',
      numCtx: 8192,
      isAvailable: async () => true,
      chatStructured: async () => ({ content: JSON.stringify({ indicators: [llmItem] }), model: 'qwen3-chitieu:v2', durationMs: 5 }),
    };
    const worker = new ExtractionWorker(prisma as any, ollama as any, new ConfigService({ EXTRACTION_MAX_LLM_CHUNKS: '10', ...env })) as any;
    workerRef.id = worker.workerId;
    await worker.processExtractJob(
      { id: 'job-3', documentId: 'doc-1', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
      new AbortController().signal,
    );
    return created;
  }
  const strict = await run({});
  assert.deepEqual(strict.map((c: any) => c.extractionMethod), [ExtractionMethod.LLM]);
  const fillIn = await run({ EXTRACTION_RULE_FILL_IN: 'true' });
  assert.ok(fillIn.some((c: any) => c.extractionMethod === ExtractionMethod.RULE_BASED && c.targetValue === 1200), 'bật lại D-007 thì luật bổ khuyết 1.200 tỷ');
});

test('Worker B8 (đủ mục): mục đánh số Qwen bỏ sót được hỏi lại riêng; vẫn thiếu thì ghi vào ghi chú của lượt', async () => {
  const chunkText = '[Mục: Điều 3 > d) Chỉ tiêu]\n(21) Tỷ lệ hài lòng của người dân đạt 95%. (22) Tỷ lệ hồ sơ trực tuyến đạt 80%. (23) Tỷ lệ số hóa hồ sơ đạt 70%.';
  const item = (ordinal: string, name: string, value: number) => ({
    indicatorName: name, ordinalNumber: ordinal, parentIndicator: null, description: null, category: null,
    targetValue: value, unit: '%', valueDirection: 'HIGHER_IS_BETTER', reportingFrequency: null, deadline: null, targetYear: 2026,
    responsibleDepartment: null, coordinatingDepartments: null, legalBasis: null,
    sourceQuote: `(${ordinal}) ${name} đạt ${value}%.`, confidence: 0.9,
    fieldConfidence: { name: 0.9, targetValue: 0.9, unit: 0.9, frequency: 0.5, deadline: 0.5, responsibleDepartment: 0.5 },
  });
  const workerRef: { id?: string } = {};
  let created: any[] = [];
  let completed: any = null;
  const prompts: string[] = [];
  const tx = {
    extractionJob: { updateMany: async ({ data }: any) => { if (data?.status === 'COMPLETED') completed = data; return { count: 1 }; }, findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
  };
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
    },
    sourceDocument: { findUnique: async () => ({ id: 'doc-1', title: 'NQ 01', docNumber: '01/NQ-HĐND', year: 2026, status: 'PROCESSED' }) },
    documentChunk: {
      findMany: async () => [
        { id: 'c1', chunkIndex: 0, pageFrom: 3, pageTo: 3, text: chunkText, kind: 'section', hasDigits: true, headingPath: ['Điều 3', 'd) Chỉ tiêu'], elementIds: ['p3-e2'], leadSentence: null },
      ],
    },
    documentPage: { findMany: async () => [{ pageNumber: 3, elements: [el('p3-e2', 'paragraph', chunkText.split('\n')[1])] }] },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [] },
    ...fakeEmbeddingPrisma([]),
    $transaction: async (fn: any) => fn(tx),
  };
  const ollama = {
    ...fakeOllama(),
    extractModel: 'qwen3-chitieu:v2',
    numCtx: 8192,
    isAvailable: async () => true,
    chatStructured: async (messages: any[]) => {
      const user = messages[messages.length - 1].content as string;
      prompts.push(user);
      // Lượt đầu chỉ trả mục (21); lượt hỏi lại (không còn mục 21 trong đoạn) trả mục (22), vẫn bỏ (23).
      const indicators = user.includes('(21)') ? [item('21', 'Tỷ lệ hài lòng của người dân', 95)] : [item('22', 'Tỷ lệ hồ sơ trực tuyến', 80)];
      return { content: JSON.stringify({ indicators }), model: 'qwen3-chitieu:v2', durationMs: 5 };
    },
  };
  const worker = new ExtractionWorker(prisma as any, ollama as any, new ConfigService({ EXTRACTION_MAX_LLM_CHUNKS: '10' })) as any;
  workerRef.id = worker.workerId;
  await worker.processExtractJob(
    { id: 'job-4', documentId: 'doc-1', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
    new AbortController().signal,
  );
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /\[Mục: Điều 3 > d\) Chỉ tiêu\]\n\(22\) Tỷ lệ hồ sơ trực tuyến đạt 80%\.\n\(23\)/);
  assert.doesNotMatch(prompts[1], /hài lòng/);
  assert.deepEqual(created.map((c: any) => c.targetValue), [95, 80]);
  assert.deepEqual(created.map((c: any) => c.ordinal), ['21', '22']);
  assert.equal(completed.stats.recheckCalls, 1);
  assert.equal(completed.stats.recheckRecovered, 1);
  assert.match(completed.note, /Còn 1 mục đánh số có số liệu nhưng chưa có đề xuất.*trang 3 mục \(23\): Tỷ lệ số hóa hồ sơ đạt 70%/);
});

test('Worker B8 (bộ nhớ theo đoạn): đọc lại văn bản không đổi thì không gọi lại Qwen; đổi digest model thì gọi lại', async () => {
  const chunkText = '[Mục: Điều 2]\n(1) Tỷ lệ hộ nghèo giảm còn dưới 1,5%.';
  const llmItem = {
    indicatorName: 'Tỷ lệ hộ nghèo', ordinalNumber: '1', parentIndicator: null, description: null, category: null,
    targetValue: 1.5, unit: '%', valueDirection: 'LOWER_IS_BETTER', reportingFrequency: null, deadline: null, targetYear: 2026,
    responsibleDepartment: null, coordinatingDepartments: null, legalBasis: null,
    sourceQuote: '(1) Tỷ lệ hộ nghèo giảm còn dưới 1,5%.', confidence: 0.9,
    fieldConfidence: { name: 0.9, targetValue: 0.9, unit: 0.9, frequency: 0.5, deadline: 0.5, responsibleDepartment: 0.5 },
  };
  const rows = new Map<string, any>();
  let calls = 0;
  let digest = 'sha256:aaa';
  async function run() {
    const workerRef: { id?: string } = {};
    let created: any[] = [];
    let completed: any = null;
    const tx = {
      extractionJob: { updateMany: async ({ data }: any) => { if (data?.status === 'COMPLETED') completed = data; return { count: 1 }; }, findUnique: async () => null },
      indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
    };
    const prisma = {
      extractionJob: {
        findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
        updateMany: async () => ({ count: 1 }),
      },
      sourceDocument: { findUnique: async () => ({ id: 'doc-1', title: 'KH 15', docNumber: '15/KH-UBND', year: 2026, status: 'PROCESSED' }) },
      documentChunk: {
        findMany: async () => [
          { id: 'c1', chunkIndex: 0, pageFrom: 1, pageTo: 1, text: chunkText, kind: 'section', hasDigits: true, headingPath: ['Điều 2'], elementIds: ['p1-e2'], leadSentence: null },
        ],
      },
      documentPage: { findMany: async () => [{ pageNumber: 1, elements: [el('p1-e2', 'paragraph', chunkText.split('\n')[1])] }] },
      localityProfile: { findUnique: async () => null },
      department: { findMany: async () => [] },
      llmExtractionCache: {
        deleteMany: async () => ({ count: 0 }),
        findUnique: async ({ where }: any) => rows.get(where.key) ?? null,
        upsert: async ({ where, create }: any) => { rows.set(where.key, { ...create, createdAt: new Date() }); },
      },
      ...fakeEmbeddingPrisma([]),
      $transaction: async (fn: any) => fn(tx),
    };
    const ollama = {
      ...fakeOllama(),
      extractModel: 'qwen3-chitieu:v2',
      numCtx: 8192,
      isAvailable: async () => true,
      modelDigest: async () => digest,
      chatStructured: async () => { calls += 1; return { content: JSON.stringify({ indicators: [llmItem] }), model: 'qwen3-chitieu:v2', durationMs: 5 }; },
    };
    const worker = new ExtractionWorker(prisma as any, ollama as any, new ConfigService({ EXTRACTION_MAX_LLM_CHUNKS: '10' })) as any;
    workerRef.id = worker.workerId;
    await worker.processExtractJob(
      { id: 'job-5', documentId: 'doc-1', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
      new AbortController().signal,
    );
    return { created, completed };
  }
  const first = await run();
  assert.equal(calls, 1);
  assert.equal(first.completed.stats.llmCached, 0);
  assert.equal(rows.size, 1);
  assert.equal([...rows.values()][0].documentId, 'doc-1');
  const second = await run();
  assert.equal(calls, 1, 'lượt đọc lại dùng kết quả đã lưu');
  assert.equal(second.completed.stats.llmCached, 1);
  assert.match(second.completed.note, /1\/1 đoạn dùng lại kết quả Qwen đã lưu/);
  assert.deepEqual(second.created.map((c: any) => [c.name, c.targetValue]), first.created.map((c: any) => [c.name, c.targetValue]));
  digest = 'sha256:bbb';
  await run();
  assert.equal(calls, 2, 'model tạo lại từ trọng số khác thì không dùng kết quả cũ');
});

// ---------------------------------------------------------------------------
// D-022: bảng có cấu trúc được đọc bằng code, không gửi Qwen

function tableElement(id: string, page: number, rows: (string | null)[][], extra: Partial<StructuredElement> = {}): StructuredElement {
  const numCols = Math.max(...rows.map(row => row.length));
  const cells = rows.flatMap((row, rowIndex) => row.map((text, colIndex) => (text
    ? { row: rowIndex, col: colIndex, rowSpan: 1, colSpan: 1, text, header: rowIndex === 0, bbox: null, confidence: null, source: 'pdf_text', flags: [] }
    : null))).filter((cell): cell is NonNullable<typeof cell> => cell !== null);
  return el(id, 'table', '', { page, table: { numRows: rows.length, numCols, cells }, ...extra });
}

async function runTableDocument(elements: StructuredElement[], env: Record<string, string> = {}, llmIndicators: any[] | null = null, doc: Record<string, unknown> = {}, ollamaExtra: Record<string, unknown> = {}) {
  const pages = [...new Set(elements.map(element => element.page))].map(page => ({ page, elements: elements.filter(element => element.page === page) }));
  const chunks = chunkStructuredPages(pages, { ...options, tableRowsPerChunk: 4 });
  const workerRef: { id?: string } = {};
  let created: any[] = [];
  let completed: any = null;
  let llmCalls = 0;
  const tx = {
    extractionJob: { updateMany: async ({ data }: any) => { if (data?.status === 'COMPLETED') completed = data; return { count: 1 }; }, findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
  };
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
    },
    sourceDocument: { findUnique: async () => ({ id: 'doc-1', title: 'QĐ giao chỉ tiêu', docNumber: '333/QĐ-UBND', year: 2026, status: 'PROCESSED', ...doc }) },
    documentChunk: { findMany: async () => chunks.map(chunk => ({ ...chunk, id: `c${chunk.chunkIndex}` })) },
    documentPage: { findMany: async () => pages.map(page => ({ pageNumber: page.page, elements: page.elements })) },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [{ id: 'dep-kt', name: 'Phòng Kinh tế', code: 'KT' }] },
    ...fakeEmbeddingPrisma([]),
    $transaction: async (fn: any) => fn(tx),
  };
  const ollama = {
    ...fakeOllama(),
    extractModel: 'qwen3-chitieu:v2',
    numCtx: 8192,
    isAvailable: async () => true,
    chatStructured: async () => {
      llmCalls += 1;
      return { content: JSON.stringify({ indicators: llmIndicators ?? [] }), model: 'qwen3-chitieu:v2', durationMs: 5 };
    },
    ...ollamaExtra,
  };
  const worker = new ExtractionWorker(prisma as any, ollama as any, new ConfigService({ EXTRACTION_MAX_LLM_CHUNKS: '10', ...env })) as any;
  workerRef.id = worker.workerId;
  await worker.processExtractJob(
    { id: 'job-t', documentId: 'doc-1', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
    new AbortController().signal,
  );
  return { created, completed, llmCalls, chunks };
}

const ASSIGNMENT_TABLE = [
  ['STT', 'Chỉ tiêu', 'Mã số', 'Đơn vị tính', 'Kế hoạch năm 2026', 'Đơn vị chủ trì'],
  ['I', 'CHỈ TIÊU KINH TẾ', null, null, null, null],
  ['1', 'Tốc độ tăng tổng giá trị sản phẩm trên địa bàn', 'CT2', '%', '10 - 10,5', 'Phòng Kinh tế'],
  ['2', 'Tổng thu ngân sách nhà nước trên địa bàn', 'CT3', 'Tỷ đồng', '1.133', 'Phòng Kinh tế'],
  ['II', 'CHỈ TIÊU VĂN HÓA - XÃ HỘI', null, null, null, null],
  ['9', 'Tỷ lệ trường đạt chuẩn quốc gia', null, null, null, null],
  ['-', 'Mầm non', null, '%', '70', null],
  ['-', 'Tiểu học', null, '%', '≥ 95', null],
  ['11', 'Tỷ lệ hộ nghèo theo chuẩn Thành phố', 'CT15', '%', '< 1,5', null],
  ['12', 'Chỉ số hài lòng của người dân', null, null, null, null],
];

test('Worker D-022: bảng giao chỉ tiêu được code đọc từng hàng, không gọi Qwen; giữ nhóm, mã số, ô kế hoạch và thứ tự', async () => {
  const { created, completed, llmCalls, chunks } = await runTableDocument([
    el('p1-e0', 'heading', 'PHỤ LỤC 1'),
    tableElement('p1-e1', 1, ASSIGNMENT_TABLE),
  ]);
  assert.ok(chunks.length >= 2, 'bảng dài được chia nhiều đoạn');
  assert.equal(llmCalls, 0);
  assert.equal(completed.stats.tableChunks, chunks.filter(chunk => chunk.kind === 'table').length);
  assert.deepEqual(completed.stats.byMethod, { TABLE: 5 });
  assert.deepEqual(created.map((c: any) => [c.ordinal, c.name, c.targetValue, c.unit]), [
    ['1', 'Tốc độ tăng tổng giá trị sản phẩm trên địa bàn', 10, '%'],
    ['2', 'Tổng thu ngân sách nhà nước trên địa bàn', 1133, 'Tỷ đồng'],
    [null, 'Tỷ lệ trường đạt chuẩn quốc gia — Mầm non', 70, '%'],
    [null, 'Tỷ lệ trường đạt chuẩn quốc gia — Tiểu học', 95, '%'],
    ['11', 'Tỷ lệ hộ nghèo theo chuẩn Thành phố', 1.5, '%'],
  ]);
  const [growth, budget, nursery, , poverty] = created;
  assert.equal(growth.extractionMethod, ExtractionMethod.TABLE);
  assert.equal(growth.promptVersion, 'table-v1');
  assert.equal(growth.model, null);
  assert.equal(growth.standardCode, 'CT2');
  assert.equal(growth.targetText, '10 - 10,5');
  assert.equal(growth.groupName, 'I. CHỈ TIÊU KINH TẾ');
  assert.equal(growth.category, 'Kinh tế');
  assert.equal(growth.responsibleDepartmentId, 'dep-kt');
  assert.equal(budget.sourceQuote, '2 Tổng thu ngân sách nhà nước trên địa bàn CT3 Tỷ đồng 1.133 Phòng Kinh tế');
  assert.equal(nursery.groupName, 'II. CHỈ TIÊU VĂN HÓA - XÃ HỘI');
  assert.equal(nursery.parentName, 'Tỷ lệ trường đạt chuẩn quốc gia');
  assert.equal(poverty.direction, 'LOWER_IS_BETTER');
  // Bản ghi đọc đúng từ bảng không dính cờ Bám nguồn hay Tên chỉ tiêu.
  for (const candidate of created) {
    const rules = ((candidate.validationFlags ?? []) as { rule: string }[]).map(flag => flag.rule);
    assert.ok(!rules.includes('bam_nguon') && !rules.includes('ten_chi_tieu'), `${candidate.name}: ${rules.join(',')}`);
  }
  assert.ok(created.every((c: any, index: number) => index === 0 || c.documentOrder > created[index - 1].documentOrder), 'thứ tự theo hàng của bảng');
  assert.match(completed.note, /Bảng có 1 hàng không lập được đề xuất: trang 1: 12 Chỉ số hài lòng của người dân \(không có giá trị kế hoạch\)/);
});

test('Worker D-022: EXTRACTION_TABLE_READER=false hoặc bảng không nhận ra bố cục thì vẫn gửi Qwen như trước', async () => {
  const off = await runTableDocument([tableElement('p1-e1', 1, ASSIGNMENT_TABLE)], { EXTRACTION_TABLE_READER: 'false' });
  assert.ok(off.llmCalls >= 1);
  assert.equal(off.completed.stats.tableChunks, 0);
  const unknown = await runTableDocument([tableElement('p1-e1', 1, [
    ['Hạng mục', 'Số liệu'],
    ['Tỷ lệ hộ dân đạt chuẩn văn hóa phấn đấu đạt', '95%'],
    ['Số hộ kinh doanh phấn đấu đạt', '1.200 hộ'],
  ])]);
  assert.equal(unknown.completed.stats.tableChunks, 0);
  assert.ok(unknown.llmCalls >= 1);
});

test('Worker D-022: bảng nhiệm vụ của kế hoạch thành đề xuất loại Nhiệm vụ, hạn lấy từ ô thời gian', async () => {
  const { created, llmCalls } = await runTableDocument([tableElement('p1-e1', 1, [
    ['STT', 'Nội dung công việc', 'Đơn vị chủ trì', 'Đơn vị phối hợp', 'Thời gian hoàn thành', 'Sản phẩm'],
    ['1', 'Xây dựng kế hoạch tuyên truyền cải cách hành chính năm 2026', 'Phòng Kinh tế', 'Các khu phố', 'Quý II/2026', 'Kế hoạch'],
    ['2', 'Rà soát thủ tục hành chính thuộc thẩm quyền giải quyết', 'Phòng Kinh tế', null, 'Thường xuyên', 'Báo cáo'],
  ])]);
  assert.equal(llmCalls, 0);
  assert.deepEqual(created.map((c: any) => [c.targetKind, c.targetValue, c.unit, c.targetText]), [
    ['TASK', 100, '%', 'Hoàn thành'],
    ['TASK', 100, '%', 'Hoàn thành'],
  ]);
  assert.equal(created[0].deadline.toISOString().slice(0, 10), '2026-06-30');
  assert.equal(created[0].coordinatingDepartments, 'Các khu phố');
  assert.equal(created[1].deadline.toISOString().slice(0, 10), '2026-12-31');
  for (const candidate of created) {
    const rules = ((candidate.validationFlags ?? []) as { rule: string }[]).map(flag => flag.rule);
    assert.deepEqual(rules.filter(rule => rule === 'bam_nguon' || rule === 'cau_truc'), [], candidate.name);
  }
});

test('Worker: đoạn không có mức cần đạt không gửi Qwen; số chưa được trích, số liệu nền và đơn vị "/10.000 dân" được xử lý', async () => {
  const llm = (name: string, value: number, unit: string, quote: string) => ({
    indicatorName: name, ordinalNumber: null, parentIndicator: null, description: null, category: null,
    targetValue: value, unit, valueDirection: 'HIGHER_IS_BETTER', reportingFrequency: null, deadline: null, targetYear: 2026,
    responsibleDepartment: null, coordinatingDepartments: null, legalBasis: null, sourceQuote: quote, confidence: 0.9,
    fieldConfidence: { name: 0.9, targetValue: 0.9, unit: 0.9, frequency: 0.5, deadline: 0.5, responsibleDepartment: 0.5 },
  });
  const { created, completed, llmCalls } = await runTableDocument([
    el('p1-e0', 'heading', 'Điều 3. Mục tiêu, chỉ tiêu chủ yếu'),
    el('p1-e1', 'paragraph', 'Phấn đấu tỷ lệ hộ dân sử dụng nước sạch đạt 99,5%. Tỷ lệ thu gom rác thải sinh hoạt đạt trên 98%. '
      + 'Số giường bệnh trên 10.000 dân đạt 30 giường. Năm 2025 tỷ lệ hộ nghèo của phường là 1,2%.'),
    el('p1-e2', 'heading', 'Điều 4. Nhiệm vụ, giải pháp chủ yếu'),
    el('p1-e3', 'paragraph', 'Tổ chức 02 đợt tập huấn cho 150 cán bộ khu phố theo kế hoạch, hoàn thành trước ngày 30/6/2026.'),
    el('p1-e4', 'heading', 'Điều 5. Hiệu lực thi hành'),
    el('p1-e5', 'paragraph', 'Quyết định này có hiệu lực từ ngày 01/01/2026 và thay thế Kế hoạch số 12/KH-UBND.'),
  ], {}, [
    llm('Tỷ lệ hộ dân sử dụng nước sạch', 99.5, '%', 'Phấn đấu tỷ lệ hộ dân sử dụng nước sạch đạt 99,5%'),
    llm('Số giường bệnh trên 10.000 dân', 30, 'giường', 'Số giường bệnh trên 10.000 dân đạt 30 giường'),
    llm('Tỷ lệ hộ nghèo của phường', 1.2, '%', 'Năm 2025 tỷ lệ hộ nghèo của phường là 1,2%'),
  ]);
  assert.equal(llmCalls, 1, 'chỉ đoạn chỉ tiêu được gửi Qwen');
  assert.equal(completed.stats.skippedNoTarget, 2);
  assert.equal(completed.stats.uncoveredNumbers.length, 1);
  assert.match(completed.stats.uncoveredNumbers[0], /thu gom rác thải sinh hoạt đạt trên 98/);
  assert.match(completed.note, /1 con số ghi như mức cần đạt/);
  const byName = new Map<string, any>(created.map((c: any) => [c.name, c]));
  assert.equal(byName.get('Số giường bệnh trên 10.000 dân').unit, 'giường/10.000 dân');
  const rules = (name: string) => ((byName.get(name).validationFlags ?? []) as { rule: string }[]).map(flag => flag.rule);
  assert.ok(rules('Tỷ lệ hộ nghèo của phường').includes('loai_thong_tin'));
  assert.ok(!rules('Tỷ lệ hộ dân sử dụng nước sạch').includes('loai_thong_tin'));

  const basic = await runTableDocument([
    el('p1-e2', 'heading', 'Điều 4. Nhiệm vụ, giải pháp chủ yếu'),
    el('p1-e3', 'paragraph', 'Tổ chức 02 đợt tập huấn cho 150 cán bộ khu phố theo kế hoạch, hoàn thành trước ngày 30/6/2026.'),
  ], { EXTRACTION_CHUNK_FILTER: 'basic' }, []);
  assert.equal(basic.llmCalls, 1, 'bộ lọc cũ vẫn gửi đoạn giao việc');
});

test('Worker: kế hoạch bóc thêm nhiệm vụ từ câu giao việc bằng luật; quyết định thì không', async () => {
  const elements = [
    el('p1-e0', 'heading', 'III. TỔ CHỨC THỰC HIỆN'),
    el('p1-e1', 'heading', '1. Phòng Kinh tế'),
    el('p1-e2', 'paragraph', '- Chủ trì, phối hợp với Công an phường rà soát, lập danh sách hộ kinh doanh chưa đăng ký; hoàn thành trước ngày 30/6/2026.'),
    el('p1-e3', 'paragraph', '- Tham mưu Ủy ban nhân dân phường ban hành kế hoạch chỉnh trang đô thị trong quý II/2026.'),
    el('p1-e4', 'paragraph', '- Rà soát, lập danh sách hộ kinh doanh có nguy cơ ngừng hoạt động; hoàn thành trước ngày 30/9/2026.'),
  ];
  const plan = await runTableDocument(elements, {}, [], { docType: 'KE_HOACH', docNumber: '15/KH-UBND' });
  assert.equal(plan.llmCalls, 0, 'đoạn giao việc không ghi mức cần đạt không gửi Qwen');
  assert.equal(plan.completed.stats.taskCandidates, 3);
  assert.match(plan.completed.note, /bóc thêm 3 nhiệm vụ/);
  assert.deepEqual(plan.created.map((c: any) => [c.targetKind, c.extractionMethod, c.promptVersion, c.targetText, c.targetValue, c.unit]), [
    ['TASK', 'RULE_BASED', 'task-v1', 'Hoàn thành', 100, '%'],
    ['TASK', 'RULE_BASED', 'task-v1', 'Hoàn thành', 100, '%'],
    ['TASK', 'RULE_BASED', 'task-v1', 'Hoàn thành', 100, '%'],
  ]);
  const [first, second, third] = plan.created;
  assert.equal(first.name, 'Rà soát, lập danh sách hộ kinh doanh chưa đăng ký');
  assert.equal(first.responsibleDepartmentId, 'dep-kt');
  assert.equal(first.coordinatingDepartments, 'Công an phường');
  assert.equal(first.deadline.toISOString().slice(0, 10), '2026-06-30');
  assert.equal(second.deadline.toISOString().slice(0, 10), '2026-06-30');
  assert.equal(third.deadline.toISOString().slice(0, 10), '2026-09-30');
  for (const candidate of plan.created) {
    const rules = ((candidate.validationFlags ?? []) as { rule: string }[]).map(flag => flag.rule);
    assert.deepEqual(rules.filter(rule => rule === 'bam_nguon' || rule === 'cau_truc' || rule === 'loai_thong_tin'), [], candidate.name);
  }
  const decision = await runTableDocument(elements, {}, [], { docType: 'QUYET_DINH' });
  assert.equal(decision.created.length, 0);
});

test('Worker đọc văn bản: loại "Khác" được điền loại, số ký hiệu và ngày ban hành từ trang đầu; loại cán bộ đã chọn giữ nguyên', async () => {
  async function parse(document: Record<string, unknown>) {
    const workerRef: { id?: string } = {};
    let updated: any = null;
    let completed: any = null;
    const tx = {
      documentPage: { deleteMany: async () => ({}), createMany: async () => ({}) },
      documentChunk: { deleteMany: async () => ({}), createMany: async () => ({}) },
      sourceDocument: { updateMany: async ({ data }: any) => { updated = data; return { count: 1 }; } },
      extractionJob: { create: async () => ({}) },
    };
    const prisma = {
      extractionJob: {
        findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
        updateMany: async ({ data }: any) => { if (data?.status === 'COMPLETED') completed = data; return { count: 1 }; },
      },
      sourceDocument: {
        findUnique: async () => ({ id: 'doc-1', mimeType: 'application/pdf', originalName: 'kh.pdf', data: Buffer.from('%PDF-'), status: 'UPLOADED', autoExtract: false, ...document }),
        updateMany: async () => ({ count: 1 }),
      },
      $transaction: async (fn: any) => fn(tx),
    };
    const worker = new ExtractionWorker(prisma as any, fakeOllama() as any, new ConfigService({})) as any;
    workerRef.id = worker.workerId;
    const text = 'ỦY BAN NHÂN DÂN PHƯỜNG\nSố: 15/KH-UBND\nLái Thiêu, ngày 05 tháng 02 năm 2026\nKẾ HOẠCH\nCải cách hành chính năm 2026';
    worker.parseWithFallback = async () => ({
      pages: [{ pageNumber: 1, text, ocrUsed: false, ocrConfidence: null, layout: null, kind: 'text', elements: null }],
      pageCount: 1, hasTextLayer: true, ocrUsed: false, chunks: [], parserVersion: 'fallback pdf', notes: [], stats: {},
    });
    await worker.processParseJob({ id: 'job-p', documentId: 'doc-1', kind: ExtractionJobKind.DOCUMENT_PARSE, attempts: 1, createdById: 'u1' });
    return { updated, completed };
  }
  const blank = await parse({ docType: 'KHAC', docNumber: null, issuedDate: null });
  assert.equal(blank.updated.docType, 'KE_HOACH');
  assert.equal(blank.updated.docNumber, '15/KH-UBND');
  assert.equal(blank.updated.issuedDate.toISOString(), '2026-02-04T17:00:00.000Z');
  assert.match(blank.completed.note, /Loại văn bản nhận theo số ký hiệu 15\/KH-UBND: Kế hoạch/);
  const chosen = await parse({ docType: 'BAO_CAO', docNumber: '99/BC-UBND', issuedDate: new Date('2026-01-01') });
  assert.equal(chosen.updated.docType, undefined);
  assert.equal(chosen.updated.docNumber, undefined);
  assert.equal(chosen.updated.issuedDate, undefined);
});

test('runLimited: giữ đúng giới hạn, giới hạn tăng giữa chừng, lỗi đầu tiên dừng nhận việc mới', async () => {
  let limit = 1;
  let active = 0;
  const peaks: number[] = [];
  await runLimited([1, 2, 3, 4, 5, 6], () => limit, async (_item, index) => {
    active += 1;
    peaks[index] = active;
    await new Promise(resolve => setTimeout(resolve, 5));
    if (index === 1) limit = 3;
    active -= 1;
  });
  assert.deepEqual(peaks.slice(0, 2), [1, 1]);
  assert.equal(Math.max(...peaks), 3);
  const started: number[] = [];
  await assert.rejects(runLimited([1, 2, 3, 4], () => 1, async (item) => {
    started.push(item);
    if (item === 2) throw new Error('dừng');
  }), /dừng/);
  assert.deepEqual(started, [1, 2]);
  await runLimited([], () => 2, async () => { throw new Error('không được gọi'); });
});

test('Worker: số đoạn gửi Qwen cùng lúc là 1 trên CPU, tự lên 2 khi Ollama báo model nằm trên GPU; thứ tự đề xuất không đổi', async () => {
  const names = ['nước sạch', 'thu gom rác', 'cây xanh', 'chiếu sáng', 'thoát nước'];
  const elements = [el('p1-e0', 'heading', 'Điều 3. Chỉ tiêu chủ yếu')];
  names.forEach((name, index) => {
    // Mỗi đoạn văn đủ dài để thành một đoạn riêng.
    elements.push(el(`p1-e${index + 1}`, 'paragraph', `Phấn đấu tỷ lệ hộ dân được phục vụ ${name} trên địa bàn phường đạt ${90 + index}% vào cuối năm kế hoạch. ${'Các đơn vị phối hợp thực hiện đồng bộ nhiều giải pháp. '.repeat(30)}`));
  });
  async function run(env: Record<string, string>, onGpu: boolean | null) {
    let active = 0;
    let peak = 0;
    const result = await runTableDocument(elements, env, null, {}, {
      modelOnGpu: async () => onGpu,
      chatStructured: async (messages: any[]) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 15));
        active -= 1;
        // Dòng "[Đầu mục: …]" lặp câu đầu của mục ở mọi đoạn: chỉ đọc phần thân đoạn.
        const text = String(messages[messages.length - 1].content).replace(/^\[(Mục|Đầu mục):.*\]$/gmu, '');
        const match = /phục vụ ([^\d]+?) trên địa bàn phường đạt (\d+)%/u.exec(text);
        const indicators = match ? [{
          indicatorName: `Tỷ lệ hộ dân được phục vụ ${match[1]}`, ordinalNumber: null, parentIndicator: null, description: null, category: null,
          targetValue: Number(match[2]), unit: '%', valueDirection: 'HIGHER_IS_BETTER', reportingFrequency: null, deadline: null, targetYear: 2026,
          responsibleDepartment: null, coordinatingDepartments: null, legalBasis: null,
          sourceQuote: `Phấn đấu tỷ lệ hộ dân được phục vụ ${match[1]} trên địa bàn phường đạt ${match[2]}%`, confidence: 0.9,
          fieldConfidence: { name: 0.9, targetValue: 0.9, unit: 0.9, frequency: 0.5, deadline: 0.5, responsibleDepartment: 0.5 },
        }] : [];
        return { content: JSON.stringify({ indicators }), model: 'qwen3-chitieu:v2', durationMs: 15 };
      },
    });
    return { ...result, peak };
  }
  const cpu = await run({}, false);
  assert.ok(cpu.chunks.length >= 5, `cần nhiều đoạn, có ${cpu.chunks.length}`);
  assert.equal(cpu.peak, 1);
  assert.equal(cpu.completed.stats.llmConcurrency, 1);
  assert.deepEqual(cpu.completed.stats.byMethod, { LLM: 5 });
  const gpu = await run({}, true);
  assert.equal(gpu.peak, 2);
  assert.equal(gpu.completed.stats.llmConcurrency, 2);
  const fixed = await run({ EXTRACTION_LLM_CONCURRENCY: '3' }, false);
  assert.equal(fixed.peak, 3);
  const order = (created: any[]) => created.map(c => c.targetValue);
  assert.deepEqual(order(cpu.created), [90, 91, 92, 93, 94]);
  assert.deepEqual(order(gpu.created), order(cpu.created));
  assert.deepEqual(order(fixed.created), order(cpu.created));
});

test('Worker: chỉ tiêu nhắc lại ở phần nhiệm vụ không thành dòng trùng; bản ghi Qwen bịa từ câu bên cạnh bị bỏ', async () => {
  const workerRef: { id?: string } = {};
  let created: any[] = [];
  let completed: any = null;
  const targets = '[Mục: Điều 3. Chỉ tiêu phát triển kinh tế - xã hội > a) Chỉ tiêu về kinh tế]\n'
    + '(4) Tỷ trọng kinh tế số chiếm từ 30% GRDP.';
  const tasks = '[Mục: Điều 4. Nhiệm vụ, giải pháp chủ yếu > 1.5. Cải cách hành chính, cải thiện môi trường đầu tư]\n'
    + 'Phấn đấu đạt tỷ trọng kinh tế số chiếm khoảng 30%/GRDP. Triển khai Kế hoạch phát triển kinh tế tuần hoàn. Tập trung thu hút đầu tư các dự án có quy mô lớn.';
  const llmItem = (name: string, value: number | null, unit: string | null, quote: string) => ({
    indicatorName: name, ordinalNumber: null, parentIndicator: null, description: null, category: null, targetValue: value, unit,
    valueDirection: 'HIGHER_IS_BETTER', reportingFrequency: 'YEARLY', deadline: null, targetYear: 2026,
    responsibleDepartment: null, coordinatingDepartments: null, legalBasis: null, sourceQuote: quote, confidence: 0.95,
    fieldConfidence: { name: 0.9, targetValue: 0.9, unit: 0.9, frequency: 0.5, deadline: 0.5, responsibleDepartment: 0.5 },
  });
  const tx = {
    extractionJob: { updateMany: async ({ data }: any) => { if (data?.status === 'COMPLETED') completed = data; return { count: 1 }; }, findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
  };
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
    },
    sourceDocument: { findUnique: async () => ({ id: 'doc-8', title: 'QĐ giao chỉ tiêu', docNumber: '08/QĐ-UBND', year: 2026, status: 'PROCESSED' }) },
    documentChunk: {
      findMany: async () => [
        { id: 'c0', chunkIndex: 0, pageFrom: 2, pageTo: 2, text: targets, kind: 'section', hasDigits: true, headingPath: ['Điều 3. Chỉ tiêu phát triển kinh tế - xã hội', 'a) Chỉ tiêu về kinh tế'], elementIds: [], leadSentence: null },
        { id: 'c1', chunkIndex: 1, pageFrom: 4, pageTo: 4, text: tasks, kind: 'section', hasDigits: true, headingPath: ['Điều 4. Một số nhiệm vụ, giải pháp chủ yếu', '1. Huy động và sử dụng hiệu quả các nguồn lực bảo đảm mục tiêu tăng trưởng nền kinh tế của Thành phố', '1.1. Thu, chi ngân sách:'], elementIds: [], leadSentence: null },
      ],
    },
    documentPage: { findMany: async () => [] },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [] },
    ...fakeEmbeddingPrisma([]),
    $transaction: async (fn: any) => fn(tx),
  };
  const ollama = {
    ...fakeOllama(),
    extractModel: 'qwen3-chitieu',
    numCtx: 8192,
    isAvailable: async () => true,
    chatStructured: async (messages: { content: string }[]) => {
      const text = messages[messages.length - 1].content;
      const indicators = text.includes('Điều 4')
        ? [
          llmItem('Tỷ trọng kinh tế số trong GDP', 30, '%/GRDP', 'Phấn đấu đạt tỷ trọng kinh tế số chiếm khoảng 30%/GRDP'),
          llmItem('Tỷ lệ hoàn thành chỉ tiêu đầu tư công', 0, '%', 'Triển khai Kế hoạch phát triển kinh tế tuần hoàn'),
          llmItem('Tỷ lệ hoàn thành kế hoạch đầu tư công', null, null, 'Tập trung thu hút đầu tư các dự án có quy mô lớn'),
        ]
        : [llmItem('Tỷ trọng kinh tế số', 30, '% trong GRDP', 'Tỷ trọng kinh tế số chiếm từ 30% GRDP')];
      return { content: JSON.stringify({ indicators }), model: 'qwen3-chitieu', durationMs: 1 };
    },
  };
  const worker = workerWith(prisma, ollama);
  workerRef.id = worker.workerId;
  await worker.processExtractJob(
    { id: 'job-8', documentId: 'doc-8', kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'u1' },
    new AbortController().signal,
  );
  assert.deepEqual(created.map(row => [row.name, row.unit]), [['Tỷ trọng kinh tế số', '%']], 'giữ bản ở phần chỉ tiêu, bỏ bản nhắc lại và hai bản ghi bịa');
  assert.match(created[0].sourceQuote, /30% GRDP/u, 'câu trích vẫn giữ căn cứ tính tỷ trọng');
  assert.equal(completed.stats.droppedUnsupported, 2);
  assert.match(completed.note, /Bỏ 2 bản ghi Qwen/);
});
