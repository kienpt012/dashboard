import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import JSZip from 'jszip';
import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import QRCode from 'qrcode';
import { applicable, narrow } from '../../apps/web/src/pages/procedures/forms/declarations';
import { planFor } from '../../apps/web/src/pages/procedures/forms/dossier';
import { mappedEditor } from '../../apps/web/src/pages/procedures/forms/editor';
import { evaluate, fillWord, only, parseForm } from '../../apps/web/src/pages/procedures/forms/engine';
import { isoDate } from '../../apps/web/src/pages/procedures/forms/schema';
import { formId, today, type Values } from '../../apps/web/src/pages/procedures/forms/model';
import { fillTemplate } from '../../apps/web/src/pages/procedures/forms/word';
import type { Procedure } from '../../apps/web/src/pages/procedures/types';
import { preview } from './preview';

/**
 * Điền trọn từng mẫu trên trình duyệt thật bằng dữ liệu giả và khẳng định dữ liệu không rời trang.
 * Cách dùng: npm run qa:forms -- [mã mẫu[@mã thủ tục][#bộ dữ liệu]…] [thư mục ảnh chụp].
 * Không ghi mã mẫu thì kiểm tra tất cả. Không ghi bộ dữ liệu thì lấy bộ đầu tiên hợp với thủ tục. Ví dụ: tgxh-1@1.014027 tgxh-1#2.
 */
const password = 'mat-khau-dau-vet-2026';
const root = join(__dirname, '../../apps/api/data/forms');
const mapped: { id: string; procedures: string[] }[] = JSON.parse(readFileSync(join(root, '../mapped-forms.json'), 'utf8'));
const ids = [...readdirSync(root), ...mapped.map(form => form.id)];
const pick = (name: string) => {
  const [, id, code, sample] = /^([a-z0-9-]+)(?:@([\d.]+))?(?:#(\d+))?$/.exec(name) ?? [];
  return ids.includes(id) ? { id, code, index: sample ? Number(sample) - 1 : undefined } : undefined;
};
const chosen = process.argv.slice(2).filter(pick);
const shots = process.argv.slice(2).find(name => !pick(name));
const { items }: { items: Procedure[] } = JSON.parse(
  gunzipSync(readFileSync(join(root, '../procedures/catalog.json.gz'))).toString('utf8'));
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });

function load(id: string) {
  const versions = readdirSync(join(root, id)).sort();
  const dir = join(root, id, versions.filter(v => v <= today()).at(-1) ?? versions[0]);
  const form = parseForm(JSON.parse(readFileSync(join(dir, 'form.json'), 'utf8')));
  const template = Uint8Array.from(readFileSync(join(dir, 'template.docx'))).buffer;
  const samples: Values[] = JSON.parse(readFileSync(join(dir, 'samples.json'), 'utf8'));
  return { form, template, samples };
}
type Form = ReturnType<typeof load>['form'];

function marked(form: Form, samples: Values[], index?: number) {
  const sample = index === undefined ? samples.find(s => !evaluate(form, s).issues.length) : samples[index];
  assert(sample, 'Không có bộ dữ liệu hợp với thủ tục của mẫu ' + form.id);
  // Thay chữ bằng giá trị đánh dấu, không trùng với bất kỳ nội dung nào của trang.
  const values = { ...sample };
  for (const { key, kind } of evaluate(form, values).fields) {
    const letters = key.replace(/\d/g, n => 'abcdefghij'[Number(n)]);
    if (!values[key]) continue;
    if (kind === 'text' || kind === 'long' || kind === 'address') values[key] = 'Dauvet ' + key;
    if (kind === 'name') values[key] = 'Dauvet ' + letters;
    if (kind === 'email') values[key] = 'dauvet@example.invalid';
    if (kind === 'phone') values[key] = '0999888777';
    if (kind === 'id') values[key] = '0999' + values[key].slice(4);
  }
  assert.deepEqual(evaluate(form, values).issues, []);
  return values;
}

/** Thủ tục và trường hợp đầu tiên có dòng giấy tờ dùng mẫu này. */
function locate(form: Form, code?: string) {
  for (const { procedure } of form.uses) {
    if (code && code !== procedure) continue;
    const item = items.find(i => i.code === procedure && ['ACTIVE', 'UPDATED'].includes(i.state));
    if (!item) continue;
    const { groupOptions } = planFor(item, null, 'paper');
    for (const option of groupOptions.length ? groupOptions : [undefined]) {
      const row = planFor(item, option?.index ?? null, 'paper').rows.find(r => applicable(form, item, r.key));
      if (row) return { item, code: item.code, row: row.key, option: option && groupOptions.indexOf(option) + 1 };
    }
  }
  throw new Error('Không thủ tục nào có dòng giấy tờ dùng mẫu ' + form.id);
}

/** Mẫu ánh xạ bằng mã không có bộ dữ liệu riêng: điền giá trị đánh dấu vào từng ô, theo đúng cách trang thêm bớt ô. */
const dates: Record<string, Values> = {
  tk01: { fatherDate: '1960-03-04', motherDate: '1960-03-04' },
  'ht-1': { childDate: '2026-12-01', regDate: '2020-05-06' },
  'ht-3': { deathDate: '2026-11-20', regDate: '2026-11-20' },
};
function markMapped(id: string, code: string) {
  const item = items.find(i => i.code === code)!;
  const { groupOptions } = planFor(item, null, 'paper');
  for (const option of groupOptions.length ? groupOptions : [undefined]) {
    const row = planFor(item, option?.index ?? null, 'paper').rows.find(r => r.form);
    if (!row) continue;
    const editor = mappedEditor(code, item.name, option?.label);
    const order: string[] = [];
    let values: Values = {};
    for (;;) {
      const fields = editor.view(values).sections.flatMap(section => section.fields);
      const next = fields.find(f => !order.includes(f.key));
      if (!next) break;
      const { key, kind, choices } = next;
      order.push(key);
      // Người yêu cầu có số định danh, người khác dùng giấy tờ khác để các ô địa chỉ, dân tộc, quốc tịch cùng hiện.
      if (kind === 'id' && key !== 'applicantId' && fields.some(f => f.key === key.replace(/Id$/, 'Other'))) continue;
      values = editor.change(values, key, choices ? key === 'members' ? '1' : choices.at(-1)!
        : kind === 'date' ? dates[id]?.[key] ?? { signDate: today(), childDate: '2009-12-01', deathDate: '2009-11-20', regDate: '2010-05-06', passportIssued: '2021-06-15' }[key] ?? '1985-03-04'
          : kind === 'time' ? '08:30' : kind === 'count' ? '2' : kind === 'id' ? '0999' + String(order.length).padStart(8, '0')
            : key === 'phone' ? '0999888777' : key === 'email' ? 'dauvet@example.invalid' : 'Dauvet ' + key.replace(/\d/g, n => 'abcdefghij'[Number(n)]));
    }
    assert.deepEqual(editor.view(values).issues, [], id);
    return { place: { item, code, row: row.key, option: option && groupOptions.indexOf(option) + 1 }, editor, order, values };
  }
  throw new Error('Không có dòng giấy tờ dùng mẫu ' + id);
}

/** Mỗi nhóm mẫu dùng phiên trình duyệt riêng, chung một máy chủ xem thử. */
async function check(browser: Browser, url: string, forms: string[]) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const secrets = new Set([password]);
  const leaks: string[] = [];
  const inspect = (place: string, content: string) => {
    const forms = [content];
    try { forms.push(decodeURIComponent(content.replaceAll('+', ' '))); } catch { /* Không phải chuỗi mã hoá URL. */ }
    for (const text of forms) for (const secret of secrets) if (text.includes(secret)) leaks.push(place);
  };
  let requests = 0;
  context.on('request', request => {
    requests++;
    inspect(request.method() + ' ' + new URL(request.url()).pathname,
      [request.url(), JSON.stringify(request.headers()), request.postDataBuffer()?.toString('utf8') ?? ''].join('\n'));
  });
  context.on('console', message => inspect('console', message.text()));
  const problems: string[] = [];
  context.on('weberror', error => {
    const { message } = error.error();
    inspect('lỗi trang', message);
    // Máy chủ xem thử tắt kênh tải lại nên bộ nạp của Vite luôn báo lỗi này.
    if (message !== 'WebSocket closed without opened.') problems.push(message);
  });
  await context.addInitScript(() => {
    if (location.protocol.startsWith('http')) localStorage.setItem('ioc_theme', 'system');
  });
  const page = await context.newPage();
  page.on('websocket', socket => socket.on('framesent', frame => inspect('websocket', String(frame.payload))));
  page.setDefaultTimeout(20000);
  const field = (key: string) => page.locator('[data-field="' + key + '"]');
  const storage = async () => inspect('bộ nhớ trình duyệt', await page.evaluate(async () => {
    const databases = await Promise.all((await indexedDB.databases()).map(info => new Promise(done => {
      const open = indexedDB.open(info.name!);
      open.onerror = () => done('');
      open.onsuccess = () => {
        const db = open.result;
        const names = [...db.objectStoreNames];
        if (!names.length) return done('');
        const read = names.map(name => new Promise(next => {
          const all = db.transaction(name).objectStore(name).getAll();
          all.onsuccess = () => next(all.result);
          all.onerror = () => next('');
        }));
        void Promise.all(read).then(rows => { db.close(); done(rows); });
      };
    })));
    const cached: string[] = [];
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) cached.push(request.url);
    return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, databases, cached, history.state, document.cookie, location.href]);
  }));
  const shot = async (name: string) => {
    if (!shots) return;
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, name + '.png'), fullPage: true });
  };
  // Thanh đầu trang đổi bố cục sau khi thu cửa sổ, chỉ tính là tràn nếu không hết sau 2 giây.
  const layout = async () => {
    const fits = await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, undefined, { timeout: 2000 })
      .then(() => true, () => false);
    if (fits) return;
    assert.fail('Trang bị tràn ngang: ' + await page.evaluate(() => {
      const edge = (node: Element) => node.getBoundingClientRect().right + scrollX;
      const [widest] = [...document.body.querySelectorAll('*')].sort((a, b) => edge(b) - edge(a));
      return widest.tagName.toLowerCase() + '.' + [...widest.classList].join('.') + ' tới ' + Math.round(edge(widest)) + '/' + innerWidth + ' px';
    }));
  };
  const visit = async ({ code, row, option }: ReturnType<typeof locate>) => {
    const response = await page.request.post(url + '/api/public/procedures/search', { data: { q: code } });
    const item = (await response.json()).items[0];
    assert.equal(item.code, code);
    await page.goto(url + '/thu-tuc?ho-so=' + item.id);
    await page.locator('.ds-option > button, .ds-paper, .gs-picker').first().waitFor();
    if (option) await page.locator('.ds-option > button').filter({ hasText: new RegExp('^' + String(option).padStart(2, '0')) }).click();
    const picker = page.locator('.gs-picker');
    if (await picker.count()) {
      await picker.getByRole('button', { name: /^Giữ (?:các nhóm chính|tất cả nhóm)$/ }).click();
      const self = picker.getByRole('radio', { name: 'Tự thực hiện' });
      if (await self.count()) await self.check();
      const reason = picker.getByLabel('Lý do không áp dụng các nhóm trên');
      if (await reason.count()) await reason.fill('Tự nộp hồ sơ');
      // Ô xác nhận chỉ có khi trường hợp đã chọn bỏ bớt nhóm giấy tờ.
      const sure = picker.locator('.gs-submit').getByRole('checkbox');
      if (await sure.count()) await sure.check();
      await picker.getByRole('button', { name: /^Lập danh sách/ }).click();
    }
    return page.locator('[data-row="' + row + '"]');
  };
  const fill = async (form: Form, values: Values) => {
    for (const f of evaluate(form, values).fields) {
      const { key, choices, kind, partial } = f;
      if (!values[key] || only(f)) continue;
      const input = field(key);
      await input.evaluate(node => { const more = node.closest('details'); if (more) more.open = true; });
      if (kind === 'month' || partial && !isoDate(values[key])) {
        const [year, month = ''] = values[key].split('-');
        const box = page.locator('.pf-partial').filter({ has: input });
        if (partial) await box.getByRole('checkbox').check();
        await input.fill(year);
        await box.getByRole('combobox').selectOption(month);
      } else if (choices) await input.selectOption(values[key]);
      else if (await input.inputValue() !== values[key]) await input.fill(values[key]);
    }
    for (const f of evaluate(form, values).fields) {
      const { key, kind, partial } = f;
      const value = values[key] ?? '';
      if (only(f)) {
        assert.equal(await field(key).textContent(), only(f), key);
        continue;
      }
      const [year, month = ''] = value.split('-');
      const parts = kind === 'month' || partial && !!value && !isoDate(value);
      assert.equal(await field(key).inputValue(), parts ? year : value, key);
      if (parts) assert.equal(await page.locator('.pf-partial').filter({ has: field(key) }).getByRole('combobox').inputValue(), month, key);
    }
  };

  /** Tải bản nháp Word, so với tệp dựng riêng rồi gắn tờ khai vào hồ sơ. */
  const finish = async (id: string, row: string, filled: () => Promise<ArrayBuffer>) => {
    await button(page, 'Kiểm tra và tải Word').click();
    const dialog = page.getByRole('dialog');
    const downloaded = page.waitForEvent('download');
    await button(dialog, 'Tải bản nháp Word').click();
    const file = await downloaded;
    assert.equal(file.suggestedFilename(), 'To-khai-' + id + '.docx');
    const read = async (data: Buffer | ArrayBuffer) => (await JSZip.loadAsync(data)).file('word/document.xml')!.async('string');
    const xml = await read(readFileSync(await file.path()));
    assert(xml.includes('Dauvet') || xml.includes('DAUVET'), 'Tệp Word chưa có dữ liệu');
    assert.equal(xml, await read(await filled()));
    await dialog.getByRole('checkbox').check();
    await button(dialog, 'Tạo và gắn vào hồ sơ').click();
    await page.locator('[data-row="' + row + '"][data-state="generated"]').waitFor();
    await storage();
  };

  for (const name of forms) {
    const { id, code, index } = pick(name)!;
    const old = mapped.find(form => form.id === id);
    if (old) {
      const { place, editor, order, values } = markMapped(id, code ?? old.procedures[0]);
      const shown = editor.view(values).sections.flatMap(section => section.fields);
      for (const { key, kind, choices } of shown) {
        if (values[key] && !choices && !['date', 'time', 'count'].includes(kind ?? '')) secrets.add(values[key]);
      }
      await button(await visit(place), 'Điền tờ khai').click();
      await page.locator('.pf-session').waitFor();
      for (const key of order) {
        const f = shown.find(x => x.key === key);
        if (!f || !values[key]) continue;
        if (f.choices) await field(key).selectOption(values[key]);
        else await field(key).fill(values[key]);
      }
      for (const { key } of shown) assert.equal(await field(key).inputValue(), values[key] ?? '', id + ' ' + key);
      await layout();
      await page.setViewportSize({ width: 390, height: 844 });
      await layout();
      await shot(id + '-390');
      await page.setViewportSize({ width: 1280, height: 900 });
      const template = readFileSync(join(__dirname, '../../apps/web/public/procedure-forms', id + '.docx'));
      await finish(id, place.row, () => fillTemplate(Uint8Array.from(template).buffer, formId(place.code, place.item.name), values));
      console.log(id, 'đạt');
      continue;
    }
    const { form: full, samples, template } = load(id);
    const place = locate(full, code);
    const form = narrow(full, place.item, place.row);
    const values = marked(form, samples, index);
    for (const { key, kind } of evaluate(form, values).fields) {
      if (values[key] && !['choice', 'date', 'month', 'year', 'count'].includes(kind)) secrets.add(values[key]);
    }
    const row = await visit(place);
    const option = full.uses.find(u => u.procedure === place.code)?.option;
    if (option) await row.getByRole('radio', { name: option, exact: true }).check();
    await button(row, 'Điền tờ khai').click();
    await page.locator('.pf-session').waitFor();
    if (id === 'hkd-1') {
      // Ô trống không báo lỗi khi chưa kiểm tra, ô sai được báo cạnh ô.
      assert.equal(await page.locator('.pf-error').count(), 0);
      await field('ownerId').fill('12');
      await page.locator('#pf-note-ownerId.pf-error').waitFor();
      await field('ownerId').fill('');
      const [year, month, day] = values.ownerDate.split('-');
      const card = [values.ownerId, '', values.ownerName, day + month + year, values.ownerGender, 'Dauvet dia chi the', '01012023'].join('|');
      secrets.add('Dauvet dia chi the');
      await button(page, 'Quét QR căn cước').first().click();
      await page.locator('input[type=file]').first().setInputFiles({ name: 'the.png', mimeType: 'image/png', buffer: await QRCode.toBuffer(card, { width: 480 }) });
      await button(page, 'Đồng ý điền thông tin').click();
      // Hộp thoại trả con trỏ về nút quét khi đóng xong.
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      assert.equal(await field('ownerName').inputValue(), values.ownerName);
      await page.locator('.pf-card-data').getByText('Dauvet dia chi the').waitFor();
      // Mục gập mở được bằng bàn phím.
      const more = page.locator('details.pf-more');
      assert.equal(await more.getAttribute('open'), null);
      await more.locator('summary').focus();
      await page.keyboard.press('Enter');
      await field('interrupted').waitFor({ state: 'visible' });
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-field')), 'interrupted');
      // Thiếu ô bắt buộc thì không gắn được.
      await button(page, 'Kiểm tra và tải Word').click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('.ds-issues').waitFor();
      assert(await button(dialog, 'Tạo và gắn vào hồ sơ').isDisabled());
      await dialog.locator('.ds-issues button').first().click();
      await page.locator('small.pf-error').first().waitFor();
    }
    await fill(form, values);
    await layout();
    await page.evaluate(() => { window.scrollTo(0, 0); document.documentElement.style.scrollBehavior = 'auto'; });
    await shot(id + '-sang');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('html[data-theme="dark"]').waitFor({ state: 'attached' });
    await shot(id + '-toi');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 390, height: 844 });
    await layout();
    await shot(id + '-390');
    await page.setViewportSize({ width: 1280, height: 900 });

    await finish(id, place.row, () => fillWord(form, template, values));

    if (id === 'hkd-1') {
      await button(page, 'Lưu hồ sơ có mật khẩu').click();
      const inputs = page.getByRole('dialog').locator('input[type=password]');
      await inputs.first().fill(password);
      await inputs.last().fill(password);
      const saving = page.waitForEvent('download');
      await button(page, 'Tải tệp có mật khẩu').click();
      const saved = readFileSync(await (await saving).path());
      await page.goto(url + '/thu-tuc');
      await button(page, 'Mở hồ sơ đã lưu').click();
      await page.getByRole('dialog').locator('input[type=file]').setInputFiles({ name: 'ban-luu.hoso', mimeType: 'application/octet-stream', buffer: saved });
      await inputs.fill(password);
      await button(page, 'Mở và kiểm tra').click();
      await button(page, 'Tiếp tục hồ sơ').click();
      await page.locator('[data-row="0-0"][data-state="draft"]').waitFor();
      await button(page, 'Điền tiếp').click();
      for (const { key } of evaluate(form, values).fields) assert.equal(await field(key).inputValue(), values[key] ?? '', key);
      await button(page, 'Xóa thông tin').click();
      await button(page, 'Xóa tờ khai').click();
      await page.getByText('Đã xóa dữ liệu tờ khai.').waitFor();
      assert.equal(await field('ownerId').inputValue(), '');
      await storage();
    }
    console.log(id, 'đạt');
  }

  // Mẫu bị khoá không có nút điền, chỉ ghi lý do.
  await page.route('**/public/procedures/forms/for/1.001612', route => route.fulfill({
    json: [{ id: 'hkd-1', title: 'Giấy đề nghị đăng ký hộ kinh doanh', rows: ['0-0'], reason: 'Mẫu đang chờ rà soát.' }],
  }));
  const locked = await visit(locate(load('hkd-1').form));
  await locked.getByText('Chưa điền trực tiếp được tờ khai này. Mẫu đang chờ rà soát.').waitFor();
  assert.equal(await button(locked, 'Điền tờ khai').count(), 0);
  assert.equal(await locked.getByText('Gắn tệp').count(), 1);
  await shot('khoa');
  assert.deepEqual(problems, []);
  assert.deepEqual(leaks, [], 'Dữ liệu nhập xuất hiện ngoài tờ khai');
  // Đối chứng: cố ý làm lộ một giá trị giả để chắc chắn bộ kiểm tra bắt được.
  const probe = [...secrets].at(-1)!;
  await page.evaluate(async value => {
    sessionStorage.setItem('doi-chung', value);
    console.log(value);
    await fetch('/api/public/locality?q=' + encodeURIComponent(value));
  }, probe);
  await storage();
  assert.deepEqual([...new Set(leaks)].sort(), ['GET /api/public/locality', 'bộ nhớ trình duyệt', 'console']);
  await context.close();
  return { requests, secrets: secrets.size };
}

async function main() {
  if (shots) mkdirSync(shots, { recursive: true });
  const executable = process.env.QA_CHROMIUM_PATH;
  const [server, browser] = await Promise.all([preview(), chromium.launch(executable ? { executablePath: executable }
    : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' })]);
  try {
    const list = chosen.length ? chosen : ids;
    const lanes = Math.min(4, list.length);
    const results = await Promise.all(Array.from({ length: lanes }, (_, lane) =>
      check(browser, server.url, list.filter((_, i) => i % lanes === lane))));
    const sum = (key: 'requests' | 'secrets') => results.reduce((total, r) => total + r[key], 0);
    console.log('Đã kiểm tra', sum('requests'), 'yêu cầu mạng,', sum('secrets'), 'giá trị đánh dấu không rời trang.');
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
