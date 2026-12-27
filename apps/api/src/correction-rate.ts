// Tỷ lệ người duyệt phải sửa từng trường của đề xuất AI. Đây là thước đo độ chính xác trên văn bản thật mà không cần
// đáp án soạn tay: đề xuất đã duyệt mà phải sửa giá trị là một lỗi giá trị của máy; đề xuất bị loại là một bản ghi thừa.
// Đo theo từng nguồn (Qwen, đọc bảng, luật) để thấy bước nào cần cải thiện, và so được model trước/sau khi huấn luyện.

/** Trường do bước trích xuất điền, theo tên khoá mà màn hình duyệt ghi vào editedFields. */
export const CORRECTION_FIELDS = [
  { field: 'name', label: 'Tên chỉ tiêu' },
  { field: 'targetValue', label: 'Giá trị mục tiêu' },
  { field: 'targetText', label: 'Cách ghi mức (≥, khoảng…)' },
  { field: 'unit', label: 'Đơn vị tính' },
  { field: 'ordinal', label: 'Số thứ tự' },
  { field: 'direction', label: 'Chiều đánh giá' },
  { field: 'targetYear', label: 'Năm' },
  { field: 'frequency', label: 'Kỳ báo cáo' },
  { field: 'deadline', label: 'Thời hạn' },
  { field: 'responsibleDepartmentId', label: 'Phòng phụ trách' },
  { field: 'category', label: 'Lĩnh vực' },
] as const;

const METHODS = [
  { method: 'LLM', label: 'Qwen' },
  { method: 'TABLE', label: 'Đọc bảng' },
  { method: 'RULE_BASED', label: 'Luật dự phòng' },
  { method: 'FORM_TEMPLATE', label: 'Biểu mẫu' },
] as const;

export interface CorrectionInput {
  status: string;
  extractionMethod: string | null;
  editedFields: unknown;
}

export interface CorrectionGroup {
  /** Đề xuất đã có quyết định (duyệt hoặc loại). */
  decided: number;
  approved: number;
  rejected: number;
  /** Tỷ lệ bị loại trong số đã quyết định: thước đo bản ghi thừa. */
  rejectedRate: number | null;
  /** Đề xuất đã duyệt có sửa ít nhất một trường trích xuất. */
  edited: number;
  editedRate: number | null;
  fields: { field: string; label: string; count: number; rate: number | null }[];
}

const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : null);
const TRACKED = new Set<string>(CORRECTION_FIELDS.map(item => item.field));

function editedOf(candidate: CorrectionInput): string[] {
  return Array.isArray(candidate.editedFields)
    ? (candidate.editedFields as unknown[]).filter((field): field is string => typeof field === 'string' && TRACKED.has(field))
    : [];
}

function group(candidates: CorrectionInput[]): CorrectionGroup {
  const approved = candidates.filter(candidate => candidate.status === 'APPROVED');
  const rejected = candidates.filter(candidate => candidate.status === 'REJECTED').length;
  const decided = approved.length + rejected;
  const counts = new Map<string, number>();
  let edited = 0;
  for (const candidate of approved) {
    const fields = editedOf(candidate);
    if (fields.length) edited += 1;
    for (const field of new Set(fields)) counts.set(field, (counts.get(field) ?? 0) + 1);
  }
  return {
    decided,
    approved: approved.length,
    rejected,
    rejectedRate: ratio(rejected, decided),
    edited,
    editedRate: ratio(edited, approved.length),
    fields: CORRECTION_FIELDS.map(({ field, label }) => ({ field, label, count: counts.get(field) ?? 0, rate: ratio(counts.get(field) ?? 0, approved.length) })),
  };
}

export function correctionRates(candidates: CorrectionInput[]) {
  return {
    all: group(candidates),
    byMethod: METHODS
      .map(({ method, label }) => ({ method, label, ...group(candidates.filter(candidate => candidate.extractionMethod === method)) }))
      .filter(entry => entry.decided > 0),
  };
}
