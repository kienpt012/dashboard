import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConnectorKind, ConnectorRunStatus, ConnectorRunTrigger, Prisma, Role } from '@prisma/client';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { audit, getActor } from '../access';
import { JwtAuthGuard, Roles, RolesGuard } from '../common';
import { asColumns, isBuiltinDataset, storedRowKey } from '../datasets';
import type { DatasetColumn } from '../formula';
import { PrismaService } from '../prisma.service';
import { RateLimitService } from '../rate-limit';
import { type AuthConfig, secretStatus } from './auth';
import { type ConnectorConfig, validateConnectorConfig } from './config';
import { hostPolicy } from './http';
import { describeSource, runView } from './run';
import { describeCycle, parseUpdateCycle, plannedRunAt } from './schedule';
import { ConnectorWorker } from './worker';

// Quản trị nguồn kết nối của bảng dữ liệu (chỉ quản trị hệ thống): khai báo, bật lịch, chạy thử (lấy về và xem trước,
// chưa ghi), lấy và ghi ngay, xem nhật ký kết nối.

export class SaveConnectorDto {
  @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
  @IsIn(['LGSP', 'API', 'FILE'], { message: 'Loại nguồn chỉ được là LGSP, API hoặc tệp' }) kind!: ConnectorKind;
  @IsString({ message: 'Địa chỉ nguồn không hợp lệ' }) @MaxLength(2048, { message: 'Địa chỉ nguồn tối đa 2048 ký tự' }) endpoint!: string;
  @IsOptional() @IsIn(['auto', 'json', 'xml', 'xlsx'], { message: 'Định dạng dữ liệu không hợp lệ' }) format?: string;
  @IsOptional() @IsObject({ message: 'Cấu hình yêu cầu không hợp lệ' }) request?: Record<string, unknown>;
  @IsOptional() @IsObject({ message: 'Cấu hình xác thực không hợp lệ' }) auth?: Record<string, unknown>;
  @IsOptional() @IsString({ message: 'Mã tài khoản kết nối không hợp lệ' }) @MaxLength(60) credentialKey?: string;
  @IsObject({ message: 'Cấu hình ánh xạ không hợp lệ' }) mapping!: Record<string, unknown>;
}

export class ScheduleConnectorDto {
  @IsBoolean({ message: 'Trạng thái lịch chạy không hợp lệ' }) enabled!: boolean;
  @IsInt() @Min(1) expectedVersion!: number;
}

export class ConnectorRunsQueryDto {
  @IsOptional() @IsString() @MaxLength(48) dataset?: string;
  @IsOptional() @IsIn(['RUNNING', 'SUCCEEDED', 'FAILED']) status?: ConnectorRunStatus;
  @IsOptional() @IsIn(['SCHEDULED', 'MANUAL', 'PREVIEW']) trigger?: ConnectorRunTrigger;
  @IsOptional() @Matches(/^\d{1,4}$/) take?: string;
  @IsOptional() @Matches(/^\d{1,6}$/) skip?: string;
}

const conflict = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2034'].includes(error.code);

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class ConnectorsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly worker: ConnectorWorker,
    private readonly rate: RateLimitService,
  ) {}

  private async customDataset(code: string) {
    const dataset = await this.prisma.dataset.findUnique({ where: { code }, include: { connector: true } });
    if (dataset) return dataset;
    if (isBuiltinDataset(code)) throw new BadRequestException('Bảng dữ liệu hệ thống không gắn nguồn kết nối');
    throw new NotFoundException('Không tìm thấy bảng dữ liệu');
  }

  private connectorView(connector: NonNullable<Awaited<ReturnType<ConnectorsController['customDataset']>>['connector']>) {
    const auth = (connector.auth ?? { type: 'none' }) as unknown as AuthConfig;
    return {
      id: connector.id,
      kind: connector.kind,
      endpoint: connector.endpoint,
      format: connector.format,
      request: connector.request,
      auth: connector.auth,
      credentialKey: connector.credentialKey,
      mapping: connector.mapping,
      scheduleEnabled: connector.scheduleEnabled,
      nextRunAt: connector.nextRunAt,
      lastRunAt: connector.lastRunAt,
      lastStatus: connector.lastStatus,
      lastSuccessAt: connector.lastSuccessAt,
      failureCount: connector.failureCount,
      version: connector.version,
      updatedAt: connector.updatedAt,
      running: Boolean(connector.leaseUntil && connector.leaseUntil > new Date()),
      secrets: secretStatus(auth, connector.credentialKey, process.env),
    };
  }

  /** Tất cả nguồn kết nối với lần chạy gần nhất, cho màn hình Kết nối dữ liệu. */
  @Get('connectors')
  async list() {
    const now = new Date();
    const connectors = await this.prisma.datasetConnector.findMany({
      include: {
        dataset: { select: { code: true, name: true, updateCycle: true } },
        runs: { orderBy: { startedAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'asc' },
    });
    return connectors.map(connector => {
      const cycle = parseUpdateCycle(connector.dataset.updateCycle);
      const secrets = secretStatus((connector.auth ?? { type: 'none' }) as unknown as AuthConfig, connector.credentialKey, process.env);
      return {
        id: connector.id,
        dataset: { code: connector.dataset.code, name: connector.dataset.name },
        kind: connector.kind,
        source: describeSource(connector.kind, connector.endpoint, { now, lastSuccessAt: connector.lastSuccessAt }),
        updateCycle: connector.dataset.updateCycle,
        cycle: cycle ? describeCycle(cycle) : null,
        scheduleEnabled: connector.scheduleEnabled,
        nextRunAt: connector.nextRunAt,
        lastRunAt: connector.lastRunAt,
        lastStatus: connector.lastStatus,
        lastSuccessAt: connector.lastSuccessAt,
        failureCount: connector.failureCount,
        secretsReady: secrets.every(item => !item.required || item.present),
        lastRun: connector.runs[0] ? runView(connector.runs[0]) : null,
      };
    });
  }

  /** Nhật ký kết nối của mọi nguồn, mới nhất trước. */
  @Get('connector-runs')
  async runs(@Query() query: ConnectorRunsQueryDto) {
    const take = Math.min(Math.max(Number(query.take) || 50, 1), 200);
    const skip = Math.max(Number(query.skip) || 0, 0);
    let datasetId: string | undefined;
    if (query.dataset) {
      const dataset = await this.prisma.dataset.findUnique({ where: { code: query.dataset }, select: { id: true } });
      if (!dataset) return { total: 0, items: [] };
      datasetId = dataset.id;
    }
    const where: Prisma.ConnectorRunWhereInput = {
      ...(datasetId ? { datasetId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.trigger ? { trigger: query.trigger } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.connectorRun.count({ where }),
      this.prisma.connectorRun.findMany({ where, orderBy: { startedAt: 'desc' }, take, skip }),
    ]);
    const ids = [...new Set(items.map(item => item.datasetId))];
    const datasets = ids.length ? await this.prisma.dataset.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } }) : [];
    const names = new Map(datasets.map(item => [item.id, { code: item.code, name: item.name }]));
    return { total, items: items.map(item => ({ ...runView(item), dataset: names.get(item.datasetId) ?? null })) };
  }

  @Get('datasets/:code/connector')
  async detail(@Param('code') code: string) {
    const dataset = await this.customDataset(code);
    const cycle = parseUpdateCycle(dataset.updateCycle);
    const runs = dataset.connector
      ? await this.prisma.connectorRun.findMany({ where: { connectorId: dataset.connector.id }, orderBy: { startedAt: 'desc' }, take: 20 })
      : [];
    const policy = hostPolicy(process.env);
    return {
      dataset: { code: dataset.code, name: dataset.name, updateCycle: dataset.updateCycle, columns: asColumns(dataset.columns) },
      cycle: cycle ? describeCycle(cycle) : null,
      connector: dataset.connector ? this.connectorView(dataset.connector) : null,
      runs: runs.map(runView),
      environment: { allowedHosts: policy.allowedHosts, fileDir: Boolean(process.env.CONNECTOR_FILE_DIR?.trim()) },
    };
  }

  @Put('datasets/:code/connector')
  async save(@Req() req: any, @Param('code') code: string, @Body() dto: SaveConnectorDto) {
    const actor = getActor(req);
    const dataset = await this.customDataset(code);
    const columns = asColumns(dataset.columns);
    const parsed = validateConnectorConfig(
      { kind: dto.kind, endpoint: dto.endpoint, format: dto.format, request: dto.request, auth: dto.auth, credentialKey: dto.credentialKey, mapping: dto.mapping },
      columns,
      hostPolicy(process.env),
    );
    if (!parsed.ok) throw new BadRequestException(parsed.errors.join(' '));
    const config = parsed.config;
    const data = {
      kind: config.kind,
      endpoint: config.endpoint,
      format: config.format,
      request: config.request as unknown as Prisma.InputJsonValue,
      auth: config.auth as unknown as Prisma.InputJsonValue,
      credentialKey: config.credentialKey,
      mapping: config.mapping as unknown as Prisma.InputJsonValue,
      updatedById: actor.id,
    };
    try {
      await this.prisma.$transaction(async tx => {
        const current = await tx.datasetConnector.findUnique({ where: { datasetId: dataset.id } });
        if (current) {
          if (dto.expectedVersion !== current.version) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
          const changed = await tx.datasetConnector.updateMany({
            where: { id: current.id, version: current.version },
            data: {
              ...data,
              nextRunAt: plannedRunAt(dataset.updateCycle, current.scheduleEnabled, new Date(), current.lastSuccessAt),
              version: { increment: 1 },
            },
          });
          if (changed.count !== 1) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
          await this.rekeyRows(tx, dataset.id, current.mapping, config, columns);
        } else {
          if (dto.expectedVersion !== undefined) throw new ConflictException('Nguồn kết nối đã bị gỡ. Vui lòng tải lại.');
          await tx.datasetConnector.create({ data: { ...data, datasetId: dataset.id, createdById: actor.id } });
          await this.rekeyRows(tx, dataset.id, null, config, columns);
        }
        await audit(tx, actor, {
          action: 'DATASET_CONNECTOR_SAVED', entityType: 'Dataset', entityId: dataset.id, departmentId: dataset.ownerDepartmentId,
          metadata: { code, connectorKind: config.kind },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 60_000 });
    } catch (error) {
      if (conflict(error)) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
      throw error;
    }
    return this.detail(code);
  }

  /**
   * Đổi sang cập nhật theo khoá, hoặc đổi cột khoá: tính lại khoá của các dòng đã lấy từ nguồn để lượt sau khớp đúng dòng
   * cũ thay vì thêm trùng. Dữ liệu đã có mà trùng khoá mới thì từ chối lưu.
   */
  private async rekeyRows(tx: Prisma.TransactionClient, datasetId: string, previous: Prisma.JsonValue | null, config: ConnectorConfig, columns: readonly DatasetColumn[]) {
    const keyColumns = config.mapping.keyColumns ?? [];
    const before = previous && typeof previous === 'object' && !Array.isArray(previous) ? (previous as { keyColumns?: string[] }).keyColumns ?? [] : [];
    if (JSON.stringify(before) === JSON.stringify(keyColumns)) return;
    const rows = await tx.datasetRow.findMany({ where: { datasetId, sourceRunId: { not: null } }, select: { id: true, data: true } });
    if (!rows.length) return;
    const keys = new Map<string, string>();
    const seen = new Set<string>();
    for (const row of rows) {
      const key = storedRowKey(row.data, keyColumns);
      if (!key) continue;
      if (seen.has(key)) {
        const labels = keyColumns.map(item => columns.find(column => column.key === item)?.label ?? item).join(', ');
        throw new ConflictException(`Dữ liệu đã lấy từ nguồn có dòng trùng giá trị cột khoá (${labels}); chạy một lượt «Thay toàn bộ» trước rồi mới đổi cột khoá.`);
      }
      seen.add(key);
      keys.set(row.id, key);
    }
    await tx.datasetRow.updateMany({ where: { datasetId, sourceRunId: { not: null } }, data: { sourceKey: null } });
    for (const [id, key] of keys) await tx.datasetRow.update({ where: { id }, data: { sourceKey: key } });
  }

  @Delete('datasets/:code/connector')
  async remove(@Req() req: any, @Param('code') code: string, @Query('expectedVersion') expectedVersionRaw?: string) {
    const actor = getActor(req);
    const dataset = await this.customDataset(code);
    const connector = dataset.connector;
    if (!connector) throw new NotFoundException('Bảng chưa có nguồn kết nối');
    const expectedVersion = Number(expectedVersionRaw);
    if (!Number.isInteger(expectedVersion) || expectedVersion !== connector.version) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
    try {
      await this.prisma.$transaction(async tx => {
        const removed = await tx.datasetConnector.deleteMany({ where: { id: connector.id, version: expectedVersion } });
        if (removed.count !== 1) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
        await audit(tx, actor, {
          action: 'DATASET_CONNECTOR_DELETED', entityType: 'Dataset', entityId: dataset.id, departmentId: dataset.ownerDepartmentId,
          metadata: { code, connectorKind: connector.kind },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (conflict(error)) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
      throw error;
    }
    return { ok: true };
  }

  @Post('datasets/:code/connector/schedule')
  async schedule(@Req() req: any, @Param('code') code: string, @Body() dto: ScheduleConnectorDto) {
    const actor = getActor(req);
    const dataset = await this.customDataset(code);
    const connector = dataset.connector;
    if (!connector) throw new NotFoundException('Bảng chưa có nguồn kết nối');
    if (dto.enabled) {
      if (!parseUpdateCycle(dataset.updateCycle)) {
        throw new BadRequestException(`Chu kỳ cập nhật «${dataset.updateCycle || 'chưa khai báo'}» không có lịch cố định; sửa chu kỳ của bảng, ví dụ «Hằng tháng, ngày 20».`);
      }
      const missing = secretStatus((connector.auth ?? { type: 'none' }) as unknown as AuthConfig, connector.credentialKey, process.env)
        .filter(item => item.required && !item.present);
      if (missing.length) throw new BadRequestException(`Chưa đặt biến môi trường ${missing.map(item => item.name).join(', ')}.`);
    }
    try {
      await this.prisma.$transaction(async tx => {
        const changed = await tx.datasetConnector.updateMany({
          where: { id: connector.id, version: dto.expectedVersion },
          data: {
            scheduleEnabled: dto.enabled,
            nextRunAt: plannedRunAt(dataset.updateCycle, dto.enabled, new Date(), connector.lastSuccessAt),
            ...(dto.enabled ? { failureCount: 0 } : {}),
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
        await audit(tx, actor, {
          action: 'DATASET_CONNECTOR_SCHEDULE', entityType: 'Dataset', entityId: dataset.id, departmentId: dataset.ownerDepartmentId,
          metadata: { code, scheduleEnabled: dto.enabled },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (conflict(error)) throw new ConflictException('Nguồn kết nối vừa được cập nhật. Vui lòng tải lại.');
      throw error;
    }
    return this.detail(code);
  }

  private async execute(req: any, code: string, trigger: ConnectorRunTrigger) {
    const actor = getActor(req);
    const dataset = await this.customDataset(code);
    if (!dataset.connector) throw new NotFoundException('Bảng chưa có nguồn kết nối');
    this.rate.consume('connector-run', actor.id, { limit: 30, windowMs: 10 * 60_000 });
    const report = await this.worker.run(dataset.connector.id, trigger, actor);
    if (!report) throw new NotFoundException('Bảng chưa có nguồn kết nối');
    if (report.busy) throw new ConflictException('Nguồn đang được lấy dữ liệu; thử lại sau ít phút.');
    return report;
  }

  /** Chạy thử: lấy về, ánh xạ, kiểm tra và trả bản xem trước; không ghi dữ liệu. */
  @Post('datasets/:code/connector/preview')
  preview(@Req() req: any, @Param('code') code: string) {
    return this.execute(req, code, ConnectorRunTrigger.PREVIEW);
  }

  /** Lấy và ghi ngay, không chờ lịch. */
  @Post('datasets/:code/connector/run')
  runNow(@Req() req: any, @Param('code') code: string) {
    return this.execute(req, code, ConnectorRunTrigger.MANUAL);
  }
}
