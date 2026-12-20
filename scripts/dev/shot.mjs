#!/usr/bin/env node
// Chụp màn hình IOC bằng Chrome không giao diện (giao thức DevTools), có đăng nhập sẵn.
//   node scripts/dev/shot.mjs --base http://localhost:5173 --api http://localhost:3100/api --user chu.tich \
//        --route /admin/dieu-hanh --out shots/dh-01.png [--full] [--mobile] [--theme light|dark] [--wait 3000] \
//        [--eval "biểu thức JS, in kết quả"] [--width 1440] [--height 900] [--password ...]
// Mặc định --base http://localhost:8080 (cụm Docker) và --api <base>/api. --user - : không đăng nhập (trang công khai).
// Mật khẩu: --password, hoặc DEMO_ADMIN_PASSWORD (tài khoản admin) / DEMO_USER_PASSWORD (tài khoản khác) trong biến
// môi trường hay trong .env của thư mục checkout chính. Không in mật khẩu ra.
// Git Bash đổi "/admin" thành "C:/Program Files/Git/admin": chạy với MSYS_NO_PATHCONV=1, hoặc viết route không có "/" đầu.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const sleep = ms => new Promise(done => setTimeout(done, ms));
const fail = message => { console.error(`LỖI: ${message}`); process.exit(1); };

const args = {};
for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index];
  if (!key.startsWith('--')) continue;
  const value = process.argv[index + 1];
  if (value === undefined || (value.startsWith('--') && value.length > 2)) args[key.slice(2)] = true;
  else { args[key.slice(2)] = value; index += 1; }
}

if (typeof WebSocket === 'undefined') fail('cần Node.js 22.4 trở lên (có sẵn WebSocket)');
const base = String(args.base ?? 'http://localhost:8080').replace(/\/+$/, '');
const api = String(args.api ?? `${base}/api`).replace(/\/+$/, '');
const user = String(args.user ?? '-');
const out = resolve(String(args.out ?? 'shot.png'));
const mobile = Boolean(args.mobile);
const width = Number(args.width ?? (mobile ? 390 : 1440));
const height = Number(args.height ?? (mobile ? 844 : 900));
const waitMs = Number(args.wait ?? 2500);
let route = String(args.route ?? '/');
if (/^[A-Za-z]:[\\/]/.test(route)) fail('Git Bash đã đổi route thành đường dẫn Windows; chạy lại với MSYS_NO_PATHCONV=1 hoặc bỏ dấu "/" ở đầu route');
if (!route.startsWith('/')) route = `/${route}`;

function mainCheckoutEnv() {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const file = process.env.IOC_ENV_FILE || join(dirname(common), '.env');
    const values = {};
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    return values;
  } catch {
    return {};
  }
}

function findChrome() {
  const local = process.env.LOCALAPPDATA ?? '';
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    join(local, 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find(path => path && existsSync(path)) ?? fail('không thấy Chrome hoặc Edge; đặt CHROME_PATH');
}

let session = null;
if (user !== '-') {
  const env = { ...mainCheckoutEnv(), ...process.env };
  const password = args.password ?? (user === 'admin' ? env.DEMO_ADMIN_PASSWORD : env.DEMO_USER_PASSWORD);
  if (!password) fail('không có mật khẩu: dùng --password hoặc đặt DEMO_ADMIN_PASSWORD / DEMO_USER_PASSWORD');
  const response = await fetch(`${api}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password }),
  }).catch(error => fail(`không gọi được ${api}: ${error.message}`));
  if (!response.ok) fail(`đăng nhập ${user} thất bại (HTTP ${response.status}) tại ${api}`);
  session = await response.json();
}

const profile = mkdtempSync(join(tmpdir(), 'ioc-shot-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', `--window-size=${width},${height}`, 'about:blank',
], { stdio: 'ignore' });

let exitCode = 0;
let socket;
try {
  let port;
  for (let attempt = 0; attempt < 150 && !port; attempt += 1) {
    const file = join(profile, 'DevToolsActivePort');
    if (existsSync(file)) port = readFileSync(file, 'utf8').split('\n')[0].trim();
    else await sleep(100);
  }
  if (!port) throw new Error('Chrome không mở cổng DevTools');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(target => target.type === 'page');
  if (!page) throw new Error('không tìm thấy trang trong Chrome');

  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, reject) => { socket.onopen = done; socket.onerror = () => reject(new Error('không kết nối được DevTools')); });
  let sequence = 0;
  const pending = new Map();
  const consoleErrors = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); return; }
    if (message.method === 'Runtime.exceptionThrown') consoleErrors.push(message.params.exceptionDetails?.exception?.description?.split('\n')[0] ?? 'exception');
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(message.params.args.map(arg => arg.value ?? arg.description ?? '').join(' ').slice(0, 300));
    }
  };
  const send = (method, params = {}) => new Promise(done => {
    sequence += 1;
    pending.set(sequence, done);
    socket.send(JSON.stringify({ id: sequence, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.result?.exceptionDetails) return `LỖI JS: ${result.result.exceptionDetails.exception?.description ?? result.result.exceptionDetails.text}`;
    return result.result?.result?.value;
  };
  const open = async url => {
    await send('Page.navigate', { url });
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const state = await evaluate('location.href + "|" + document.readyState');
      if (typeof state === 'string' && state.startsWith(url.split('#')[0].slice(0, 20)) && state.endsWith('complete')) break;
      await sleep(250);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  const metrics = { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile };
  await send('Emulation.setDeviceMetricsOverride', metrics);
  if (mobile) await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });

  await open(`${base}/`);
  const storage = {};
  if (session) { storage.ioc_token = session.accessToken; storage.ioc_user = JSON.stringify(session.user); }
  if (args.theme) storage.ioc_theme = String(args.theme);
  await evaluate(`Object.entries(${JSON.stringify(storage)}).forEach(([key, value]) => localStorage.setItem(key, value)); true`);
  await open(`${base}${route}`);
  await sleep(waitMs);
  if (args.eval) { console.log('KẾT QUẢ:', JSON.stringify(await evaluate(String(args.eval)))); await sleep(800); }
  if (args.full) {
    const layout = await send('Page.getLayoutMetrics');
    const contentHeight = Math.min(Math.ceil((layout.result.cssContentSize ?? layout.result.contentSize).height), 10000);
    if (contentHeight > height) { await send('Emulation.setDeviceMetricsOverride', { ...metrics, height: contentHeight }); await sleep(900); }
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log(`ĐÃ LƯU ${out} (${width}x${height}${args.full ? ', cả trang' : ''})`);
  if (consoleErrors.length) console.log('LỖI TRÊN TRANG:', [...new Set(consoleErrors)].slice(0, 8).join(' | '));
} catch (error) {
  console.error(`LỖI: ${error?.message ?? error}`);
  exitCode = 1;
} finally {
  try { socket?.close(); } catch { /* đã đóng */ }
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome còn giữ tệp, Windows sẽ dọn */ }
}
process.exit(exitCode);
