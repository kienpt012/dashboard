const MiB = 1024 * 1024;
const fileLimit = 15 * MiB;
const totalLimit = 50 * MiB;
const formats: Record<string, { mime: string[]; signature: number[] }> = {
  pdf: { mime: ['application/pdf'], signature: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  jpg: { mime: ['image/jpeg', 'image/jpg'], signature: [0xff, 0xd8, 0xff] },
  png: { mime: ['image/png'], signature: [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10] },
  docx: {
    mime: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'],
    signature: [0x50, 0x4b, 3, 4],
  },
};

class FileProblem extends Error {}
const invalidWord = () => new FileProblem('Tệp DOCX bị lỗi, không đúng định dạng hoặc được bảo vệ. Hãy lưu lại bằng Word.');
const expandedLimit = () => new FileProblem('Nội dung DOCX sau giải nén vượt quá 50 MB. Hãy giảm dung lượng hoặc dùng PDF.');

const invalidImage = () => new FileProblem('Ảnh bị lỗi, thiếu dữ liệu hoặc quá lớn. Hãy chọn ảnh gốc, tối đa 52 triệu điểm ảnh.');
const invalidPdf = () => new FileProblem('PDF bị lỗi, thiếu trang hoặc được bảo vệ. Hãy xuất lại PDF không yêu cầu mật khẩu.');

// ZIP entries and PNG chunks both store CRC-32 over their uncompressed bytes or chunk type + data.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

function crc32(bytes: Uint8Array, previous = 0) {
  let crc = ~previous;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

function checkDimensions(width: number, height: number) {
  if (!width || !height || width > 32768 || height > 32768 || width * height > 52_000_000) throw invalidImage();
}

function checkPng(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer);
  let width = 0, height = 0, data = 0, palette = false, indexed = false, ended = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = view.getUint32(offset);
    const start = offset + 8;
    const end = start + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== view.getUint32(end)) throw invalidImage();
    const kind = String.fromCharCode(...bytes.subarray(offset + 4, start));
    if (kind === 'IHDR') {
      if (offset !== 8 || size !== 13) throw invalidImage();
      width = view.getUint32(start);
      height = view.getUint32(start + 4);
      checkDimensions(width, height);
      const depth = bytes[start + 8], color = bytes[start + 9];
      const depths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (!depths[color]?.includes(depth) || bytes[start + 10] || bytes[start + 11] || bytes[start + 12] > 1) throw invalidImage();
      indexed = color === 3;
    } else if (!width) throw invalidImage();
    else if (kind === 'PLTE') {
      if (!size || size % 3 || size > 768 || palette || data) throw invalidImage();
      palette = true;
    } else if (kind === 'IDAT') {
      if ((indexed && !palette) || ended) throw invalidImage();
      data += size;
    } else if (kind === 'IEND') {
      if (size !== 0 || end + 4 !== bytes.length || data < 6) throw invalidImage();
      return;
    } else {
      if (!/^[a-z][a-zA-Z]{3}$/.test(kind)) throw invalidImage();
      if (data) ended = true;
    }
    offset = end + 4;
  }
  throw invalidImage();
}

// Walk marker lengths before asking the browser to decode. Browsers can otherwise
// silently replace a truncated final scan with a gray region.
function checkJpeg(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer);
  let frame = false, scan = false;
  let pos = 2;
  while (pos < bytes.length) {
    if (bytes[pos++] !== 0xff) throw invalidImage();
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    if (marker === 0xd9) {
      if (!scan) throw invalidImage();
      return;
    }
    if (pos + 2 > bytes.length || !marker || marker === 0xd8) throw invalidImage();
    const length = view.getUint16(pos);
    if (length < 2 || pos + length > bytes.length) throw invalidImage();
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (frame || length < 11 || length !== 8 + 3 * bytes[pos + 7]) throw invalidImage();
      checkDimensions(view.getUint16(pos + 5), view.getUint16(pos + 3));
      frame = true;
    }
    if (marker !== 0xda) { pos += length; continue; }
    if (!frame || length < 8 || length !== 6 + 2 * bytes[pos + 2]) throw invalidImage();
    pos += length;
    const start = pos;
    while (pos < bytes.length) {
      if (bytes[pos] !== 0xff) pos++;
      else if (bytes[pos + 1] === 0 || (bytes[pos + 1] >= 0xd0 && bytes[pos + 1] <= 0xd7)) pos += 2;
      else break;
    }
    if (pos === start) throw invalidImage();
    scan = true;
  }
  throw invalidImage();
}

async function checkImage(file: File, format: string, bytes: Uint8Array<ArrayBuffer>) {
  if (format === 'png') checkPng(bytes);
  else checkJpeg(bytes);
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { resizeWidth: 1, resizeHeight: 1 });
      bitmap.close();
    } catch { throw invalidImage(); }
  }
}

async function checkPdf(bytes: Uint8Array<ArrayBuffer>) {
  const decode = new TextDecoder('ascii');
  if (!/^%PDF-(?:1\.[0-7]|2\.0)\s/.test(decode.decode(bytes.subarray(0, 12)))) throw invalidPdf();
  const trailer = /startxref\s+(\d{1,10})\s+%%EOF[\0\t\n\f\r ]*$/.exec(decode.decode(bytes.subarray(-2048)));
  const at = Number(trailer?.[1]);
  if (!at || at >= bytes.length || !/^(?:xref\s|\d+\s+\d+\s+obj\b)/.test(decode.decode(bytes.subarray(at, at + 64)))) {
    throw invalidPdf();
  }
  // Use the same local parser as the viewer, on a copy because PDF.js transfers
  // its input to the worker. No rendering, embedded actions or remote document URL.
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined') {
    GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  }
  const task = getDocument({ data: bytes.slice(), stopAtErrors: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages) throw invalidPdf();
    await pdf.getPage(1);
    if (pdf.numPages > 1) await pdf.getPage(pdf.numPages);
  } catch { throw invalidPdf(); }
  finally { await task.destroy(); }
}

// Check the ZIP directory first. Do not render XML, follow document links or extract anything to disk.
async function checkDocx(file: File, bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer);
  const u16 = (n: number) => view.getUint16(n, true);
  const u32 = (n: number) => view.getUint32(n, true);
  const lower = Math.max(0, bytes.length - 22 - 65535);
  let end = bytes.length - 22;
  while (end >= lower && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < lower || u32(end + 4) !== 0) throw invalidWord();
  const count = u16(end + 10);
  const directory = u32(end + 16);
  if (count > 4096 || count !== u16(end + 8) || directory + u32(end + 12) !== end) throw invalidWord();

  const decode = new TextDecoder();
  const names = new Set<string>();
  const parts = [];
  let at = directory;
  let total = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) throw invalidWord();
    const method = u16(at + 10);
    const packed = u32(at + 20);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const name = decode.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = u32(at + 42);
    if (!name || names.has(name) || /(^\/|\\|(?:^|\/)\.\.(?:\/|$)|vbaProject\.bin$)/i.test(name)
      || (u16(at + 8) & 1) || (method !== 0 && method !== 8) || u32(at + 38) >>> 28 === 10
      || local + 30 > directory || u32(local) !== 0x04034b50 || u16(local + 8) !== method || u16(local + 6) !== u16(at + 8)
      || u16(local + 26) !== nameLength || decode.decode(bytes.subarray(local + 30, local + 30 + nameLength)) !== name) {
      throw invalidWord();
    }
    const start = local + 30 + nameLength + u16(local + 28);
    if (start + packed > directory || (!method && packed !== size)) throw invalidWord();
    total += size;
    if (total > totalLimit) throw expandedLimit();
    // Bit 3 permits ZIP writers to put the CRC and lengths after the data.
    const checksum = u32(at + 16);
    if (!(u16(local + 6) & 8) && (u32(local + 14) !== checksum || u32(local + 18) !== packed || u32(local + 22) !== size)) {
      throw invalidWord();
    }
    names.add(name);
    parts.push({ name, local, start, packed, size, method, checksum });
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
  }
  if (at !== end || !['[Content_Types].xml', '_rels/.rels', 'word/document.xml'].every(name => names.has(name))) {
    throw invalidWord();
  }

  // Count the actual bytes too, even when a forged directory understates the expanded size.
  let previousEnd = 0;
  for (const part of parts.sort((a, b) => a.local - b.local)) {
    if (part.local < previousEnd) throw invalidWord();
    previousEnd = part.start + part.packed;
    let stream = file.slice(part.start, part.start + part.packed).stream();
    if (part.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    let length = 0, checksum = 0;
    const isDocument = part.name === 'word/document.xml';
    const inspect = isDocument || part.name === '[Content_Types].xml' || part.name === '_rels/.rels';
    let prefix = '', tail = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      checksum = crc32(value, checksum);
      if (length > part.size) {
        await reader.cancel();
        throw invalidWord();
      }
      if (inspect && prefix.length < 65536) prefix += decode.decode(value.subarray(0, 65536 - prefix.length));
      if (isDocument) tail = (tail + decode.decode(value.subarray(-4096))).slice(-4096);
    }
    if (length !== part.size || checksum !== part.checksum
      || (isDocument && (!/<(?:\w+:)?document\b/.test(prefix) || !/<(?:\w+:)?body\b/.test(prefix)
        || !/<\/(?:\w+:)?body\s*>\s*<\/(?:\w+:)?document\s*>/.test(tail)))
      || (part.name === '_rels/.rels' && !/\bTarget\s*=\s*["']\/?word\/document\.xml["']/.test(prefix))
      || (part.name === '[Content_Types].xml' && !prefix.includes('wordprocessingml.document.main+xml'))) {
      throw invalidWord();
    }
  }
}

async function readUpload(file: File, existing: File[]) {
  if (existing.length >= 100) throw new FileProblem('Mỗi hồ sơ chỉ được gắn tối đa 100 tệp.');
  if (!file.size) throw new FileProblem('Tệp trống. Vui lòng chọn tệp có nội dung.');
  if (file.size > fileLimit) throw new FileProblem('Mỗi tệp tối đa 15 MB.');
  if (existing.reduce((n, item) => n + item.size, file.size) > totalLimit) {
    throw new FileProblem('Tổng dung lượng hồ sơ vượt 50 MB. Hãy giảm dung lượng hoặc bỏ bớt tệp.');
  }
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase();
  const format = extension === 'jpeg' ? 'jpg' : extension;
  if (!format || !Object.hasOwn(formats, format)) throw new FileProblem('Chỉ nhận tệp PDF, JPG, PNG hoặc DOCX.');
  const { mime, signature } = formats[format];
  const type = file.type.toLowerCase();
  if (type && type !== 'application/octet-stream' && !mime.includes(type)) {
    throw new FileProblem('Loại tệp không khớp với phần mở rộng.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length <= signature.length || !signature.every((b, i) => bytes[i] === b)) {
    throw new FileProblem('Nội dung không khớp định dạng tệp. Hãy chọn lại bản gốc.');
  }
  if (format === 'pdf') await checkPdf(bytes);
  else if (format === 'jpg' || format === 'png') await checkImage(file, format, bytes);
  else if (format === 'docx') {
    try {
      await checkDocx(file, bytes);
    } catch (error) {
      throw error instanceof FileProblem ? error : invalidWord();
    }
  }
  for (const other of existing) {
    if (other.size !== file.size) continue;
    const previous = new Uint8Array(await other.arrayBuffer());
    if (bytes.every((byte, i) => byte === previous[i])) {
      throw new FileProblem('Tệp có nội dung trùng với giấy tờ đã đính kèm.');
    }
  }
  return bytes;
}

export async function checkUpload(file: File, existing: File[]): Promise<void> {
  try {
    await readUpload(file, existing);
  } catch (error) {
    throw error instanceof FileProblem ? error : new FileProblem('Không đọc được tệp. Hãy chọn lại từ thiết bị.');
  }
}

// Each entry is a single portable path component, including on Windows.
function safeName(raw: string, fallback: string) {
  const cleaned = raw.normalize('NFKC').replace(/[^\p{L}\p{N}\p{M} ._()-]+/gu, '-').replace(/\.{2,}/g, '-');
  const name = Array.from(cleaned).slice(0, 54).join('').replace(/^[ ._-]+|[ ._-]+$/g, '') || fallback;
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ? '_' + name : name;
}

function outputName(filename: string) {
  const ext = filename.match(/\.[a-z0-9]{1,8}$/i)?.[0] || '';
  return safeName(filename.slice(0, filename.length - ext.length), 'Giay-to') + ext.toLowerCase();
}

export function downloadFile(file: File): void {
  const anchor = document.createElement('a');
  const url = URL.createObjectURL(file);
  try {
    anchor.href = url;
    anchor.download = outputName(file.name);
    anchor.rel = 'noopener';
    anchor.hidden = true;
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

export async function makeBundle(code: string, summary: string, entries: { row: string; file: File }[]): Promise<File> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file('Danh-sach.txt', summary);
  const folders = new Map<string, string>();
  const paths = new Set<string>();
  const existing: File[] = [];
  for (const { row, file } of entries) {
    const folder = folders.get(row) || String(folders.size + 1).padStart(2, '0') + '-' + safeName(row, 'Giay-to');
    folders.set(row, folder);
    const name = outputName(file.name);
    let path = folder + '/' + name;
    const dot = name.lastIndexOf('.');
    for (let n = 2; paths.has(path.toLowerCase()); n++) {
      path = folder + '/' + name.slice(0, dot) + ' (' + n + ')' + name.slice(dot);
    }
    paths.add(path.toLowerCase());
    zip.file(path, await readUpload(file, existing), { createFolders: true });
    existing.push(file);
  }
  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
  return new File([bytes], 'Ho-so-' + safeName(code, 'Thu-tuc') + '.zip', { type: 'application/zip' });
}
