import test from 'node:test';
import assert from 'node:assert/strict';
import { FeedbackAi } from '../src/feedback-ai';
import { FeedbackController, PublicFeedbackController } from '../src/feedback';
import type { PrismaService } from '../src/prisma.service';

const row = { id: 'a', title: 'Rác', content: 'Rác tồn đọng', submitterPhone: '0900000000' };
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Cấp biên nhận trong lúc AI chờ, cán bộ xem được kết quả mà không đổi hồ sơ', async t => {
  let finish!: (r: Response) => void;
  const response = new Promise<Response>(resolve => { finish = resolve; });
  const request = t.mock.method(globalThis, 'fetch', () => response);
  const ai = new FeedbackAi();
  const record = { ...row, category: 'ENVIRONMENT', code: 'PA-TEST', status: 'RECEIVED' };
  const db = {
    feedback: {
      findUnique: async () => null,
      findFirst: async () => record,
      create: async ({ data }: { data: { category: string } }) => {
        assert.equal(data.category, 'ENVIRONMENT');
        return record;
      },
    },
    feedbackEvent: { create: async () => undefined },
    systemSetting: { findUnique: async () => null },
    $transaction: (fn: Function) => fn(db),
  } as unknown as PrismaService;
  const receipt = await new PublicFeedbackController(db, { consume() {} } as any, ai).create({
    ...row, category: 'ENVIRONMENT', submitterName: 'Test', lookupSecret: 'sample-secret',
  } as any, {});
  assert.equal(receipt.code, 'PA-TEST');
  assert.equal(request.mock.callCount(), 1);
  assert.ok(!('suggestion' in receipt));
  const admin = new FeedbackController(db, ai);
  const req = { user: { role: 'CLERK', id: 'c' } };
  assert.equal((await admin.suggestion(req, row.id)).state, 'pending');
  finish(Response.json({ linh_vuc: 'Môi trường', do_tin_cay: 0.81, nguon: 'llm' }));
  await settle();
  assert.equal((await admin.suggestion(req, row.id)).state, 'ready');
  assert.equal(record.category, 'ENVIRONMENT');
  assert.equal(request.mock.callCount(), 1);
});

test('Xếp hàng khi nhiều phản ánh đến cùng lúc', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ linh_vuc: 'Khác', do_tin_cay: 0.2 }));
  const ai = new FeedbackAi();
  for (const id of ['1', '2', '3']) assert.equal(ai.suggest({ ...row, id }).state, 'pending');
  assert.equal(request.mock.callCount(), 2);
  await settle();
  assert.equal(request.mock.callCount(), 3);
});

test('Trưởng phòng không đọc được gợi ý ngoài phạm vi kể cả khi đã có trong bộ nhớ', async t => {
  const ai = new FeedbackAi();
  const suggest = t.mock.method(ai, 'suggest');
  const controller = new FeedbackController({ feedback: {
    findFirst: async ({ where }: any) => {
      assert.equal(where.departmentId, 'unit');
      assert.deepEqual(where.status.in, ['RECEIVED', 'ASSIGNED']);
      return null;
    },
  } } as unknown as PrismaService, ai);
  await assert.rejects(controller.suggestion({ user: { id: 'm', role: 'MANAGER', departmentId: 'unit',
    department: { id: 'unit', isActive: true } } }, 'a'), /Không tìm thấy/);
  assert.equal(suggest.mock.callCount(), 0);
});

test('Phân tích nền một lần, chỉ gửi nội dung cần thiết', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({
    linh_vuc: 'Môi trường', do_tin_cay: 0.81, can_duyet: false, ly_do: 'Rác', nguon: 'llm',
  }));
  const ai = new FeedbackAi();
  assert.equal(ai.suggest(row).state, 'pending');
  ai.suggest(row);
  await settle();
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(request.mock.calls[0].arguments[1].body), { content: 'Rác\nRác tồn đọng' });
  assert.equal(ai.suggest(row).state, 'ready');
});

test('Mất kết nối AI không chặn tiếp nhận, cho phép thử lại', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new Error(); });
  const ai = new FeedbackAi();
  ai.suggest(row);
  await settle();
  assert.equal(ai.suggest(row).state, 'unavailable');
  assert.equal(request.mock.callCount(), 1);
  ai.suggest(row, true);
  await settle();
  assert.equal(request.mock.callCount(), 2);
});
