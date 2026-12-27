import 'reflect-metadata';
import { Module, ValidationPipe, type LoggerService } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { PrismaClient, Role } from '@prisma/client';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import passport from 'passport';
import type { Actor } from '../src/access';
import { RolesGuard } from '../src/common';
import { installHttpBodyParsers } from '../src/http-config';
import { PrismaService } from '../src/prisma.service';
import { procedureFormRegistryProvider, procedureFormStateProvider, ApproveProcedureChangeDto, LegalGapsQueryDto, ProcedureChangesQueryDto, ProcedureReviewController,
  ProcedureRunsQueryDto, RejectProcedureChangeDto, SetProcedureFormStateDto } from '../src/procedure-review';
import { DemandCounter, ProcedureDemandController, ProcedureDemandQueryDto } from '../src/procedure-demand';
import { ProcedureFormsController } from '../src/procedure-forms';
import { CreateProcedureReportDto, ProcedureReportReviewController, ProcedureReportsController, ProcedureReportsQueryDto, ResolveProcedureReportDto } from '../src/procedure-reports';
import { ProcedureStore } from '../src/procedure-store';
import { ProcedureWardController, ProcedureWardsQueryDto, PublishProcedureWardDto, RestoreProcedureWardDto, SaveProcedureWardDto } from '../src/procedure-ward-review';
import { ProceduresController } from '../src/procedures';
import { RateLimitService } from '../src/rate-limit';
import { validationExceptionFactory } from '../src/validation-messages';

const api = join(__dirname, '..');

/** Cơ sở dữ liệu tạm, xoá khi xong. */
export async function temporary(prefix: string, work: (db: PrismaService) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL!);
  assert.match(url.pathname, /^\/ioc_(dev|qa)_/);
  const name = 'ioc_qa_' + prefix + '_' + process.pid, root = new PrismaClient();
  try {
    await root.$executeRawUnsafe(`CREATE DATABASE ${name}`);
    url.pathname = '/' + name;
    const db = new PrismaClient({ datasourceUrl: url.href });
    try {
      execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: api, env: { ...process.env, DATABASE_URL: url.href, DIRECT_URL: url.href }, stdio: 'pipe' });
      await work(db as PrismaService);
    } finally { await db.$disconnect(); }
  } finally {
    await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await root.$disconnect();
  }
}

/** Máy chủ thử có đủ bộ kiểm dữ liệu và một lớp proxy như main.ts. Vai trò lấy ở x-role, địa chỉ người gửi ở x-forwarded-for. */
export async function serve(db: PrismaService, logger: LoggerService | false = false) {
  const department = { id: 'phong', code: 'VP', name: 'Văn phòng', isActive: true };
  const actors = Object.fromEntries(Object.values(Role).map(role => [role, { id: role, username: role.toLowerCase(), fullName: 'Người ' + role, role, isActive: true,
    departmentId: department.id, department }])) as Record<string, Actor>;
  await db.department.create({ data: department });
  await db.user.createMany({ data: Object.values(actors).map(({ department: _, ...user }) => ({ ...user, passwordHash: 'x' })) as never });
  passport.use('jwt', { authenticate(this: any, req: any) {
    const actor = actors[req.headers['x-role']];
    if (actor) this.success(actor); else this.fail();
  } } as never);

  // Trình chạy kiểm thử không sinh kiểu tham số.
  Reflect.defineMetadata('design:paramtypes', [Reflector], RolesGuard);
  Reflect.defineMetadata('design:paramtypes', [RateLimitService, Object, PrismaService, ProcedureStore], ProceduresController);
  const typed = (type: { prototype: object }, method: string, ...types: unknown[]) => Reflect.defineMetadata('design:paramtypes', types, type.prototype, method);
  typed(ProcedureWardController, 'wards', ProcedureWardsQueryDto);
  typed(ProcedureWardController, 'save', Object, String, SaveProcedureWardDto);
  typed(ProcedureWardController, 'publish', Object, String, PublishProcedureWardDto);
  typed(ProcedureWardController, 'restore', Object, String, RestoreProcedureWardDto);
  typed(ProcedureReportsController, 'create', Object, CreateProcedureReportDto);
  typed(ProcedureReportReviewController, 'reports', ProcedureReportsQueryDto);
  typed(ProcedureReportReviewController, 'resolve', Object, String, ResolveProcedureReportDto);
  typed(ProcedureReviewController, 'changes', ProcedureChangesQueryDto);
  typed(ProcedureReviewController, 'approve', Object, String, ApproveProcedureChangeDto);
  typed(ProcedureReviewController, 'reject', Object, String, RejectProcedureChangeDto);
  typed(ProcedureReviewController, 'setForm', Object, String, SetProcedureFormStateDto);
  typed(ProcedureReviewController, 'runs', ProcedureRunsQueryDto);
  typed(ProcedureReviewController, 'gaps', LegalGapsQueryDto);
  typed(ProcedureDemandController, 'demand', ProcedureDemandQueryDto);
  class TestModule {}
  Module({ controllers: [ProcedureFormsController, ProcedureReportsController, ProceduresController, ProcedureReportReviewController, ProcedureWardController, ProcedureReviewController,
    ProcedureDemandController],
    providers: [RateLimitService, ProcedureStore, DemandCounter, { provide: PrismaService, useValue: db }, procedureFormStateProvider, procedureFormRegistryProvider] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger, bodyParser: false });
  installHttpBodyParsers(app);
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: validationExceptionFactory }));
  await app.listen(0, '127.0.0.1');
  const root = await app.getUrl();
  async function call(role: string, path: string, body?: unknown, { method = body === undefined ? 'GET' : 'POST', from = '' } = {}) {
    const res = await fetch(root + path, { method, headers: { 'x-role': role, 'content-type': 'application/json', ...(from && { 'x-forwarded-for': from }) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  }
  return { app, root, call };
}
