// Tệp của nguồn được đọc ở luồng riêng có giới hạn bộ nhớ, không chặn máy chủ.
const { parentPort, workerData } = require('node:worker_threads');

// Tệp Word của Công báo ghi đường dẫn bên trong bằng dấu gạch ngược thay cho "/" nên thư viện không tìm thấy nội dung.
function slashes(zip) {
  for (let at = zip.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = zip.indexOf('PK\x01\x02', at + 4, 'latin1')) {
    if (at + 46 > zip.length) break;
    const size = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42);
    if (at + 46 + size > zip.length || local + 30 + size > zip.length) continue;
    for (let i = 0; i < size; i++) {
      if (zip[at + 46 + i] !== 0x5c) continue;
      zip[at + 46 + i] = 0x2f;
      if (zip[local + 30 + i] === 0x5c) zip[local + 30 + i] = 0x2f;
    }
  }
  return zip;
}

async function read({ kind, data }) {
  if (kind === 'docx') return (await require('mammoth').extractRawText({ buffer: slashes(Buffer.from(data)) })).value;
  const { extractText, getDocumentProxy } = await import('unpdf');
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(data), { verbosity: 0 }), { mergePages: false });
  return text.join('\n');
}

read(workerData).then(text => parentPort.postMessage(text));
