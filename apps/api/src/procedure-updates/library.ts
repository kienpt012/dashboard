import type { ProcedureSource } from '@prisma/client';
import type { PrismaService } from '../prisma.service';
import { vietnamTime } from './shared';

const fields = { id: true, source: true, sourceId: true, code: true, title: true, kind: true, issuer: true, issued: true, effective: true,
  status: true, url: true, files: true, text: true, fetchedAt: true } as const;
export type AddedLaw = { source: Exclude<ProcedureSource, 'NATIONAL'>; sourceId: string; code: string; title: string; kind: string; issuer: string;
  issued: string; effective: string | null; status: string; url: string; files: string[]; text: string | null; fetchedAt: string; today: string };

/** Dấu của toàn bộ văn bản lấy thêm. Bộ đếm chung tăng cả khi phường sửa nội dung khác nên phải so thêm dấu này. */
export async function noticeStamp(db: PrismaService) {
  const { _count, _max } = await db.legalNotice.aggregate({ _count: true, _max: { fetchedAt: true } });
  return _count ? _count + '@' + _max.fetchedAt!.toISOString() : '';
}

/** Bản có chữ đi trước để bản không chữ của nguồn khác gộp vào. */
export async function eachNotice(db: PrismaService, send: (rows: AddedLaw[]) => Promise<void>) {
  const today = vietnamTime(new Date()).toISOString().slice(0, 10).replace(/-/g, '');
  for (const text of [{ not: null }, null]) {
    let after: string | undefined;
    for (;;) {
      const rows = await db.legalNotice.findMany({ where: { text }, orderBy: { id: 'asc' }, take: 40, select: fields,
        ...(after && { cursor: { id: after }, skip: 1 }) });
      if (!rows.length) break;
      await send(rows.map(({ id: _, ...row }) => ({ ...row, source: row.source as AddedLaw['source'], fetchedAt: row.fetchedAt.toISOString(), today })));
      after = rows.at(-1)!.id;
    }
  }
}
