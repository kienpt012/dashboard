import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { SourceError, type SourceHttp } from './http';

const LIMIT = 2_000_000;

export function extract(data: Buffer, kind: 'docx' | 'pdf', timeoutMs = 60_000) {
  return new Promise<string | null>(resolve => {
    const worker = new Worker(join(__dirname, '../../src/procedure-updates/text.worker.cjs'), {
      workerData: { kind, data }, resourceLimits: { maxOldGenerationSizeMb: 512 }, stdout: true, stderr: true,
    });
    const timer = setTimeout(() => void worker.terminate(), timeoutMs);
    let text: string | null = null;
    worker.once('message', value => { text = value; void worker.terminate(); });
    worker.once('error', () => undefined);
    worker.once('exit', () => { clearTimeout(timer); resolve(text === null ? null : readable(text)); });
  });
}

/** Bản quét hoặc phông chữ cũ không cho ra tiếng Việt đọc được thì coi như không có bản chữ. */
export function readable(raw: string) {
  const text = raw.replace(/\u0000/g, '').normalize('NFC').split('\n').map(line => line.replace(/[^\S\n]+/g, ' ').trim()).filter(Boolean).join('\n');
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const marked = text.match(/[ăâđêôơưạ-ỹ]/giu)?.length ?? 0;
  return letters >= 200 && marked / letters > 0.1 && text.length <= LIMIT ? text : null;
}

/** Ưu tiên bản Word. Không tải hoặc không đọc được tệp thì văn bản vẫn được ghi, chỉ thiếu phần chữ. */
export async function noticeText(http: SourceHttp, files: string[]) {
  const word = files.find(url => /\.docx$/i.test(url));
  const file = word ?? files.find(url => /\.pdf$/i.test(url));
  if (!file) return undefined;
  const kind = word ? 'docx' : 'pdf';
  try {
    return await extract(await http.read(file.split('#')[0], kind), kind) ?? undefined;
  } catch (error) {
    if (error instanceof SourceError && (['TOO_LARGE', 'BAD_FORMAT'].includes(error.code) || /^HTTP_4/.test(error.code))) return undefined;
    throw error;
  }
}
