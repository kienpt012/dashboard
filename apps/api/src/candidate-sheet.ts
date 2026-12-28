import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsString, MaxLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { ensureDraftOpen } from './verification-access';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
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
  CandidateOrigin,
  CandidateStatus,
  ExtractionMethod,
  FrameworkKind,
  Prisma,
  TargetDirection,
  TargetFrequency,
} from '@prisma/client';
import type { Response } from 'express';
import * as ExcelJS from 'exceljs';
import { detectThreshold, formatVietnameseNumber, thresholdText } from './target-threshold';
import { audit, getActor, isGlobalRole, WORKING_ROLES, type Actor } from './access';
import {
  approveCandidateInTransaction,
  approvalTransaction,
  canDecideCandidate,
  canEditCandidate,
  deadlineDate,
  isConcurrencyError,
  missingApprovalFields,
  REVALIDATE_SELECT,
  revalidatedFlags,
} from './candidates';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import { dispatchSetting, isDispatcher } from './dispatch';
import { parseVietnameseNumber } from './extraction-rules';
import { STANDARD_CATEGORIES } from './extraction-structure';
import { brandName, loadLocality } from './locality';
import { type DepartmentMatchInput, matchDepartmentByName, normalizeVietnamese } from './matching';
import { PrismaService } from './prisma.service';
import { departmentManagerIds, notifyUsers, recordWorkEvent } from './work';

// Bảng chỉ tiêu trích xuất theo khuôn Phụ lục 1 (STT | Chỉ tiêu | Đơn vị tính | Kế hoạch | Đơn vị chủ trì | Ghi chú):
// chuyên viên tải về, rà soát và chuẩn hoá trong Excel, rồi tải lên lại để cập nhật đề xuất và trình các phòng.
// Mỗi hàng chỉ tiêu mang mã và phiên bản đề xuất (cột ẩn) để tải lên không ghi đè nhầm bản người khác vừa sửa.

export const SHEET_VERSION = 'bang-chi-tieu-1';
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const SHEET_NAME = 'Chỉ tiêu';
const META_SHEET = '_meta';

const COLUMNS = [
  { key: 'stt', header: 'STT', width: 7 },
  { key: 'name', header: 'Chỉ tiêu', width: 52 },
  { key: 'unit', header: 'Đơn vị tính', width: 14 },
  { key: 'plan', header: 'Kế hoạch năm', width: 16 },
  { key: 'department', header: 'Đơn vị chủ trì báo cáo', width: 28 },
  { key: 'note', header: 'Ghi chú', width: 24 },
  { key: 'category', header: 'Lĩnh vực', width: 22 },
  { key: 'frequency', header: 'Kỳ báo cáo', width: 12 },
  { key: 'deadline', header: 'Hạn hoàn thành', width: 14 },
  { key: 'direction', header: 'Chiều đánh giá', width: 18 },
  { key: 'action', header: 'Xử lý', width: 9 },
  { key: 'page', header: 'Trang', width: 7 },
  { key: 'quote', header: 'Trích dẫn nguồn', width: 60 },
  { key: 'id', header: 'Mã đề xuất', width: 28 },
  { key: 'version', header: 'Phiên bản', width: 9 },
] as const;
type ColumnKey = (typeof COLUMNS)[number]['key'];
const COL = Object.fromEntries(COLUMNS.map((column, index) => [column.key, index + 1])) as Record<ColumnKey, number>;

const FREQUENCY_LABELS: Record<TargetFrequency, string> = {
  MONTHLY: 'Tháng',
  QUARTERLY: 'Quý',
  SEMIANNUAL: '6 tháng',
  YEARLY: 'Năm',
};
const DIRECTION_LABELS: Record<TargetDirection, string> = {
  HIGHER_IS_BETTER: 'Càng cao càng tốt',
  LOWER_IS_BETTER: 'Càng thấp càng tốt',
};
const DROP_LABEL = 'Bỏ';
const KEEP_LABEL = 'Giữ';

export interface SheetCandidate {
  id: string;
  version: number;
  name: string;
  ordinal: string | null;
  parentName: string | null;
  description: string | null;
  category: string | null;
  groupName: string | null;
  unit: string | null;
  targetValue: number | null;
  targetText: string | null;
  direction: TargetDirection | null;
  frequency: TargetFrequency | null;
  deadline: Date | null;
  departmentName: string | null;
  pageNumber: number | null;
  sourceQuote: string;
  confidence: number;
  flagged: boolean;
  /** Loại đề xuất; nhiệm vụ (TASK) được liệt kê thêm ở sheet "Nhiệm vụ". */
  targetKind?: string | null;
  coordinatingDepartments?: string | null;
}

export interface SheetDocument {
  id: string;
  title: string;
  docNumber: string | null;
  year: number | null;
}

const ROMAN: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export function roman(value: number): string {
  let rest = value;
  let text = '';
  for (const [size, letters] of ROMAN) while (rest >= size) { text += letters; rest -= size; }
  return text;
}

/** Ngày của hạn theo giờ Việt Nam, ghi vào Excel dạng ngày (không lệch múi giờ khi mở). */
function excelDate(value: Date): Date {
  const local = new Date(value.getTime() + 7 * 3_600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}

/** Kế hoạch có ký hiệu ngưỡng (">= 125,5", "< 6,5"); đề xuất cũ chưa có targetText thì đọc ngưỡng từ câu trích dẫn. */
type PlanSource = { targetText: string | null; targetValue: number | null; sourceQuote: string | null; direction: TargetDirection | null };

/** Ký hiệu hệ thống tự điền; `inferred` khi văn bản chỉ ghi số trần và ký hiệu được suy theo chiều đánh giá. */
function derivedPlan(candidate: PlanSource): { text: string; inferred: boolean } | null {
  if (candidate.targetText?.trim()) return { text: candidate.targetText.trim(), inferred: false };
  const threshold = detectThreshold(candidate.sourceQuote, candidate.targetValue, candidate.direction);
  const text = thresholdText(threshold);
  return text ? { text, inferred: Boolean(threshold?.inferred) } : null;
}

export function derivedPlanText(candidate: PlanSource): string | null {
  return derivedPlan(candidate)?.text ?? null;
}

function formatPlan(candidate: SheetCandidate): { value: string | number | null; inferred: boolean } {
  const derived = derivedPlan(candidate);
  return derived ? { value: derived.text, inferred: derived.inferred } : { value: candidate.targetValue, inferred: false };
}

/** Dựng bảng theo khuôn PL1: nhóm theo đề mục (số La Mã), chỉ tiêu theo thứ tự văn bản, dòng "-" dưới chỉ tiêu cha. */
export function buildCandidateWorkbook(input: {
  document: SheetDocument;
  candidates: SheetCandidate[];
  departments: string[];
  creator?: string;
}): ExcelJS.Workbook {
  const { document, candidates } = input;
  const year = document.year ?? new Date().getFullYear();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = input.creator ?? 'IOC';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(SHEET_NAME, {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '5:5' },
    views: [{ state: 'frozen', ySplit: 5 }],
  });
  sheet.columns = COLUMNS.map(column => ({ key: column.key, width: column.width }));
  const lastVisible = COL.note;

  const title = (rowNumber: number, text: string, font: Partial<ExcelJS.Font>) => {
    sheet.mergeCells(rowNumber, 1, rowNumber, lastVisible);
    const cell = sheet.getCell(rowNumber, 1);
    cell.value = text;
    cell.font = { name: 'Times New Roman', size: 13, ...font };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  };
  title(1, 'PHỤ LỤC', { bold: true });
  title(2, `Chỉ tiêu trích xuất từ văn bản: ${document.title}`, { bold: true });
  title(3, `(Kèm theo ${document.docNumber ? `văn bản số ${document.docNumber}` : 'văn bản nguồn'}; năm kế hoạch ${year})`, { italic: true, size: 12 });
  sheet.getRow(2).height = 34;
  sheet.mergeCells(4, 1, 4, COLUMNS.length);
  const guide = sheet.getCell(4, 1);
  guide.value = 'Sửa trực tiếp trong bảng; thêm hàng mới thì để trống "Mã đề xuất". Hàng tô vàng cần đối chiếu kỹ; ô Kế hoạch tô xanh là ký hiệu hệ thống suy ra vì văn bản chỉ ghi số. Cột "Xử lý" chọn "Bỏ" để loại chỉ tiêu. '
    + 'Hàng số La Mã là nhóm; hàng "-" là chỉ tiêu thành phần của hàng phía trên. Không sửa cột "Mã đề xuất" và "Phiên bản".';
  guide.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
  guide.alignment = { wrapText: true, vertical: 'middle' };
  sheet.getRow(4).height = 30;

  const header = sheet.getRow(5);
  COLUMNS.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.value = column.key === 'plan' ? `Kế hoạch năm ${year}` : column.header;
    cell.font = { bold: true, name: 'Times New Roman', size: 12 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: index < lastVisible ? 'FFE2E8F0' : 'FFF1F5F9' } };
    cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  });
  header.height = 32;

  const border: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF94A3B8' } },
    bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
    left: { style: 'thin', color: { argb: 'FF94A3B8' } },
    right: { style: 'thin', color: { argb: 'FF94A3B8' } },
  };
  const finish = (row: ExcelJS.Row) => {
    for (let column = 1; column <= COLUMNS.length; column += 1) {
      const cell = row.getCell(column);
      cell.border = border;
      cell.alignment = { vertical: 'middle', wrapText: true, ...(column === COL.stt || column === COL.unit || column === COL.plan ? { horizontal: 'center' } : {}) };
      if (!cell.font) cell.font = { name: 'Times New Roman', size: 12 };
    }
  };

  const names = new Set(candidates.map(candidate => normalizeVietnamese(candidate.name)));
  let groupIndex = 0;
  let currentGroup: string | null | undefined;
  let lastParent: string | null = null;
  for (const candidate of candidates) {
    const group = candidate.groupName?.trim() || null;
    if (group !== currentGroup && group) {
      groupIndex += 1;
      const row = sheet.addRow([]);
      row.getCell(COL.stt).value = roman(groupIndex);
      row.getCell(COL.name).value = group;
      finish(row);
      for (let column = 1; column <= lastVisible; column += 1) {
        row.getCell(column).font = { bold: true, name: 'Times New Roman', size: 12 };
        row.getCell(column).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      lastParent = null;
    }
    currentGroup = group;
    // Chỉ tiêu cha chỉ để dẫn dòng "-" (vd "Đến cuối năm 2026,") không phải đề xuất: thêm một hàng dẫn không có mã.
    const parent = candidate.parentName?.trim() || null;
    if (parent && parent !== lastParent && !names.has(normalizeVietnamese(parent))) {
      const row = sheet.addRow([]);
      row.getCell(COL.name).value = parent;
      finish(row);
      lastParent = parent;
    }
    const row = sheet.addRow([]);
    row.getCell(COL.stt).value = candidate.ordinal || (parent ? '-' : '');
    row.getCell(COL.name).value = candidate.name;
    row.getCell(COL.unit).value = candidate.unit ?? '';
    const { value: plan, inferred } = formatPlan(candidate);
    row.getCell(COL.plan).value = plan ?? '';
    // Ô có ký hiệu để dạng Text: chuyên viên gõ "= 100" thì Excel giữ nguyên chữ, không biến thành công thức.
    row.getCell(COL.plan).numFmt = typeof plan === 'number' ? (Number.isInteger(plan) ? '#,##0' : '#,##0.0##') : '@';
    row.getCell(COL.department).value = candidate.departmentName ?? '';
    row.getCell(COL.note).value = candidate.description ?? '';
    row.getCell(COL.category).value = candidate.category ?? '';
    row.getCell(COL.frequency).value = candidate.frequency ? FREQUENCY_LABELS[candidate.frequency] : '';
    if (candidate.deadline) {
      row.getCell(COL.deadline).value = excelDate(candidate.deadline);
      row.getCell(COL.deadline).numFmt = 'dd/mm/yyyy';
    }
    row.getCell(COL.direction).value = DIRECTION_LABELS[candidate.direction ?? TargetDirection.HIGHER_IS_BETTER];
    row.getCell(COL.page).value = candidate.pageNumber ?? '';
    row.getCell(COL.quote).value = candidate.sourceQuote.slice(0, 1000);
    row.getCell(COL.id).value = candidate.id;
    row.getCell(COL.version).value = candidate.version;
    finish(row);
    if (candidate.flagged || candidate.confidence < 0.6) {
      for (const column of [COL.name, COL.unit, COL.plan]) {
        row.getCell(column).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      }
    }
    if (inferred) {
      // Văn bản chỉ ghi số trần: ký hiệu suy theo chiều đánh giá, tô xanh để chuyên viên rà.
      row.getCell(COL.plan).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
      row.getCell(COL.plan).note = 'Văn bản không ghi ký hiệu; hệ thống suy theo chiều đánh giá. Hãy kiểm tra lại.';
    }
    if (!parent) lastParent = candidate.name;
  }

  // In ra giống phụ lục giao chỉ tiêu: chỉ 6 cột PL1, các cột làm việc còn lại không in.
  sheet.pageSetup.printArea = `A1:F${Math.max(sheet.rowCount, 6)}`;
  const lastRow = Math.max(sheet.rowCount + 200, 300);
  const list = (column: number, values: string[]) => {
    if (!values.length) return;
    const formula = `"${values.map(value => value.replace(/"/g, '""')).join(',')}"`;
    // Danh sách chọn của Excel giới hạn 255 ký tự; dài hơn thì để nhập tự do (tải lên vẫn kiểm tra).
    if (formula.length > 255) return;
    for (let rowNumber = 6; rowNumber <= lastRow; rowNumber += 1) {
      sheet.getCell(rowNumber, column).dataValidation = { type: 'list', allowBlank: true, formulae: [formula] };
    }
  };
  list(COL.department, input.departments);
  list(COL.category, STANDARD_CATEGORIES.map(category => category.name));
  list(COL.frequency, Object.values(FREQUENCY_LABELS));
  list(COL.direction, Object.values(DIRECTION_LABELS));
  list(COL.action, [KEEP_LABEL, DROP_LABEL]);
  sheet.getColumn(COL.id).hidden = true;
  sheet.getColumn(COL.version).hidden = true;

  const tasks = candidates.filter(candidate => candidate.targetKind === 'TASK');
  if (tasks.length) addTaskSheet(workbook, document, tasks);

  const meta = workbook.addWorksheet(META_SHEET, { state: 'veryHidden' });
  meta.addRow(['schemaVersion', SHEET_VERSION]);
  meta.addRow(['documentId', document.id]);
  meta.addRow(['exportedAt', new Date().toISOString()]);
  return workbook;
}

export const TASK_SHEET_NAME = 'Nhiệm vụ';
const TASK_COLUMNS = [
  { header: 'STT', width: 6 },
  { header: 'Nội dung nhiệm vụ', width: 60 },
  { header: 'Đơn vị chủ trì', width: 26 },
  { header: 'Đơn vị phối hợp', width: 26 },
  { header: 'Thời hạn', width: 13 },
  { header: 'Trang', width: 7 },
  { header: 'Trích dẫn nguồn', width: 60 },
];

/**
 * Bảng nhiệm vụ của kế hoạch, công văn, chỉ thị (mẫu B): chỉ để xem và in. Sửa nhiệm vụ ở sheet "Chỉ tiêu", nơi mỗi
 * nhiệm vụ là một hàng có mục tiêu quy ước "Hoàn thành"; bảng tải lên chỉ đọc sheet đó.
 */
function addTaskSheet(workbook: ExcelJS.Workbook, document: SheetDocument, tasks: SheetCandidate[]) {
  const sheet = workbook.addWorksheet(TASK_SHEET_NAME, {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' },
    views: [{ state: 'frozen', ySplit: 4 }],
  });
  sheet.columns = TASK_COLUMNS.map(column => ({ width: column.width }));
  const title = (rowNumber: number, text: string, font: Partial<ExcelJS.Font>) => {
    sheet.mergeCells(rowNumber, 1, rowNumber, 5);
    const cell = sheet.getCell(rowNumber, 1);
    cell.value = text;
    cell.font = { name: 'Times New Roman', size: 13, ...font };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  };
  title(1, 'BẢNG PHÂN CÔNG NHIỆM VỤ', { bold: true });
  title(2, `Trích từ văn bản: ${document.title}${document.docNumber ? ` (số ${document.docNumber})` : ''}`, { bold: true, size: 12 });
  title(3, 'Bảng chỉ để xem và in; sửa nhiệm vụ ở sheet "Chỉ tiêu".', { italic: true, size: 10, color: { argb: 'FF475569' } });
  sheet.getRow(2).height = 32;
  const border: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF94A3B8' } },
    bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
    left: { style: 'thin', color: { argb: 'FF94A3B8' } },
    right: { style: 'thin', color: { argb: 'FF94A3B8' } },
  };
  const header = sheet.getRow(4);
  TASK_COLUMNS.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.value = column.header;
    cell.font = { bold: true, name: 'Times New Roman', size: 12 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: index < 5 ? 'FFE2E8F0' : 'FFF1F5F9' } };
    cell.border = border;
  });
  header.height = 30;
  tasks.forEach((task, index) => {
    const row = sheet.addRow([
      index + 1,
      task.name,
      task.departmentName ?? '',
      task.coordinatingDepartments ?? '',
      task.deadline ? excelDate(task.deadline) : '',
      task.pageNumber ?? '',
      task.sourceQuote,
    ]);
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cell.font = { name: 'Times New Roman', size: 12, ...(column === 7 ? { size: 10, color: { argb: 'FF475569' } } : {}) };
      cell.alignment = { vertical: 'top', wrapText: true, horizontal: column === 1 || column === 5 || column === 6 ? 'center' : 'left' };
      cell.border = border;
      if (task.flagged && column <= 5) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9C3' } };
    });
    if (task.deadline) row.getCell(5).numFmt = 'dd/mm/yyyy';
  });
}

export interface SheetRow {
  rowNumber: number;
  id: string | null;
  version: number | null;
  ordinal: string | null;
  name: string;
  unit: string | null;
  targetValue: number | null;
  targetText: string | null;
  departmentName: string | null;
  description: string | null;
  category: string | null;
  frequency: TargetFrequency | null;
  deadline: string | null;
  direction: TargetDirection | null;
  drop: boolean;
  groupName: string | null;
  parentName: string | null;
  /** Thứ tự của hàng trong bảng (chuyên viên có thể đổi chỗ hàng). */
  pageNumber?: number | null;
  sourceQuote?: string;
  order: number;
}

export interface SheetIssue {
  row: number;
  message: string;
}

/** Gõ "= 100" vào ô số thì Excel lưu thành công thức "100": đọc lại đúng ý là kế hoạch "= 100". */
function typedEquals(value: unknown): string | null {
  const formula = (value as { formula?: unknown } | null)?.formula;
  if (typeof formula !== 'string') return null;
  const constant = formula.trim().replace(/^\+/, '');
  return /^\d+(\.\d+)?$/.test(constant) ? `= ${formatVietnameseNumber(Number(constant))}` : null;
}

function cellText(cell: ExcelJS.Cell): string {
  const value = cell.value as unknown;
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const object = value as { richText?: { text: string }[]; result?: unknown; text?: unknown };
    if (Array.isArray(object.richText)) return object.richText.map(part => part.text).join('').trim();
    if ('result' in object) return object.result === null || object.result === undefined ? '' : String(object.result).trim();
    if (typeof object.text === 'string') return object.text.trim();
    return '';
  }
  return String(value).replace(/\s+/g, ' ').trim();
}

function byLabel<T extends string>(labels: Record<T, string>, raw: string): T | null | undefined {
  if (!raw) return null;
  const key = normalizeVietnamese(raw);
  const found = (Object.entries(labels) as [T, string][]).find(([code, label]) => normalizeVietnamese(label) === key || normalizeVietnamese(code) === key);
  return found ? found[0] : undefined;
}

/** "≥ 95,5" → 95,5; "9.800 USD/người" → 9800; "2 - 3%" → 2 (giữ chữ gốc ở targetText). */
export function parsePlan(raw: unknown): { targetValue: number | null; targetText: string | null } {
  if (typeof raw === 'number' && Number.isFinite(raw)) return { targetValue: raw, targetText: null };
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { targetValue: null, targetText: null };
  if (/^\d{1,3}(\.\d{3})*(,\d+)?$|^\d+(,\d+)?$/.test(text)) return { targetValue: parseVietnameseNumber(text), targetText: null };
  const first = text.match(/\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/);
  return { targetValue: first ? parseVietnameseNumber(first[0]) : null, targetText: text.slice(0, 300) };
}

function parseDeadline(text: string): string | null | undefined {
  if (!text) return null;
  const vn = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const iso = vn ? `${vn[3]}-${vn[2].padStart(2, '0')}-${vn[1].padStart(2, '0')}` : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const date = deadlineDate(iso);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : undefined;
}

const GROUP_ORDINAL = /^[IVXLC]{1,6}\.?$/;
const SUB_ORDINAL = /^[-–+•]/;
const CELL_FIELDS = ['ordinal', 'name', 'unit', 'plan', 'department', 'note', 'category', 'frequency', 'deadline', 'direction'] as const;
type CellField = (typeof CELL_FIELDS)[number];
const CELL_LIMITS = { ordinal: 10, name: 300, unit: 50, note: 1000, category: 100, value: 2000 };

function parseOrdinal(text: string) {
  return SUB_ORDINAL.test(text) || !text ? null : text.replace(/[.)]$/, '').slice(0, CELL_LIMITS.ordinal);
}

function negativePlan(plan: ReturnType<typeof parsePlan>) {
  return (plan.targetValue !== null && plan.targetValue < 0) || /^[-−]\s*\d/.test(plan.targetText ?? '');
}

/** Một ô trên web chỉ thay đổi các trường tương ứng của đề xuất. */
export function parseSheetCell(field: CellField, value: string, departments: DepartmentMatchInput[]): Partial<Pick<SheetRecord, Editable>> {
  if (typeof value !== 'string' || value.length > CELL_LIMITS.value) {
    throw new BadRequestException('Giá trị ô phải là chuỗi tối đa 2000 ký tự.');
  }
  const text = value.replace(/\s+/g, ' ').trim();
  switch (field) {
    case 'ordinal': return { ordinal: parseOrdinal(text) };
    case 'name':
      if (text && (text.length < 3 || text.length > CELL_LIMITS.name)) {
        throw new BadRequestException('Tên chỉ tiêu phải có 3–300 ký tự.');
      }
      return { name: text };
    case 'unit':
      if (text.length > CELL_LIMITS.unit) throw new BadRequestException('Đơn vị tính tối đa 50 ký tự.');
      return { unit: text || null };
    case 'plan': {
      const plan = parsePlan(text);
      if (negativePlan(plan)) throw new BadRequestException('Kế hoạch không được âm.');
      return plan;
    }
    case 'department': {
      const department = text ? matchDepartmentByName(text, departments) : null;
      if (text && !department) throw new BadRequestException(`Không tìm thấy đơn vị đang hoạt động “${text}”.`);
      return { responsibleDepartmentId: department?.id ?? null };
    }
    case 'note': return { description: text.slice(0, CELL_LIMITS.note) || null };
    case 'category': return { category: text.slice(0, CELL_LIMITS.category) || null };
    case 'frequency': {
      const frequency = byLabel(FREQUENCY_LABELS, text);
      if (frequency === undefined) throw new BadRequestException('Kỳ báo cáo phải là Tháng, Quý, 6 tháng hoặc Năm.');
      return { frequency };
    }
    case 'deadline': {
      const deadline = parseDeadline(text);
      if (deadline === undefined) throw new BadRequestException('Hạn hoàn thành không hợp lệ. Hãy nhập dd/mm/yyyy hoặc yyyy-mm-dd.');
      return { deadline: deadline ? deadlineDate(deadline) : null };
    }
    case 'direction': {
      const direction = byLabel(DIRECTION_LABELS, text);
      if (direction === undefined) throw new BadRequestException('Chiều đánh giá phải là “Càng cao càng tốt” hoặc “Càng thấp càng tốt”.');
      return { direction };
    }
    default: throw new BadRequestException('Cột này không được phép chỉnh sửa.');
  }
}

/** Đọc bảng chuyên viên tải lên: hàng nhóm, hàng dẫn, hàng chỉ tiêu (có mã: sửa; không mã: thêm mới). */
export function readCandidateWorkbook(workbook: ExcelJS.Workbook): { documentId: string; rows: SheetRow[]; issues: SheetIssue[] } {
  const meta = workbook.getWorksheet(META_SHEET);
  const metaValues = new Map<string, string>();
  meta?.eachRow(row => metaValues.set(cellText(row.getCell(1)), cellText(row.getCell(2))));
  if (metaValues.get('schemaVersion') !== SHEET_VERSION || !metaValues.get('documentId')) {
    throw new BadRequestException('File không phải bảng chỉ tiêu tải từ hệ thống, hoặc đã cũ. Hãy tải bảng mới từ trang văn bản.');
  }
  const sheet = workbook.getWorksheet(SHEET_NAME) ?? workbook.worksheets.find(item => item.name !== META_SHEET);
  if (!sheet) throw new BadRequestException('Không tìm thấy trang "Chỉ tiêu" trong file');
  let headerRow = 0;
  for (let index = 1; index <= Math.min(15, sheet.rowCount); index += 1) {
    const row = sheet.getRow(index);
    if (normalizeVietnamese(cellText(row.getCell(1))) === 'stt' && normalizeVietnamese(cellText(row.getCell(2))) === normalizeVietnamese('Chỉ tiêu')) {
      headerRow = index;
      break;
    }
  }
  if (!headerRow) throw new BadRequestException('Không tìm thấy hàng tiêu đề "STT | Chỉ tiêu"; đừng xoá hoặc đổi tên hàng tiêu đề.');

  const rows: SheetRow[] = [];
  const issues: SheetIssue[] = [];
  let group: string | null = null;
  let parent: string | null = null;
  for (let index = headerRow + 1; index <= sheet.rowCount; index += 1) {
    const row = sheet.getRow(index);
    const text = (key: ColumnKey) => cellText(row.getCell(COL[key]));
    const stt = text('stt');
    const name = text('name');
    const id = text('id') || null;
    const planCell = row.getCell(COL.plan).value as unknown;
    const plan = parsePlan(typeof planCell === 'number' ? planCell : typedEquals(planCell) ?? text('plan'));
    const unit = text('unit') || null;
    if (!stt && !name && !id && !unit && plan.targetValue === null && !plan.targetText) continue;
    if (!id && !unit && plan.targetValue === null && !plan.targetText) {
      if (GROUP_ORDINAL.test(stt)) {
        group = name || null;
        parent = null;
      } else if (name) {
        parent = name;
      }
      continue;
    }
    const child = SUB_ORDINAL.test(stt) || /^\d+(?:\.\d+)+$/.test(stt);
    const frequency = byLabel(FREQUENCY_LABELS, text('frequency'));
    const direction = byLabel(DIRECTION_LABELS, text('direction'));
    const deadline = parseDeadline(text('deadline'));
    const versionText = text('version');
    const problems: string[] = [];
    if (name.length < 3 || name.length > CELL_LIMITS.name) problems.push('tên chỉ tiêu phải có 3–300 ký tự');
    if (unit && unit.length > CELL_LIMITS.unit) problems.push('đơn vị tính tối đa 50 ký tự');
    if (negativePlan(plan)) problems.push('kế hoạch không được âm');
    if (frequency === undefined) problems.push(`kỳ báo cáo "${text('frequency')}" không hợp lệ (Tháng, Quý, 6 tháng, Năm)`);
    if (direction === undefined) problems.push(`chiều đánh giá "${text('direction')}" không hợp lệ`);
    if (deadline === undefined) problems.push(`hạn hoàn thành "${text('deadline')}" không đọc được (dd/mm/yyyy)`);
    if (id && !/^\d+$/.test(versionText)) problems.push('thiếu cột "Phiên bản" của hàng có mã đề xuất');
    const action = normalizeVietnamese(text('action'));
    if (action && action !== normalizeVietnamese(KEEP_LABEL) && action !== normalizeVietnamese(DROP_LABEL)) problems.push('cột "Xử lý" chỉ nhận "Giữ" hoặc "Bỏ"');
    if (problems.length) issues.push({ row: index, message: problems.join('; ') });
    rows.push({
      rowNumber: index,
      id,
      version: id && /^\d+$/.test(versionText) ? Number(versionText) : null,
      ordinal: parseOrdinal(stt),
      name: name.slice(0, CELL_LIMITS.name),
      unit,
      targetValue: plan.targetValue,
      targetText: plan.targetText,
      departmentName: text('department') || null,
      description: text('note').slice(0, CELL_LIMITS.note) || null,
      category: text('category').slice(0, CELL_LIMITS.category) || null,
      frequency: frequency ?? null,
      deadline: deadline ?? null,
      direction: direction ?? null,
      drop: action === normalizeVietnamese(DROP_LABEL),
      groupName: group,
      parentName: child ? parent : null,
      order: rows.length,
      pageNumber: /^\d{1,6}$/.test(text('page')) ? Number(text('page')) || null : null,
      sourceQuote: text('quote').slice(0, 2000),
    });
    if (!child) parent = name;
  }
  return { documentId: metaValues.get('documentId')!, rows, issues };
}

const SHEET_SELECT = {
  id: true, version: true, status: true, documentId: true, name: true, ordinal: true, parentName: true, description: true,
  category: true, groupName: true, documentOrder: true, unit: true, targetValue: true, targetText: true, targetYear: true,
  direction: true, frequency: true, deadline: true, responsibleDepartmentId: true, proposedById: true, origin: true,
  pageNumber: true, sourceQuote: true, confidence: true, validationFlags: true,
  responsibleDepartment: { select: { name: true } },
} satisfies Prisma.IndicatorCandidateSelect;
type SheetRecord = Prisma.IndicatorCandidateGetPayload<{ select: typeof SHEET_SELECT }>;

type Editable = 'name' | 'ordinal' | 'parentName' | 'description' | 'category' | 'groupName' | 'unit' | 'targetValue' | 'targetText'
  | 'direction' | 'frequency' | 'deadline' | 'responsibleDepartmentId' | 'documentOrder';

export interface PlannedChange {
  row: number;
  id: string;
  name: string;
  fields: Editable[];
  data: Partial<Record<Editable, unknown>>;
  version: number;
}

export interface SheetPlan {
  updates: PlannedChange[];
  creates: (SheetRow & { responsibleDepartmentId: string | null })[];
  drops: { row: number; id: string; name: string; version: number }[];
  unchanged: number;
  notInFile: { id: string; name: string }[];
  errors: SheetIssue[];
  warnings: SheetIssue[];
}

function sameDate(a: Date | null, b: string | null) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return excelDate(a).toISOString().slice(0, 10) === b;
}

// Giữ giá trị đã xác minh khi ô vẫn là ký hiệu suy ra hoặc lời văn gốc (mốc năm, mục tiêu 0 vụ).
function sameDisplayedPlan(current: PlanSource, next: Pick<PlanSource, 'targetText' | 'targetValue'>) {
  const original = derivedPlanText(current);
  if (!original) return false;
  return next.targetText === original ||
    (!next.targetText && next.targetValue === current.targetValue && parsePlan(original).targetText === null);
}

// Cán bộ của đơn vị được rà soát bản nháp AI giao cho đơn vị mình trong phụ lục.
function canReviewSheetRow(actor: Actor, row: SheetRecord) {
  return canEditCandidate(actor, row) || (actor.role === 'STAFF' && actor.isActive && actor.department?.isActive
    && actor.departmentId === row.responsibleDepartmentId && row.origin === 'AI' && row.status === 'PROPOSED');
}

function departmentChangeError(actor: Actor, current: SheetRecord, departmentId: string | null) {
  if (departmentId === current.responsibleDepartmentId) return;
  if (actor.role === 'STAFF' && current.origin === 'AI') return 'Cán bộ không được đổi đơn vị chủ trì của dòng AI.';
  if (departmentId && !isGlobalRole(actor.role) && departmentId !== actor.departmentId && current.proposedById !== actor.id) {
    return 'Chỉ văn thư hoặc lãnh đạo được chuyển đề xuất sang phòng khác.';
  }
}

class SheetCellDto {
  @IsInt({ message: 'Phiên bản phải là số nguyên.' }) version!: number;
  @IsIn(CELL_FIELDS, { message: 'Cột này không được phép chỉnh sửa.' }) field!: CellField;
  @IsString() @MaxLength(CELL_LIMITS.value) value!: string;
}

class SheetVersionDto {
  @IsString() id!: string;
  @IsInt() version!: number;
}

class SheetRowsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => SheetVersionDto) rows!: SheetVersionDto[];
}

class SubmitSheetDto extends SheetRowsDto {
  @IsIn(['LEADER', 'MANAGER']) recipient!: 'LEADER' | 'MANAGER';
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() confirmed?: boolean;
}

function sheetVersions(rows: SheetVersionDto[]) {
  if (!rows.length || rows.length > 1000) throw new BadRequestException('Bảng phải có từ 1 đến 1000 dòng.');
  const versions = new Map(rows.map(row => [row.id, row.version]));
  if (versions.size !== rows.length) throw new BadRequestException('Bảng có mã chỉ tiêu lặp');
  return versions;
}

/** So bảng tải lên với đề xuất hiện có: hàng nào sửa trường gì, hàng nào thêm, hàng nào bỏ, hàng nào lỗi. */
export function planSheet(
  rows: SheetRow[],
  issues: SheetIssue[],
  existing: SheetRecord[],
  departments: { id: string; name: string; code: string }[],
  actor: Actor,
): SheetPlan {
  const byId = new Map(existing.map(candidate => [candidate.id, candidate]));
  const plan: SheetPlan = { updates: [], creates: [], drops: [], unchanged: 0, notInFile: [], errors: [...issues], warnings: [] };
  const seen = new Set<string>();
  const erroneous = new Set(issues.map(issue => issue.row));
  // Thứ tự lưu theo bảng chỉ khi chuyên viên đổi chỗ hàng hoặc chèn hàng mới; nếu không, giữ thứ tự đọc của văn bản.
  const known = rows.filter(row => row.id && byId.has(row.id)).map(row => row.id!);
  const position = (id: string) => byId.get(id)?.documentOrder ?? Number.MAX_SAFE_INTEGER;
  const expected = [...known].sort((a, b) => position(a) - position(b));
  const renumber = known.some((id, index) => id !== expected[index]) || rows.some(row => !row.id && !row.drop);
  for (const row of rows) {
    const departmentId = row.departmentName ? matchDepartmentByName(row.departmentName, departments)?.id ?? null : null;
    if (row.departmentName && !departmentId) {
      plan.errors.push({ row: row.rowNumber, message: `không tìm thấy phòng ban "${row.departmentName}" trong danh mục` });
      continue;
    }
    if (erroneous.has(row.rowNumber)) continue;
    if (!row.id) {
      if (actor.role === 'STAFF' && departmentId && departmentId !== actor.departmentId) {
        plan.errors.push({ row: row.rowNumber, message: 'Chỉ được thêm chỉ tiêu cho đơn vị của mình.' });
        continue;
      }
      if (!row.drop) plan.creates.push({ ...row, responsibleDepartmentId: departmentId });
      continue;
    }
    const current = byId.get(row.id);
    if (!current) {
      plan.errors.push({ row: row.rowNumber, message: 'mã đề xuất không thuộc văn bản này (đừng chép hàng từ file khác)' });
      continue;
    }
    if (seen.has(row.id)) {
      plan.errors.push({ row: row.rowNumber, message: 'hàng bị lặp mã đề xuất; hàng sao chép phải xoá mã để thành chỉ tiêu mới' });
      continue;
    }
    seen.add(row.id);
    if (current.status === CandidateStatus.SUBMITTED) {
      plan.errors.push({ row: row.rowNumber, message: 'Dòng đã gửi kiểm tra. Hãy tải lại phụ lục mới.' });
      continue;
    }
    if (current.status !== CandidateStatus.PROPOSED) {
      plan.warnings.push({ row: row.rowNumber, message: `"${current.name}" đã ${current.status === CandidateStatus.APPROVED ? 'được duyệt' : 'bị từ chối'}, bỏ qua hàng này` });
      continue;
    }
    if (row.version !== current.version) {
      plan.errors.push({ row: row.rowNumber, message: `"${current.name}" đã được sửa trên hệ thống sau khi tải bảng; hãy tải bảng mới` });
      continue;
    }
    if (!canReviewSheetRow(actor, current)) {
      plan.errors.push({ row: row.rowNumber, message: `bạn không được sửa đề xuất "${current.name}" của phòng khác` });
      continue;
    }
    if (row.drop) {
      const clerkScreening = actor.role === 'CLERK' && current.origin === CandidateOrigin.AI && current.status === CandidateStatus.PROPOSED;
      // Như nút "Từ chối": văn thư loại kết quả AI chưa trình; đề xuất khác do người có quyền duyệt quyết định.
      const decider = ['ADMIN', 'LEADER', 'MANAGER', 'CLERK'].includes(actor.role) && canDecideCandidate(actor, current);
      if (!clerkScreening && !decider && !(actor.role === 'STAFF' && current.origin === 'AI' && current.responsibleDepartmentId === actor.departmentId)) {
        plan.errors.push({ row: row.rowNumber, message: `bạn không có quyền loại đề xuất "${current.name}"` });
        continue;
      }
      plan.drops.push({ row: row.rowNumber, id: current.id, name: current.name, version: current.version });
      continue;
    }
    const departmentError = departmentChangeError(actor, current, departmentId);
    if (departmentError) {
      plan.errors.push({ row: row.rowNumber, message: departmentError });
      continue;
    }
    const next: Record<Editable, unknown> = {
      name: row.name,
      ordinal: row.ordinal,
      parentName: row.parentName,
      description: row.description,
      category: row.category,
      groupName: row.groupName,
      unit: row.unit,
      targetValue: row.targetValue,
      targetText: row.targetText,
      direction: row.direction ?? current.direction ?? TargetDirection.HIGHER_IS_BETTER,
      frequency: row.frequency,
      deadline: row.deadline,
      responsibleDepartmentId: departmentId,
      documentOrder: row.order,
    };
    const fields = (Object.keys(next) as Editable[]).filter(field => {
      if (field === 'deadline') return !sameDate(current.deadline, row.deadline);
      if (field === 'documentOrder') return false;
      if ((field === 'targetValue' || field === 'targetText') && sameDisplayedPlan(current, row)) return false;
      return (current[field] ?? null) !== (next[field] ?? null);
    });
    const reordered = renumber && current.documentOrder !== row.order;
    if (!fields.length && !reordered) {
      plan.unchanged += 1;
      continue;
    }
    const data = Object.fromEntries(fields.map(field => [field, field === 'deadline' ? (row.deadline ? deadlineDate(row.deadline) : null) : next[field]]));
    plan.updates.push({ row: row.rowNumber, id: current.id, name: row.name, fields, data: renumber ? { ...data, documentOrder: row.order } : data, version: current.version });
  }
  plan.notInFile = existing
    .filter(candidate => !seen.has(candidate.id) && candidate.status === CandidateStatus.PROPOSED)
    .map(candidate => ({ id: candidate.id, name: candidate.name }));
  return plan;
}

export function sendWorkbook(res: Response, buffer: ExcelJS.Buffer, fileName: string) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(Buffer.from(buffer as ArrayBuffer));
}

function filePart(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'van-ban';
}

/** Mỗi người nhận một lần, chỉ đếm các dòng liên quan kể cả khi kiêm nhiều vai trò. */
async function notifySheetApproval(
  tx: Prisma.TransactionClient, actor: Actor, document: { id: string; docNumber: string | null; code: string },
  rows: { id: string; submittedById: string | null; proposedById: string | null; responsibleDepartmentId: string | null }[],
) {
  const managers = new Map<string, string[]>();
  const counts = new Map<string, number>();
  for (const row of rows) {
    const departmentId = row.responsibleDepartmentId!;
    if (!managers.has(departmentId)) managers.set(departmentId, await departmentManagerIds(tx, departmentId));
    for (const uid of new Set([row.submittedById, row.proposedById, ...managers.get(departmentId)!])) {
      if (uid) counts.set(uid, (counts.get(uid) ?? 0) + 1);
    }
  }
  const groups = new Map<number, string[]>();
  for (const [uid, count] of counts) {
    if (!groups.has(count)) groups.set(count, []);
    groups.get(count)!.push(uid);
  }
  for (const [count, ids] of groups) {
    await notifyUsers(tx, ids, {
      kind: 'PROPOSAL_APPROVED', title: `${count} chỉ tiêu đã được duyệt · ${document.docNumber ?? document.code}`,
      body: `${actor.fullName} đã duyệt bảng chỉ tiêu. Trưởng phòng hãy giao chuyên viên phụ trách.`,
      link: `/admin/documents/${document.id}`, entityType: 'SourceDocument', entityId: document.id,
      dedupeKey: `sheet-approved:${document.id}:${rows[0].id}`,
    }, actor.id);
  }
}

@Controller('documents/:id/candidate-sheet')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CandidateSheetController {
  constructor(private prisma: PrismaService) {}

  private async loadDocument(id: string, actor: Actor, db: Prisma.TransactionClient = this.prisma) {
    const document = await db.sourceDocument.findUnique({ where: { id }, select: { id: true, code: true, title: true, docNumber: true, year: true, verificationRequired: true, status: true,
      jobs: { where: { status: { in: ['PENDING', 'PROCESSING'] } }, take: 1, select: { id: true } } } });
    if (!document) throw new NotFoundException('Không tìm thấy văn bản');
    if (document.verificationRequired && actor.role !== 'CLERK') {
      throw new ForbiddenException('Hãy tải bản đã duyệt chuyển từ mục Đối chiếu theo đơn vị');
    }
    if (document.status !== 'PROCESSED' || document.jobs.length) throw new ConflictException('Hãy chờ văn bản xử lý xong.');
    return document;
  }

  private scope(actor: Actor): Prisma.IndicatorCandidateWhereInput {
    if (isGlobalRole(actor.role)) return {};
    return { OR: [{ responsibleDepartmentId: actor.departmentId ?? '__none__' }, { proposedById: actor.id }] };
  }

  /** Sửa một ô của bản nháp hoặc của bảng đang chờ người duyệt. */
  @Patch('rows/:rowId')
  @Roles(...WORKING_ROLES)
  async updateRow(@Req() req: any, @Param('id') id: string, @Param('rowId') rowId: string, @Body() body: SheetCellDto) {
    const actor = getActor(req);
    try {
      return await this.prisma.$transaction(async tx => {
        const document = await this.loadDocument(id, actor, tx);
        const row = await tx.indicatorCandidate.findUnique({
          where: { id: rowId },
          select: { ...SHEET_SELECT, ...REVALIDATE_SELECT, verificationSheetId: true, editedFields: true },
        });
        if (!row || row.documentId !== id) throw new NotFoundException('Không tìm thấy dòng trong văn bản này.');
        if (row.verificationSheetId) throw new ConflictException('Hãy sửa dòng này trong bảng đối chiếu của đơn vị.');
        if (row.status === CandidateStatus.PROPOSED) {
          if (!canReviewSheetRow(actor, row)) throw new ForbiddenException('Bạn không có quyền sửa dòng này.');
        } else if (row.status === CandidateStatus.SUBMITTED) {
          if (!canDecideCandidate(actor, row, await dispatchSetting(tx))) {
            throw new ForbiddenException('Chỉ người có quyền duyệt mới được sửa dòng đã gửi.');
          }
        } else {
          throw new ConflictException('Dòng đã được xử lý nên không thể chỉnh sửa.');
        }
        if (row.version !== body.version) throw new ConflictException('Dòng vừa thay đổi. Hãy tải lại bảng.');
        const departments = body.field === 'department' ? await tx.department.findMany({
          where: { isActive: true }, select: { id: true, name: true, code: true },
        }) : [];
        const changes = parseSheetCell(body.field, body.value, departments);
        if (changes.responsibleDepartmentId !== undefined) {
          const error = departmentChangeError(actor, row, changes.responsibleDepartmentId);
          if (error) throw new ForbiddenException(error);
        }
        if (document.verificationRequired) await ensureDraftOpen(tx, id, [changes.responsibleDepartmentId]);

        const next = { ...row, ...changes };
        const fields = Object.keys(changes) as Editable[];
        const unchanged = body.field === 'deadline'
          ? sameDate(row.deadline, next.deadline?.toISOString().slice(0, 10) ?? null)
          : fields.every(field => row[field] === next[field]) || (body.field === 'plan' && sameDisplayedPlan(row, next));
        if (unchanged) return { id: rowId, version: row.version, missing: missingApprovalFields(row) };

        const previous = Array.isArray(row.editedFields) ? row.editedFields as string[] : [];
        const editedFields = [...new Set([...previous, ...fields])];
        const changed = await tx.indicatorCandidate.updateMany({
          where: { id: rowId, documentId: id, version: body.version, status: row.status, verificationSheetId: null },
          data: {
            ...changes, humanEdited: true, editedFields, version: { increment: 1 },
            validationFlags: (revalidatedFlags(next, editedFields) as unknown as Prisma.InputJsonValue) ?? Prisma.DbNull,
          },
        });
        if (changed.count !== 1) throw new ConflictException('Dòng vừa thay đổi. Hãy tải lại bảng.');
        await audit(tx, actor, {
          action: 'AI_CANDIDATE_EDITED', entityType: 'IndicatorCandidate', entityId: rowId,
          departmentId: next.responsibleDepartmentId, metadata: { changedFields: editedFields, candidateName: next.name },
        });
        return { id: rowId, version: body.version + 1, missing: missingApprovalFields(next) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isConcurrencyError(error)) throw new ConflictException('Dòng vừa thay đổi. Hãy tải lại bảng.');
      throw error;
    }
  }

  /** Trình đúng phiên bản các dòng đã kiểm tra trên bảng, không tự duyệt theo thời hạn. */
  @Post('submit')
  @Roles(...WORKING_ROLES)
  async submit(@Req() req: any, @Param('id') id: string, @Body() body: SubmitSheetDto) {
    const actor = getActor(req);
    const versions = sheetVersions(body.rows);
    const confirmed = body.confirmed === true;
    try {
      return await this.prisma.$transaction(async tx => {
        const document = await this.loadDocument(id, actor, tx);
        if (document.verificationRequired) throw new ConflictException('Hồ sơ này cần trình bảng qua Văn phòng');
        const rows = await tx.indicatorCandidate.findMany({
          where: { AND: [this.scope(actor), { documentId: id, id: { in: [...versions.keys()] },
            status: CandidateStatus.PROPOSED, verificationSheetId: null, ...(confirmed ? {} : { humanEdited: true }) }] },
          select: { ...SHEET_SELECT, targetKind: true },
        });
        if (rows.length !== versions.size || rows.some(row => versions.get(row.id) !== row.version)) {
          throw new ConflictException('Bảng đã thay đổi hoặc có dòng chưa kiểm tra. Hãy tải lại bảng.');
        }
        const groups = new Map<string, typeof rows>();
        for (const row of rows) {
          if (!canReviewSheetRow(actor, row)) throw new ForbiddenException('Không có quyền trình dòng này');
          const missing = missingApprovalFields(row);
          if (missing.length) throw new BadRequestException(`“${row.name}” thiếu ${missing.join(', ')}. Chưa gửi bảng.`);
          const key = body.recipient === 'LEADER' ? 'LEADER' : row.responsibleDepartmentId!;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key)!.push(row);
        }
        const now = new Date();
        for (const [key, items] of groups) {
          const recipients = await tx.user.findMany({
            where: { isActive: true, role: body.recipient, id: { not: actor.id },
              ...(body.recipient === 'MANAGER' ? { departmentId: key, department: { isActive: true } } : {}) },
            select: { id: true },
          });
          const ids = recipients.map(user => user.id).filter(uid =>
            body.recipient === 'LEADER' || items.every(item => item.proposedById !== uid));
          if (!ids.length) throw new ConflictException(body.recipient === 'LEADER'
            ? 'Chưa có Lãnh đạo UBND khác đang hoạt động.'
            : `Không có Trưởng phòng đủ điều kiện nhận bảng của ${items[0].responsibleDepartment?.name ?? key}.`);
          for (const row of items) {
            const changed = await tx.indicatorCandidate.updateMany({
              where: { id: row.id, version: row.version, status: CandidateStatus.PROPOSED, verificationSheetId: null },
              data: { status: CandidateStatus.SUBMITTED, submittedById: actor.id, submittedAt: now,
                ...(confirmed ? { humanEdited: true } : {}), autoApproveAt: null, version: { increment: 1 } },
            });
            if (!changed.count) throw new ConflictException('Dữ liệu vừa thay đổi. Hãy tải lại bảng.');
            await recordWorkEvent(tx, { action: 'PROPOSAL_SUBMITTED', actor, candidateId: row.id,
              departmentId: row.responsibleDepartmentId, note: `Gửi phụ lục ${document.code} đến ${body.recipient === 'LEADER' ? 'Lãnh đạo UBND' : 'Trưởng phòng'} kiểm tra` });
          }
          await notifyUsers(tx, ids, {
            kind: 'PROPOSAL_SUBMITTED', title: `${items.length} chỉ tiêu cần kiểm tra · ${document.docNumber ?? document.code}`,
            body: `${actor.fullName} đã gửi bảng chỉ tiêu sau khi đối chiếu với văn bản gốc.`,
            link: `/admin/documents/${id}`, entityType: 'SourceDocument', entityId: id,
            dedupeKey: `sheet-review:${id}:${key}:${now.getTime()}`,
          }, actor.id);
        }
        await audit(tx, actor, {
          action: 'CANDIDATE_SHEET_SUBMITTED', entityType: 'SourceDocument', entityId: id,
          metadata: { documentCode: document.code, rowCount: rows.length },
        });
        return { submitted: rows.length };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60000 });
    } catch (error) {
      if (isConcurrencyError(error)) throw new ConflictException('Bảng vừa thay đổi. Hãy tải lại.');
      throw error;
    }
  }

  /** Kiểm tra cả bảng trước khi cấp mã. Mọi dòng và thông báo cùng một giao dịch. */
  @Post('approve')
  @Roles('ADMIN', 'LEADER', 'MANAGER')
  async approve(@Req() req: any, @Param('id') id: string, @Body() body: SheetRowsDto) {
    const actor = getActor(req);
    const versions = sheetVersions(body.rows);
    return approvalTransaction(this.prisma, async tx => {
      const document = await this.loadDocument(id, actor, tx);
      const rows = await tx.indicatorCandidate.findMany({
        where: { documentId: id, id: { in: [...versions.keys()] }, verificationSheetId: null, status: CandidateStatus.SUBMITTED },
        select: {
          id: true, version: true, name: true, unit: true, targetValue: true, targetYear: true, frequency: true, deadline: true,
          responsibleDepartmentId: true, proposedById: true, submittedById: true, targetKind: true, framework: { select: { kind: true } },
        },
        orderBy: { id: 'asc' },
      });
      if (rows.length !== versions.size || rows.some(row => versions.get(row.id) !== row.version)) {
        throw new ConflictException('Bảng đã thay đổi hoặc có dòng chưa trình. Hãy tải lại bảng.');
      }
      const setting = await dispatchSetting(tx);
      for (const row of rows) {
        if (!canDecideCandidate(actor, row, setting)) throw new ForbiddenException('Bạn không có quyền duyệt tất cả các dòng trong bảng.');
        const missing = missingApprovalFields(row.framework?.kind === FrameworkKind.TASK ? { ...row, targetKind: FrameworkKind.TASK } : row);
        if (missing.length) throw new BadRequestException(`“${row.name || row.id}” thiếu ${missing.join(', ')}. Chưa duyệt bảng.`);
      }
      for (const row of rows) {
        await approveCandidateInTransaction(tx, actor, row.id, { expectedVersion: row.version, notify: false, setting });
      }
      await notifySheetApproval(tx, actor, document, rows);
      return { approved: rows.length };
    }, 180_000);
  }

  /** Tải bảng chỉ tiêu (khuôn PL1) của các đề xuất chưa duyệt, theo nhóm và thứ tự văn bản. */
  @Get()
  @Roles(...WORKING_ROLES)
  async download(@Req() req: any, @Res() res: Response, @Param('id') id: string, @Query('status') status?: string) {
    const actor = getActor(req);
    const document = await this.loadDocument(id, actor);
    const submitted = status === CandidateStatus.SUBMITTED;
    if (submitted && (!actor.isActive || !['ADMIN', 'LEADER', 'MANAGER'].includes(actor.role))) {
      throw new ForbiddenException('Chỉ người có quyền duyệt mới được tải bảng đã gửi.');
    }
    const setting = submitted ? await dispatchSetting(this.prisma) : undefined;
    const scope = submitted && isDispatcher(actor, setting) ? {} : this.scope(actor);
    const [records, departments, locality] = await Promise.all([
      this.prisma.indicatorCandidate.findMany({
        where: { AND: [{ documentId: id, verificationSheetId: null, status: submitted ? CandidateStatus.SUBMITTED : CandidateStatus.PROPOSED }, scope] },
        select: { ...SHEET_SELECT, targetKind: true, coordinatingDepartments: true },
        orderBy: [{ documentOrder: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.department.findMany({ where: { isActive: true }, select: { name: true }, orderBy: { name: 'asc' } }),
      loadLocality(this.prisma),
    ]);
    const workbook = buildCandidateWorkbook({
      document,
      departments: departments.map(department => department.name),
      creator: brandName(locality),
      candidates: records.filter(row => submitted ? canDecideCandidate(actor, row, setting) : canReviewSheetRow(actor, row)).map(record => ({
        ...record,
        departmentName: record.responsibleDepartment?.name ?? null,
        flagged: Array.isArray(record.validationFlags) && record.validationFlags.length > 0,
      })),
    });
    return sendWorkbook(res, await workbook.xlsx.writeBuffer(), `Bang_chi_tieu_${filePart(document.docNumber ?? document.code)}.xlsx`);
  }

  /** Xem trước rồi xác nhận bảng. Gửi kiểm tra là thao tác riêng. */
  @Post()
  @Roles(...WORKING_ROLES)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_SIZE, files: 1 } }))
  async upload(
    @Req() req: any,
    @Param('id') id: string,
    @UploadedFile() file?: Express.Multer.File,
    @Query('apply') applyRaw?: string,
    @Query('submit') submitRaw?: string,
  ) {
    const actor = getActor(req);
    if (!file) throw new BadRequestException('Vui lòng chọn file Excel');
    if (!file.originalname.toLowerCase().endsWith('.xlsx') || file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
      throw new BadRequestException('Chỉ nhận file Excel .xlsx');
    }
    const document = await this.loadDocument(id, actor);
    if (submitRaw === '1' || submitRaw === 'true') throw new BadRequestException('Hãy cập nhật và xem lại bảng trước khi gửi kiểm tra.');
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(file.buffer as any);
    } catch {
      throw new BadRequestException('Không đọc được file .xlsx; file có thể bị hỏng');
    }
    const parsed = readCandidateWorkbook(workbook);
    if (parsed.documentId !== document.id) throw new BadRequestException('Bảng này được tải từ văn bản khác');
    const apply = applyRaw === '1' || applyRaw === 'true';


    const load = async (client: Prisma.TransactionClient | PrismaService) => {
      const [existing, departments] = await Promise.all([
        client.indicatorCandidate.findMany({ where: { AND: [{ documentId: id, verificationSheetId: null }, this.scope(actor)] }, select: SHEET_SELECT }),
        client.department.findMany({ where: { isActive: true }, select: { id: true, name: true, code: true } }),
      ]);
      return planSheet(parsed.rows, parsed.issues, existing.filter(row => canReviewSheetRow(actor, row)), departments, actor);
    };
    const summary = (plan: SheetPlan) => ({
      updates: plan.updates.filter(item => item.fields.length).map(item => ({ row: item.row, id: item.id, name: item.name, fields: item.fields })),
      creates: plan.creates.map(item => ({ row: item.rowNumber, name: item.name })),
      reordered: plan.updates.filter(item => !item.fields.length).length,
      drops: plan.drops.map(item => ({ row: item.row, id: item.id, name: item.name })),
      unchanged: plan.unchanged,
      notInFile: plan.notInFile,
      errors: plan.errors.sort((a, b) => a.row - b.row),
      warnings: plan.warnings,
      totalRows: parsed.rows.length,
    });
    if (!apply) return { applied: false, ...summary(await load(this.prisma)) };

    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await this.loadDocument(id, actor, tx);
        if (current.verificationRequired !== document.verificationRequired || current.year !== document.year) {
          throw new ConflictException('Thông tin văn bản đã thay đổi. Hãy tải lại phụ lục.');
        }
        const plan = await load(tx);
        if (plan.errors.length) {
          throw new BadRequestException(`Bảng còn ${plan.errors.length} lỗi; sửa rồi tải lên lại: ${plan.errors.slice(0, 3).map(error => `hàng ${error.row}: ${error.message}`).join('; ')}`);
        }
        if (document.verificationRequired) {
          await ensureDraftOpen(tx, id, [
            ...plan.creates.map(row => row.responsibleDepartmentId),
            ...plan.updates.map(row => row.data.responsibleDepartmentId as string | undefined),
          ]);
        }
        const changedIds = new Set(plan.updates.map(update => update.id));
        const confirmed = parsed.rows.filter(row => row.id && !row.drop && !changedIds.has(row.id));
        if (confirmed.length) {
          await tx.indicatorCandidate.updateMany({
            where: { documentId: id, status: 'PROPOSED', verificationSheetId: null, humanEdited: false,
              OR: confirmed.map(row => ({ id: row.id!, version: row.version! })) },
            data: { humanEdited: true, version: { increment: 1 } },
          });
        }
        for (const change of plan.updates) {
          const done = await tx.indicatorCandidate.updateMany({
            where: { id: change.id, version: change.version, verificationSheetId: null, status: CandidateStatus.PROPOSED },
            data: {
              ...(change.data as Prisma.IndicatorCandidateUpdateManyMutationInput),
              humanEdited: true,
              version: { increment: 1 },
            },
          });
          if (done.count !== 1) throw new ConflictException(`"${change.name}" vừa được người khác sửa; hãy tải bảng mới`);
          if (change.fields.length) {
            const edited = await tx.indicatorCandidate.findUniqueOrThrow({ where: { id: change.id }, select: { ...REVALIDATE_SELECT, editedFields: true } });
            const editedFields = [...new Set([...(Array.isArray(edited.editedFields) ? (edited.editedFields as string[]) : []), ...change.fields])];
            await tx.indicatorCandidate.update({
              where: { id: change.id },
              data: { editedFields, validationFlags: (revalidatedFlags(edited, editedFields) as unknown as Prisma.InputJsonValue) ?? Prisma.DbNull },
            });
          }
        }
        for (const row of plan.creates) {
          await tx.indicatorCandidate.create({
            data: {
              documentId: id,
              origin: CandidateOrigin.HUMAN,
              status: CandidateStatus.PROPOSED,
              extractionMethod: ExtractionMethod.RULE_BASED,
              name: row.name,
              ordinal: row.ordinal,
              parentName: row.parentName,
              description: row.description,
              category: row.category,
              groupName: row.groupName,
              documentOrder: row.order,
              unit: row.unit,
              targetValue: row.targetValue,
              targetText: row.targetText,
              targetYear: document.year,
              direction: row.direction ?? TargetDirection.HIGHER_IS_BETTER,
              frequency: row.frequency,
              deadline: row.deadline ? deadlineDate(row.deadline) : null,
              responsibleDepartmentId: row.responsibleDepartmentId ?? (isGlobalRole(actor.role) ? null : actor.departmentId ?? null),
              legalBasis: document.docNumber,
              targetKind: FrameworkKind.PLAN,
              sourceQuote: row.sourceQuote ?? '',
              pageNumber: row.pageNumber,
              confidence: 1,
              humanEdited: true,
              proposedById: actor.id,
            },
            select: { id: true },
          });
        }
        for (const drop of plan.drops) {
          const done = await tx.indicatorCandidate.updateMany({
            where: { id: drop.id, version: drop.version, verificationSheetId: null, status: CandidateStatus.PROPOSED },
            data: {
              status: CandidateStatus.REJECTED,
              reviewNote: 'Chuyên viên loại khi chuẩn hoá bảng chỉ tiêu',
              reviewedById: actor.id,
              reviewedAt: new Date(),
              autoApproveAt: null,
              version: { increment: 1 },
            },
          });
          if (done.count !== 1) throw new ConflictException(`"${drop.name}" vừa được người khác sửa; hãy tải bảng mới`);
        }

        await audit(tx, actor, {
          action: 'CANDIDATE_SHEET_IMPORTED',
          entityType: 'SourceDocument',
          entityId: id,
          metadata: {
            fileName: file.originalname.slice(0, 160),
            updated: plan.updates.length, created: plan.creates.length, dropped: plan.drops.length, confirmed: confirmed.length,
          },
        });
        return { applied: true, ...summary(plan) };
      }, { timeout: 60_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isConcurrencyError(error)) throw new ConflictException('Đề xuất vừa thay đổi. Vui lòng tải bảng mới.');
      throw error;
    }
  }
}
