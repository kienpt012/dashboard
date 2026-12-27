import { ConfigService } from '@nestjs/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JwtStrategy } from '../src/auth';
import { serve, temporary } from './procedure-app';

const skip = process.env.PROCEDURE_DB_TEST !== '1';

test('từng đường dẫn nội bộ với từng vai trò, tài khoản bị khoá', { skip }, () => temporary('quyen', async db => {
  const { app, call } = await serve(db);
  const working = ['ADMIN', 'LEADER', 'CLERK', 'MANAGER', 'STAFF'], reviewing = ['LEADER', 'MANAGER'], ward = 'wards/1.001193';
  // Người có quyền nhận mã khác 401, 403: dữ liệu gửi lên cố ý thiếu hoặc không có thật nên không ghi gì.
  const routes: [string, string, readonly string[], number][] = [
    ['GET', 'changes', working, 200], ['GET', 'changes/khong-co', working, 404], ['GET', 'forms', working, 200], ['GET', 'runs', working, 200], ['GET', 'gaps', working, 200],
    ['GET', 'demand', working, 200], ['GET', 'wards', working, 200], ['GET', ward, working, 200], ['PUT', ward, working, 400], ['GET', 'reports', working, 200], ['POST', 'reports/khong-co/resolve', working, 400],
    ['POST', 'changes/khong-co/approve', reviewing, 400], ['POST', 'changes/khong-co/reject', reviewing, 400], ['POST', 'forms/hkd-1/state', reviewing, 400],
    ['POST', ward + '/publish', reviewing, 400], ['POST', ward + '/restore', reviewing, 400],
  ];
  try {
    for (const [method, path, roles, allowed] of routes) for (const role of ['', 'VIEWER', ...working]) {
      const expected = !role ? 401 : roles.includes(role) ? allowed : 403;
      const { status } = await call(role, '/procedure-admin/' + path, method === 'GET' ? undefined : {}, { method });
      assert.equal(status, expected, [method, path, role || 'chưa đăng nhập'].join(' '));
    }
    assert.equal(await db.auditLog.count(), 0);

    const strategy = new JwtStrategy(db, new ConfigService({ JWT_SECRET: 'k'.repeat(64) }));
    const { tokenVersion } = await db.user.findUniqueOrThrow({ where: { id: 'MANAGER' } }), token = { sub: 'MANAGER', ver: tokenVersion };
    assert.equal((await strategy.validate(token)).id, 'MANAGER');
    await db.user.update({ where: { id: 'MANAGER' }, data: { isActive: false } });
    await assert.rejects(strategy.validate(token), /đã bị khóa/);
  } finally { await app.close(); }
}));
