// Requires procedures:preview, its local catalogue and an installed Chromium browser.
// All test data is synthetic. No IOC database, real ID or phone is required.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import QRCode from 'qrcode';

// QA_PROCEDURES_ORIGIN trỏ tới bản xem thử ở cổng khác.
const origin = process.env.QA_PROCEDURES_ORIGIN || 'http://127.0.0.1:4179';
const base = origin + '/thu-tuc';
const executable = process.env.QA_CHROMIUM_PATH;
const browser = await chromium.launch(executable ? { executablePath: executable } : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const card = '000000000000||NGƯỜI THỬ|01011995|Nữ|Địa chỉ thử nghiệm|01012023';
const image = await QRCode.toBuffer(card, { width: 480 });
const password = 'test-local-backup-2026';

async function exercise(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(16000);
  const problems = [];
  const requests = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('request', request => {
    const payload = request.url() + (request.postData() || '');
    if (/000000000000|000 000 000 000|NGƯỜI THỬ|Địa chỉ thử nghiệm|test-local-backup|qa-attachment/.test(payload)) problems.push('Private data sent');
    if (request.url().includes('/public/procedures/search')) requests.push(payload);
  });
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const field = key => page.locator('[data-field="' + key + '"]');
  const dialog = page.getByRole('dialog');
  const state = (key, status) => page.locator('[data-row="' + key + '"][data-state="' + status + '"]').waitFor();
  const confirm = async () => {
    assert(await button('Xác nhận', dialog).isDisabled());
    await dialog.getByRole('checkbox').check();
    await button('Xác nhận', dialog).click();
  };
  const layout = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  // Địa chỉ và mọi liên kết tới thủ tục dùng mã, vì Cổng đổi định danh mỗi lần công bố lại.
  const address = () => new URL(page.url()).searchParams.get('ho-so');
  const links = async root => {
    const found = await page.locator(root + ' a[href*="ho-so="]').evaluateAll(all => all.map(a => new URL(a.href).searchParams.get('ho-so')));
    assert(found.length && found.every(code => /^\d\.\d{6}/.test(code)), root + ': ' + found.join(' '));
  };
  try {
    await page.goto(base);
    const q = page.getByRole('textbox', { name: 'Nội dung tra cứu' });
    await page.locator('.pc-row').first().waitFor();
    const before = requests.length;
    await q.fill('000 000 000 000');
    await q.press('Enter');
    await page.locator('.pc-warn').waitFor();
    assert.equal(requests.length, before);
    await q.fill('muon dk tam truu');
    await q.press('Enter');
    const first = page.locator('.pc-row').first();
    await first.getByText('Đăng ký tạm trú', { exact: true }).waitFor();
    await links('.pc-list');
    await first.click();
    await page.getByRole('button', { name: /do thuê, mượn/ }).click();
    await button('Điền tờ khai').click();
    await button('Quét QR căn cước').first().click();
    await page.locator('input[type=file]').first().setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: image });
    await button('Đồng ý điền thông tin').click();
    await button('Kiểm tra và tải Word').click();
    await page.locator('.ds-issues').waitFor();
    assert(await button('Tạo và gắn vào hồ sơ').isDisabled());
    await button('Sửa thông tin').click();
    await field('role').selectOption({ label: 'Là chủ hộ' });
    await field('agency').fill('Cơ quan thử nghiệm');
    await button('Đóng không lưu').click();
    await button('Tiếp tục điền').click();
    assert.equal(await field('agency').inputValue(), 'Cơ quan thử nghiệm');
    await button('Quét QR căn cước').first().click();
    const different = await QRCode.toBuffer(card.replace('000000000000', '000000000002'), { width: 480 });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: different });
    await button('Đồng ý điền thông tin').click();
    await button('Giữ thông tin cũ').click();
    assert.equal(await field('applicantId').inputValue(), '000000000000');
    assert.equal(await field('agency').inputValue(), 'Cơ quan thử nghiệm');
    await button('Dùng địa chỉ này trong đề nghị').click();
    const text = await field('request').inputValue();
    assert(text.includes('Địa chỉ thử nghiệm'));
    const attach = async () => {
      await button('Kiểm tra và tải Word').click();
      await dialog.getByRole('checkbox').check();
      await button('Tạo và gắn vào hồ sơ').click();
      await state('3-0', 'generated');
    };
    await attach();
    await button('Rà soát hồ sơ').click();
    assert(await button('Đã rà soát').isDisabled());
    await button('Đến mục cần xử lý').click();
    await page.waitForSelector('[data-row="3-1"]:focus');
    await page.locator('[data-row="3-1"] input[type=file]').setInputFiles({
      name: 'qa-attachment.png', mimeType: 'image/png', buffer: image,
    });
    await state('3-1', 'attached');
    await button('Đối chiếu tệp').click();
    await confirm();
    await state('3-1', 'verified');
    // Mở văn bản căn cứ khi hồ sơ đang dở: không bị hỏi rời trang, quay lại còn nguyên hồ sơ.
    const code = address();
    await links('.ps');
    await page.locator('.ps-more summary').last().click();
    await page.locator('.ps-more a[href*="van-ban="]').last().click();
    await page.getByRole('link', { name: 'Về hồ sơ đang chuẩn bị' }).click();
    await page.getByRole('tab', { name: 'Căn cứ pháp lý' }).click();
    await page.locator('a[href*="can-cu="]').first().click();
    await button('Về hồ sơ thủ tục').click();
    assert.equal(address(), code);
    await page.getByRole('tab').first().click();
    await state('3-1', 'verified');
    await button('Rà soát hồ sơ').click();
    await button('Đã rà soát').click();
    await page.getByText('Đã tự rà soát · Chưa nộp').waitFor();
    await button('Sửa tờ khai').click();
    await field('agency').fill('Cơ quan thử lần hai');
    await attach();
    await state('3-1', 'attached');
    assert.equal(await page.locator('progress').getAttribute('value'), '1');
    await layout();

    await button('Lưu hồ sơ có mật khẩu').click();
    const inputs = dialog.locator('input[type=password]');
    await inputs.first().fill(password);
    await inputs.last().fill(password);
    const download = page.waitForEvent('download');
    await button('Tải tệp có mật khẩu').click();
    const saved = await download;
    assert(saved.suggestedFilename().endsWith('.hoso'));
    const buffer = await readFile(await saved.path());
    assert(!buffer.includes('qa-attachment') && !buffer.includes('000000000000'));
    await page.goto(base);
    await button('Mở hồ sơ đã lưu').click();
    await dialog.locator('input[type=file]').setInputFiles({ name: saved.suggestedFilename(), mimeType: 'application/octet-stream', buffer });
    await inputs.fill(password + '-wrong');
    await button('Mở và kiểm tra').click();
    await page.getByText(/Mật khẩu chưa đúng/).waitFor();
    await inputs.fill(password);
    await button('Mở và kiểm tra').click();
    await button('Tiếp tục hồ sơ').click();
    await state('3-0', 'draft');
    await state('3-1', 'attached');
    assert.equal(await page.locator('progress').getAttribute('value'), '0');
    await button('Điền tiếp').click();
    assert.equal(await field('request').inputValue(), text);
    assert.equal(await field('agency').inputValue(), 'Cơ quan thử lần hai');
    await field('applicantId').fill('000000000001');
    assert.equal(await field('applicantName').inputValue(), '');
    assert.equal(await field('request').inputValue(), '');
    await page.evaluate(() => {
      const time = Date.now();
      Date.now = () => time + 1801000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByText('Đã xóa hồ sơ và tệp cục bộ của phiên trước.').waitFor();
    assert.equal(await page.locator('.ds-file, .procedure-form').count(), 0);
    assert(!await page.evaluate(() => /000000000000|qa-attachment|test-local-backup/.test(JSON.stringify([localStorage, sessionStorage, history.state]))));

    const events = await (await page.request.get(origin + '/api/public/procedures/events')).json();
    await page.goto(base + '?viec=' + events[0].id);
    await page.locator('.pv .pc-row').first().waitFor();
    await links('.pv');
    const known = await (await page.request.get(origin + '/api/public/procedures/1.001193')).json();
    // Mở bằng định danh, kể cả khi lần tải đầu hỏng và phải thử lại, thì địa chỉ được đổi sang mã.
    const source = '**/procedures/' + known.id;
    await page.route(source, route => route.fulfill({ status: 429, json: { message: 'Quá nhiều lượt' } }));
    await page.goto(base + '?ho-so=' + known.id);
    await button('Thử lại').waitFor();
    await page.unroute(source);
    await button('Thử lại').click();
    await page.waitForURL(url => url.searchParams.get('ho-so') === '1.001193');
    await page.getByLabel('Hình thức nộp', { exact: true }).selectOption('online');
    const row = page.locator('.ds-paper').first();
    await button('Đã kê khai trên cổng', row).waitFor();
    assert.equal(await button('Tôi có bản giấy', row).count(), 0);
    assert.equal(await button('Không áp dụng', row).count(), 0);
    assert.equal(await row.locator('input[type=file]').count(), 0);
    await button('Đã kê khai trên cổng', row).click();
    await confirm();
    await page.waitForSelector('[data-state=portal]');
    await layout();
    const visit = async code => {
      const response = await page.request.post(origin + '/api/public/procedures/search', { data: { q: code } });
      const result = (await response.json()).items[0];
      assert.equal(result.code, code);
      await page.goto(base + '?ho-so=' + code);
    };
    const choose = text => page.locator('.ds-option > button').filter({ hasText: text }).first().click();
    await visit('1.001612');
    await choose('Tự thực hiện');
    await page.waitForSelector('.ds-paper');
    assert.equal(await page.locator('.ds-paper').count(), 2);
    await button('Đổi trường hợp').click();
    await choose('Ủy quyền cho tổ chức');
    await page.waitForSelector('[data-row="2-0"]');
    assert.equal(await page.locator('.ds-paper').count(), 4);
    await page.getByLabel('Lọc theo nhóm giấy tờ').selectOption('2');
    assert.equal(await page.locator('.ds-paper').count(), 2);
    assert.equal(await page.locator('progress').getAttribute('max'), '4');
    await button('Rà soát hồ sơ').click();
    assert(await button('Đã rà soát').isDisabled());
    await button('Đến mục cần xử lý').first().click();
    await page.waitForSelector('[data-row="0-0"]:focus');
    await layout();

    await visit('1.001667');
    await choose('Điều trị nội trú');
    await page.waitForSelector('.ds-alternatives');
    assert.equal(await page.locator('.ds-paper').count(), 1);
    assert.equal(await button('Tôi có bản giấy').count(), 0);
    await page.getByRole('radio', { name: /Giấy ra viện/ }).check();
    await button('Tôi có bản giấy').click();
    await confirm();
    await state('1-0', 'paper');
    await button('Rà soát hồ sơ').click();
    assert(await button('Đã rà soát').isDisabled());
    const printout = await page.locator('.ds-print').textContent();
    assert(printout.includes('01B-HSB') && printout.includes('Giấy ra viện') && !printout.includes('Tóm tắt hồ sơ bệnh án'));
    await dialog.getByRole('checkbox').check();
    await button('Đã rà soát').click();
    await page.getByText('Đã tự rà soát · Chưa nộp').waitFor();

    await visit('1.117329');
    await choose('Mất Giấy chứng nhận');
    await page.locator('[data-row="0-0"]').waitFor();
    assert.equal(await page.locator('[data-row^="1-"]').count(), 0);
    assert(await page.locator('[data-row^="2-"]').count() > 0);
    await visit('3.000642');
    await choose('Mất trang bổ sung');
    await page.locator('[data-row="2-0"]').waitFor();
    assert.equal(await page.locator('.ds-paper').count(), 3);
    assert.match(await page.locator('.gs-evidence a').getAttribute('href'), /#page=152/);
    await layout();
    await visit('3.000670');
    await choose('được miễn nộp');
    await page.getByText(/Không có mục cần đánh dấu/).waitFor();
    assert.equal(await page.locator('progress').count(), 0);
    await visit('1.117128');
    await page.locator('[data-row="0-4"]').waitFor();
    assert.equal(await page.locator('.ds-paper').count(), 5);
    await visit('1.116404');
    await button('Tôi có bản giấy').click();
    await confirm();
    await button('Rà soát hồ sơ').click();
    await dialog.getByRole('checkbox').check();
    assert(await button('Đã rà soát', dialog).isDisabled());
    await button('Quay lại', dialog).click();
    await visit('1.116139');
    await page.locator('.gs-evidence').getByText('Chưa xác định được thành phần hồ sơ').waitFor();
    await page.locator('.ps').getByText('Chưa có danh sách giấy tờ').waitFor();
    assert.equal(await page.locator('.ds-paper').count(), 0);
    assert.equal(await button('Lập phiếu chuẩn bị').count(), 0);
    await visit('2.000575');
    await page.getByLabel('Tìm nhóm hồ sơ').fill('cap lai ban giay');
    await page.locator('[data-group="0"] input').check();
    await page.getByRole('radio', { name: 'Ủy quyền qua dịch vụ bưu chính công ích' }).check();
    const applyGroups = page.getByRole('button', { name: /^Lập danh sách/ });
    assert(await applyGroups.isDisabled());
    const explain = async () => {
      await page.getByLabel('Lý do không áp dụng các nhóm trên').fill('Chỉ xét nhóm đang lựa chọn');
      await page.getByRole('checkbox', { name: /Tôi đã kiểm tra các nhóm/ }).check();
    };
    await explain();
    await applyGroups.click();
    await page.locator('[data-row="16-0"]').waitFor();
    assert.equal(await page.locator('.ds-paper').count(), 2);
    await page.locator('[data-row="0-0"]').getByText('Tôi có bản giấy').click();
    await confirm();
    await button('Đổi nhóm').click();
    await button('Giữ các nhóm chính').click();
    await explain();
    await applyGroups.click();
    await state('0-0', 'paper');
    await button('Rà soát hồ sơ').click();
    assert.match(await page.locator('.ds-print').textContent(), /Chỉ xét nhóm đang lựa chọn/);
    await button('Quay lại', dialog).click();
    await page.getByLabel('Tìm giấy tờ').fill('buu chinh');
    const count = Number(await page.locator('progress').getAttribute('max'));
    const filtered = await page.locator('.ds-paper').count();
    assert(filtered > 0 && filtered < count);
    await button('Xóa bộ lọc').click();
    assert.equal(await page.locator('.ds-paper').count(), count);
    await layout();
    await visit('1.013229');
    await choose('Nhà ở riêng lẻ');
    await page.locator('[data-row="0-4"]').waitFor();
    assert.equal(await page.locator('.ds-paper').count(), 4);

    // Máy tại quầy: xong một người thì xóa sạch, không hỏi lại; bỏ đi thì tự xóa sau 3 phút.
    await page.goto(base + '?quay=1');
    let asked = 0;
    page.on('dialog', box => { asked++; void box.accept(); });
    for (const leave of ['button', 'idle']) {
      await visit('1.001193');
      await button('Điền tờ khai').first().click();
      await field('applicantName').fill('NGƯỜI THỬ');
      await page.evaluate(() => sessionStorage.setItem('trang-khac', 'NGƯỜI THỬ'));
      if (leave === 'button') await button('Xong, người tiếp theo').click();
      else await page.evaluate(() => { const time = Date.now(); Date.now = () => time + 181000; });
      await page.locator('.pc-row').first().waitFor();
      assert.equal(await page.locator('.procedure-form').count(), 0);
      assert.equal(new URL(page.url()).search, '');
      assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage)), ['ioc_tai_quay']);
      await layout();
    }
    assert.equal(asked, 0);
    await button('Thoát').click();
    await page.locator('.dk-bar').waitFor({ state: 'detached' });
    assert.deepEqual(problems, []);
    console.log('Đạt kiểm tra hồ sơ trên trình duyệt ở chiều rộng', width);
  } finally {
    await page.close();
  }
}
try {
  for (const width of [1440, 390]) await exercise(width);
} finally {
  await browser.close();
}
