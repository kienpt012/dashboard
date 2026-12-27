import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(__dirname, '..');
const tracked = (pattern: string) =>
  execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', pattern], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

test('Tệp PowerShell có BOM để Windows PowerShell 5.1 đọc đúng tiếng Việt', () => {
  const files = tracked('*.ps1');
  assert.ok(files.includes('scripts/start-ioc.ps1'));
  const missing = files.filter((file) => {
    const bytes = readFileSync(join(root, file));
    return bytes.some((byte) => byte > 127) && bytes.subarray(0, 3).toString('hex') !== 'efbbbf';
  });
  assert.deepEqual(missing, []);
});

test('Tệp .cmd chỉ có ký tự ASCII vì cmd.exe đọc theo bảng mã của máy', () => {
  const files = tracked('*.cmd');
  assert.ok(files.includes('start-ioc.cmd'));
  assert.deepEqual(files.filter((file) => readFileSync(join(root, file)).some((byte) => byte > 127)), []);
});

test('Tệp .sh dùng xuống dòng LF', () => {
  assert.deepEqual(tracked('*.sh').filter((file) => readFileSync(join(root, file)).includes(13)), []);
});

test('Tệp PowerShell không có lỗi cú pháp', { skip: process.platform !== 'win32' }, () => {
  const script = `
    $bad = @()
    foreach ($file in $env:IOC_FILES -split ';') {
      $tokens = $null; $errors = $null
      [void][System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)
      foreach ($item in $errors) { $bad += '{0}:{1} {2}' -f $file, $item.Extent.StartLineNumber, $item.Message }
    }
    $bad -join [Environment]::NewLine`;
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    encoding: 'utf8',
    env: { ...process.env, IOC_FILES: tracked('*.ps1').map((file) => join(root, file)).join(';') },
  });
  assert.equal(output.trim(), '');
});
