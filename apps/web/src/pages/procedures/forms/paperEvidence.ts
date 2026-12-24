import type { Procedure, Detail } from '../types';
import { catalogueVersion } from './caseGroups';
import evidence from './paperEvidence.json';

export type EvidenceStatus = 'listed' | 'partial' | 'unspecified' | 'replaced' | 'transfer' | 'unresolved';
export type Evidence = {
  version: number;
  source: string;
  location: string;
  note: string;
  status: EvidenceStatus;
  papers: string[];
  cases?: { name: string; papers: string[] }[];
};
export const statusTitle: Record<EvidenceStatus, string> = {
  listed: 'Danh sách bổ sung từ nguồn công bố',
  partial: 'Mới xác định được một phần hồ sơ',
  unspecified: 'Nguồn không quy định danh sách giấy tờ cố định',
  replaced: 'Có thông tin thay thế hoặc bãi bỏ thủ tục này',
  transfer: 'Cơ quan tiếp nhận lấy đơn qua hệ thống quốc tế',
  unresolved: 'Chưa xác định được thành phần hồ sơ',
};

export function evidenceVersion(item: Procedure) {
  const detail = item.detail;
  // Portal order can vary across identical responses. Keep procedure steps
  // ordered because the references cite step numbers.
  const sorted = (list?: unknown[]) => list?.map(v => JSON.stringify(v)).sort();
  return catalogueVersion({ ...item, name: JSON.stringify([item.name, item.issuer, item.type, item.state, sorted(item.departments),
    sorted(item.targets), sorted(detail?.results), detail?.steps, sorted(detail?.methods), detail?.requirements, sorted(detail?.legalBases)]) });
}

// Keep the national catalogue intact. A new list from the portal takes
// precedence over the supplementary material and invalidates saved choices.
export function paperSource(item: Procedure) {
  const original = item.detail?.dossiers ?? [];
  const fallback = { dossiers: original, evidence: undefined, changed: false };
  if (!item.detail || !Object.hasOwn(evidence, item.code)) return fallback;
  const entry: Evidence = (evidence as Record<string, Evidence>)[item.code];
  if (original.some(g => g.documents.length) || evidenceVersion(item) !== entry.version) return { ...fallback, changed: true };
  const group = (name: string, papers: string[]) => ({
    name, documents: papers.map(name => ({ name, original: null, copy: null })),
  });
  const dossiers: Detail['dossiers'] = entry.papers.length || entry.cases?.length
    ? [group(entry.cases?.length && entry.papers.length ? 'Giấy tờ chung' : '', entry.papers),
      ...entry.cases?.map(c => group(c.name, c.papers)) ?? []]
    : original;
  return { dossiers, evidence: entry, changed: false };
}
