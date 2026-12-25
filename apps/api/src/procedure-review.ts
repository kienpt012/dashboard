import { BadRequestException, Body, ConflictException, Controller, Get, Inject, NotFoundException, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { type Prisma, ProcedureLevel, ProcedureSource } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { audit, getActor, PROCEDURE_ROLES } from './access';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import { fold } from './datasets';
import { PrismaService } from './prisma.service';
import { PROCEDURE_FORM_STATE, ProcedureFormRegistry, type ReadProcedureFormState } from './procedure-forms';
import { type ChangeField, citedBasis, holdsForm, loadWatch } from './procedure-updates/changes';
import { reportedIn } from './procedure-reports';
import { plain, stale, write } from './procedure-updates/shared';
import { containsIdentityData, type Detail, type ProcedureCatalog } from './procedures-source';

const Trim = () => Transform(({ value }: { value: unknown }) => typeof value === 'string' ? plain(value) : value);
const STATUSES = ['OPEN', 'APPROVED', 'REJECTED'] as const;

class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class ProcedureChangesQueryDto extends PageDto {
  @IsOptional() @IsIn(Object.values(ProcedureLevel), { message: 'Mức thay đổi không hợp lệ' }) level?: ProcedureLevel;
  @IsOptional() @IsIn(STATUSES, { message: 'Trạng thái không hợp lệ' }) status?: typeof STATUSES[number];
  @IsOptional() @Trim() @IsString() @MaxLength(200) q?: string;
}

export class ProcedureRunsQueryDto extends PageDto {
  @IsOptional() @IsIn(Object.values(ProcedureSource), { message: 'Nguồn dữ liệu không hợp lệ' }) source?: ProcedureSource;
}

export class LegalGapsQueryDto extends PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(60) kind?: string;
}

export class ApproveProcedureChangeDto {
  @IsInt() @Min(1) expectedVersion!: number;
  @IsOptional() @Trim() @IsString() @MaxLength(1000) conclusion?: string;
}

export class RejectProcedureChangeDto {
  @IsInt() @Min(1) expectedVersion!: number;
  @Trim() @IsString() @MinLength(10, { message: 'Lý do từ chối cần ít nhất 10 ký tự' }) @MaxLength(1000) reason!: string;
}

export class SetProcedureFormStateDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Phiên bản mẫu không hợp lệ' }) formVersion!: string;
  @IsIn(['ACTIVE', 'LOCKED'], { message: 'Trạng thái mẫu không hợp lệ' }) status!: 'ACTIVE' | 'LOCKED';
  // Lý do khoá hiện cho người dân nên phải ngắn.
  @Trim() @IsString() @MinLength(5, { message: 'Lý do cần ít nhất 5 ký tự' }) @MaxLength(200, { message: 'Lý do tối đa 200 ký tự' }) reason!: string;
  /** 0 khi mẫu chưa có dòng trạng thái. */
  @IsInt() @Min(0) expectedVersion!: number;
}

/** Trạng thái mẫu theo cơ sở dữ liệu. Chưa có dòng nào là mẫu đang dùng; trạng thái lạ thì không cho điền. */
export const procedureFormStateProvider = {
  provide: PROCEDURE_FORM_STATE,
  inject: [PrismaService],
  useFactory: (db: PrismaService): ReadProcedureFormState => async (formId, formVersion) => {
    const row = await db.procedureFormState.findUnique({ where: { formId_formVersion: { formId, formVersion } }, select: { status: true, reason: true } });
    if (!row) return undefined;
    return { state: row.status === 'ACTIVE' ? 'active' : row.status === 'LOCKED' ? 'locked' : 'review', reason: row.reason };
  },
};
export const procedureFormRegistryProvider = { provide: ProcedureFormRegistry, useFactory: () => new ProcedureFormRegistry() };

const paging = (query: PageDto) => {
  const page = query.page ?? 1, pageSize = query.pageSize ?? 20;
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
};
const legalFields = (value: Prisma.JsonValue) => (Array.isArray(value) ? value : [])
  .filter(row => !!row && typeof row === 'object' && 'by' in row) as unknown as ChangeField[];

/** Bản gốc đi kèm bản cài, không nằm trong bảng phiên bản. */
async function packaged(code: string) {
  const file = join(__dirname, '../data/procedures/catalog.json.gz');
  const catalog: ProcedureCatalog = JSON.parse((await promisify(gunzip)(await readFile(file))).toString('utf8'));
  return catalog.items.find(item => item.code === code)?.detail;
}

export function compareDetails(before: Partial<Detail> | undefined, after: Partial<Detail> | undefined) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter(key => key !== 'fetchedAt') as (keyof Detail)[];
  // Không so bằng chuỗi: cơ sở dữ liệu xếp lại thứ tự khoá.
  return keys.filter(key => !isDeepStrictEqual(before?.[key], after?.[key]))
    .map(field => ({ field, before: before?.[field] ?? null, after: after?.[field] ?? null }));
}

@Controller('procedure-admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...PROCEDURE_ROLES['procedures:read'])
export class ProcedureReviewController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ProcedureFormRegistry) private readonly registry: ProcedureFormRegistry,
  ) {}

  @Get('changes')
  async changes(@Query() query: ProcedureChangesQueryDto) {
    const { page, pageSize, skip, take } = paging(query);
    const where: Prisma.ProcedureChangeWhereInput = { level: query.level, status: query.status };
    if (query.q) {
      // So không dấu, nên lọc mã trước rồi mới phân trang.
      const words = fold(query.q).split(' ');
      const names = await this.db.procedureChange.findMany({ distinct: ['code', 'name'], select: { code: true, name: true } });
      where.OR = names.filter(row => { const text = fold(row.code + ' ' + row.name); return words.every(word => text.includes(word)); });
    }
    const [rows, total, open] = await Promise.all([
      this.db.procedureChange.findMany({ where, skip, take,
        orderBy: query.status === 'OPEN' ? [{ dueAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }] }),
      this.db.procedureChange.count({ where }),
      this.db.procedureChange.groupBy({ by: ['level'], where: { status: 'OPEN' }, _count: true }),
    ]);
    const items = rows.map(({ fields, ...row }) => ({ ...row, reported: reportedIn(fields)?.field ?? null }));
    return { items: await this.withAssignee(items), total, page, pageSize, open: Object.fromEntries(open.map(row => [row.level, row._count])) };
  }

  @Get('changes/:id')
  async change(@Param('id') id: string) {
    const change = await this.db.procedureChange.findUnique({ where: { id } });
    if (!change) throw new NotFoundException('Không tìm thấy thay đổi cần rà.');
    const { fields, ...row } = change;
    const legal = legalFields(fields);
    const [watch, versions] = await Promise.all([
      legal.length ? loadWatch() : undefined,
      this.db.procedureVersion.findMany({ where: { code: row.code, OR: [{ active: true }, { hash: { in: [row.fromHash, row.toHash].filter(hash => hash !== null) } }] },
        select: { hash: true, active: true, detail: true } }),
    ]);
    const detail = (hash: string | null) => versions.find(item => item.hash === hash)?.detail as Partial<Detail> | undefined;
    const bases = (versions.find(item => item.active)?.detail as Partial<Detail> | undefined)?.legalBases
      ?? watch?.procedures.find(item => item.code === row.code)?.bases ?? [];
    const states = await this.states();
    const differences = legal.map(({ by, form, ...item }) => ({
      ...item,
      // Số hiệu lưu dạng rút gọn để so; văn bản ghi số nhỏ hơn 10 có số 0 ở đầu.
      before: { code: item.code.replace(/^(?=\d\/)/, '0'), name: item.field === 'legalBases' ? citedBasis(bases, item.code)?.name ?? null : null },
      after: by,
      form: form ? states.find(state => state.id + '@' + state.version === form)
        ?? { id: form.split('@')[0], version: form.split('@')[1], title: watch?.forms.find(entry => entry.id + '@' + entry.version === form)?.title ?? null } : null,
    }));
    const versionDifferences = row.toHash ? compareDetails(row.fromHash ? detail(row.fromHash) ?? await packaged(row.code) : undefined, detail(row.toHash)) : [];
    const [item] = await this.withAssignee([row]);
    return { ...item, differences, versionDifferences, reported: await this.reported(row.code, fields) };
  }

  /** Các lượt người dân báo dẫn tới việc rà: lượt đang chờ, hoặc lượt đã đóng cùng kết luận. */
  private async reported(code: string, fields: Prisma.JsonValue) {
    const spot = reportedIn(fields);
    if (!spot) return null;
    const reports = await this.db.procedureReport.findMany({ where: spot.closed ? { id: { in: spot.closed } } : { code, field: spot.field, status: 'OPEN' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, select: { id: true, reason: true, note: true, repeated: true, createdAt: true } });
    return { field: spot.field, reports };
  }

  @Post('changes/:id/approve')
  @Roles(...PROCEDURE_ROLES['procedures:review'])
  approve(@Req() req: any, @Param('id') id: string, @Body() dto: ApproveProcedureChangeDto) {
    return this.conclude(req, id, dto.expectedVersion, 'APPROVED', dto.conclusion || null);
  }

  @Post('changes/:id/reject')
  @Roles(...PROCEDURE_ROLES['procedures:review'])
  reject(@Req() req: any, @Param('id') id: string, @Body() dto: RejectProcedureChangeDto) {
    return this.conclude(req, id, dto.expectedVersion, 'REJECTED', dto.reason);
  }

  private async conclude(req: any, id: string, version: number, status: 'APPROVED' | 'REJECTED', conclusion: string | null) {
    const actor = getActor(req);
    await write(this.db, async tx => {
      const row = await tx.procedureChange.findUnique({ where: { id }, select: { code: true, level: true, status: true, fields: true } });
      if (!row) throw new NotFoundException('Không tìm thấy thay đổi cần rà.');
      if (row.status !== 'OPEN') throw new ConflictException('Thay đổi này đã có kết luận. Vui lòng tải lại.');
      // Kết luận việc do người dân báo thì đóng luôn các lượt báo đó. Có lượt mới thì `version` đã tăng nên không đóng nhầm lượt chưa xem.
      const spot = reportedIn(row.fields);
      const reports = spot ? await tx.procedureReport.findMany({ where: { code: row.code, field: spot.field, status: 'OPEN' }, select: { id: true } }) : [];
      const closed = reports.map(report => report.id);
      const result = await tx.procedureChange.updateMany({ where: { id, version, status: 'OPEN' },
        data: { status, conclusion, assigneeId: actor.id, version: { increment: 1 }, ...(spot && { fields: [{ reported: spot.field, closed }] }) } });
      if (result.count !== 1) throw stale();
      if (closed.length) await tx.procedureReport.updateMany({ where: { id: { in: closed } }, data: { status: 'RESOLVED', handlerId: actor.id, handledAt: new Date(),
        resolution: conclusion ?? 'Đã xử lý cùng việc rà gấp.', version: { increment: 1 } } });
      await audit(tx, actor, { action: 'PROCEDURE_CHANGE_' + status, entityType: 'ProcedureChange', entityId: id,
        metadata: { code: row.code, level: row.level, fromStatus: row.status, toStatus: status, ...(closed.length && { changedRows: closed.length }), ...(conclusion && { reason: conclusion }) } });
    });
    return this.change(id);
  }

  @Get('forms')
  forms() { return this.states(); }

  @Post('forms/:id/state')
  @Roles(...PROCEDURE_ROLES['procedures:review'])
  async setForm(@Req() req: any, @Param('id') formId: string, @Body() dto: SetProcedureFormStateDto) {
    const actor = getActor(req);
    const { formVersion, status, reason, expectedVersion } = dto;
    if (containsIdentityData(reason)) throw new BadRequestException('Lý do hiện cho người dân, không ghi số giấy tờ hoặc số điện thoại.');
    const { entries, mapped } = this.registry.current();
    const form = entries.find(item => item.form.id === formId)?.form ?? mapped.find(item => item.id === formId);
    if (!form) throw new NotFoundException('Không tìm thấy tờ khai.');
    if (form.version !== formVersion) throw new ConflictException('Mẫu đã có phiên bản khác. Vui lòng tải lại.');
    await write(this.db, async tx => {
      const row = await tx.procedureFormState.findUnique({ where: { formId_formVersion: { formId, formVersion } } });
      if ((row?.version ?? 0) !== expectedVersion) throw stale();
      if (status === 'ACTIVE') {
        if (!row || row.status === 'ACTIVE') throw new ConflictException('Mẫu đang được dùng.');
        const open = await tx.procedureChange.findMany({ where: { status: 'OPEN' }, select: { fields: true } });
        const count = open.filter(change => legalFields(change.fields).some(item => item.form === formId + '@' + formVersion && holdsForm(item))).length;
        if (count) throw new ConflictException('Còn ' + count + ' thủ tục dùng mẫu này chưa có kết luận rà soát.');
      }
      if (row) {
        const result = await tx.procedureFormState.updateMany({ where: { formId, formVersion, version: expectedVersion },
          data: { status, reason, version: { increment: 1 } } });
        if (result.count !== 1) throw stale();
      } else await tx.procedureFormState.create({ data: { formId, formVersion, status, reason } });
      await audit(tx, actor, { action: status === 'ACTIVE' ? 'PROCEDURE_FORM_OPENED' : 'PROCEDURE_FORM_LOCKED', entityType: 'ProcedureFormState',
        entityId: formId + '@' + formVersion, metadata: { formId, formVersion, fromStatus: row?.status ?? 'ACTIVE', toStatus: status, reason } });
    });
    return (await this.states()).find(item => item.id === formId);
  }

  @Get('runs')
  async runs(@Query() query: ProcedureRunsQueryDto) {
    const { page, pageSize, skip, take } = paging(query);
    const where: Prisma.ProcedureSyncRunWhereInput = { source: query.source };
    const [items, total] = await Promise.all([
      this.db.procedureSyncRun.findMany({ where, skip, take, omit: { cursor: true, heartbeat: true }, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }] }),
      this.db.procedureSyncRun.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  /** Số văn bản chưa thấy ở nguồn nào, kèm tổng theo loại và năm. */
  @Get('gaps')
  async gaps(@Query() query: LegalGapsQueryDto) {
    const { page, pageSize, skip, take } = paging(query);
    const missing: Prisma.LegalGapWhereInput = { status: { not: 'FILLED' }, year: query.year };
    const where = { ...missing, kind: query.kind || undefined };
    const [items, total, groups] = await Promise.all([
      this.db.legalGap.findMany({ where, skip, take, orderBy: [{ year: 'desc' }, { kind: 'asc' }, { number: 'desc' }] }),
      this.db.legalGap.count({ where }),
      this.db.legalGap.groupBy({ by: ['year', 'kind'], where: missing, _count: true, orderBy: [{ year: 'desc' }, { kind: 'asc' }] }),
    ]);
    return { items, total, page, pageSize, summary: groups.map(({ year, kind, _count }) => ({ year, kind, missing: _count })) };
  }

  /** Mẫu đang phát hành kèm trạng thái. `blocked` là lý do khoá do chính tệp mẫu, không mở bằng tay được. */
  private async states() {
    const { entries, mapped } = this.registry.current();
    const rows = new Map((await this.db.procedureFormState.findMany()).map(row => [row.formId + '@' + row.formVersion, row]));
    const forms = [...entries.map(({ form: { id, version, title, uses }, reason }) => ({ id, version, title, procedures: [...new Set(uses.map(use => use.procedure))], blocked: reason ?? null })),
      ...mapped.map(({ id, version, title, procedures }) => ({ id, version, title, procedures, blocked: null }))];
    return forms.map(form => {
      const row = rows.get(form.id + '@' + form.version);
      return { ...form, status: row?.status ?? 'ACTIVE', reason: row?.reason ?? null, stateVersion: row?.version ?? 0, updatedAt: row?.updatedAt ?? null };
    });
  }

  private async withAssignee<T extends { assigneeId: string | null }>(rows: T[]) {
    const ids = [...new Set(rows.flatMap(row => row.assigneeId ?? []))];
    const users = ids.length ? await this.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
    return rows.map(({ assigneeId, ...row }) => ({ ...row, assignee: users.find(user => user.id === assigneeId) ?? null }));
  }
}
