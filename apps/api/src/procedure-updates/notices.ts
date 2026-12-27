import { type ProcedureSource } from '@prisma/client';
import { allowedUrl, SourceError } from './http';
import { clean, digest, type Tx } from './shared';
import { provisions, relationships } from './relations';

export type NoticeData = {
  sourceId: string; code: string; title: string; issued: string; effective?: string; status?: string;
  url: string; files: string[]; text?: string; relations?: string[]; kind?: string; issuer?: string; mark?: string;
};

export function normalizeNotice(row: NoticeData) {
  if (!row.sourceId?.trim() || !row.code?.trim() || !row.title?.trim() || !row.issued?.trim() ||
    !allowedUrl(row.url) || !row.files.every(allowedUrl)) throw new SourceError('BAD_FORMAT');
  const files = [...new Set(row.files)].sort();
  const labels = [...new Set((row.relations ?? []).map(clean))].sort();
  const text = row.text?.normalize('NFC').trim() || null;
  const data = {
    code: clean(row.code), title: clean(row.title), kind: clean(row.kind ?? ''), issuer: clean(row.issuer ?? ''), issued: clean(row.issued), effective: row.effective || null,
    status: row.status?.trim() || 'Chưa xác định', url: row.url, files,
  };
  const hash = digest({ ...data, labels, text: clean(text || '') });
  // Văn bản hợp nhất chỉ ghép lại nội dung đã có hiệu lực, không tự tác động văn bản nào.
  const links = /VBHN/i.test(data.code) ? [] : relationships(data.code, data.title, ...labels, ...provisions(text ?? ''));
  return { ...data, sourceId: row.sourceId, text, hash, mark: row.mark ?? null, relations: { labels, links } };
}

export async function saveNotices(tx: Tx, source: Exclude<ProcedureSource, 'NATIONAL'>, rows: NoticeData[]) {
  const changed = [];
  const ids = new Set<string>();
  for (const row of rows) {
    const notice = normalizeNotice(row);
    if (ids.has(notice.sourceId)) throw new SourceError('DUPLICATE');
    ids.add(notice.sourceId);
    const where = { source_sourceId: { source, sourceId: notice.sourceId } };
    const current = await tx.legalNotice.findUnique({ where, select: { hash: true, mark: true } });
    if (current?.hash === notice.hash) {
      if (notice.mark && notice.mark !== current.mark) await tx.legalNotice.update({ where, data: { mark: notice.mark }, select: { id: true } });
      continue;
    }
    await tx.legalNotice.upsert({ where, create: { source, ...notice }, update: { ...notice, fetchedAt: new Date() }, select: { id: true } });
    changed.push(notice);
  }
  return changed;
}
