import type { TagProps } from 'antd';
import { APPROVERS } from '@/lib/roles';

// Rà soát thủ tục (ND-03): kiểu dữ liệu và nhãn dùng chung của các thẻ.

export const ADMIN = '/procedure-admin';
/** Khớp với quyền procedures:review ở máy chủ. */
export const REVIEWERS = APPROVERS;

export type Paged<T> = { items: T[]; total: number; page: number; pageSize: number };
type Person = { id: string; fullName: string } | null;

export type Level = 'LOCK' | 'URGENT' | 'VERIFY' | 'NORMAL' | 'AUTO';
export type ChangeStatus = 'OPEN' | 'APPROVED' | 'REJECTED';
export type Change = {
  id: string; code: string; name: string; level: Level; status: ChangeStatus; dueAt: string | null; conclusion: string | null;
  version: number; createdAt: string; updatedAt: string; assignee: Person;
};
/** `reported` là mục người dân báo sai nhiều lần dẫn tới việc rà; việc do văn bản hoặc bản công bố đổi thì để trống. */
export type ChangeRow = Change & { reported: ReportField | null };
export type Difference = {
  field: 'legalBases' | 'forms'; action: 'AMEND' | 'REPLACE' | 'REPEAL' | 'CHECK'; level: Level; code: string; evidence: string;
  before: { code: string; name: string | null };
  after: { source: Source; code: string; title: string; issued: string; effective: string | null; url: string };
  form: { id: string; version: string; title: string | null; status?: FormStatus } | null;
};
export type ChangeDetail = Change & {
  differences: Difference[]; versionDifferences: { field: string; before: unknown; after: unknown }[];
  reported: { field: ReportField; reports: Pick<Report, 'id' | 'reason' | 'note' | 'repeated' | 'createdAt'>[] } | null;
};
export type ChangeList = Paged<ChangeRow> & { open: Partial<Record<Level, number>> };

export type FormStatus = 'ACTIVE' | 'LOCKED' | 'PENDING';
export type FormState = {
  id: string; version: string; title: string; procedures: string[]; blocked: string | null; status: FormStatus; reason: string | null;
  stateVersion: number; updatedAt: string | null;
};

export type Place = 'phuong' | 'cong-an-phuong' | 'quan-su-phuong' | 'cong-chung' | 'truc-tuyen' | 'thanh-pho' | 'trung-uong'
  | 'tinh-khac' | 'nuoc-ngoai' | 'noi-bo';
export type Basis = { law: string; at: string; quote?: string; code?: string; name?: string; until?: string };
export type Rule = { rows: { value: string; label?: string }[]; note?: string; until?: string; basis: Basis[] };
/** Mục vắng mặt giữ theo dữ liệu gốc; `null` là bỏ mức bổ sung, dùng bản công bố. */
export type WardContent = {
  short?: string; say?: string[]; confuse?: { code: string; why: string }[]; place?: { value: Place; quote: string };
  due?: Rule | null; time?: Rule | null; fee?: Rule | null;
};
export type WardStatus = 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN';
export type WardRow = {
  code: string; name: string; status: WardStatus; live: number | null; outdated: boolean; version: number; updatedAt: string;
  author: Person; publisher: Person;
};
export type WardVersion = {
  number: number; content: WardContent | null; restoredFrom: number | null; note: string | null; publishedAt: string;
  author: Person; publisher: Person; outdated: boolean;
};
export type Ward = {
  code: string; id: string; name: string; base: WardContent; version: number; status: WardStatus | null; replacedBy?: string;
  /** `superseded`: bản đang dùng đã đổi sau khi soạn nên chưa công bố được. */
  draft: { content: WardContent; author: Person; updatedAt: string; outdated: boolean; superseded: boolean } | null;
  live: { number: number; content: WardContent; outdated: boolean } | null;
  versions: WardVersion[];
};

export type Source = 'NATIONAL' | 'GAZETTE' | 'CITY' | 'GOVERNMENT';
export type Run = {
  id: string; source: Source; trigger: 'SCHEDULED' | 'MANUAL' | 'PREVIEW'; status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'; startedAt: string;
  finishedAt: string | null; listed: number; downloaded: number; changed: number; filled: number; errors: number; errorCode: string | null;
};
export type Gap = { kind: string; year: number; number: number; status: string; note: string };
export type GapList = Paged<Gap> & { summary: { year: number; kind: string; missing: number }[] };

export type DemandDays = 7 | 30 | 90;
/** Số đếm `null` là có nhưng ít hơn `floor`. */
export type DemandReport = {
  days: DemandDays; from: string; to: string; floor: number;
  totals: Record<'search' | 'near' | 'none' | 'view' | 'form', number | null>;
  byDay: { day: string; search: number | null; view: number | null }[];
  procedures: { code: string; id: string; name: string; short: string | null; views: number | null; fillable: boolean; forms: number | null }[];
};

export type ReportField = 'PLACE' | 'PAPERS' | 'TIME' | 'FEE' | 'FORM' | 'STEPS' | 'OTHER';
export type ReportReason = 'WRONG' | 'OUTDATED' | 'MISSING' | 'UNCLEAR';
export type Report = {
  id: string; code: string; name: string; procedureId: string | null; field: ReportField; reason: ReportReason; note: string | null;
  /** Cùng một nơi gửi lại trong 72 giờ, không tính là lượt báo độc lập. */
  repeated: boolean;
  status: 'OPEN' | 'RESOLVED'; resolution: string | null; handler: Person; handledAt: string | null; version: number; createdAt: string;
};
export type ReportList = Paged<Report> & { open: number };

type Badge = { label: string; color: TagProps['color'] };
export const LEVEL: Record<Level, Badge> = {
  LOCK: { label: 'Khoá', color: 'error' },
  URGENT: { label: 'Rà gấp', color: 'orange' },
  VERIFY: { label: 'Xác minh', color: 'gold' },
  NORMAL: { label: 'Rà thường', color: 'blue' },
  AUTO: { label: 'Tự ghi nhận', color: 'default' },
};
export const CHANGE_STATUS: Record<ChangeStatus, Badge> = {
  OPEN: { label: 'Chờ rà', color: 'processing' },
  APPROVED: { label: 'Đã duyệt', color: 'success' },
  REJECTED: { label: 'Đã từ chối', color: 'default' },
};
export const FORM_STATUS: Record<FormStatus, Badge> = {
  ACTIVE: { label: 'Đang dùng', color: 'success' },
  PENDING: { label: 'Chờ rà soát', color: 'orange' },
  LOCKED: { label: 'Đã khoá', color: 'error' },
};
export const WARD_STATUS: Record<WardStatus, Badge> = {
  DRAFT: { label: 'Bản nháp', color: 'processing' },
  PUBLISHED: { label: 'Đã công bố', color: 'success' },
  WITHDRAWN: { label: 'Theo dữ liệu gốc', color: 'default' },
};
export const ACTION: Record<Difference['action'], string> = {
  AMEND: 'Sửa đổi, bổ sung', REPLACE: 'Thay thế', REPEAL: 'Bãi bỏ', CHECK: 'Cần xác định phạm vi',
};
export const SOURCE: Record<Source, string> = {
  NATIONAL: 'CSDL quốc gia về TTHC', GAZETTE: 'Công báo Chính phủ', CITY: 'Công báo Thành phố', GOVERNMENT: 'Cổng văn bản Chính phủ',
};
export const RUN_ERROR: Record<string, string> = {
  INTERRUPTED: 'Bị ngắt giữa chừng', TOO_MANY_ERRORS: 'Quá nhiều mục lỗi', BAD_FORMAT: 'Nguồn trả sai định dạng', TOO_LARGE: 'Tệp quá lớn',
  FILES_UNAVAILABLE: 'Máy chủ tệp không phản hồi', HOST_NOT_ALLOWED: 'Máy chủ ngoài danh sách', TIMEOUT: 'Quá thời gian chờ', NETWORK: 'Không kết nối được',
};
export const REPORT_FIELD: Record<ReportField, string> = {
  PLACE: 'Nơi nộp', PAPERS: 'Giấy tờ cần nộp', TIME: 'Thời hạn', FEE: 'Lệ phí', FORM: 'Tờ khai', STEPS: 'Các bước thực hiện', OTHER: 'Mục khác',
};
export const REPORT_REASON: Record<ReportReason, string> = {
  WRONG: 'Sai so với thực tế', OUTDATED: 'Đã cũ', MISSING: 'Còn thiếu', UNCLEAR: 'Khó hiểu',
};
export const PLACE: Record<Place, string> = {
  phuong: 'Trung tâm Phục vụ hành chính công phường', 'cong-an-phuong': 'Công an phường', 'quan-su-phuong': 'Ban Chỉ huy Quân sự phường',
  'cong-chung': 'Tổ chức hành nghề công chứng', 'truc-tuyen': 'Nộp trực tuyến', 'thanh-pho': 'Cơ quan cấp Thành phố', 'trung-uong': 'Cơ quan trung ương',
  'tinh-khac': 'Địa phương khác', 'nuoc-ngoai': 'Cơ quan ở nước ngoài', 'noi-bo': 'Thủ tục nội bộ',
};
/** Mục của bản công bố, theo tên trường trong danh mục thủ tục. */
export const DETAIL_FIELD: Record<string, string> = {
  decision: 'Quyết định công bố', steps: 'Trình tự thực hiện', requirements: 'Điều kiện', results: 'Kết quả', dossiers: 'Thành phần hồ sơ',
  forms: 'Biểu mẫu', legalBases: 'Căn cứ pháp lý', methods: 'Cách nộp, thời hạn, lệ phí', name: 'Tên thủ tục',
};

export const WARD_FIELDS = ['short', 'say', 'confuse', 'place', 'due', 'time', 'fee'] as const;
export type WardField = (typeof WARD_FIELDS)[number];
export const WARD_LABEL: Record<WardField, string> = {
  short: 'Tên gọi ngắn', say: 'Cách gọi', confuse: 'Dễ nhầm', place: 'Nơi nộp', due: 'Khi nào làm', time: 'Thời hạn', fee: 'Lệ phí',
};

export const options = <T extends string>(labels: Record<T, string | Badge>) =>
  (Object.entries(labels) as [T, string | Badge][]).map(([value, label]) => ({ value, label: typeof label === 'string' ? label : label.label }));
export const publicLink = (code: string) => '/thu-tuc?ho-so=' + encodeURIComponent(code);
/** Ngày dạng yyyy-mm-dd của văn bản. */
export const day = (value?: string | null) => value?.split('-').reverse().join('/') ?? '';
