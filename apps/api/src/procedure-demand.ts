import { Controller, Get, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import { PROCEDURE_ROLES } from './access';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import { PrismaService } from './prisma.service';
import { NoStoreInterceptor } from './procedure-public';
import { ProcedureStore } from './procedure-store';
import { loadWatch } from './procedure-updates/changes';
import { vietnamTime } from './procedure-updates/shared';

/** Lượt tìm; lượt tìm chỉ ra thủ tục gần đúng; lượt tìm không ra; lượt mở thủ tục; lượt lấy mẫu để tạo tờ khai. */
export const DEMAND_KINDS = ['search', 'near', 'none', 'view', 'form'] as const;
export type DemandKind = typeof DEMAND_KINDS[number];
export const DEMAND_DAYS = [7, 30, 90] as const;
/** Số nhỏ hơn mức này chỉ trả về là ít, không trả con số. */
export const DEMAND_FLOOR = 5;
const DAY = 86_400_000;
const dayOf = (date: Date) => vietnamTime(date).toISOString().slice(0, 10);

/** Đếm lượt dùng theo ngày. Chỉ giữ loại, mã và số đếm; không giữ câu hỏi, địa chỉ mạng hay thiết bị. */
@Injectable()
export class DemandCounter implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(DemandCounter.name);
  private waiting = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private failed = false;
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.flush(), 30_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.flush();
  }

  /** `code` là mã thủ tục có trong danh mục, không nhận nội dung người dùng gõ. */
  add(kind: DemandKind, code = '') {
    const key = [dayOf(new Date()), kind, code].join('|');
    this.waiting.set(key, (this.waiting.get(key) ?? 0) + 1);
  }

  /** Cộng dồn vào cơ sở dữ liệu bằng một câu lệnh. Lỗi thì giữ lại cho lượt sau. */
  async flush() {
    if (!this.waiting.size) return;
    const batch = this.waiting;
    this.waiting = new Map();
    const rows = [...batch].map(([key, count]) => {
      const [day, kind, code] = key.split('|');
      return Prisma.sql`(${day}::date, ${kind}, ${code}, ${count}::int)`;
    });
    try {
      await this.db.$executeRaw`INSERT INTO "ProcedureDemand" ("day", "kind", "code", "count") VALUES ${Prisma.join(rows)}
        ON CONFLICT ("day", "kind", "code") DO UPDATE SET "count" = "ProcedureDemand"."count" + EXCLUDED."count"`;
      this.failed = false;
    } catch {
      for (const [key, count] of batch) this.waiting.set(key, (this.waiting.get(key) ?? 0) + count);
      if (!this.failed) this.log.warn('Chưa ghi được số lượt tra cứu thủ tục, sẽ ghi lại ở lượt sau.');
      this.failed = true;
    }
  }
}

export class ProcedureDemandQueryDto {
  @IsOptional() @Type(() => Number) @IsIn(DEMAND_DAYS, { message: 'Khoảng thời gian không hợp lệ' }) days?: typeof DEMAND_DAYS[number];
}

/** `null` là có nhưng ít hơn mức được hiện. */
const shown = (count: number) => count && count < DEMAND_FLOOR ? null : count;

@Controller('procedure-admin/demand')
@UseInterceptors(NoStoreInterceptor)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...PROCEDURE_ROLES['procedures:read'])
export class ProcedureDemandController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService, @Inject(ProcedureStore) private readonly store: ProcedureStore,
    @Inject(DemandCounter) private readonly counter: DemandCounter) {}

  @Get()
  async demand(@Query() { days = 30 }: ProcedureDemandQueryDto) {
    await this.counter.flush();
    const now = new Date(), list = Array.from({ length: days }, (_, i) => dayOf(new Date(now.getTime() - (days - 1 - i) * DAY)));
    const where: Prisma.ProcedureDemandWhereInput = { day: { gte: new Date(list[0]), lte: new Date(list[days - 1]) } };
    const [daily, views, watch] = await Promise.all([
      this.db.procedureDemand.groupBy({ by: ['day', 'kind'], where, _sum: { count: true } }),
      this.db.procedureDemand.groupBy({ by: ['code'], where: { ...where, kind: 'view' }, _sum: { count: true },
        orderBy: [{ _sum: { count: 'desc' } }, { code: 'asc' }], take: 20 }),
      loadWatch(),
    ]);
    const made = new Map((await this.db.procedureDemand.groupBy({ by: ['code'], where: { ...where, kind: 'form', code: { in: views.map(row => row.code) } },
      _sum: { count: true } })).map(row => [row.code, row._sum.count ?? 0]));
    const sums = new Map(daily.map(row => [row.day.toISOString().slice(0, 10) + row.kind, row._sum.count ?? 0]));
    const total = (kind: DemandKind) => list.reduce((sum, day) => sum + (sums.get(day + kind) ?? 0), 0);
    return {
      days, from: list[0], to: list[days - 1], floor: DEMAND_FLOOR,
      totals: Object.fromEntries(DEMAND_KINDS.map(kind => [kind, shown(total(kind))])) as Record<DemandKind, number | null>,
      byDay: list.map(day => ({ day, search: shown(sums.get(day + 'search') ?? 0), view: shown(sums.get(day + 'view') ?? 0) })),
      procedures: views.flatMap(({ code, _sum }) => {
        const found = this.store.find(code);
        return found ? [{ code, id: found.item.id, name: found.item.name, short: found.base.short ?? null, views: shown(_sum.count ?? 0),
          fillable: watch.forms.some(form => form.procedures.includes(code)), forms: shown(made.get(code) ?? 0) }] : [];
      }),
    };
  }
}
