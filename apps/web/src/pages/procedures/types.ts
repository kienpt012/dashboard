import type { Procedure as Published } from '../../../../api/src/procedures-source';
export type { Detail } from '../../../../api/src/procedures-source';
type Match = 'sure' | 'near' | 'none';
type Place = 'phuong' | 'cong-an-phuong' | 'quan-su-phuong' | 'cong-chung' | 'truc-tuyen' | 'thanh-pho' | 'trung-uong'
  | 'tinh-khac' | 'nuoc-ngoai' | 'noi-bo';
export type Basis = { name: string; code: string; at?: string; id?: string; url?: string };
export type Answer = { rows: { value: string; label?: string }[]; from: 'source' | 'law' | ''; note?: string; basis?: Basis[]; old?: boolean };
type Near = { id: string; code: string; name: string };
/** Mục của phường đang tạm ẩn vì bản công bố đã đổi, chờ phường rà lại. */
export type Updating = 'place' | 'due' | 'time' | 'fee';
export type Procedure = Published & {
  reviewing?: boolean; updating?: Updating[];
  /** Có mẫu tờ khai điền được trên trang. */
  form?: true;
  short?: string; place?: Place; placeNote?: string; receiver?: string; summary?: { due?: Answer; time: Answer; fee: Answer; channels: string[] };
  replacedBy?: Near; confuse?: (Near & { why: string })[]; events?: { id: string; title: string }[];
};
/** Một việc trong đời sống và các thủ tục có thể cần, theo thứ tự nên làm. */
export type Situation = {
  id: string; title: string; note?: string; link?: { text: string; to: string }; basis?: { name: string; id: string; at: string };
  items: { id: string; code: string; name: string; when: string; short?: string; place?: Place; receiver?: string; reviewing?: boolean; time: string; fee: string }[];
};
export type EventLink = { id: string; group: string; title: string; count: number };
export const placeNames: Partial<Record<Place, string>> = {
  phuong: 'Trung tâm Phục vụ hành chính công phường', 'cong-an-phuong': 'Công an phường', 'quan-su-phuong': 'Ban Chỉ huy Quân sự phường',
  'cong-chung': 'Tổ chức hành nghề công chứng', 'truc-tuyen': 'Nộp trực tuyến trên Cổng Dịch vụ công quốc gia hoặc VNeID',
};
export const where = (item: { receiver?: string; place?: Place; departments: string[] }) =>
  item.receiver || (item.place && placeNames[item.place]) || item.departments.slice(0, 2).join(', ') || 'Xem mục Trình tự thực hiện';
export const BASE = '/public/procedures';
export const fmt = (value: number) => value.toLocaleString('vi-VN');
export const date = (iso: string) => new Date(iso.length === 10 ? iso + 'T00:00:00+07:00' : iso)
  .toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
export type Catalogue = {
  source: string; fetchedAt: string; total: number; detailed: number; categories: string[]; issuers: string[];
  laws: { snapshot: string; total: number; readable: number; source: string; statuses: string[];
    official?: { count: number; extracted?: number; url: string; fetchedAt: string } } | null;
};
export type Law = {
  id: string; title: string; code: string; issued: string; effective: string; expires: string;
  status: string; scope: string; kind: string; issuer: string; field: string;
};
export type Document = Law & {
  snapshot: string; source: string; text: string; related: (Law & { relation: string })[];
  ambiguous?: boolean; files?: { url: string; hash: string | null; size: number | null; download: string | null }[];
  procedures: { id: string; name: string; code: string }[];
};
export type Results<T> = { total: number; page: number; intent: string; match?: Match; event?: Situation & { whole: boolean }; items: T[] };
export const external = { target: '_blank', rel: 'noopener noreferrer' };
