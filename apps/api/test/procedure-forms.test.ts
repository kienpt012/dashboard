import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { PROCEDURE_FORM_STATE, ProcedureFormRegistry, ProcedureFormsController, type ReadProcedureFormState } from '../src/procedure-forms';
import { RateLimitService } from '../src/rate-limit';

const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const source = Buffer.from('Văn bản gốc');
const template = Buffer.from('PK\x03\x04Tệp mẫu');
const code = '1.000001';
const name = 'Thủ tục thử nghiệm';
const paper = { name: 'Tờ khai theo Mẫu số 01', original: 1, copy: 0 };
const use = { procedure: code, title: name, row: paper.name };
const group = { name: '', documents: [paper] };
const procedure = { code, name, state: 'UPDATED', detail: { dossiers: [group] } };
const version = '2026-12-23';
const form = {
  id: 'mau-1', title: 'Tờ khai thử nghiệm', version, validFrom: version, validTo: null,
  files: { source: digest(source), template: digest(template) }, uses: [use],
};

function fixture(t: TestContext) {
  const root = realpathSync(join(__dirname, '../../../scripts/forms'));
  const data = mkdtempSync(join(root, '.api-'));
  t.after(() => {
    const dir = realpathSync(data);
    assert.equal(dirname(dir), root);
    assert.match(basename(dir), /^\.api-\w{6}$/);
    rmSync(dir, { recursive: true });
  });
  mkdirSync(join(data, 'procedures'));
  const file = join(data, 'procedures/catalog.json.gz');
  let modified = 1700000000;
  const publish = (...items: typeof procedure[]) => {
    writeFileSync(file, gzipSync(JSON.stringify({ items })));
    utimesSync(file, ++modified, modified);
  };
  publish(procedure);
  const install = (overrides: Record<string, unknown> = {}) => {
    const declaration = { ...form, ...overrides };
    const dir = join(data, 'forms', declaration.id, declaration.version);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'form.json'), JSON.stringify(declaration));
    writeFileSync(join(dir, 'source.docx'), source);
    writeFileSync(join(dir, 'template.docx'), template);
    return dir;
  };
  let day = version;
  const start = async (state?: ReadProcedureFormState) => {
    class TestModule {}
    Module({
      controllers: [ProcedureFormsController],
      providers: [
        RateLimitService,
        { provide: ProcedureFormRegistry, useValue: new ProcedureFormRegistry(data, () => day) },
        ...(state ? [{ provide: PROCEDURE_FORM_STATE, useValue: state }] : []),
      ],
    })(TestModule);
    const app = await NestFactory.create(TestModule, { logger: false });
    t.after(() => app.close());
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/public/procedures/forms/';
    return (path: string, etag?: string, method = 'GET') =>
      fetch(base + path, { method, headers: etag ? { 'If-None-Match': etag } : {} });
  };
  return { install, start, publish, on: (date: string) => { day = date; } };
}

test('GET công khai trả đúng tệp và khai báo, hỗ trợ ETag và HEAD, không phục vụ đường dẫn tuỳ ý', async t => {
  const f = fixture(t);
  f.install();
  const get = await f.start();
  const list = await get('for/' + code);
  assert.deepEqual(await list.json(), [{ id: form.id, title: form.title, rows: ['0-0'] }]);
  assert.equal((await get('for/' + code, list.headers.get('etag')!)).status, 304);
  const json = await get(form.id);
  assert.match(json.headers.get('content-type')!, /^application\/json/);
  assert.match(json.headers.get('cache-control')!, /must-revalidate/);
  assert.deepEqual(await json.json(), form);
  const path = form.id + '/template?procedure=' + code;
  const response = await get(path);
  const tag = '"' + form.files.template + '"';
  assert.equal(response.headers.get('etag'), tag);
  assert.match(response.headers.get('content-type')!, /wordprocessingml/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), template);
  assert.equal((await get(path, '"khac", W/' + tag)).status, 304);
  assert.equal((await get(form.id, tag)).status, 200);
  const head = await get(path, undefined, 'HEAD');
  assert.equal(head.headers.get('content-length'), String(template.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  for (const route of ['khong-co', '..%2Fnguon', 'mau-1/source.docx', 'mau-1?procedure=9.999999',
    'mau-1/template?procedure=', path + '&procedure=9.999999']) {
    assert.equal((await get(route)).status, 404, route);
  }
});

test('đúng tên, toàn văn, số lượng, duy nhất trong từng trường hợp và kiểm lại khi danh mục đổi', async t => {
  const f = fixture(t);
  const alternate = { ...paper, name: 'Đề nghị theo Mẫu số 01', copy: 1 };
  f.install({ uses: [use, { ...use, row: alternate.name, copy: 1 }] });
  f.publish({ ...procedure, detail: { dossiers: [
    group, { name: 'Lưu ý', documents: [paper] }, { name: '', documents: [paper, alternate] },
    { name: '', documents: [{ ...paper, name: 'Khác' }, alternate] },
    { name: '', documents: [{ ...paper, name: ' - TỜ  khai theo Mẫu số 01'.normalize('NFD') }] },
  ] } });
  const get = await f.start();
  assert.deepEqual((await (await get('for/' + code)).json())[0].rows, ['0-0', '3-1', '4-0']);
  for (const item of [
    { ...procedure, name: name + ' khác' }, { ...procedure, state: 'INACTIVE' },
    ...[[paper, paper], [{ ...paper, name: paper.name + 'a' }], [{ ...paper, copy: 1 }],
      [{ ...paper, original: 0 }]].map(documents => ({ ...procedure, detail: { dossiers: [{ name: '', documents }] } })),
  ]) {
    f.publish(item);
    const [summary] = await (await get('for/' + code)).json();
    assert.deepEqual(summary.rows, []);
    assert.match(summary.reason, /đối chiếu/);
    assert.equal((await get(form.id)).status, 423);
    assert.equal((await get(form.id + '/template', '*')).status, 423);
  }
});

test('băm cả tệp gốc và tệp mẫu, cô lập phiên bản hỏng', async t => {
  const f = fixture(t);
  f.install();
  for (const part of ['source', 'template']) {
    const dir = f.install({ id: part });
    writeFileSync(join(dir, part + '.docx'), Buffer.concat([template, Buffer.from('khác')]));
  }
  const get = await f.start();
  const forms = await (await get('for/' + code)).json();
  assert.equal(forms.length, 3);
  assert.equal((await get(form.id)).status, 200);
  for (const id of ['source', 'template']) {
    assert.match(forms.find((entry: { id: string }) => entry.id === id).reason, /tệp mẫu/i);
    assert.equal((await get(id)).status, 423);
    assert.equal((await get(id + '/template')).status, 423);
  }
});

test('ngày đầu, ngày cuối, mẫu chưa có hiệu lực và không mở lại bản trước khi bản mới hết hạn', async t => {
  const f = fixture(t);
  f.install();
  f.install({ version: '2026-12-24', validFrom: '2026-12-24', validTo: '2026-12-25' });
  const get = await f.start();
  f.on('2026-12-22');
  assert.equal((await get(form.id)).status, 423);
  f.on(version);
  assert.equal((await (await get(form.id)).json()).version, version);
  for (const day of ['2026-12-24', '2026-12-25']) {
    f.on(day);
    assert.equal((await (await get(form.id)).json()).version, '2026-12-24');
  }
  f.on('2026-12-26');
  assert.match((await (await get('for/' + code)).json())[0].reason, /hết hiệu lực/);
  assert.equal((await get(form.id + '/template')).status, 423);
});

test('trạng thái ngoài được kiểm tra trước cả 304, lỗi kết nối không mở khoá', async t => {
  const f = fixture(t);
  f.install();
  let state: 'locked' | 'review' | 'active' | 'error' = 'active';
  const get = await f.start(async (id, date, proc) => {
    assert.deepEqual([id, date, proc], [form.id, version, code]);
    if (state === 'error') throw new Error('Gián đoạn');
    return { state, reason: state === 'locked' ? 'Đang thay mẫu' : undefined };
  });
  const tag = (await get(form.id)).headers.get('etag')!;
  assert.equal((await get(form.id, tag)).status, 304);
  state = 'locked';
  const [locked] = await (await get('for/' + code)).json();
  assert.equal(locked.reason, 'Đang thay mẫu');
  assert.deepEqual(locked.rows, ['0-0']);
  assert.equal((await get(form.id, tag)).status, 423);
  state = 'review';
  assert.equal((await get(form.id + '/template', '*')).status, 423);
  state = 'error';
  assert.equal((await get(form.id)).status, 423);
  state = 'active';
  assert.equal((await get(form.id, tag)).status, 304);
});
