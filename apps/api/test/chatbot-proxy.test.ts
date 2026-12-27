import 'reflect-metadata';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { HttpException, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { ChatbotProxyController, ChatMessageDto } from '../src/chatbot-proxy';
import { JwtAuthGuard } from '../src/common';
import { RateLimitService } from '../src/rate-limit';

const request = { ip: '192.0.2.1' } as Request;
const question = { message: 'Đăng ký khai sinh ở đâu?' };

function setup(t: TestContext) {
  const limits = new RateLimitService();
  t.after(() => limits.onModuleDestroy());
  const config = new ConfigService({ CHATBOT_API_URL: 'http://test.invalid/' });
  return new ChatbotProxyController(config, limits);
}

test('câu hỏi và lịch sử phải đúng giới hạn của dịch vụ tra cứu', async () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const parse = (body: unknown) => pipe.transform(body, { type: 'body', metatype: ChatMessageDto });
  const item = { role: 'assistant', content: 'a'.repeat(4000) };
  const valid = await parse({ message: ' Xin chào ', history: Array(20).fill(item) });
  assert.equal(valid.message, 'Xin chào');
  for (const state of [null, { procedure: null, options: ['1.001193'], pending_aspects: ['le_phi'], thieu_du_lieu: null }]) {
    const { history } = await parse({ ...question, history: [{ ...item, state }] });
    assert.deepEqual(JSON.parse(JSON.stringify(history[0].state)), state);
  }
  for (const body of [
    { message: ' ' },
    { message: 'a'.repeat(2001) },
    { ...question, history: Array(21).fill(item) },
    { ...question, history: [{ ...item, role: 'system' }] },
    { ...question, history: [{ ...item, content: 'a'.repeat(4001) }] },
    { ...question, history: [[]] },
    { ...question, history: [{ ...item, state: 'khai sinh' }] },
    { ...question, history: [{ ...item, state: { title: 'Chữ lạ' } }] },
    { ...question, history: [{ ...item, state: { options: Array(21).fill('1.001193') } }] },
  ]) await assert.rejects(parse(body), { status: 400 });
});

test('hai đường dẫn hỏi đáp dùng chung hạn mức, chỉ phân loại yêu cầu JWT', () => {
  const { chat, classify } = ChatbotProxyController.prototype;
  assert.deepEqual(Reflect.getMetadata(PATH_METADATA, chat), ['public/tthc-chat', 'chatbot/chat']);
  assert.equal(Reflect.getMetadata(GUARDS_METADATA, chat), undefined);
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, classify), [JwtAuthGuard]);
});

test('mỗi IP được gửi 10 câu/phút và 60 câu/giờ', async t => {
  const controller = setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ answer: 'Trả lời', suggestions: ['Gợi ý'], state: { procedure: '1.001193' }, intent: {} }));
  for (let minute = 0; minute < 6; minute++) {
    for (let i = 0; i < 10; i++) {
      assert.deepEqual(await controller.chat(question, request), {
        answer: 'Trả lời', suggestions: ['Gợi ý'], state: { procedure: '1.001193' },
      });
    }
    await assert.rejects(controller.chat(question, request), { status: 429, message: /10 câu hỏi/ });
    now += 60_000;
  }
  await assert.rejects(controller.chat(question, request), { status: 429, message: /60 câu hỏi/ });
  await controller.chat(question, { ip: '192.0.2.2' } as Request);
  assert.equal(upstream.mock.callCount(), 61);
});

test('trạng thái hội thoại được chuyển nguyên vẹn tới dịch vụ tra cứu', async t => {
  const controller = setup(t);
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ answer: 'Trả lời' }));
  const history = [{ role: 'assistant' as const, content: 'Bạn cần phần nào?', state: { procedure: '1.001193' } }];
  const reply = await controller.chat({ message: 'lệ phí', history }, request);
  assert.equal(reply.state, null);
  assert.deepEqual(JSON.parse(String(upstream.mock.calls[0].arguments[1]?.body)), { message: 'lệ phí', history });
});

test('lỗi tra cứu không làm lộ thông tin nội bộ', async t => {
  const controller = setup(t);
  const upstream = t.mock.method(globalThis, 'fetch');
  for (const [status, result] of [
    [400, Response.json({ detail: 'FastAPI' }, { status: 422 })],
    [503, Response.json({ detail: 'FastAPI' }, { status: 500 })],
    [503, new Response('FastAPI')],
    [503, new Error('FastAPI')],
    [503, new DOMException('FastAPI', 'TimeoutError')],
  ] as const) {
    upstream.mock.mockImplementation(async () => {
      if (result instanceof Error) throw result;
      return result;
    });
    await assert.rejects(controller.chat(question, request), error => {
      assert.ok(error instanceof HttpException);
      assert.equal(error.getStatus(), status);
      assert.doesNotMatch(error.message, /FastAPI/);
      return true;
    });
  }
});

test('health chỉ báo sẵn sàng khi dịch vụ xác nhận', async t => {
  const controller = setup(t);
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ ready: true }));
  assert.deepEqual(await controller.health(), { ready: true });
  assert.equal(upstream.mock.calls[0].arguments[0], 'http://test.invalid/health');
  upstream.mock.mockImplementation(async () => Response.json({ ready: false }));
  assert.deepEqual(await controller.health(), { ready: false });
  upstream.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.deepEqual(await controller.health(), { ready: false });
});
