import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import JSZip from 'jszip';

const output = join(process.cwd(), 'scripts/forms/downloads');
const base = 'https://congbao.chinhphu.vn/van-ban/';
const sources = [
  ['68/2025/TT-BTC', base + 'thong-tu-so-68-2025-tt-btc-45617.htm'],
  ['121/2026/TT-BTC', base + 'thong-tu-so-121-2026-tt-btc-470348.htm'],
  ['28/2026/VBHN-TT-BTC', base + 'van-ban-hop-nhat-so-28-2026-vbhn-tt-btc-470421.htm'],
];
const sha256 = (value: Buffer) => createHash('sha256').update(value).digest('hex');

async function read(url: string, limit: number) {
  await delay(550);
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Không đọc được nguồn, HTTP ' + response.status);
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Tệp Công báo quá lớn');
    }
    parts.push(value);
  }
}

function date(value?: string) {
  if (!value) return null;
  const iso = value.split('/').reverse().join('-');
  if (new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error('Ngày trên Công báo không hợp lệ');
  return iso;
}

function publication(raw: string, code: string) {
  const html = raw.replace(/&#(x[\da-f]+|\d+);/gi,
    (_, n: string) => String.fromCodePoint(Number(n.startsWith('x') ? '0' + n : n))).replace(/&amp;/g, '&');
  const title = html.match(/<h1\b[^>]*>([^<]+)<\/h1>/i)?.[1].trim();
  const issued = date(html.match(/Ban hành:\s*(\d{2}\/\d{2}\/\d{4})/)?.[1]);
  const effective = date(html.match(/Hiệu lực:\s*(\d{2}\/\d{2}\/\d{4})/)?.[1]);
  if (!issued || title?.match(/số\s+([^\s,;]+)/i)?.[1] !== code)
    throw new Error('Thiếu ngày ban hành hoặc không đúng số hiệu ' + code);
  const links = new Set<string>();
  for (const [, href] of html.matchAll(/\shref=["'](https:\/\/g7\.cdnchinhphu\.vn\/api\/download\/stream\?[^"']+)["']/gi)) {
    const url = new URL(href);
    const name = url.searchParams.get('file_name');
    if (url.origin !== 'https://g7.cdnchinhphu.vn' || !url.searchParams.get('Url') || !name ||
        url.searchParams.size !== 2 || !/\.docx?$/i.test(name)) continue;
    links.add(url.href);
  }
  if (!links.size || links.size > 40) throw new Error('Cần kiểm tra danh sách tệp Word của ' + code);
  return { issued, effective, links };
}

async function download(code: string, page: string) {
  if (!/^\d{1,4}\/\d{4}\/[A-ZĐ0-9-]+$/.test(code) ||
      !page.startsWith(base) || !/^[a-z0-9-]+-\d+\.htm$/.test(page.slice(base.length)))
    throw new Error('Cần số hiệu và địa chỉ trang văn bản trên Công báo Chính phủ');
  const { issued, effective, links } = publication((await read(page, 2_000_000)).toString('utf8'), code);
  const id = code.toLowerCase().replace(/đ/g, 'd').replaceAll('/', '-');
  const files = [];
  for (const url of links) {
    const name = new URL(url).searchParams.get('file_name')!;
    const data = await read(url, 32_000_000);
    const docx = /\.docx$/i.test(name);
    // Các số Công báo cũ có thể chỉ đính kèm .doc, giữ nguyên để đối chiếu.
    if (docx) {
      const zip = await JSZip.loadAsync(data);
      if (zip.file(/^word[\\/]document\.xml$/).length !== 1 ||
          !zip.file('[Content_Types].xml') || zip.file(/vbaProject\.bin$/i).length)
        throw new Error('Cấu trúc DOCX không hợp lệ');
    } else if (data.subarray(0, 8).toString('hex') !== 'd0cf11e0a1b11ae1') {
      throw new Error('Tệp không đúng định dạng DOC');
    }
    const file = id + '-' + (files.length + 1) + (docx ? '.docx' : '.doc');
    const path = join(output, file);
    const hash = sha256(data);
    if (!existsSync(path)) writeFileSync(path, data, { flag: 'wx' });
    else if (sha256(readFileSync(path)) !== hash) throw new Error('Nguồn đã thay đổi, cần đối chiếu ' + file);
    files.push({ file, name, url, sha256: hash });
  }
  const record = { code, page, issued, effective, fetchedAt: new Date().toISOString(), files };
  writeFileSync(join(output, id + '.json'), JSON.stringify(record, null, 2) + '\n');
  console.log(code, files.length, 'tệp Word');
}

async function main(args: string[]) {
  if (args.length && args.length !== 2)
    throw new Error('Cách dùng: node --import tsx scripts/forms/fetch.ts [số-hiệu URL]');
  mkdirSync(output, { recursive: true });
  for (const [code, page] of args.length ? [args] : sources) await download(code, page);
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
