import { type PrismaService } from '../prisma.service';
import { knownCodes, prepareInventory, reconcileGaps } from './gaps';
import { loadWatch, openChanges } from './changes';
import { SourceError, SourceHttp } from './http';
import { type NoticeData, saveNotices } from './notices';
import { identity } from './parse';
import { type Item, type NoticeSource, relevant } from './sources';
import { bump, vietnamTime } from './shared';
import { noticeText } from './text';
import type { Reader } from './worker';

const DAY = 24 * 3600_000;
/** Đã quét hết năm mà vẫn thiếu thì một tuần sau mới quét lại. */
const RESWEEP = 7 * DAY;
const MAX_TRIES = 4;
/** Kho tệp có khi ngừng nhiều ngày trong lúc trang danh sách vẫn mở, nên hỏi lại lâu hơn. */
const MAX_FILE_TRIES = 28;

type Cursor = { page?: string; year?: number; sweptAt?: string; seen?: number; retry?: { item: Item; tries: number }[] };
export type Limits = { pages: number; details: number };

/** Đầu năm vẫn còn văn bản của năm trước đăng muộn. */
export function years(now: Date) {
  const local = vietnamTime(now);
  const year = local.getUTCFullYear();
  return local.getUTCMonth() < 3 ? [year, year - 1] : [year];
}

export function noticeReader(db: PrismaService, source: NoticeSource, options: { http?: () => SourceHttp; limits?: Limits; now?: () => Date } = {}): Reader {
  const limits = options.limits ?? { pages: 40, details: 150 };
  const now = options.now ?? (() => new Date());
  return async (run, counts) => {
    const http = options.http?.() ?? new SourceHttp();
    const previous = await db.procedureSyncRun.findFirst({ where: { source: source.source, status: 'SUCCEEDED' },
      orderBy: { startedAt: 'desc' }, select: { cursor: true } });
    const cursor = { ...(previous?.cursor as Cursor | null) };
    const known = await knownCodes(source.source);
    const rows = new Map<string, NoticeData & { mark?: string }>();
    const tried = new Set<string>();
    const retry: NonNullable<Cursor['retry']> = [];
    const attempts = new Map(cursor.retry?.map(({ item, tries }) => [item.id, tries]));
    /** Văn bản còn thiếu tệp: chưa ghi `mark` để lượt sau đọc lại. */
    const pending = new Set<string>();
    let left = limits.details, broken = 0, failed = 0, missingFiles = 0;

    function again(item: Item, limit = MAX_TRIES) {
      const tries = attempts.get(item.id) ?? 0;
      if (tries < limit) retry.push({ item, tries: tries + 1 });
      return tries < limit;
    }

    /** Máy chủ tệp báo lỗi thì vẫn ghi văn bản, giữ bản chữ đã có nếu có, các lượt sau lấy lại tệp. */
    async function fileText(item: Item, files: string[]) {
      // Lỗi hàng loạt là kho tệp đang ngừng: thôi hỏi trong lượt này, phần thông tin vẫn được ghi.
      if (!files.length || missingFiles <= Math.max(10, tried.size * 0.2)) {
        try { return await noticeText(http, files); }
        catch (error) {
          if (!(error instanceof SourceError) || !/^HTTP_5/.test(error.code)) throw error;
          missingFiles++;
        }
      }
      counts.errors++;
      if (again(item, MAX_FILE_TRIES)) pending.add(item.id);
      const stored = await db.legalNotice.findUnique({ where: { source_sourceId: { source: source.source, sourceId: item.id } }, select: { text: true } });
      return stored?.text ?? undefined;
    }

    /** Trả false khi hết phần được đọc của lượt này, mục còn lại để lượt sau. */
    async function read(items: Item[]) {
      const rowsBefore = await db.legalNotice.findMany({ where: { source: source.source, sourceId: { in: items.map(item => item.id) } },
        select: { sourceId: true, mark: true } });
      const stored = new Map(rowsBefore.map(row => [row.sourceId, row.mark]));
      for (const item of items) {
        if (tried.has(item.id)) {
          const row = rows.get(item.id);
          if (row && item.mark && !pending.has(item.id)) row.mark = item.mark;
          continue;
        }
        const done = stored.has(item.id) ? !item.mark || stored.get(item.id) === item.mark : !relevant(item) || known.has(identity(item.code, item.issued));
        if (done && !attempts.has(item.id)) continue;
        if (!left) return false;
        left--;
        tried.add(item.id);
        try {
          const data = await source.detail(http, item);
          counts.downloaded++;
          if (!data) continue;
          const text = data.text ?? await fileText(item, data.files);
          rows.set(item.id, { ...data, mark: pending.has(item.id) ? undefined : item.mark, text });
        } catch (error) {
          if (!(error instanceof SourceError) || !/^(?:BAD_FORMAT|TOO_LARGE|HTTP_\d+)$/.test(error.code)) throw error;
          counts.errors++;
          failed++;
          if (error.code === 'BAD_FORMAT') broken++;
          again(item);
          // Vài trang hỏng thì để lại lượt sau; hỏng nhiều là nguồn đã đổi cấu trúc.
          if (failed > Math.max(3, tried.size * 0.03) || broken > 1 && !counts.downloaded) throw new SourceError('TOO_MANY_ERRORS');
        }
      }
      return true;
    }

    const latest = await source.latest(http, cursor.seen);
    counts.listed += latest.items.length;
    let complete = await read(latest.items);
    if (complete) cursor.seen = latest.seen;
    for (const row of cursor.retry ?? []) if (!await read([row.item])) retry.push(row);

    const target = years(now());
    const from = Math.min(...target);
    if (cursor.year !== target[0]) Object.assign(cursor, { page: undefined, sweptAt: undefined, year: target[0] });
    const missing = await db.legalGap.findMany({ where: { year: { in: target }, status: 'MISSING' }, distinct: ['kind'], select: { kind: true } });
    const due = !cursor.sweptAt || missing.some(gap => source.covers(gap.kind)) && now().getTime() - Date.parse(cursor.sweptAt) >= RESWEEP;
    if (cursor.page || due) {
      cursor.page ??= source.first(from);
      for (let pages = 0; complete && pages < limits.pages && cursor.page; pages++) {
        const listing = await source.list(http, cursor.page, from);
        counts.listed += listing.items.length;
        complete = await read(listing.items.filter(item => Number(item.issued.slice(-4)) >= from));
        if (complete) cursor.page = listing.next ?? undefined;
      }
      if (!cursor.page) cursor.sweptAt = now().toISOString();
    }
    cursor.retry = retry.slice(0, 200);
    await prepareInventory();
    const watch = await loadWatch();

    return async tx => {
      const changed = await saveNotices(tx, source.source, [...rows.values()]);
      counts.changed = changed.length;
      counts.filled = 0;
      for (const year of target) counts.filled += await reconcileGaps(tx, year);
      const opened = await openChanges(tx, watch, now());
      if (changed.length || opened) await bump(tx);
      await tx.procedureSyncRun.update({ where: { id: run.id }, data: { cursor } });
    };
  };
}
