import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { Procedure } from '../types';
import { openBackup, saveBackup } from './backup';
import { checkMapped, declarations, FormError, getTemplate } from './declarations';
import { complete, planFor, type Dossier } from './dossier';
import { mappedEditor } from './editor';
import { formId, formSource, passportSource, residenceSource, templates } from './model';
import type { Declaration } from './schema';
import { attachForms } from './useDeclarations';

// Địa chỉ máy chủ lấy từ cấu hình Vite, ở đây dùng địa chỉ giả.
registerHooks({ resolve: (name, context, next) => name === '@/lib/api' ?
  { url: 'data:text/javascript,export const apiBaseUrl = "http://may-chu.thu/api"', shortCircuit: true } : next(name, context) });

const root = fileURLToPath(new URL('../../../../../api/data', import.meta.url));
const pages = fileURLToPath(new URL('../../../../public/procedure-forms', import.meta.url));
const { items }: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync(join(root, 'procedures/catalog.json.gz'))).toString('utf8'));
const lookup = (code: string) => items.find(i => i.code === code)!;
const file = (id: string, name: string) => {
  const [version] = readdirSync(join(root, 'forms', id));
  return readFileSync(join(root, 'forms', id, version, name));
};
const mapped: { id: string; title: string; number: string; issuedBy: { code: string; url: string }; procedures: string[] }[] =
  JSON.parse(readFileSync(join(root, 'mapped-forms.json'), 'utf8'));
const advice = ' Hỏi nơi tiếp nhận về mẫu đang dùng.';
const password = 'mat-khau-thu-2026';
const signal = new AbortController().signal;

/** Máy chủ giả. Đường dẫn không khai báo thì coi như mất kết nối. */
function server(t: TestContext, routes: Record<string, (() => Response) | undefined>) {
  const calls: { path: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const path = String(url).replace('http://may-chu.thu/api/public/procedures/forms/', '');
    calls.push({ path, init });
    const route = routes[path.split('?')[0]];
    if (!route) throw new TypeError('fetch failed');
    return route();
  });
  return calls;
}
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });
const household = lookup('1.001612');
const open = { id: 'hkd-1', title: 'Giấy đề nghị đăng ký hộ kinh doanh', rows: ['0-0'] };
const form = () => new Response(file('hkd-1', 'form.json').toString('utf8'));

test('mẫu bị khoá từ danh sách hoặc bị khoá ngay lúc tải đều hiện lý do, không coi là lỗi đường truyền', async t => {
  const routes: Record<string, (() => Response) | undefined> = { 'for/1.001612': json([open]), 'hkd-1': form };
  const calls = server(t, routes);
  const ready = await declarations(household);
  assert.equal(ready.forms.get('0-0')!.id, 'hkd-1');
  assert.deepEqual([ready.locked.size, ready.failed, ready.mapped], [0, false, undefined]);
  // Trạng thái luôn được hỏi lại máy chủ, không dùng thẳng bản trình duyệt đang giữ.
  assert(calls.every(({ init }) => init?.cache === 'no-cache' && init.credentials === 'omit'));

  routes['for/1.001612'] = json([{ ...open, reason: 'Mẫu đang chờ rà soát theo văn bản 901/2026/TT-BTC.' }]);
  const locked = await declarations(household);
  assert.deepEqual([locked.forms.size, locked.locked.get('0-0'), locked.failed],
    [0, 'Mẫu đang chờ rà soát theo văn bản 901/2026/TT-BTC.' + advice, false]);

  routes['for/1.001612'] = json([open]);
  routes['hkd-1'] = json({ message: 'Mẫu có lỗi in' }, 423);
  const late = await declarations(household);
  assert.deepEqual([late.forms.size, late.locked.get('0-0'), late.failed], [0, 'Mẫu có lỗi in.' + advice, false]);
});

test('mất kết nối, máy chủ bận thì báo tải lại được, khai báo sai thì không', async t => {
  const routes: Record<string, (() => Response) | undefined> = { 'for/1.001612': json([open]) };
  server(t, routes);
  const lost = await declarations(household);
  assert.deepEqual([lost.failed, lost.locked.get('0-0')], [true, 'Chưa tải được mẫu. Kiểm tra kết nối rồi chọn Tải lại tờ khai.']);
  routes['hkd-1'] = json({ message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.' }, 429);
  const busy = await declarations(household);
  assert.deepEqual([busy.failed, busy.locked.get('0-0')], [true, 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.']);
  routes['hkd-1'] = () => new Response('<html>', { status: 502 });
  assert.deepEqual([(await declarations(household)).failed], [true]);
  routes['hkd-1'] = json({ ...JSON.parse(file('hkd-1', 'form.json').toString('utf8')), id: 'hkd-2' });
  const wrong = await declarations(household);
  assert.deepEqual([wrong.failed, wrong.forms.size, wrong.locked.get('0-0')], [false, 0, 'Chưa đối chiếu được mẫu đang áp dụng.' + advice]);
  delete routes['for/1.001612'];
  await assert.rejects(declarations(household), TypeError);
});

test('tải Word kiểm tra lại mẫu: bị khoá hoặc đã đổi tệp thì dừng và báo cần tải lại trạng thái', async t => {
  const routes: Record<string, (() => Response) | undefined> = {};
  server(t, routes);
  const d: Declaration = JSON.parse(file('hkd-1', 'form.json').toString('utf8'));
  const refused = async (message: string | RegExp, closed: boolean) => assert.rejects(getTemplate(d, '1.001612', signal), (error: unknown) => {
    assert(error instanceof FormError);
    assert.match(error.message, new RegExp(message));
    return error.closed === closed;
  });
  routes['hkd-1/template'] = () => new Response(Uint8Array.from(file('hkd-1', 'template.docx')));
  assert.equal((await getTemplate(d, '1.001612', signal)).byteLength, file('hkd-1', 'template.docx').length);
  routes['hkd-1/template'] = () => new Response('PK tệp khác');
  await refused('thay bằng bản mới', true);
  routes['hkd-1/template'] = json({ message: 'Mẫu có lỗi in' }, 423);
  await refused('^Mẫu có lỗi in\\.' + advice, true);
  routes['hkd-1/template'] = json({ message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.' }, 429);
  await refused('^Bạn thao tác quá nhanh', false);
});

test('mười mẫu có sẵn đều có căn cứ ban hành, đúng thủ tục và đúng tệp đang phát hành', () => {
  assert.deepEqual(mapped.map(m => m.id).sort(), readdirSync(pages).filter(n => n.endsWith('.docx')).map(n => n.slice(0, -5)).sort());
  const source: Record<string, string> = { ct01: residenceSource, tk01: passportSource };
  for (const m of mapped) {
    assert(existsSync(join(pages, m.id + '.docx')), m.id);
    assert.equal(m.issuedBy.url, source[m.id] ?? formSource, m.id);
    for (const code of m.procedures) {
      const item = lookup(code);
      const id = formId(item.code, item.name);
      assert.equal(typeof id === 'number' ? 'ht-' + id : id, m.id, code);
      assert.equal(mappedEditor(code, item.name, undefined).source!.url, m.issuedBy.url);
    }
  }
  // Không sót thủ tục nào đang điền bằng mẫu có sẵn, kể cả thủ tục dùng chung mẫu.
  assert.deepEqual(mapped.flatMap(m => m.procedures).sort(), templates.map(([, code]) => code).sort());
});

test('mẫu có sẵn bị khoá thì dòng tờ khai ngừng điền, nội dung đã nhập vẫn còn', async t => {
  const item = lookup('1.001193');
  const reason = 'Mẫu đang chờ rà soát theo văn bản 950/2026/TT-BTP.';
  const routes: Record<string, (() => Response) | undefined> = {
    'for/1.001193': json([{ id: 'ht-1', title: 'Tờ khai đăng ký khai sinh', rows: [], mapped: true, reason }]),
  };
  const calls = server(t, routes);
  const result = await declarations(item);
  assert.deepEqual([result.mapped, result.locked.size, result.reasons, result.failed], [reason + advice, 0, [], false]);
  const { rows } = planFor(item, null, 'paper');
  const line = rows.find(r => r.form)!;
  const dossier: Dossier = { [line.key]: { status: 'draft', files: [], values: { applicantName: 'Người Thử' } } };
  const after = attachForms(rows, result, dossier).find(r => r.key === line.key)!;
  assert.deepEqual([after.form, after.locked], [false, reason + advice]);
  assert.equal(attachForms(rows, undefined, dossier).find(r => r.key === line.key)!.form, true);

  // Tải Word hỏi trạng thái trước, bị khoá thì không lấy tệp mẫu.
  calls.length = 0;
  await assert.rejects(mappedEditor(item.code, item.name, undefined).word({}, signal), (error: unknown) => error instanceof FormError && error.closed && error.message === reason + advice);
  assert.deepEqual(calls.map(c => c.path), ['for/1.001193?word=ht-1']);
  routes['for/1.001193'] = json([]);
  await checkMapped('ht-1', '1.001193', signal);
  delete routes['for/1.001193'];
  await assert.rejects(checkMapped('ht-1', '1.001193', signal), TypeError);
});

test('dòng nhiều mẫu: mẫu đang điền bị khoá thì vẫn thấy lý do và chọn được mẫu khác', () => {
  const item = lookup('2.000547');
  const d = JSON.parse(file('ht-khac', 'form.json').toString('utf8')) as Declaration;
  const row = { key: '0-0', group: 0, groupName: '', label: 'Tờ khai', counts: '', form: false, portal: false, canSkip: false };
  const result = { item, forms: new Map(), locked: new Map([['0-0', 'Mẫu có lỗi in.' + advice]]), reasons: [], options: new Map([['0-0', [
    { id: 'ht-khac', label: 'Thay đổi hộ tịch', declaration: d }, { id: 'ht-gcks', label: 'Khai sinh', locked: 'Mẫu có lỗi in.' + advice }]]]) };
  const [fresh] = attachForms([row], result, {});
  assert.deepEqual([fresh.form, fresh.declaration, fresh.locked, fresh.options!.length], [true, undefined, undefined, 2]);
  const [stopped] = attachForms([row], result, { '0-0': { status: 'draft', files: [], values: {}, declaration: { ...d, id: 'ht-gcks' } } });
  assert.deepEqual([stopped.form, stopped.declaration, stopped.locked], [true, undefined, 'Mẫu có lỗi in.' + advice]);
  assert.equal(attachForms([row], result, {}, { '0-0': 'ht-khac' })[0].declaration, d);
});

test('tờ khai tạo trước khi khoá không còn tính là đã xong, đối chiếu lại thì được', () => {
  const files = [new File(['x'], 'To-khai.docx')];
  const row = { key: '0-0', group: 0, groupName: '', label: 'Tờ khai', counts: '', form: false, portal: false, canSkip: false, locked: 'Mẫu có lỗi in.' };
  assert.equal(complete({ ...row, form: true }, { status: 'generated', files, values: {} }), true);
  assert.equal(complete(row, { status: 'generated', files, values: {} }), false);
  assert.equal(complete(row, { status: 'verified', files, values: {} }), true);
});

test('bản lưu có tờ khai bị khoá: các mục khác vẫn mở, nói rõ mục chưa mở được', async () => {
  const d = JSON.parse(file('hkd-1', 'form.json').toString('utf8')) as Declaration;
  const { rows } = planFor(household, -1, 'paper');
  const other = rows.find(r => r.key !== '0-0')!;
  const draft: Dossier = { '0-0': { status: 'draft', files: [], values: { ownerName: 'Người Thử' }, declaration: d } };
  const reason = 'Mẫu đang chờ rà soát.' + advice;
  const closed = async () => ({ forms: new Map(), locked: new Map([['0-0', reason]]), reasons: [], failed: false });
  const both = await saveBackup({ item: household, caseId: -1, channel: 'paper', dossier: { ...draft, [other.key]: { status: 'paper', files: [] } } }, password);
  const opened = await openBackup(both, password, async () => household, closed);
  assert.deepEqual(Object.keys(opened.dossier), [other.key]);
  assert.deepEqual(opened.closed, [{ label: rows.find(r => r.key === '0-0')!.label, reason }]);
  const alone = await saveBackup({ item: household, caseId: -1, channel: 'paper', dossier: draft }, password);
  await assert.rejects(openBackup(alone, password, async () => household, closed), /chờ rà soát.*Giữ tệp \.hoso/);
  // Mất kết nối thì không được coi là mẫu đã đổi.
  await assert.rejects(openBackup(both, password, async () => household, async () => ({ ...await closed(), failed: true })), /Kiểm tra kết nối/);
  const again = await openBackup(both, password, async () => household, async () => ({ forms: new Map([['0-0', d]]), locked: new Map(), reasons: [] }));
  assert.equal(again.closed, undefined);
  assert.equal(again.dossier['0-0'].values!.ownerName, 'Người Thử');
});
