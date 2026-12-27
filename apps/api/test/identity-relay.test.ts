import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { BadRequestException, GoneException, HttpException } from '@nestjs/common';
import type { Request } from 'express';
import { IdentityRelayController } from '../src/identity-relay';
import { RateLimitService } from '../src/rate-limit';

const client = { ip: '127.0.0.1' } as Request;
const packet = {
  key: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
  iv: randomBytes(12).toString('base64url'),
  data: randomBytes(300).toString('base64url'),
};

function setup(t: TestContext) {
  const rate = new RateLimitService();
  const relay = new IdentityRelayController(rate);
  t.after(() => { relay.onModuleDestroy(); rate.onModuleDestroy(); });
  const { upload, receive, id, ttlMs } = relay.start(client, {});
  return { relay, sender: { id, token: upload }, reader: { id, token: receive }, ttlMs };
}

test('ghép thiết bị tách quyền gửi và nhận, cấm đọc chéo, chỉ nhận và gửi một lần', t => {
  const { relay, sender, reader } = setup(t);
  assert.ok(relay.check(client, sender).ttlMs > 0);
  assert.throws(() => relay.check(client, reader), GoneException);
  assert.throws(() => relay.cancel(client, sender), GoneException);
  assert.throws(() => relay.send(client, { ...reader, ...packet }), GoneException);
  assert.throws(() => relay.take(client, { ...reader, id: relay.start(client).id }), GoneException);
  assert.deepEqual(relay.take(client, reader), { card: null });
  assert.deepEqual(relay.send(client, { ...sender, ...packet }), { sent: true });
  assert.throws(() => relay.send(client, { ...sender, ...packet }), GoneException);
  assert.throws(() => relay.take(client, sender), GoneException);
  assert.deepEqual(relay.take(client, reader), { card: packet });
  assert.throws(() => relay.take(client, reader), GoneException);
  assert.throws(() => relay.send(client, { ...sender, ...packet }), GoneException);
});

test('huỷ và hết hạn đều làm mất hiệu lực mã ghép và dữ liệu chưa nhận', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { relay, sender, reader, ttlMs } = setup(t);
  relay.send(client, { ...sender, ...packet });
  now += ttlMs;
  assert.throws(() => relay.take(client, reader), GoneException);
  const other = setup(t);
  other.relay.cancel(client, other.reader);
  assert.throws(() => other.relay.check(client, other.sender), GoneException);
});

test('từ chối trường lạ, dữ liệu thô, mã sai cấu trúc và gói vượt giới hạn', t => {
  const { relay, sender } = setup(t);
  assert.throws(() => relay.start(client, { text: 'dữ liệu thô' }), BadRequestException);
  for (const change of [{ extra: true }, { iv: 'abc' }, { token: '1' }, { key: 8 }, { data: 'a|b|c' }, { data: 'X'.repeat(4097) }]) {
    const malformed = Object.assign({}, packet, sender, change);
    assert.throws(() => relay.send(client, malformed), BadRequestException);
  }
  assert.ok(relay.check(client, sender).ttlMs > 0);
});

test('giới hạn số lần tạo mã theo IP', t => {
  const { relay } = setup(t);
  for (let i = 1; i < 12; i++) relay.start(client);
  assert.throws(() => relay.start(client), (error: unknown) => error instanceof HttpException && error.getStatus() === 429);
  assert.doesNotThrow(() => relay.start({ ip: '::1' } as Request));
});
