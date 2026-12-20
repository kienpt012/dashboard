import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConnectorRunTrigger } from '@prisma/client';
import { type Actor, SYSTEM_ACTOR } from '../access';
import { PrismaService } from '../prisma.service';
import { TokenCache } from './auth';
import { createTransport, hostPolicy, type Transport } from './http';
import { failInterruptedRuns, type RunDeps, runConnector, type RunReport } from './run';

// Bộ lập lịch nguồn kết nối chạy trong tiến trình API (như bộ giám sát thời hạn): mỗi phút tìm nguồn đã đến lịch, chạy
// lần lượt từng nguồn. Token LGSP dùng chung giữa lượt theo lịch và lượt chạy tay.

const BATCH = 5;

function parseBoundedInteger(raw: string | undefined, fallback: number, min: number, max: number) {
  const value = Number(raw);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

@Injectable()
export class ConnectorWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ConnectorWorker.name);
  private readonly tokens = new TokenCache();
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private activeRun: Promise<number> | null = null;
  /** Thay lớp gọi HTTP khi kiểm thử. */
  transportFactory: () => Transport = () => createTransport(hostPolicy(process.env));

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.intervalMs = parseBoundedInteger(config.get<string>('CONNECTOR_POLL_MS'), 60_000, 10_000, 3_600_000);
  }

  onApplicationBootstrap(): void {
    if (process.env.DISABLE_CONNECTOR_WORKER === 'true') return;
    this.timer = setInterval(() => void this.runSafely(), this.intervalMs);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.activeRun) await this.activeRun;
  }

  deps(): RunDeps {
    return { transport: this.transportFactory(), tokens: this.tokens, env: process.env };
  }

  run(connectorId: string, trigger: ConnectorRunTrigger, actor: Actor): Promise<RunReport | null> {
    return runConnector(this.prisma, connectorId, trigger, actor, this.deps());
  }

  runSafely(now = new Date()): Promise<number> {
    if (this.activeRun) return this.activeRun;
    this.activeRun = this.runDue(now)
      .catch(error => {
        this.logger.error(`Bộ lập lịch kết nối gặp lỗi: ${error instanceof Error ? error.name : 'không xác định'}`);
        return 0;
      })
      .finally(() => {
        this.activeRun = null;
      });
    return this.activeRun;
  }

  async runDue(now = new Date()): Promise<number> {
    await failInterruptedRuns(this.prisma, now);
    const due = await this.prisma.datasetConnector.findMany({
      where: { scheduleEnabled: true, nextRunAt: { lte: now } },
      orderBy: { nextRunAt: 'asc' },
      take: BATCH,
      select: { id: true, dataset: { select: { code: true } } },
    });
    let finished = 0;
    for (const item of due) {
      const report = await this.run(item.id, ConnectorRunTrigger.SCHEDULED, SYSTEM_ACTOR);
      if (!report || report.busy) continue;
      finished += 1;
      const { run } = report;
      if (run.status === 'SUCCEEDED') this.logger.log(`Nguồn kết nối của bảng ${item.dataset.code}: nhận ${run.receivedCount}, ghi ${run.writtenCount}`);
      else this.logger.warn(`Nguồn kết nối của bảng ${item.dataset.code} lỗi ${run.errorCode ?? 'INTERNAL'}`);
    }
    return finished;
  }
}
