import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pdfRange, ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';

test('PDF byte ranges are inclusive and bounded by the actual file', () => {
  assert.deepEqual(pdfRange('bytes=0-0', 10), { start: 0, end: 0 });
  assert.deepEqual(pdfRange('bytes=3-12', 10), { start: 3, end: 9 });
  assert.deepEqual(pdfRange('bytes=9-', 10), { start: 9, end: 9 });
  assert.deepEqual(pdfRange('bytes=-4', 10), { start: 6, end: 9 });
  assert.deepEqual(pdfRange('bytes=-99', 10), { start: 0, end: 9 });
  for (const range of ['bytes=-', 'bytes=5-3', 'bytes=10-', 'bytes=-0', 'bytes=0-1,6-9',
    'bytes=-1-2', 'bytes=2.2-3', 'bytes=9007199254740992-', 'pages=0-1']) {
    assert.equal(pdfRange(range, 10), null, range);
  }
});

test('official attachments use an allowlist, support PDF.js and leave regular downloads intact', async t => {
  // tsx does not emit TypeScript's constructor metadata.
  Reflect.defineMetadata('design:paramtypes', [RateLimitService], ProceduresController);
  class TestModule {}
  Module({ controllers: [ProceduresController], providers: [RateLimitService] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  t.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()) + '/public/procedures';
  const get = (path: string, headers?: Record<string, string>, method = 'GET') =>
    fetch(base + path, { method, headers });
  for (const url of ['/pdf/invalid', '/pdf/' + 'f'.repeat(64), '/attachment/' + 'f'.repeat(64) + '/js']) {
    const response = await get(url);
    assert.equal(response.status, 404);
    await response.text();
  }

  const doc = await (await get('/laws/cp-220739')).json();
  const [pdf] = doc.files;
  assert(pdf.url.endsWith('.pdf'));
  if (!pdf.hash) {
    assert.equal(pdf.size, null);
    assert.equal(pdf.download, null);
    t.diagnostic('PDF volume absent. External URL is available.');
    return;
  }
  assert(pdf.size > 0);
  assert.equal(pdf.download, '/pdf/' + pdf.hash);
  const head = await get(pdf.download, {}, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(pdf.size));
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(head.headers.get('content-type'), 'application/pdf');
  assert.match(head.headers.get('content-disposition')!, /^attachment; .*\.pdf"$/);
  assert.equal((await head.arrayBuffer()).byteLength, 0);

  const full = await get(pdf.download);
  assert.equal(full.status, 200);
  const bytes = Buffer.from(await full.arrayBuffer());
  assert.equal(bytes.length, pdf.size);
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const chunk = await get(pdf.download, { Range: 'bytes=30-59' });
  assert.equal(chunk.status, 206);
  assert.equal(chunk.headers.get('content-range'), 'bytes 30-59/' + pdf.size);
  assert.equal(chunk.headers.get('content-length'), '30');
  assert.deepEqual(Buffer.from(await chunk.arrayBuffer()), bytes.subarray(30, 60));

  const suffix = await get(pdf.download, { Range: 'bytes=-40' });
  assert.equal(suffix.status, 206);
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), bytes.subarray(-40));
  const stale = await get(pdf.download, { Range: 'bytes=0-9', 'If-Range': '"stale"' });
  assert.equal(stale.status, 200);
  assert.equal((await stale.arrayBuffer()).byteLength, pdf.size);
  const invalid = await get(pdf.download, { Range: 'bytes=' + pdf.size + '-' });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */' + pdf.size);
  assert.equal((await invalid.arrayBuffer()).byteLength, 0);

  for (let i = 0; i < 36; i++) {
    const response = await get(pdf.download, { Range: 'bytes=' + i + '-' + i });
    assert.equal(response.status, 206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(i, i + 1));
  }
  for (const [id, ext] of [['cp-220321', 'docx'], ['cp-220312', 'rar']]) {
    const { files } = await (await get('/laws/' + id)).json();
    const item = files[1];
    if (!item.hash) continue;
    assert.equal(item.download, '/attachment/' + item.hash + '/' + ext);
    const attachment = await get(item.download, {}, 'HEAD');
    assert.equal(attachment.status, 200);
    assert.equal(attachment.headers.get('content-length'), String(item.size));
    assert.equal(attachment.headers.get('x-content-type-options'), 'nosniff');
    assert.match(attachment.headers.get('content-disposition')!, /^attachment; /);
    assert.equal((await get('/pdf/' + item.hash)).status, 404);
  }
});
