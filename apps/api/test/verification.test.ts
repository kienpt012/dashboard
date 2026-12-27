import test from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException } from '@nestjs/common';
import type { DepartmentKind, Role } from '@prisma/client';
import type { Actor } from '../src/access';
import type { PrismaService } from '../src/prisma.service';
import { VerificationController } from '../src/verification';
import { ensureDraftOpen, officeManager, visibleSheets } from '../src/verification-access';

function actor(role: Role, kind: DepartmentKind = 'CENTER'): Actor {
  return {
    id: 'user', username: 'user', fullName: 'Người thử', role, isActive: true, departmentId: kind,
    department: { id: kind, kind, isActive: true, name: kind, code: kind },
  };
}

test('Duyệt chuyển chỉ dành cho quản lý Văn phòng đang hoạt động', () => {
  const chief = actor('MANAGER', 'OFFICE');
  assert.equal(officeManager(chief), true);
  assert.equal(officeManager({ ...chief, isActive: false }), false);
  assert.equal(officeManager({ ...chief, departmentId: 'other' }), false);
  assert.equal(officeManager({ ...chief, department: { ...chief.department!, isActive: false } }), false);
  for (const role of ['CLERK', 'LEADER', 'ADMIN', 'STAFF', 'VIEWER'] as const) {
    assert.equal(officeManager(actor(role, 'OFFICE')), false);
  }
  assert.equal(officeManager(actor('MANAGER')), false);
});

test('Phạm vi bảng của chuyên viên gắn với người được giao và đơn vị hiện tại', () => {
  assert.deepEqual(visibleSheets(actor('STAFF')), { departmentId: 'CENTER', assigneeId: 'user' });
  assert.deepEqual(visibleSheets(actor('VIEWER')), { id: { in: [] } });
  assert.deepEqual(visibleSheets({ ...actor('STAFF'), departmentId: null }), { id: { in: [] } });
  assert.deepEqual(visibleSheets(actor('MANAGER')).stage, { not: 'SUBMITTED' });
});

test('Bảng chưa trả khóa cả thao tác thêm dòng cho đơn vị đã trình', async () => {
  const tx = { verificationSheet: { findFirst: async ({ where }: { where: unknown }) => {
    assert.deepEqual(where, { documentId: 'doc', departmentId: { in: ['A'] }, stage: { not: 'RETURNED' } });
    return { department: { name: 'A' } };
  } } } as unknown as PrismaService;
  await ensureDraftOpen(tx, 'doc', [null, undefined]);
  await assert.rejects(ensureDraftOpen(tx, 'doc', ['A', 'A', null]), ConflictException);
});

async function actions(user: Actor, stage: string, review?: unknown, assigneeId = 'user') {
  const prisma = {
    verificationSheet: { findMany: async () => [{ stage, departmentId: 'CENTER', assigneeId, review }] },
    user: { findMany: async () => [] },
  } as unknown as PrismaService;
  const result = await new VerificationController(prisma).list({ user }, 'doc');
  assert.ok('sheets' in result);
  return result.sheets[0].actions;
}

test('Chánh Văn phòng duyệt chuyển hoặc trả, Thủ trưởng phải tiếp nhận trước khi giao', async () => {
  const chief = actor('MANAGER', 'OFFICE');
  assert.deepEqual(await actions(chief, 'SUBMITTED'), ['dispatch', 'return']);
  assert.deepEqual(await actions(chief, 'CORRECTION'), ['return']);
  assert.deepEqual(await actions(chief, 'REVIEWED'), []);
  assert.deepEqual(await actions(actor('MANAGER'), 'DISPATCHED'), ['receive', 'requestCorrection']);
  assert.ok((await actions(actor('MANAGER'), 'RECEIVED')).includes('assign'));
});

test('Chỉ chuyên viên được giao có thể gửi kết quả trong bước đối chiếu', async () => {
  assert.deepEqual(await actions(actor('STAFF'), 'CHECKING'), ['review']);
  assert.deepEqual(await actions(actor('STAFF'), 'CHECKING', undefined, 'other'), []);
  assert.deepEqual(await actions(actor('STAFF'), 'REVIEWED'), []);
});

test('Không mở chốt khi có dòng sai, mục thiếu hoặc chưa xác nhận rà toàn bộ nguồn', async () => {
  const ok = { sourceChecked: true, checks: [{ id: 'x', matches: true }], missing: '' };
  const manager = actor('MANAGER');
  for (const review of [null, { ...ok, missing: 'Dòng 3' }, { ...ok, sourceChecked: false }, { ...ok, checks: [{ id: 'x', matches: false }] }]) {
    assert.deepEqual(await actions(manager, 'REVIEWED', review), ['recheck', 'requestCorrection']);
  }
  assert.ok((await actions(manager, 'REVIEWED', ok)).includes('finalize'));
  assert.deepEqual(await actions(manager, 'FINALIZED', ok), []);
});
