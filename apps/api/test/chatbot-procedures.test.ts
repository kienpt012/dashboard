import 'reflect-metadata';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { ChatbotProxyController } from '../src/chatbot-proxy';
import { ProcedureStore, type StoredProcedure } from '../src/procedure-store';
import { RateLimitService } from '../src/rate-limit';

const request = { ip: '192.0.2.1' } as Request;
const question = { message: 'Cần giấy tờ gì?' };

function setup(t: TestContext, ready = true) {
  const store = new ProcedureStore();
  if (ready) {
    const known = new Set(['1.001193', '1.000002']);
    t.mock.method(store, 'find', (code: string) =>
      known.has(code) ? { current: code } as StoredProcedure : undefined);
  }
  const limits = new RateLimitService();
  t.after(() => limits.onModuleDestroy());
  return new ChatbotProxyController(new ConfigService(), limits, store);
}

test('giữ nguyên câu trả lời, chỉ liên kết mỗi mã có trong danh mục một lần', async t => {
  const controller = setup(t);
  const result = {
    answer: 'Hồ sơ\n---\n📌 **Khai sinh** · Mã thủ tục: 1.001193 · [Chi tiết](https://example.invalid)\n'
      + '📌 Mã thủ tục: 1.001193  \n📌 Mã thủ tục: 1.888888\n📌 Mã thủ tục: 1.000002',
    state: { options: ['1.001193', '1.000002'] },
    suggestions: ['Lệ phí'],
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  assert.deepEqual(await controller.chat(question, request), {
    ...result, procedureCodes: ['1.001193', '1.000002'],
  });
});

test('nhận mã mới từ trạng thái, không dùng lại mã cũ khi chưa xác định thủ tục', async t => {
  const controller = setup(t);
  const state = { procedure: '1.001193' };
  const result = { answer: 'Hồ sơ', state, suggestions: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  assert.deepEqual((await controller.chat(question, request)).procedureCodes, ['1.001193']);
  const history = [{ role: 'assistant', content: 'Khai sinh', state }];
  assert.deepEqual(await controller.chat({ ...question, history }, request), result);
});

test('không chọn thay khi đang hỏi lại, gặp mã dài hơn hoặc mã ngoài danh mục', async t => {
  const controller = setup(t);
  const result = {
    answer: 'Mã thủ tục: 1.0011934\nMã thủ tục: 1.001193.001\nMã thủ tục: 1.999999',
    state: { procedure: '1.001193', options: ['1.001193', '1.000002'] }, suggestions: [],
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  assert.deepEqual(await controller.chat(question, request), result);
});

test('kho công khai chưa sẵn sàng vẫn nhận được câu trả lời', async t => {
  const controller = setup(t, false);
  const result = { answer: '📌 Mã thủ tục: 1.001193', state: null, suggestions: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  assert.deepEqual(await controller.chat(question, request), result);
});

test('đối chiếu nguyên mã ngoại lệ của nguồn, không cắt về sáu chữ số', async t => {
  const controller = setup(t, false);
  const codes = ['2.009182739', '1.014955-Xoa', '1.0133611'];
  t.mock.method(ProcedureStore.prototype, 'find', (code: string) =>
    codes.includes(code) ? { current: code } as StoredProcedure : undefined);
  const result = { answer: codes.map(code => '📌 Mã thủ tục: ' + code).join('\n') };
  t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  assert.deepEqual((await controller.chat(question, request)).procedureCodes, codes);
});
