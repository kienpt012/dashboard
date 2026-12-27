import { BadRequestException, Body, ConflictException, Controller, Get, Header, Inject, Logger, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException, UseFilters, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Request } from 'express';
import { audit, getActor, PROCEDURE_ROLES, SYSTEM_ACTOR } from './access';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import { fold } from './datasets';
import { PrismaService } from './prisma.service';
import { NoStoreInterceptor, RetryAfterFilter } from './procedure-public';
import { ProcedureStore } from './procedure-store';
import { alertRoles, plain, settle, stale, type Tx, write } from './procedure-updates/shared';
import { dueAfter } from './procedure-updates/workdays';
import { containsIdentityData } from './procedures-source';
import { getClientIp, RateLimitService } from './rate-limit';

const Trim = () => Transform(({ value }: { value: unknown }) => typeof value === 'string' ? plain(value) : value);
/** Mục người dân thấy chưa đúng và loại sai. */
export const REPORT_FIELDS = ['PLACE', 'PAPERS', 'TIME', 'FEE', 'FORM', 'STEPS', 'OTHER'] as const;
export const REPORT_REASONS = ['WRONG', 'OUTDATED', 'MISSING', 'UNCLEAR'] as const;

export class CreateProcedureReportDto {
  @Matches(/^\d[\p{L}\d. -]{4,30}$/u, { message: 'Mã thủ tục không hợp lệ' }) code!: string;
  @IsIn(REPORT_FIELDS, { message: 'Vui lòng chọn mục chưa đúng' }) field!: typeof REPORT_FIELDS[number];
  @IsIn(REPORT_REASONS, { message: 'Vui lòng chọn loại sai' }) reason!: typeof REPORT_REASONS[number];
  @IsOptional() @Trim() @IsString() @MaxLength(500, { message: 'Ghi chú tối đa 500 ký tự' }) note?: string;
}

export class ProcedureReportsQueryDto {
  @IsOptional() @IsIn(['OPEN', 'RESOLVED'], { message: 'Trạng thái không hợp lệ' }) status?: 'OPEN' | 'RESOLVED';
  @IsOptional() @IsIn(REPORT_FIELDS, { message: 'Mục không hợp lệ' }) field?: typeof REPORT_FIELDS[number];
  @IsOptional() @Trim() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class ResolveProcedureReportDto {
  @IsInt() @Min(1) expectedVersion!: number;
  @Trim() @IsString() @MinLength(5, { message: 'Ghi chú xử lý cần ít nhất 5 ký tự' }) @MaxLength(500, { message: 'Ghi chú xử lý tối đa 500 ký tự' }) note!: string;
}

const HOUR = 3600_000;
/** Số lượt báo độc lập cùng một mục của một thủ tục để mở việc rà gấp. */
const ENOUGH = 3;

/** Số giấy tờ, số điện thoại, email. Khoảng tiền tròn nghìn và ngày tháng đứng liền nhau có đủ chín chữ số nhưng là nội dung cần báo. */
export function containsContact(value: string) {
  const text = value.normalize('NFKC');
  if (text.includes('@') || /[([]\s*(?:at|a còng)\s*[)\]]/iu.test(text) || /(?:gmail|yahoo|hotmail|outlook|icloud)\s*(?:\.|chấm|dot)\s*(?:com|vn)/iu.test(text)) return true;
  return containsIdentityData(text.replace(/(?<!\d[\s.]*)(?:\d{1,2}\.)?\d{1,3}\.000(?!\s*[.\d])/gu, ' tiền ')
    .replace(/(?<!\d\s*)(?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2])\/(?:19|20)\d{2}(?!\s*[/.-]?\s*\d{3})/gu, ' ngày '));
}

/** Người gửi để đếm lượt, chỉ giữ trong bộ nhớ. Một thuê bao IPv6 đổi được địa chỉ trong cả dải /64 nên tính theo dải. */
function sender(req: Request) {
  const ip = getClientIp(req);
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.split('::').map(part => part.split(':').filter(Boolean));
  return [...head, ...tail ? Array(Math.max(0, 8 - head.length - tail.length)).fill('0') : [], ...tail ?? []].slice(0, 4).join(':') + '::/64';
}

/** Mục bị báo của một việc rà; `closed` là các lượt báo đã đóng cùng kết luận. */
export function reportedIn(fields: Prisma.JsonValue) {
  const row = Array.isArray(fields) ? fields[0] : undefined;
  if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.reported !== 'string') return undefined;
  return { field: row.reported, closed: Array.isArray(row.closed) ? row.closed.filter(id => typeof id === 'string') : undefined };
}

/** Đủ số lượt báo độc lập đang chờ thì mở một việc rà gấp; đã có việc thì chỉ báo cho người đang xem là có lượt mới. */
async function escalate(tx: Tx, code: string, name: string, field: string, now: Date) {
  const open = (await tx.procedureChange.findMany({ where: { code, status: 'OPEN' }, select: { id: true, fields: true } })).find(row => reportedIn(row.fields)?.field === field);
  if (open) return void await tx.procedureChange.update({ where: { id: open.id }, data: { version: { increment: 1 } } });
  if (await tx.procedureReport.count({ where: { code, field, status: 'OPEN', repeated: false } }) < ENOUGH) return;
  const { id } = await tx.procedureChange.create({ data: { code, name, level: 'URGENT', dueAt: dueAfter(now, 2), fields: [{ reported: field }] } });
  await alertRoles(tx, ['CLERK', 'MANAGER', 'ADMIN'], 'Có thủ tục bị báo sai nhiều lần', name, 'reported:' + id);
  await audit(tx, SYSTEM_ACTOR, { action: 'PROCEDURE_CHANGES_OPENED', entityType: 'ProcedureChange', entityId: id, metadata: { code, level: 'URGENT' } });
}

/** Người dân báo nội dung chưa đúng. Không lưu địa chỉ mạng, không nhận thông tin liên hệ. */
@Controller('public/procedures/reports')
@UseFilters(RetryAfterFilter)
export class ProcedureReportsController {
  private readonly log = new Logger(ProcedureReportsController.name);
  constructor(@Inject(RateLimitService) private readonly rate: RateLimitService, @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ProcedureStore) private readonly store: ProcedureStore) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(@Req() req: Request, @Body() { code, field, reason, note }: CreateProcedureReportDto) {
    const from = sender(req);
    this.rate.consume('procedure-report', from, { limit: 8, windowMs: 10 * 60000, message: 'Bạn đã gửi nhiều lần. Vui lòng thử lại sau ít phút.' });
    if (note && containsContact(note)) throw new BadRequestException('Vui lòng không ghi số giấy tờ, số điện thoại hoặc email trong ghi chú.');
    const found = this.store.find(code);
    if (!found) throw new NotFoundException('Không tìm thấy thủ tục');
    this.rate.consume('procedure-report', 'all', { limit: 300, windowMs: HOUR, message: 'Đang có nhiều lượt gửi. Vui lòng thử lại sau.' });
    // Gửi lại cùng một chỗ từ cùng một nơi vẫn nhận ghi chú nhưng không tính là lượt độc lập.
    const spot = [from, code, field].join('|');
    let repeated = false;
    try { this.rate.consume('procedure-report-spot', spot, { limit: 1, windowMs: 72 * HOUR }); } catch { repeated = true; }
    try {
      await settle(() => write(this.db, async tx => {
        await tx.procedureReport.create({ data: { code, field, reason, note: note || null, repeated } });
        await escalate(tx, code, found.item.name, field, new Date());
      }), 6);
    } catch {
      if (!repeated) this.rate.reset('procedure-report-spot', spot);
      // Lỗi của cơ sở dữ liệu có thể kèm ghi chú nên không đưa ra nhật ký.
      this.log.warn('Chưa ghi được lượt báo nội dung chưa đúng.');
      throw new ServiceUnavailableException('Chưa ghi nhận được. Vui lòng thử lại sau.');
    }
    return { message: 'Đã ghi nhận. Cán bộ phường sẽ kiểm tra lại nội dung này.' };
  }
}

@Controller('procedure-admin/reports')
@UseInterceptors(NoStoreInterceptor)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...PROCEDURE_ROLES['procedures:read'])
export class ProcedureReportReviewController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService, @Inject(ProcedureStore) private readonly store: ProcedureStore) {}

  @Get()
  async reports(@Query() query: ProcedureReportsQueryDto) {
    const { page = 1, pageSize = 20 } = query, where: Prisma.ProcedureReportWhereInput = { status: query.status, field: query.field };
    if (query.q) {
      const words = fold(query.q).split(' '), codes = await this.db.procedureReport.findMany({ distinct: ['code'], select: { code: true } });
      where.code = { in: codes.map(row => row.code).filter(code => { const text = fold(code + ' ' + this.name(code)); return words.every(word => text.includes(word)); }) };
    }
    const [items, total, open] = await Promise.all([
      this.db.procedureReport.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
      this.db.procedureReport.count({ where }),
      this.db.procedureReport.count({ where: { status: 'OPEN' } }),
    ]);
    return { items: await this.withHandler(items), total, page, pageSize, open };
  }

  @Post(':id/resolve')
  async resolve(@Req() req: any, @Param('id') id: string, @Body() { expectedVersion, note }: ResolveProcedureReportDto) {
    const actor = getActor(req);
    if (containsContact(note)) throw new BadRequestException('Kết quả xử lý lưu trong nhật ký, không ghi số giấy tờ, số điện thoại hoặc email.');
    const row = await write(this.db, async tx => {
      const report = await tx.procedureReport.findUnique({ where: { id } });
      if (!report) throw new NotFoundException('Không tìm thấy báo cáo của người dân.');
      if (report.status !== 'OPEN') throw new ConflictException('Nội dung này đã được xử lý. Vui lòng tải lại.');
      const result = await tx.procedureReport.updateMany({ where: { id, version: expectedVersion, status: 'OPEN' },
        data: { status: 'RESOLVED', resolution: note, handlerId: actor.id, handledAt: new Date(), version: { increment: 1 } } });
      if (result.count !== 1) throw stale();
      await audit(tx, actor, { action: 'PROCEDURE_REPORT_RESOLVED', entityType: 'ProcedureReport', entityId: id,
        metadata: { code: report.code, fromStatus: 'OPEN', toStatus: 'RESOLVED', reason: note } });
      return tx.procedureReport.findUniqueOrThrow({ where: { id } });
    });
    return (await this.withHandler([row]))[0];
  }

  private name(code: string) { return this.store.find(code)?.item.name ?? code; }

  private async withHandler<T extends { code: string; handlerId: string | null }>(rows: T[]) {
    const ids = [...new Set(rows.flatMap(row => row.handlerId ?? []))];
    const users = ids.length ? await this.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
    return rows.map(({ handlerId, ...row }) => ({ ...row, name: this.name(row.code), procedureId: this.store.find(row.code)?.item.id ?? null,
      handler: users.find(user => user.id === handlerId) ?? null }));
  }
}
