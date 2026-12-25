import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ConfigService } from '@nestjs/config';
import { FrameworkKind, ProgressReviewStatus, Role, TargetDirection, TargetFrequency } from '@prisma/client';
import { AccountabilityWorker } from '../src/accountability-worker';
import { laterPeriod } from '../src/periods';
import { TargetsController } from '../src/targets';

const NOW = new Date('2026-12-20T03:00:00Z');

test('kỳ giữ số hiện tại là kỳ kết thúc muộn nhất trong các kỳ đã duyệt', () => {
  assert.equal(laterPeriod('2026-M09', ['2026-M08', '2026-M10', '2026-M11'], NOW), '2026-M11');
  assert.equal(laterPeriod('2026-M11', ['2026-M09', '2026-M10', '2026-M11'], NOW), null, 'bản thay thế của chính kỳ mới nhất vẫn đổi số');
  assert.equal(laterPeriod('2026-M09', [], NOW), null);
  assert.equal(laterPeriod(null, ['2026-M11'], NOW), null, 'kết quả nhiệm vụ không gắn kỳ');
  assert.equal(laterPeriod('2026-M09', ['2026-Q3'], NOW), null, 'hai kỳ cùng ngày cuối thì lấy lần duyệt sau');
  assert.equal(laterPeriod('2026-M10', ['2026-Q3', '2026-Q4'], NOW), '2026-Q4', 'chỉ tiêu đổi tần suất từ tháng sang quý');
  assert.equal(laterPeriod('2025-M12', ['2026-M01'], NOW), '2026-M01');
  assert.equal(laterPeriod('2026-M10', ['2026-M12'], new Date('2026-11-05T03:00:00Z')), null, 'kỳ chưa bắt đầu không giữ số');
  assert.equal(laterPeriod('2026-M10', ['không hợp lệ', null], NOW), null);
});

const target = {
  id: 'target-1', code: 'CT-01', title: 'Tỷ lệ hồ sơ giải quyết đúng hạn', kind: FrameworkKind.PLAN, unit: '%', targetValue: 95, currentValue: 88,
  weight: 1, year: 2026, frequency: TargetFrequency.MONTHLY, direction: TargetDirection.HIGHER_IS_BETTER, dueDate: new Date('2026-12-31T16:59:59.999Z'),
  departmentId: 'dep-1', version: 3, publicationVersion: 1, isArchived: false, parentId: null, linkGroupId: null, children: [], lastReportedAt: new Date('2026-11-20T03:00:00Z'),
  valueSource: 'MANUAL', department: { id: 'dep-1', name: 'Phòng Kinh tế' },
};
const request = (role: Role) => ({
  user: { id: `user-${role}`, username: role, fullName: 'Người duyệt', role, isActive: true, departmentId: 'dep-1', department: { id: 'dep-1', code: 'KT', name: 'Phòng Kinh tế', isActive: true } },
});

/** Chỉ tiêu đang mang số của tháng 11; `periodKey` là kỳ của báo cáo đang xử lý. */
function fixture(periodKey: string | null, approved = ['2026-M10', '2026-M11']) {
  const report = {
    id: 'update-1', targetId: target.id, target, userId: 'staff-1', user: { id: 'staff-1', fullName: 'Chuyên viên', role: Role.STAFF }, value: 72, valueText: null,
    periodKey, baseVersion: target.version, reviewStatus: ProgressReviewStatus.PENDING, importBatchId: null, mirroredFromId: null, createdAt: new Date('2026-12-01T03:00:00Z'),
  };
  const written: any[] = [], events: any[] = [], created: any[] = [];
  const users = { findMany: async () => [{ id: 'manager-1', fullName: 'Trưởng phòng' }] };
  const tx: any = {
    target: {
      findFirst: async () => target,
      updateMany: async ({ data }: any) => { written.push(data); return { count: 1 }; },
      findUniqueOrThrow: async () => ({ ...target, version: target.version + 1 }),
    },
    progressUpdate: {
      findFirst: async () => null,
      findMany: async ({ where }: any) => {
        assert.equal(where.targetId, target.id);
        assert.equal(where.reviewStatus, ProgressReviewStatus.APPROVED);
        return approved.map(key => ({ periodKey: key }));
      },
      findUnique: async () => ({ ...report, reviewStatus: ProgressReviewStatus.APPROVED }),
      findUniqueOrThrow: async () => ({ ...report, reviewStatus: ProgressReviewStatus.APPROVED }),
      updateMany: async () => ({ count: 1 }),
      create: async ({ data }: any) => { created.push(data); return { id: 'update-2', ...data }; },
    },
    user: users,
    auditLog: { create: async () => undefined },
    workEvent: { create: async ({ data }: any) => { events.push(data); return data; } },
    notification: { createMany: async ({ data }: any) => ({ count: data.length }) },
  };
  const prisma: any = {
    target: { findFirst: async () => target, findUnique: async () => target },
    progressUpdate: { findFirst: async () => report, findMany: async () => [report] },
    systemSetting: { findUnique: async () => ({ riskThreshold: 70 }) },
    user: users,
    $transaction: async (callback: (client: any) => Promise<unknown>) => callback(tx),
  };
  return { prisma, written, events, created };
}
const keepsValue = { version: { increment: 1 } };

test('duyệt báo cáo của kỳ trước giữ số hiện tại, dòng thời gian ghi rõ kỳ đang dùng', async () => {
  const f = fixture('2026-M09');
  await new TargetsController(f.prisma).review(request(Role.MANAGER), 'update-1', { decision: 'APPROVE' });
  assert.deepEqual(f.written, [keepsValue]);
  assert.equal(f.events[0].action, 'REPORT_APPROVED');
  assert.equal(f.events[0].note, 'Tháng 9/2026: 72 % · số hiện tại vẫn theo tháng 11/2026');
});

test('duyệt báo cáo của kỳ mới nhất, bản thay thế cùng kỳ hoặc kết quả không gắn kỳ đổi số hiện tại', async () => {
  for (const periodKey of ['2026-M12', '2026-M11', null]) {
    const f = fixture(periodKey);
    await new TargetsController(f.prisma).review(request(Role.MANAGER), 'update-1', { decision: 'APPROVE' });
    assert.equal(f.written[0].currentValue, 72, String(periodKey));
    assert.ok(f.written[0].status && f.written[0].lastReportedAt);
    assert.ok(!f.events[0].note.includes('số hiện tại'));
  }
});

test('quản trị ghi nhận số của kỳ trước cũng không đổi số hiện tại', async () => {
  const body = { value: 72, baseVersion: target.version, note: 'Bổ sung số tháng 9' };
  const older = fixture(null);
  await new TargetsController(older.prisma).progress(target.id, { ...body, periodKey: '2026-M09' }, request(Role.ADMIN));
  assert.deepEqual(older.written, [keepsValue]);
  assert.equal(older.created[0].periodKey, '2026-M09');
  assert.match(older.events[0].note, /\(Quản trị ghi nhận\) · số hiện tại vẫn theo tháng 11\/2026$/);

  const newest = fixture(null, ['2026-M08']);
  await new TargetsController(newest.prisma).progress(target.id, { ...body, periodKey: '2026-M09' }, request(Role.ADMIN));
  assert.equal(newest.written[0].currentValue, 72);
});

test('tự thông qua báo cáo quá hạn duyệt theo cùng quy tắc', async () => {
  for (const [periodKey, expected] of [['2026-M09', undefined], ['2026-M12', 72]] as const) {
    const f = fixture(periodKey);
    const result = { autoApprovedReports: 0, blockedReports: 0 };
    await (new AccountabilityWorker(f.prisma, new ConfigService()) as any).autoApproveReports(NOW, 7, 70, result);
    assert.equal(result.autoApprovedReports, 1);
    assert.equal(f.written[0].currentValue, expected);
    assert.equal(f.events[0].action, 'REPORT_AUTO_APPROVED');
    assert.equal(f.events[0].note.endsWith('số hiện tại vẫn theo tháng 11/2026'), expected === undefined);
  }
});

test('danh sách chờ duyệt báo trước kỳ đang giữ số hiện tại', async () => {
  const rows = [
    { id: 'u1', targetId: 'a', periodKey: '2026-M09' }, { id: 'u2', targetId: 'a', periodKey: '2026-M12' },
    { id: 'u3', targetId: 'b', periodKey: '2026-M09' }, { id: 'u4', targetId: 'b', periodKey: null },
  ].map(row => ({ ...row, userId: 'staff-1', createdAt: NOW, _count: { evidences: 0 } }));
  const prisma: any = {
    progressUpdate: {
      findMany: async ({ where }: any) => where.reviewStatus === ProgressReviewStatus.PENDING ? rows
        : [{ targetId: 'a', periodKey: '2026-M11' }, { targetId: 'b', periodKey: '2026-M08' }],
    },
    systemSetting: { findUnique: async () => ({ reportAutoApproveDays: 7 }) },
  };
  const list = await new TargetsController(prisma).pendingUpdates(request(Role.MANAGER));
  assert.deepEqual(list.map(row => row.currentPeriodLabel), ['Tháng 11/2026', null, null, null]);
});
