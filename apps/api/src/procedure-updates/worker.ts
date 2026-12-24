import { ConflictException, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { type ProcedureSource, type ProcedureSyncRun } from '@prisma/client';
import { audit, SYSTEM_ACTOR, type Actor } from '../access';
import { PrismaService } from '../prisma.service';
import { SourceError } from './http';
import { noticeReader } from './reader';
import { city, gazette, government } from './sources';
import { alertRoles, settle, type Tx, vietnamTime, write } from './shared';

export type Counts = Pick<ProcedureSyncRun, 'listed' | 'downloaded' | 'errors' | 'changed' | 'filled'>;
export type Batch = (tx: Tx) => Promise<void>;
export type Reader = (run: ProcedureSyncRun, counts: Counts) => Promise<Batch>;
const interval = 60_000;
export function period(source: ProcedureSource, now: Date) {
  const local = vietnamTime(now);
  const hours = source === 'NATIONAL' || source === 'GOVERNMENT' ? 24 : 6;
  const offset = source === 'NATIONAL' ? 90 : source === 'GOVERNMENT' ? 240 : source === 'CITY' ? 30 : 0;
  const size = hours * 3600_000;
  const start = Math.floor((local.getTime() - offset * interval) / size) * size + offset * interval;
  return new Date(start - 7 * 3600_000);
}

async function failed(tx: Tx, run: ProcedureSyncRun, errorCode: string, counts?: Counts) {
  const result = await tx.procedureSyncRun.updateMany({ where: { id: run.id, status: 'RUNNING' },
    data: { ...counts, changed: 0, filled: 0, errors: counts?.errors || 1, status: 'FAILED', errorCode, finishedAt: new Date() } });
  if (!result.count) return;
  await alertRoles(tx, ['ADMIN'], 'Không cập nhật được nguồn dữ liệu', run.source + ' · ' + errorCode, run.id);
  await audit(tx, SYSTEM_ACTOR, { action: 'PROCEDURE_SYNC_FAILED', entityType: 'ProcedureSyncRun', entityId: run.id,
    metadata: { source: run.source, errorCode } });
}

export async function closeInterrupted(db: PrismaService, now = new Date()) {
  return write(db, async tx => {
    const stale = await tx.procedureSyncRun.findMany({ where: { status: 'RUNNING', heartbeat: { lt: new Date(now.getTime() - 3 * interval) } } });
    for (const run of stale) await failed(tx, run, 'INTERRUPTED');
    return stale.length;
  });
}

@Injectable()
export class ProcedureUpdateWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(ProcedureUpdateWorker.name);
  private running = new Set<Promise<void>>();
  private timer?: NodeJS.Timeout;
  private checking = false;
  readonly enabled = process.env.PROCEDURE_UPDATES_ENABLED === 'true' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT;
  readonly readers = new Map<ProcedureSource, Reader>();

  constructor(private readonly db: PrismaService) {
    for (const source of [gazette, city, government]) this.readers.set(source.source, noticeReader(db, source));
  }

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await Promise.allSettled(this.running);
  }

  async tick() {
    if (this.checking) return;
    this.checking = true;
    try {
      await closeInterrupted(this.db);
      if (this.enabled) for (const source of this.readers.keys()) {
        try { await this.start(source); }
        catch (error) { if (!(error instanceof ConflictException)) throw error; }
      }
    } catch { this.log.warn('Không kiểm tra được lịch cập nhật thủ tục.'); }
    finally { this.checking = false; }
  }

  async start(source: ProcedureSource, actor: Actor = SYSTEM_ACTOR) {
    const reader = this.readers.get(source);
    if (!reader) throw new SourceError('UNKNOWN_SOURCE');
    const manual = actor.id !== SYSTEM_ACTOR.id;
    // Hai nguồn khác nhau mở lượt cùng lúc vẫn có thể tranh giao dịch nên thử lại; nguồn đang chạy thì từ chối ngay.
    const run = await settle(() => write(this.db, async tx => {
      const startedAt = new Date();
      if (!manual && await tx.procedureSyncRun.findFirst({ where: { source, startedAt: { gte: period(source, startedAt) } } })) return null;
      if (await tx.procedureSyncRun.findFirst({ where: { source, status: 'RUNNING' } })) return 'busy';
      const row = await tx.procedureSyncRun.create({ data: { source, startedAt, trigger: manual ? 'MANUAL' : 'SCHEDULED' } });
      await audit(tx, actor, { action: 'PROCEDURE_SYNC', entityType: 'ProcedureSyncRun', entityId: row.id, metadata: { source } });
      return row;
    }));
    if (run === 'busy') throw new ConflictException('Nguồn này đang được cập nhật.');
    if (!run) return null;
    const task = this.execute(run, reader).catch(() => { this.log.error('Không đóng được lượt cập nhật ' + run.id); })
      .finally(() => this.running.delete(task));
    this.running.add(task);
    return run;
  }

  private async execute(run: ProcedureSyncRun, reader: Reader) {
    const counts = { listed: 0, downloaded: 0, changed: 0, errors: 0, filled: 0 };
    const beat = setInterval(() => {
      void this.db.procedureSyncRun.updateMany({ where: { id: run.id, status: 'RUNNING' },
        data: { heartbeat: new Date(), listed: counts.listed, downloaded: counts.downloaded, errors: counts.errors } })
        .catch(() => this.log.warn('Không ghi được tiến độ lượt ' + run.id));
    }, 30_000);
    beat.unref();
    try {
      const apply = await reader(run, counts);
      clearInterval(beat);
      // Hai nguồn xong cùng lúc có thể tranh bộ đếm chung.
      await settle(() => write(this.db, async tx => {
        const locked = await tx.procedureSyncRun.updateMany({ where: { id: run.id, status: 'RUNNING' }, data: { heartbeat: new Date() } });
        if (!locked.count) return;
        await apply(tx);
        await tx.procedureSyncRun.update({ where: { id: run.id }, data: { ...counts, status: 'SUCCEEDED', finishedAt: new Date() } });
        await audit(tx, SYSTEM_ACTOR, { action: 'PROCEDURE_SYNC_APPLIED', entityType: 'ProcedureSyncRun', entityId: run.id, metadata: counts });
      }));
    } catch (error) {
      const code = error instanceof SourceError ? error.code : error instanceof ConflictException ? 'CONFLICT' : 'INTERNAL';
      await settle(() => write(this.db, tx => failed(tx, run, code, counts)));
    } finally { clearInterval(beat); }
  }
}
