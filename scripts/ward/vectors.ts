import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DIMENSION, quantize, rowsKey, WardLayer, wardRows } from '../../apps/api/src/procedure-ward';
import { catalogue, dir } from './scope';

const server = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434', size = 48, entry = 20 + DIMENSION;
const folder = join(__dirname, '../../node_modules/.cache/ward'), cache = join(folder, 'vectors.bin');
const sign = (text: string) => createHash('sha1').update(text).digest();

/** Câu đã nhúng lần trước lấy lại từ bộ nhớ đệm, chỉ gọi mô hình cho câu mới. */
export async function embed(texts: string[]) {
  const known = new Map<string, Int8Array>();
  if (existsSync(cache)) {
    const bytes = readFileSync(cache);
    for (let at = 0; at + entry <= bytes.length; at += entry) {
      known.set(bytes.toString('hex', at, at + 20), new Int8Array(bytes.buffer, bytes.byteOffset + at + 20, DIMENSION));
    }
  }
  const fresh = [...new Set(texts)].filter(text => !known.has(sign(text).toString('hex')));
  const starts = Array.from({ length: Math.ceil(fresh.length / size) }, (_, i) => i * size);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let start = starts.shift(); start !== undefined; start = starts.shift()) {
      const input = fresh.slice(start, start + size);
      const response = await fetch(server + '/api/embed', { method: 'POST', body: JSON.stringify({ model: 'bge-m3', input, keep_alive: '30m' }) });
      if (!response.ok) throw new Error('Ollama trả mã ' + response.status);
      const { embeddings } = await response.json() as { embeddings: number[][] };
      if (embeddings.length !== input.length || embeddings.some(v => v.length !== DIMENSION)) throw new Error('Số chiều véc-tơ không khớp.');
      embeddings.forEach((v, i) => known.set(sign(input[i]).toString('hex'), quantize(v)));
    }
  }));
  if (fresh.length) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(cache, Buffer.concat([...known].flatMap(([key, v]) => [Buffer.from(key, 'hex'), Buffer.from(v.buffer, v.byteOffset, v.length)])));
  }
  return texts.map(text => known.get(sign(text).toString('hex'))!);
}

async function main() {
  const data = WardLayer.read(dir), names = new Map(catalogue().map(i => [i.code, i.name])), rows = wardRows(data, names);
  // Câu mẫu không dấu được thêm dấu như câu hỏi lúc chạy.
  const ward = new WardLayer(data, names), vectors = await embed(rows.map(r => ward.readable(r.text)));
  writeFileSync(join(dir, 'vectors.bin.gz'), gzipSync(Buffer.concat([rowsKey(rows), ...vectors.map(v => Buffer.from(v.buffer, v.byteOffset, v.length))])));
  console.log('Đã dựng véc-tơ cho %d câu.', rows.length);
}
if (require.main === module) void main();
