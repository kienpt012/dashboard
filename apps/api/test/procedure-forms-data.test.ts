import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ProcedureFormsController } from '../src/procedure-forms';
import { RateLimitService } from '../src/rate-limit';

test('các mẫu hộ kinh doanh trong kho gắn đúng thủ tục, đúng dòng và tải được tệp Word', async t => {
  class TestModule {}
  Module({ controllers: [ProcedureFormsController], providers: [RateLimitService] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  t.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()) + '/public/procedures/forms/';
  const expected: Record<string, Record<string, string[]>> = {
    '1.001612': { 'hkd-1': ['0-0'] },
    '2.000720': { 'hkd-2': ['0-0', '1-0', '2-0', '3-0', '4-0'] },
    '1.001570': { 'hkd-3': ['0-0'] },
    '1.001266': { 'hkd-4': ['0-0'] },
    '2.000575': {
      'hkd-2': ['1-0', '2-0', '3-0', '4-0', '5-0', '6-0', '7-0', '8-0', '9-0', '10-0', '11-0', '12-0', '13-0'],
      'hkd-3': ['6-1', '12-1'], 'hkd-5': ['0-0'],
    },
  };
  for (const [code, forms] of Object.entries(expected)) {
    const list: { id: string; rows: string[]; reason?: string }[] = await (await fetch(base + 'for/' + code)).json();
    assert.deepEqual(Object.fromEntries(list.map(f => [f.id, f.rows])), forms);
    for (const { id, reason } of list) {
      assert.equal(reason, undefined);
      const query = '?procedure=' + code;
      const form = await (await fetch(base + id + query)).json();
      const template = await fetch(base + id + '/template' + query);
      assert.equal(template.status, 200);
      assert.equal(createHash('sha256').update(Buffer.from(await template.arrayBuffer())).digest('hex'), form.files.template);
    }
  }
  assert.deepEqual(await (await fetch(base + 'for/1.001193')).json(), []);
});
