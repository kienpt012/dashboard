import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  FeedbackStatus,
  FrameworkKind,
  Prisma,
  ProgressReviewStatus,
  Role,
  ValueSource,
} from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsArray, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import type { Response } from 'express';
import * as ExcelJS from 'exceljs';
import { type Actor, audit, getActor, isGlobalRole, SYSTEM_ACTOR, WORKING_ROLES } from './access';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import {
  type DatasetColumn,
  datasetsReferenced,
  evaluateFormula,
  type FormulaResult,
  type FormulaSpec,
  formatFormula,
  normalizeRow,
  outlineFormula,
  type Row,
  validateColumns,
  validateFormula,
} from './formula';
import { evaluateTarget } from './metrics';
import { periodKeyFor } from './periods';
import { PrismaService } from './prisma.service';
import { plannedRunAt } from './connectors/schedule';
import { BUILTIN_DATASETS } from './templates';
import { recordWorkEvent } from './work';

/** Số kiểu Việt Nam cho ghi chú hiển thị: 71,43 (không phải 71.428571). */
const viNumber = (value: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value);

// Kho dữ liệu nghiệp vụ: bảng có cấu trúc mà chỉ tiêu tự tính từ đó (QĐ "từ dữ liệu đến trách nhiệm").
// Mỗi khi dữ liệu đổi, mọi chỉ tiêu dùng bảng đó được tính lại ngay; giá trị đổi thì ghi một báo cáo đã duyệt
// đứng tên người vừa sửa dữ liệu — nhờ vậy con số trên màn hình điều hành luôn truy được về dòng dữ liệu gốc.

const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
const ValidateIfDefined = () => ValidateIf((_object, value) => value !== undefined);
const MAX_IMPORT_FILE_SIZE = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;
export const MAX_ROWS_PER_DATASET = 20000;

type PrismaLike = Pick<PrismaService, 'dataset' | 'datasetRow' | 'feedback' | 'target' | '$transaction'>;

export function isBuiltinDataset(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(BUILTIN_DATASETS, code);
}

export function asColumns(value: Prisma.JsonValue): DatasetColumn[] {
  return Array.isArray(value) ? (value as unknown as DatasetColumn[]) : [];
}

/** Cột của các bảng (kể cả bảng dựng sẵn) — dùng để kiểm tra công thức trước khi lưu. */
export async function datasetColumnsMap(prisma: Pick<PrismaService, 'dataset'>, codes?: string[]): Promise<Map<string, DatasetColumn[]>> {
  const map = new Map<string, DatasetColumn[]>();
  for (const [code, builtin] of Object.entries(BUILTIN_DATASETS)) {
    if (!codes || codes.includes(code)) map.set(code, builtin.columns);
  }
  const custom = await prisma.dataset.findMany({
    where: codes ? { code: { in: codes.filter(code => !isBuiltinDataset(code)) } } : {},
    select: { code: true, columns: true },
  });
  for (const dataset of custom) map.set(dataset.code, asColumns(dataset.columns));
  return map;
}

function vnDate(value: Date | null | undefined): string | null {
  if (!value) return null;
  return new Date(value.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const FEEDBACK_DONE: FeedbackStatus[] = [FeedbackStatus.RESOLVED, FeedbackStatus.CLOSED, FeedbackStatus.REJECTED];
const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
  RECEIVED: 'Tiếp nhận',
  ASSIGNED: 'Đã phân công',
  IN_PROGRESS: 'Đang xử lý',
  WAITING_CITIZEN: 'Chờ người dân bổ sung',
  PENDING_REVIEW: 'Chờ duyệt kết quả',
  RESOLVED: 'Đã giải quyết',
  CLOSED: 'Đã đóng',
  REJECTED: 'Không tiếp nhận',
  REOPENED: 'Mở lại',
};

/** Dòng dữ liệu của bảng dựng sẵn "phản ánh": không chứa thông tin cá nhân người gửi. */
async function feedbackRows(prisma: Pick<PrismaService, 'feedback'>): Promise<Row[]> {
  const items = await prisma.feedback.findMany({
    select: {
      code: true,
      createdAt: true,
      dueAt: true,
      resolvedAt: true,
      closedAt: true,
      category: true,
      status: true,
      department: { select: { name: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  return items.map(item => {
    const done = FEEDBACK_DONE.includes(item.status);
    const finishedAt = item.resolvedAt ?? item.closedAt;
    return {
      ma: item.code,
      ngay_tiep_nhan: vnDate(item.createdAt),
      han_xu_ly: vnDate(item.dueAt),
      ngay_giai_quyet: vnDate(finishedAt),
      nhom_van_de: item.category,
      trang_thai: FEEDBACK_STATUS_LABEL[item.status],
      da_ket_thuc: done,
      dung_han: Boolean(done && finishedAt && (!item.dueAt || finishedAt <= item.dueAt)),
      don_vi: item.department?.name ?? null,
    };
  });
}

/** Bộ nạp dòng dữ liệu có bộ nhớ đệm trong một lượt tính. */
export function createRowLoader(prisma: Pick<PrismaService, 'datasetRow' | 'dataset' | 'feedback'>) {
  const cache = new Map<string, Row[]>();
  return async (codes: string[]) => {
    for (const code of codes) {
      if (cache.has(code)) continue;
      if (code === 'feedback') {
        cache.set(code, await feedbackRows(prisma));
        continue;
      }
      const dataset = await prisma.dataset.findUnique({ where: { code }, select: { id: true } });
      const rows = dataset
        ? await prisma.datasetRow.findMany({ where: { datasetId: dataset.id }, select: { data: true }, orderBy: { createdAt: 'asc' } })
        : [];
      cache.set(code, rows.map(row => (row.data && typeof row.data === 'object' && !Array.isArray(row.data) ? row.data as Row : {})));
    }
    return (code: string) => cache.get(code) ?? [];
  };
}

/** Tính một công thức cho một năm, trả kèm dấu vết (bảng nào, bao nhiêu dòng khớp). */
export async function evaluateTargetFormula(prisma: PrismaLike, formula: FormulaSpec, year: number): Promise<FormulaResult> {
  const load = createRowLoader(prisma);
  const getRows = await load(datasetsReferenced(formula));
  return evaluateFormula(formula, getRows, { year });
}

function computedValue(kind: FrameworkKind, result: FormulaResult): number | null {
  if (kind === FrameworkKind.SCORE) return result.score ?? (result.value === null ? null : result.value);
  return result.value;
}

async function riskThreshold(prisma: Pick<PrismaService, 'systemSetting'>) {
  return (await prisma.systemSetting.findUnique({ where: { id: 'default' } }))?.riskThreshold ?? 70;
}

export interface RecomputeOutcome {
  targetId: string;
  code: string;
  title: string;
  previousValue: number;
  value: number | null;
  changed: boolean;
  warnings: string[];
}

/**
 * Tính lại các chỉ tiêu tự tính. Lọc theo danh sách chỉ tiêu, hoặc theo bảng dữ liệu vừa thay đổi.
 * `actor` là người vừa sửa dữ liệu; khi là hệ thống thì chỉ cập nhật giá trị, không tạo báo cáo đứng tên ai.
 */
export async function recomputeTargets(
  prisma: PrismaService,
  actor: Actor,
  filter: { targetIds?: string[]; datasetCode?: string },
): Promise<RecomputeOutcome[]> {
  const candidates = await prisma.target.findMany({
    where: {
      valueSource: ValueSource.COMPUTED,
      isArchived: false,
      ...(filter.targetIds ? { id: { in: filter.targetIds } } : {}),
    },
    select: {
      id: true, code: true, title: true, kind: true, year: true, formula: true, version: true, currentValue: true,
      targetValue: true, targetText: true, direction: true, dueDate: true, frequency: true, lastReportedAt: true, departmentId: true, parentId: true,
    },
  });
  const relevant = candidates.filter(target => {
    if (!target.formula) return false;
    if (!filter.datasetCode) return true;
    try {
      return datasetsReferenced(target.formula as unknown as FormulaSpec).includes(filter.datasetCode);
    } catch {
      return false;
    }
  });
  if (!relevant.length) return [];
  const threshold = await riskThreshold(prisma);
  const load = createRowLoader(prisma);
  const outcomes: RecomputeOutcome[] = [];
  const touchedParents = new Set<string>();
  for (const target of relevant) {
    const formula = target.formula as unknown as FormulaSpec;
    const getRows = await load(datasetsReferenced(formula));
    const result = evaluateFormula(formula, getRows, { year: target.year });
    const value = computedValue(target.kind, result);
    const changed = value !== null && (value !== target.currentValue || !target.lastReportedAt);
    outcomes.push({ targetId: target.id, code: target.code, title: target.title, previousValue: target.currentValue, value, changed, warnings: result.warnings });
    if (!changed || value === null) continue;
    const evaluation = evaluateTarget({
      targetValue: target.targetValue, targetText: target.targetText,
      currentValue: value,
      direction: target.direction,
      dueDate: target.dueDate,
      riskThreshold: threshold,
      hasReport: true,
      kind: target.kind,
    });
    const now = new Date();
    try {
      await prisma.$transaction(async tx => {
        const updated = await tx.target.updateMany({
          where: { id: target.id, version: target.version, isArchived: false },
          data: {
            currentValue: value,
            status: evaluation.status,
            lastReportedAt: now,
            computedAt: now,
            version: { increment: 1 },
          },
        });
        if (updated.count !== 1) return; // Có người vừa đổi chỉ tiêu: lượt tính sau sẽ cập nhật.
        if (actor.id !== SYSTEM_ACTOR.id) {
          await tx.progressUpdate.create({
            data: {
              targetId: target.id,
              userId: actor.id,
              value,
              periodKey: periodKeyFor(target.frequency, now),
              dataSource: 'Tự tính từ kho dữ liệu',
              note: `Tự tính từ kho dữ liệu sau khi ${actor.fullName} cập nhật dữ liệu nguồn`,
              baseVersion: target.version,
              reviewStatus: ProgressReviewStatus.APPROVED,
              reviewedBy: actor.id,
              reviewedAt: now,
            },
          });
        }
        await recordWorkEvent(tx, {
          action: 'COMPUTED_UPDATE',
          actor,
          targetId: target.id,
          departmentId: target.departmentId,
          note: `Giá trị tự tính đổi từ ${viNumber(target.currentValue)} thành ${viNumber(value)}`,
          metadata: { value, previousValue: target.currentValue },
        });
      });
      if (target.parentId) touchedParents.add(target.parentId);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2025'].includes(error.code)) continue;
      throw error;
    }
  }
  if (touchedParents.size) await rollupParents(prisma, [...touchedParents], actor);
  return outcomes;
}

/**
 * Tổng hợp chỉ tiêu cha có valueSource = CHILDREN: bộ chấm điểm cộng điểm các con (không vượt điểm tối đa);
 * các loại khác lấy tiến độ bình quân có trọng số của con quy về giá trị của cha.
 */
export async function rollupParents(prisma: PrismaService, parentIds: string[], actor: Actor, depth = 0): Promise<void> {
  if (!parentIds.length || depth > 5) return;
  const threshold = await riskThreshold(prisma);
  const grandParents = new Set<string>();
  for (const parentId of parentIds) {
    const parent = await prisma.target.findUnique({
      where: { id: parentId },
      include: { children: { where: { isArchived: false } } },
    });
    if (!parent || parent.isArchived || parent.valueSource !== ValueSource.CHILDREN || !parent.children.length) continue;
    const reported = parent.children.filter(child => child.lastReportedAt);
    if (!reported.length) continue;
    let value: number;
    if (parent.kind === FrameworkKind.SCORE) {
      value = parent.children.reduce((sum, child) => sum + (child.lastReportedAt ? child.currentValue : 0), 0);
      if (parent.maxScore) value = Math.min(value, parent.maxScore);
    } else {
      const weights = parent.children.reduce((sum, child) => sum + child.weight, 0) || 1;
      const progress = parent.children.reduce((sum, child) => {
        const metric = evaluateTarget({
          targetValue: child.targetValue, targetText: child.targetText, currentValue: child.currentValue, direction: child.direction,
          dueDate: child.dueDate, riskThreshold: threshold, hasReport: Boolean(child.lastReportedAt), kind: child.kind,
        });
        return sum + metric.progress * child.weight;
      }, 0) / weights;
      value = (parent.targetValue || 100) * progress / 100;
    }
    value = Math.round(value * 100) / 100;
    if (value === parent.currentValue && parent.lastReportedAt) continue;
    const evaluation = evaluateTarget({
      targetValue: parent.targetValue, targetText: parent.targetText, currentValue: value, direction: parent.direction, dueDate: parent.dueDate,
      riskThreshold: threshold, hasReport: true, kind: parent.kind,
    });
    const now = new Date();
    await prisma.$transaction(async tx => {
      const updated = await tx.target.updateMany({
        where: { id: parent.id, version: parent.version },
        data: { currentValue: value, status: evaluation.status, lastReportedAt: now, computedAt: now, version: { increment: 1 } },
      });
      if (updated.count !== 1) return;
      await recordWorkEvent(tx, {
        action: 'COMPUTED_UPDATE',
        actor,
        targetId: parent.id,
        departmentId: parent.departmentId,
        note: `Tổng hợp từ ${parent.children.length} chỉ tiêu con: ${parent.currentValue} → ${value}`,
        metadata: { value, previousValue: parent.currentValue },
      });
    });
    if (parent.parentId) grandParents.add(parent.parentId);
  }
  if (grandParents.size) await rollupParents(prisma, [...grandParents], actor, depth + 1);
}

// ─────────────── Đường nhập dữ liệu: dùng chung cho nhập Excel và nguồn kết nối ───────────────
// Ba bước: tiếp nhận (đọc tệp Excel, phản hồi JSON/XML thành bản ghi gán theo mã cột) → chuẩn hoá và kiểm tra từng dòng
// (normalizeRow, như khi nhập tay) → ghi trong MỘT giao dịch, dòng lấy từ nguồn kết nối mang nguồn gốc.
// Còn dòng lỗi thì không ghi dòng nào.

/** Lỗi của đường nhập, có mã để nhật ký kết nối phân loại. Thông báo giữ nguyên như khi nhập Excel. */
export class DatasetIntakeError extends HttpException {
  constructor(readonly code: string, message: string, status: number = HttpStatus.BAD_REQUEST) {
    super({ statusCode: status, message, error: status === HttpStatus.CONFLICT ? 'Conflict' : 'Bad Request', code }, status);
  }
}

/** Một bản ghi của nguồn đã gán về mã cột; `line` là số dòng Excel hoặc thứ tự bản ghi, dùng khi báo lỗi. */
export interface SourceRecord {
  line: number;
  values: Record<string, unknown>;
  /** Lỗi phát hiện ngay khi tiếp nhận (trường có nhiều giá trị…), báo cùng lỗi chuẩn hoá. */
  errors?: string[];
}

export interface CheckedRow {
  line: number;
  row?: Row;
  /** Khoá tự nhiên: giá trị các cột khoá đã chuẩn hoá. */
  key?: string;
  errors?: string[];
}

export interface IntakePreview {
  total: number;
  valid: number;
  errors: { line: number; errors: string[] }[];
  sample: Row[];
}

export interface IntakeCheck {
  rows: CheckedRow[];
  invalid: number;
  preview: IntakePreview;
}

export interface WorkbookTable {
  headers: Map<number, string>;
  rows: { line: number; cells: Map<number, unknown> }[];
}

export type WriteMode = 'append' | 'replace' | 'upsert';

export interface WriteOutcome {
  created: number;
  updated: number;
  unchanged: number;
  removed: number;
  /** Dòng nhập tay trùng khoá với bản ghi nguồn, được nguồn nhận về (tính trong `updated` hoặc `unchanged`). */
  adopted: number;
}

export function fold(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
}

function cellValue(cell: ExcelJS.Cell): unknown {
  const value = cell.value as unknown;
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    const rich = value as { text?: unknown; result?: unknown; richText?: { text: string }[] };
    if (Array.isArray(rich.richText)) return rich.richText.map(part => part.text).join('');
    if (rich.result !== undefined) return rich.result;
    if (typeof rich.text === 'string') return rich.text;
    return null;
  }
  return value;
}

/** Gán tiêu đề của nguồn về cột của bảng: khớp nhãn (không phân biệt dấu, hoa thường) hoặc mã cột. */
export function matchColumn(columns: readonly DatasetColumn[], header: string): DatasetColumn | undefined {
  const text = fold(header);
  return columns.find(item => fold(item.label) === text || item.key === text);
}

/** Đọc trang tính: dòng 1 là tiêu đề, các dòng sau là dữ liệu. */
export async function readWorkbookTable(buffer: Buffer, sheetName?: string): Promise<WorkbookTable> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as any);
  } catch {
    throw new DatasetIntakeError('BAD_FORMAT', 'Không đọc được tệp Excel; tệp có thể bị hỏng');
  }
  const sheet = sheetName ? workbook.getWorksheet(sheetName) : workbook.worksheets[0];
  if (!sheet) throw new DatasetIntakeError('BAD_FORMAT', sheetName ? `Tệp Excel không có trang «${sheetName}»` : 'Tệp Excel không có trang dữ liệu');
  const headers = new Map<number, string>();
  sheet.getRow(1).eachCell((cell, index) => headers.set(index, String(cellValue(cell) ?? '')));
  const rows: WorkbookTable['rows'] = [];
  sheet.eachRow((row, line) => {
    if (line === 1) return;
    const cells = new Map<number, unknown>();
    for (const index of headers.keys()) cells.set(index, cellValue(row.getCell(index)));
    rows.push({ line, cells });
  });
  return { headers, rows };
}

/** Bản ghi của tệp Excel nhập tay: tiêu đề khớp nhãn hoặc mã cột, thiếu cột bắt buộc thì dừng, bỏ dòng trống. */
export function workbookRecords(columns: readonly DatasetColumn[], table: WorkbookTable): SourceRecord[] {
  const mapping = new Map<number, DatasetColumn>();
  for (const [index, text] of table.headers) {
    const column = matchColumn(columns, text);
    if (column) mapping.set(index, column);
  }
  const missing = columns.filter(column => column.required && ![...mapping.values()].includes(column));
  if (missing.length) throw new DatasetIntakeError('MISSING_COLUMNS', `Thiếu cột bắt buộc: ${missing.map(column => column.label).join(', ')}`);
  const records: SourceRecord[] = [];
  for (const row of table.rows) {
    const values: Record<string, unknown> = {};
    let hasValue = false;
    for (const [index, column] of mapping) {
      const value = row.cells.get(index) ?? null;
      if (value !== null && value !== '') hasValue = true;
      values[column.key] = value;
    }
    if (hasValue) records.push({ line: row.line, values });
  }
  return records;
}

/** Bước chuẩn hoá và kiểm tra từng dòng. Khi có cột khoá: khoá phải đủ giá trị và không trùng trong cùng một lượt. */
export function checkRecords(
  columns: readonly DatasetColumn[],
  records: readonly SourceRecord[],
  options: { keyColumns?: readonly string[] } = {},
): IntakeCheck {
  if (records.length > MAX_IMPORT_ROWS) throw new DatasetIntakeError('TOO_MANY_ROWS', `Mỗi lần nhập tối đa ${MAX_IMPORT_ROWS} dòng`);
  const keyColumns = (options.keyColumns ?? [])
    .map(key => columns.find(column => column.key === key))
    .filter((column): column is DatasetColumn => Boolean(column));
  const seen = new Map<string, number>();
  const rows = records.map((record): CheckedRow => {
    const result = normalizeRow(columns, record.values);
    const errors = [...(record.errors ?? []), ...(result.ok ? [] : result.errors)];
    if (!result.ok || errors.length) return { line: record.line, errors };
    if (!keyColumns.length) return { line: record.line, row: result.row };
    const missing = keyColumns.filter(column => result.row[column.key] === null || result.row[column.key] === undefined);
    if (missing.length) return { line: record.line, errors: missing.map(column => `Thiếu giá trị cột khoá «${column.label}».`) };
    const key = JSON.stringify(keyColumns.map(column => result.row[column.key]));
    const first = seen.get(key);
    if (first !== undefined) return { line: record.line, errors: [`Trùng khoá với dòng ${first}.`] };
    seen.set(key, record.line);
    return { line: record.line, row: result.row, key };
  });
  const errors = rows.filter(item => item.errors).map(item => ({ line: item.line, errors: item.errors! }));
  return {
    rows,
    invalid: errors.length,
    preview: {
      total: rows.length,
      valid: rows.length - errors.length,
      errors: errors.slice(0, 50),
      sample: rows.filter(item => item.row).slice(0, 10).map(item => item.row!),
    },
  };
}

function sameRow(current: Prisma.JsonValue, next: Row): boolean {
  if (!current || typeof current !== 'object' || Array.isArray(current)) return false;
  const stored = current as Record<string, unknown>;
  const keys = new Set([...Object.keys(stored), ...Object.keys(next)]);
  return [...keys].every(key => (stored[key] ?? null) === (next[key] ?? null));
}

export interface WriteOptions {
  mode: WriteMode;
  /** Lượt lấy của nguồn kết nối: bắt buộc với `replace`, `upsert`; ghi vào từng dòng làm nguồn gốc. */
  sourceRunId?: string;
  /** Cột khoá của nguồn: dòng nhập tay trùng khoá được nguồn nhận về thay vì thêm một dòng trùng kỳ. */
  keyColumns?: readonly string[];
  auditAction: string;
  auditMetadata: (outcome: WriteOutcome) => Record<string, string | number | boolean>;
}

/** Khoá của một dòng đã lưu theo các cột khoá, cùng cách tính với `checkRecords`; null khi thiếu giá trị. */
export function storedRowKey(data: Prisma.JsonValue, keyColumns: readonly string[]): string | null {
  if (!keyColumns.length || !data || typeof data !== 'object' || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  const values = keyColumns.map(key => row[key] ?? null);
  return values.some(value => value === null) ? null : JSON.stringify(values);
}

/** Dòng nhập tay (dòng cũ nhất nếu trùng nhau) có khoá nằm trong `keys`. */
export async function manualRowsByKey(
  db: Pick<Prisma.TransactionClient, 'datasetRow'>,
  datasetId: string,
  keyColumns: readonly string[],
  keys: ReadonlySet<string>,
): Promise<Map<string, { id: string; data: Prisma.JsonValue; version: number }>> {
  const found = new Map<string, { id: string; data: Prisma.JsonValue; version: number }>();
  if (!keyColumns.length || !keys.size) return found;
  const rows = await db.datasetRow.findMany({
    where: { datasetId, sourceRunId: null },
    select: { id: true, data: true, version: true },
    orderBy: { createdAt: 'asc' },
  });
  for (const row of rows) {
    const key = storedRowKey(row.data, keyColumns);
    if (key && keys.has(key) && !found.has(key)) found.set(key, row);
  }
  return found;
}

/**
 * Bước ghi: mọi thay đổi nằm trong MỘT giao dịch. `append` thêm dòng mới (nhập Excel); `replace` thay toàn bộ dòng do nguồn
 * kết nối ghi trước đó; `upsert` cập nhật theo khoá tự nhiên, thêm dòng chưa có. Khi nguồn có cột khoá, dòng nhập tay cùng
 * khoá được nguồn nhận về (cập nhật theo nguồn) để một kỳ không có hai dòng; dòng nhập tay khác giữ nguyên. Lỗi bất kỳ,
 * kể cả vượt trần số dòng của bảng sau khi ghi, làm hoàn tác cả giao dịch.
 */
export async function writeRecords(
  prisma: Pick<PrismaService, '$transaction'>,
  dataset: { id: string; code: string; ownerDepartmentId: string | null },
  actor: Actor,
  rows: readonly CheckedRow[],
  options: WriteOptions,
): Promise<WriteOutcome> {
  if (rows.some(item => item.errors || !item.row)) throw new DatasetIntakeError('ROW_ERRORS', 'Còn dòng lỗi; sửa xong mới ghi được.');
  if (options.mode !== 'append' && !options.sourceRunId) throw new Error('Ghi theo nguồn kết nối cần mã lượt lấy');
  if (options.mode === 'upsert' && rows.some(item => item.key === undefined)) throw new Error('Ghi theo khoá cần khoá của từng dòng');
  try {
    return await prisma.$transaction(async tx => {
      const outcome: WriteOutcome = { created: 0, updated: 0, unchanged: 0, removed: 0, adopted: 0 };
      if (options.mode === 'replace') {
        outcome.removed = (await tx.datasetRow.deleteMany({ where: { datasetId: dataset.id, sourceRunId: { not: null } } })).count;
      }
      let fresh: readonly CheckedRow[] = rows;
      if (options.mode === 'upsert' && rows.length) {
        const existing = await tx.datasetRow.findMany({
          where: { datasetId: dataset.id, sourceKey: { in: rows.map(item => item.key!) } },
          select: { id: true, sourceKey: true, data: true, version: true },
        });
        const byKey = new Map(existing.map(item => [item.sourceKey!, item]));
        const pending: CheckedRow[] = [];
        for (const item of rows) {
          const current = byKey.get(item.key!);
          if (!current) {
            pending.push(item);
            continue;
          }
          if (sameRow(current.data, item.row!)) {
            outcome.unchanged += 1;
            continue;
          }
          const changed = await tx.datasetRow.updateMany({
            where: { id: current.id, version: current.version },
            data: { data: item.row as Prisma.InputJsonValue, updatedById: actor.id, sourceRunId: options.sourceRunId, version: { increment: 1 } },
          });
          if (changed.count !== 1) throw new DatasetIntakeError('CONFLICT', 'Dòng dữ liệu vừa được sửa đồng thời. Vui lòng thử lại.', HttpStatus.CONFLICT);
          outcome.updated += 1;
        }
        fresh = pending;
      }
      if (options.mode !== 'append' && options.keyColumns?.length && fresh.length) {
        const keys = new Set(fresh.flatMap(item => (item.key === undefined ? [] : [item.key])));
        const manual = await manualRowsByKey(tx, dataset.id, options.keyColumns, keys);
        if (manual.size) {
          const rest: CheckedRow[] = [];
          for (const item of fresh) {
            const current = item.key === undefined ? undefined : manual.get(item.key);
            if (!current) {
              rest.push(item);
              continue;
            }
            const changed = await tx.datasetRow.updateMany({
              where: { id: current.id, version: current.version, sourceRunId: null },
              data: { data: item.row as Prisma.InputJsonValue, updatedById: actor.id, sourceRunId: options.sourceRunId, sourceKey: item.key, version: { increment: 1 } },
            });
            if (changed.count !== 1) throw new DatasetIntakeError('CONFLICT', 'Dòng dữ liệu vừa được sửa đồng thời. Vui lòng thử lại.', HttpStatus.CONFLICT);
            outcome.adopted += 1;
            if (sameRow(current.data, item.row!)) outcome.unchanged += 1;
            else outcome.updated += 1;
          }
          fresh = rest;
        }
      }
      if (fresh.length) {
        const created = await tx.datasetRow.createMany({
          data: fresh.map(item => ({
            datasetId: dataset.id,
            data: item.row as Prisma.InputJsonValue,
            createdById: actor.id,
            ...(options.sourceRunId ? { sourceRunId: options.sourceRunId } : {}),
            ...(options.mode !== 'append' && item.key !== undefined ? { sourceKey: item.key } : {}),
          })),
        });
        outcome.created = created.count;
      }
      const total = await tx.datasetRow.count({ where: { datasetId: dataset.id } });
      if (total > MAX_ROWS_PER_DATASET) {
        throw new DatasetIntakeError('DATASET_FULL', `Bảng sẽ vượt giới hạn ${viNumber(MAX_ROWS_PER_DATASET)} dòng; không ghi dòng nào.`);
      }
      if (options.mode === 'append' || outcome.created || outcome.updated || outcome.removed) {
        await tx.dataset.update({ where: { id: dataset.id }, data: { lastDataAt: new Date() } });
      }
      await audit(tx, actor, {
        action: options.auditAction,
        entityType: 'Dataset',
        entityId: dataset.id,
        departmentId: dataset.ownerDepartmentId,
        metadata: options.auditMetadata(outcome),
      });
      return outcome;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 60_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2034'].includes(error.code)) {
      throw new DatasetIntakeError('CONFLICT', 'Bảng dữ liệu đang được cập nhật đồng thời. Vui lòng thử lại.', HttpStatus.CONFLICT);
    }
    throw error;
  }
}

// ───────────────────────────── API ─────────────────────────────

class CreateDatasetDto {
  @Trim() @Matches(/^[a-z][a-z0-9_]{2,47}$/, { message: 'Mã bảng gồm chữ thường không dấu, số, gạch dưới; 3–48 ký tự, bắt đầu bằng chữ' })
  code!: string;
  @Trim() @IsString() @MinLength(3) @MaxLength(160) name!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(1000) description?: string;
  @IsArray({ message: 'Danh sách cột không hợp lệ' }) columns!: unknown[];
  @IsOptional() @IsString() ownerDepartmentId?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(120) updateCycle?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(300) sourceSystem?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) collectionGuide?: string;
}

class UpdateDatasetDto {
  @IsInt() @Min(1) expectedVersion!: number;
  @ValidateIfDefined() @Trim() @IsString() @MinLength(3) @MaxLength(160) name?: string;
  @ValidateIfDefined() @Trim() @IsString() @MaxLength(1000) description?: string;
  @ValidateIfDefined() @IsArray() columns?: unknown[];
  @ValidateIfDefined() @IsString() ownerDepartmentId?: string;
  @ValidateIfDefined() @Trim() @IsString() @MaxLength(120) updateCycle?: string;
  @ValidateIfDefined() @Trim() @IsString() @MaxLength(300) sourceSystem?: string;
  @ValidateIfDefined() @Trim() @IsString() @MaxLength(2000) collectionGuide?: string;
}

class RowDto {
  @IsObject({ message: 'Dữ liệu dòng không hợp lệ' }) data!: Record<string, unknown>;
}

class UpdateRowDto extends RowDto {
  @IsInt() @Min(1) expectedVersion!: number;
}

function validateWorkbook(file?: Express.Multer.File) {
  if (!file) throw new BadRequestException('Vui lòng chọn tệp Excel');
  if (!file.originalname.toLowerCase().endsWith('.xlsx')) throw new BadRequestException('Chỉ hỗ trợ tệp Excel .xlsx');
  if (file.size > MAX_IMPORT_FILE_SIZE) throw new BadRequestException('Tệp Excel vượt quá 5MB');
  if (file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
    throw new BadRequestException('Nội dung tệp không phải Excel .xlsx hợp lệ');
  }
  return file;
}

function canEditDataset(actor: Actor, ownerDepartmentId: string | null): boolean {
  if (actor.role === Role.LEADER) return false;
  if (isGlobalRole(actor.role)) return true;
  if (actor.role !== Role.MANAGER && actor.role !== Role.STAFF) return false;
  return Boolean(ownerDepartmentId && actor.departmentId === ownerDepartmentId);
}

@Controller('datasets')
@UseGuards(JwtAuthGuard)
export class DatasetsController {
  constructor(private readonly prisma: PrismaService) {}

  private async usage() {
    const targets = await this.prisma.target.findMany({
      where: { valueSource: ValueSource.COMPUTED, isArchived: false },
      select: { id: true, code: true, title: true, formula: true, currentValue: true, unit: true, kind: true, framework: { select: { name: true } } },
    });
    const byDataset = new Map<string, typeof targets>();
    for (const target of targets) {
      let codes: string[] = [];
      try { codes = datasetsReferenced(target.formula as unknown as FormulaSpec); } catch { codes = []; }
      for (const code of codes) byDataset.set(code, [...(byDataset.get(code) ?? []), target]);
    }
    return byDataset;
  }

  private async findDataset(code: string) {
    const dataset = await this.prisma.dataset.findUnique({ where: { code }, include: { ownerDepartment: { select: { id: true, name: true } } } });
    if (!dataset) throw new NotFoundException('Không tìm thấy bảng dữ liệu');
    return dataset;
  }

  /** Dòng lấy từ nguồn kết nối không sửa, xoá tay: sửa ở hệ thống nguồn rồi lấy lại. */
  private async assertManualRow(datasetId: string, rowId: string) {
    const row = await this.prisma.datasetRow.findFirst({ where: { id: rowId, datasetId }, select: { sourceRunId: true } });
    if (row?.sourceRunId) throw new ConflictException('Dòng này lấy từ nguồn kết nối; sửa tại hệ thống nguồn rồi lấy lại dữ liệu.');
  }

  @Get()
  async list(@Req() req: any) {
    const actor = getActor(req);
    const [datasets, usage] = await Promise.all([
      this.prisma.dataset.findMany({
        where: { isActive: true },
        include: {
          ownerDepartment: { select: { id: true, name: true } },
          _count: { select: { rows: true } },
          connector: { select: { kind: true, scheduleEnabled: true, nextRunAt: true, lastRunAt: true, lastStatus: true, lastSuccessAt: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.usage(),
    ]);
    const builtins = Object.entries(BUILTIN_DATASETS).map(([code, builtin]) => ({
      code, name: builtin.name, description: builtin.description, builtin: true, columns: builtin.columns,
      rowCount: null, lastDataAt: null, ownerDepartment: null, updateCycle: 'Tự động', sourceSystem: 'Dữ liệu của chính hệ thống IOC',
      canEdit: false, usedBy: (usage.get(code) ?? []).map(target => ({ id: target.id, code: target.code, title: target.title, framework: target.framework?.name ?? null })),
    }));
    return [
      ...builtins,
      ...datasets.map(dataset => ({
        id: dataset.id,
        code: dataset.code,
        name: dataset.name,
        description: dataset.description,
        builtin: false,
        columns: asColumns(dataset.columns),
        rowCount: dataset._count.rows,
        lastDataAt: dataset.lastDataAt,
        ownerDepartment: dataset.ownerDepartment,
        updateCycle: dataset.updateCycle,
        sourceSystem: dataset.sourceSystem,
        collectionGuide: dataset.collectionGuide,
        version: dataset.version,
        connector: dataset.connector,
        canEdit: canEditDataset(actor, dataset.ownerDepartmentId),
        usedBy: (usage.get(dataset.code) ?? []).map(target => ({ id: target.id, code: target.code, title: target.title, framework: target.framework?.name ?? null })),
      })),
    ];
  }

  @Get(':code/rows')
  async rows(@Req() req: any, @Param('code') code: string, @Query('take') takeRaw?: string, @Query('skip') skipRaw?: string) {
    getActor(req);
    const take = Math.min(Math.max(Number(takeRaw) || 200, 1), 500);
    const skip = Math.max(Number(skipRaw) || 0, 0);
    if (code === 'feedback') {
      const rows = await feedbackRows(this.prisma);
      return { total: rows.length, rows: rows.slice(skip, skip + take).map((data, index) => ({ id: `feedback-${skip + index}`, data, version: 1, readOnly: true })) };
    }
    const dataset = await this.findDataset(code);
    const [total, rows] = await Promise.all([
      this.prisma.datasetRow.count({ where: { datasetId: dataset.id } }),
      this.prisma.datasetRow.findMany({ where: { datasetId: dataset.id }, orderBy: { createdAt: 'desc' }, take, skip }),
    ]);
    const userIds = [...new Set(rows.flatMap(row => [row.createdById, row.updatedById]).filter((id): id is string => Boolean(id)))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [];
    const names = new Map(users.map(user => [user.id, user.fullName]));
    return {
      total,
      rows: rows.map(row => ({
        id: row.id, data: row.data, version: row.version, createdAt: row.createdAt, updatedAt: row.updatedAt,
        createdBy: names.get(row.createdById) ?? null, updatedBy: row.updatedById ? names.get(row.updatedById) ?? null : null,
        // Dòng lấy từ nguồn kết nối chỉ sửa ở hệ thống nguồn: nguồn gốc của số liệu phải giữ đúng.
        ...(row.sourceRunId ? { fromConnector: true, readOnly: true } : {}),
      })),
    };
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.LEADER, Role.CLERK)
  async create(@Req() req: any, @Body() dto: CreateDatasetDto) {
    const actor = getActor(req);
    if (isBuiltinDataset(dto.code)) throw new ConflictException('Mã bảng trùng với bảng dữ liệu dựng sẵn');
    const columns = validateColumns(dto.columns);
    if (!columns.ok) throw new BadRequestException(columns.errors.join(' '));
    try {
      return await this.prisma.$transaction(async tx => {
        if (dto.ownerDepartmentId) {
          const department = await tx.department.findUnique({ where: { id: dto.ownerDepartmentId } });
          if (!department?.isActive) throw new BadRequestException('Đơn vị chủ quản không tồn tại hoặc đã ngừng hoạt động');
        }
        const dataset = await tx.dataset.create({
          data: {
            code: dto.code, name: dto.name, description: dto.description, columns: columns.columns as unknown as Prisma.InputJsonValue,
            ownerDepartmentId: dto.ownerDepartmentId, updateCycle: dto.updateCycle, sourceSystem: dto.sourceSystem, collectionGuide: dto.collectionGuide,
          },
        });
        await audit(tx, actor, { action: 'DATASET_CREATED', entityType: 'Dataset', entityId: dataset.id, departmentId: dto.ownerDepartmentId ?? null, metadata: { code: dataset.code } });
        return dataset;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Mã bảng dữ liệu đã tồn tại');
      throw error;
    }
  }

  @Patch(':code')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.LEADER, Role.CLERK)
  async update(@Req() req: any, @Param('code') code: string, @Body() dto: UpdateDatasetDto) {
    const actor = getActor(req);
    const dataset = await this.findDataset(code);
    if (dataset.version !== dto.expectedVersion) throw new ConflictException('Bảng dữ liệu vừa được cập nhật. Vui lòng tải lại.');
    let columns: DatasetColumn[] | undefined;
    if (dto.columns !== undefined) {
      const parsed = validateColumns(dto.columns);
      if (!parsed.ok) throw new BadRequestException(parsed.errors.join(' '));
      columns = parsed.columns;
      const rowCount = await this.prisma.datasetRow.count({ where: { datasetId: dataset.id } });
      const removed = asColumns(dataset.columns).filter(old => !columns!.some(column => column.key === old.key && column.type === old.type));
      if (rowCount > 0 && removed.length) {
        throw new ConflictException('Bảng đã có dữ liệu nên không được xóa hoặc đổi kiểu cột; chỉ được đổi nhãn hoặc thêm cột mới.');
      }
      const usage = await this.usage();
      for (const target of usage.get(code) ?? []) {
        const check = validateFormula(target.formula, new Map([...(await datasetColumnsMap(this.prisma)).entries(), [code, columns]]));
        if (!check.ok) throw new ConflictException(`Thay đổi cột làm hỏng công thức của chỉ tiêu ${target.code}: ${check.errors.join(' ')}`);
      }
    }
    return this.prisma.$transaction(async tx => {
      const changed = await tx.dataset.updateMany({
        where: { id: dataset.id, version: dto.expectedVersion },
        data: {
          name: dto.name, description: dto.description, ownerDepartmentId: dto.ownerDepartmentId, updateCycle: dto.updateCycle,
          sourceSystem: dto.sourceSystem, collectionGuide: dto.collectionGuide,
          ...(columns ? { columns: columns as unknown as Prisma.InputJsonValue } : {}),
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) throw new ConflictException('Bảng dữ liệu vừa được cập nhật. Vui lòng tải lại.');
      if (dto.updateCycle !== undefined && dto.updateCycle !== dataset.updateCycle) {
        // Lịch của nguồn kết nối đi theo chu kỳ cập nhật của bảng.
        const connector = await tx.datasetConnector.findUnique({ where: { datasetId: dataset.id }, select: { id: true, scheduleEnabled: true, lastSuccessAt: true } });
        if (connector) {
          await tx.datasetConnector.update({
            where: { id: connector.id },
            data: { nextRunAt: plannedRunAt(dto.updateCycle, connector.scheduleEnabled, new Date(), connector.lastSuccessAt) },
          });
        }
      }
      await audit(tx, actor, { action: 'DATASET_UPDATED', entityType: 'Dataset', entityId: dataset.id, departmentId: dataset.ownerDepartmentId, metadata: { code } });
      return tx.dataset.findUniqueOrThrow({ where: { id: dataset.id } });
    });
  }

  @Post(':code/rows')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES.filter(role => role !== Role.LEADER))
  async addRow(@Req() req: any, @Param('code') code: string, @Body() dto: RowDto) {
    const actor = getActor(req);
    const dataset = await this.findDataset(code);
    if (!canEditDataset(actor, dataset.ownerDepartmentId)) throw new ForbiddenException('Chỉ đơn vị chủ quản hoặc lãnh đạo, văn thư được cập nhật bảng dữ liệu này');
    const normalized = normalizeRow(asColumns(dataset.columns), dto.data);
    if (!normalized.ok) throw new BadRequestException(normalized.errors.join(' '));
    const count = await this.prisma.datasetRow.count({ where: { datasetId: dataset.id } });
    if (count >= MAX_ROWS_PER_DATASET) throw new BadRequestException('Bảng đã đạt giới hạn 20.000 dòng');
    const row = await this.prisma.$transaction(async tx => {
      const created = await tx.datasetRow.create({ data: { datasetId: dataset.id, data: normalized.row as Prisma.InputJsonValue, createdById: actor.id } });
      await tx.dataset.update({ where: { id: dataset.id }, data: { lastDataAt: new Date() } });
      await audit(tx, actor, { action: 'DATASET_ROW_CREATED', entityType: 'DatasetRow', entityId: created.id, departmentId: dataset.ownerDepartmentId, metadata: { code } });
      return created;
    });
    const recomputed = await recomputeTargets(this.prisma, actor, { datasetCode: code });
    return { row, recomputed };
  }

  @Patch(':code/rows/:rowId')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES.filter(role => role !== Role.LEADER))
  async updateRow(@Req() req: any, @Param('code') code: string, @Param('rowId') rowId: string, @Body() dto: UpdateRowDto) {
    const actor = getActor(req);
    const dataset = await this.findDataset(code);
    if (!canEditDataset(actor, dataset.ownerDepartmentId)) throw new ForbiddenException('Bạn không có quyền sửa bảng dữ liệu này');
    const normalized = normalizeRow(asColumns(dataset.columns), dto.data);
    if (!normalized.ok) throw new BadRequestException(normalized.errors.join(' '));
    await this.assertManualRow(dataset.id, rowId);
    await this.prisma.$transaction(async tx => {
      const changed = await tx.datasetRow.updateMany({
        where: { id: rowId, datasetId: dataset.id, version: dto.expectedVersion, sourceRunId: null },
        data: { data: normalized.row as Prisma.InputJsonValue, updatedById: actor.id, version: { increment: 1 } },
      });
      if (changed.count !== 1) throw new ConflictException('Dòng dữ liệu vừa được người khác sửa hoặc đã bị xóa. Vui lòng tải lại.');
      await tx.dataset.update({ where: { id: dataset.id }, data: { lastDataAt: new Date() } });
      await audit(tx, actor, { action: 'DATASET_ROW_UPDATED', entityType: 'DatasetRow', entityId: rowId, departmentId: dataset.ownerDepartmentId, metadata: { code } });
    });
    const recomputed = await recomputeTargets(this.prisma, actor, { datasetCode: code });
    return { ok: true, recomputed };
  }

  @Delete(':code/rows/:rowId')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES.filter(role => role !== Role.LEADER))
  async deleteRow(@Req() req: any, @Param('code') code: string, @Param('rowId') rowId: string) {
    const actor = getActor(req);
    const dataset = await this.findDataset(code);
    if (!canEditDataset(actor, dataset.ownerDepartmentId)) throw new ForbiddenException('Bạn không có quyền sửa bảng dữ liệu này');
    await this.assertManualRow(dataset.id, rowId);
    await this.prisma.$transaction(async tx => {
      const removed = await tx.datasetRow.deleteMany({ where: { id: rowId, datasetId: dataset.id, sourceRunId: null } });
      if (removed.count !== 1) throw new NotFoundException('Không tìm thấy dòng dữ liệu');
      await tx.dataset.update({ where: { id: dataset.id }, data: { lastDataAt: new Date() } });
      await audit(tx, actor, { action: 'DATASET_ROW_DELETED', entityType: 'DatasetRow', entityId: rowId, departmentId: dataset.ownerDepartmentId, metadata: { code } });
    });
    const recomputed = await recomputeTargets(this.prisma, actor, { datasetCode: code });
    return { ok: true, recomputed };
  }

  /** Tải biểu mẫu Excel đúng cột của bảng để đơn vị điền rồi nhập lại. */
  @Get(':code/template.xlsx')
  async template(@Req() req: any, @Param('code') code: string, @Res() res: Response) {
    getActor(req);
    const dataset = await this.findDataset(code);
    const columns = asColumns(dataset.columns);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'IOC';
    const sheet = workbook.addWorksheet('Du lieu');
    sheet.addRow(columns.map(column => column.label));
    sheet.getRow(1).font = { bold: true };
    columns.forEach((column, index) => {
      sheet.getColumn(index + 1).width = Math.max(14, column.label.length + 4);
      const note = column.type === 'enum' ? `Chọn một trong: ${(column.options ?? []).join('; ')}`
        : column.type === 'date' ? 'Ngày dạng dd/mm/yyyy'
          : column.type === 'boolean' ? 'Có hoặc Không'
            : column.type === 'number' ? 'Số' : 'Văn bản';
      sheet.getRow(1).getCell(index + 1).note = `${note}${column.required ? ' — bắt buộc' : ''}`;
    });
    const buffer = await workbook.xlsx.writeBuffer();
    const name = `Bieu_mau_${dataset.code}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(Buffer.from(buffer as ArrayBuffer));
  }

  /** Nhập dòng từ Excel: dòng 1 là tiêu đề (nhãn hoặc mã cột). `apply=true` ghi; ngược lại chỉ xem trước. Có lỗi thì không ghi dòng nào. */
  @Post(':code/import')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES.filter(role => role !== Role.LEADER))
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_FILE_SIZE, files: 1 } }))
  async importRows(@Req() req: any, @Param('code') code: string, @UploadedFile() uploaded: Express.Multer.File, @Query('apply') applyRaw?: string) {
    const actor = getActor(req);
    const dataset = await this.findDataset(code);
    if (!canEditDataset(actor, dataset.ownerDepartmentId)) throw new ForbiddenException('Bạn không có quyền nhập dữ liệu cho bảng này');
    const file = validateWorkbook(uploaded);
    const columns = asColumns(dataset.columns);
    const check = checkRecords(columns, workbookRecords(columns, await readWorkbookTable(file.buffer)));
    if (applyRaw !== 'true') return { applied: false, ...check.preview };
    if (check.invalid) throw new BadRequestException(`Tệp còn ${check.invalid} dòng lỗi; sửa xong mới nhập được.`);
    await writeRecords(this.prisma, dataset, actor, check.rows, {
      mode: 'append',
      auditAction: 'DATASET_IMPORTED',
      auditMetadata: () => ({ code, totalRows: check.rows.length }),
    });
    const recomputed = await recomputeTargets(this.prisma, actor, { datasetCode: code });
    return { applied: true, ...check.preview, recomputed };
  }
}

/** Mô tả công thức và dấu vết tính cho màn hình hồ sơ chỉ tiêu. */
export async function describeTargetFormula(prisma: PrismaService, formula: Prisma.JsonValue, year: number) {
  const spec = formula as unknown as FormulaSpec;
  const columns = await datasetColumnsMap(prisma, datasetsReferenced(spec));
  const names = new Map<string, string>(Object.entries(BUILTIN_DATASETS).map(([code, item]) => [code, item.name]));
  const custom = await prisma.dataset.findMany({ where: { code: { in: [...columns.keys()] } }, select: { code: true, name: true } });
  custom.forEach(item => names.set(item.code, item.name));
  const labels = {
    dataset: (code: string) => names.get(code) ?? code,
    column: (dataset: string, key: string) => columns.get(dataset)?.find(column => column.key === key)?.label ?? key,
  };
  const getRows = await createRowLoader(prisma)(datasetsReferenced(spec));
  const result = evaluateFormula(spec, getRows, { year });
  const outline = outlineFormula(spec, labels);
  return {
    text: formatFormula(spec, labels),
    // Từng vế (tử số, mẫu số…) kèm giá trị và số dòng khớp của riêng vế đó, để người xem thấy con số đến từ đâu.
    outline: {
      kind: outline.kind,
      parts: outline.parts.map(part => {
        const own = evaluateFormula({ value: part.expr }, getRows, { year });
        const trace = own.traces.length === 1 ? own.traces[0] : null;
        return { text: part.text, value: own.value, matched: trace?.matched ?? null, total: trace?.total ?? null };
      }),
      yearColumns: outline.yearColumns,
      score: outline.score,
      unit: outline.unit,
      note: outline.note,
    },
    result,
    datasets: [...columns.keys()].map(code => ({ code, name: names.get(code) ?? code, builtin: isBuiltinDataset(code) })),
  };
}
