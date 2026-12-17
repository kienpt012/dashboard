import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get,
  NotFoundException, Param, Post, Query, Req, Res, UseGuards,
} from '@nestjs/common';
import { Prisma, Role, VerificationStage } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString,
  MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { type Actor, audit, getActor } from './access';
import { JwtAuthGuard } from './common';
import { PrismaService } from './prisma.service';
import { approveCandidateInTransaction, CANDIDATE_SELECT, missingApprovalFields } from './candidates';
import { buildCandidateWorkbook, sendWorkbook } from './candidate-sheet';
import { isTargetCodeAllocationError } from './target-create';
import { departmentManagerIds, notifyUsers } from './work';
import { officeManager, visibleSheets } from './verification-access';

class RowVersion {
  @IsString() @MinLength(1) id!: string;
  @IsInt() @Min(1) version!: number;
}

class SubmitSheet {
  @IsString() @MinLength(1) departmentId!: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => RowVersion)
  rows!: RowVersion[];
}

class CheckRow {
  @IsString() id!: string;
  @IsBoolean() matches!: boolean;
  @IsOptional() @IsString() @MaxLength(1000) correction?: string;
}

const actions = ['dispatch', 'receive', 'assign', 'review', 'recheck', 'requestCorrection', 'return', 'finalize'] as const;
type Action = typeof actions[number];

class Decision {
  @IsInt() @Min(1) expectedVersion!: number;
  @IsIn(actions) action!: Action;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsString() assigneeId?: string;
  @IsOptional() @IsString() @MaxLength(300) scope?: string;
  @IsOptional() @IsDateString({ strict: true }) dueAt?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CheckRow)
  checks?: CheckRow[];
  @IsOptional() @IsBoolean() sourceChecked?: boolean;
  @IsOptional() @IsString() @MaxLength(4000) missing?: string;
}

type Tx = Prisma.TransactionClient;
const selectSheet = {
  id: true, stage: true, version: true, revision: true, documentId: true, departmentId: true,
  department: { select: { name: true, code: true, isActive: true } },
  document: { select: { title: true, code: true } },
  assigneeId: true, submittedById: true, scope: true, dueAt: true,
  history: true, review: true, rows: true, createdAt: true, updatedAt: true,
} satisfies Prisma.VerificationSheetSelect;
type Sheet = Prisma.VerificationSheetGetPayload<{ select: typeof selectSheet }>;

type Review = { checks: CheckRow[]; sourceChecked: boolean; missing: string };
const labels = {
  SUBMITTED: 'Chờ Lãnh đạo Văn phòng duyệt', DISPATCHED: 'Đã duyệt chuyển', RECEIVED: 'Đã tiếp nhận',
  CHECKING: 'Đang đối chiếu', REVIEWED: 'Đã gửi kết quả đối chiếu', CORRECTION: 'Kiến nghị sửa bảng',
  RETURNED: 'Đã trả Văn thư sửa', FINALIZED: 'Đã chốt',
} satisfies Record<VerificationStage, string>;

function canFinalize(sheet: Sheet) {
  const result = sheet.review as unknown as Review | null;
  return result?.sourceChecked && !result.missing && result.checks.every(row => row.matches);
}

function allowedActions(actor: Actor, sheet: Sheet): Action[] {
  if (officeManager(actor)) {
    if (sheet.stage === 'SUBMITTED') return ['dispatch', 'return'];
    if (sheet.stage === 'CORRECTION') return ['return'];
  }
  if (!actor.department?.isActive || actor.departmentId !== sheet.departmentId) return [];
  if (actor.role === Role.STAFF && sheet.assigneeId === actor.id && sheet.stage === 'CHECKING') return ['review'];
  if (actor.role !== Role.MANAGER) return [];
  switch (sheet.stage) {
    case 'DISPATCHED': return ['receive', 'requestCorrection'];
    case 'RECEIVED': return ['assign', 'requestCorrection'];
    case 'CHECKING': return ['assign', 'requestCorrection'];
    case 'REVIEWED': return canFinalize(sheet) ? ['finalize', 'recheck', 'requestCorrection'] : ['recheck', 'requestCorrection'];
    default: return [];
  }
}

async function officeIds(tx: Tx) {
  const staff = await tx.user.findMany({
    where: { role: Role.MANAGER, isActive: true, department: { kind: 'OFFICE', isActive: true } },
    select: { id: true },
  });
  if (!staff.length) throw new BadRequestException('Chưa có Lãnh đạo Văn phòng (Chánh hoặc Phó Chánh) đang hoạt động');
  return staff.map(user => user.id);
}

function event(actor: Actor, stage: VerificationStage, note?: string) {
  return { stage, name: actor.fullName, actorId: actor.id, at: new Date().toISOString(), note: note?.trim() || '' };
}

async function announce(tx: Tx, actor: Actor, sheet: Sheet, recipients: string[]) {
  await audit(tx, actor, {
    action: 'VERIFICATION_' + sheet.stage, entityType: 'VerificationSheet', entityId: sheet.id,
    departmentId: sheet.departmentId,
    metadata: { documentId: sheet.documentId, revision: sheet.revision, version: sheet.version },
  });
  await notifyUsers(tx, recipients, {
    kind: 'VERIFICATION_' + sheet.stage, entityType: 'VerificationSheet', entityId: sheet.id,
    title: sheet.document.code + ' · ' + labels[sheet.stage],
    body: sheet.department.name + ' · Bản ' + sheet.revision + ' · ' + actor.fullName,
    link: '/admin/documents/' + sheet.documentId + '?sheet=' + sheet.id,
    dedupeKey: 'verification:' + sheet.id + ':' + sheet.version,
  }, actor.id);
}

function checkedRows(sheet: Sheet, dto: Decision): Review {
  const expected = new Set((sheet.rows as unknown as RowVersion[]).map(row => row.id));
  const checks = (dto.checks ?? []).map(row => {
    if (!expected.delete(row.id)) throw new BadRequestException('Kết quả có dòng lặp hoặc khác bảng');
    const correction = row.matches ? '' : row.correction?.trim();
    if (!row.matches && !correction) throw new BadRequestException('Ghi rõ giá trị đúng và vị trí nguồn của dòng sai');
    return { id: row.id, matches: row.matches, correction };
  });
  if (expected.size || !dto.sourceChecked) throw new BadRequestException('Cần đối chiếu đủ từng dòng và xác nhận đã rà hết phần nguồn');
  return { checks, sourceChecked: true, missing: dto.missing?.trim() || '' };
}

async function requireStaff(tx: Tx, departmentId: string, id?: string | null) {
  const staff = id && await tx.user.findFirst({
    where: { id, departmentId, role: Role.STAFF, isActive: true }, select: { id: true, fullName: true },
  });
  if (!staff) throw new BadRequestException('Chọn chuyên viên đang hoạt động của đơn vị');
  return staff;
}

async function finalize(tx: Tx, actor: Actor, sheet: Sheet) {
  const staff = await requireStaff(tx, sheet.departmentId, sheet.assigneeId);
  const rows = sheet.rows as unknown as RowVersion[];
  for (const row of rows) {
    await approveCandidateInTransaction(tx, actor, row.id, {
      expectedVersion: row.version,
      sheet: { id: sheet.id, departmentId: sheet.departmentId, assigneeId: staff.id },
    });
  }
}

// Mỗi quyết định và toàn bộ các dòng chỉ tiêu cùng thành công hoặc cùng hoàn tác.
async function decide(tx: Tx, actor: Actor, sheet: Sheet, dto: Decision) {
  const managers = await departmentManagerIds(tx, sheet.departmentId);
  let recipients: string[] = [];
  let stage: VerificationStage;
  let note = dto.note?.trim();
  if (['return', 'requestCorrection', 'recheck'].includes(dto.action) && !note) {
    throw new BadRequestException('Cần ghi rõ lý do');
  }
  const patch: Prisma.VerificationSheetUncheckedUpdateInput = {};
  switch (dto.action) {
    case 'dispatch':
      if (!sheet.department.isActive || !managers.length) throw new BadRequestException('Đơn vị chưa có Thủ trưởng đang hoạt động');
      stage = 'DISPATCHED';
      recipients = managers;
      break;
    case 'receive':
      stage = 'RECEIVED';
      recipients = [sheet.submittedById];
      break;
    case 'assign': {
      const staff = await requireStaff(tx, sheet.departmentId, dto.assigneeId);
      if (!dto.scope?.trim() || !dto.dueAt) throw new BadRequestException('Nhập phạm vi kiểm tra và hạn đối chiếu');
      stage = 'CHECKING';
      patch.assigneeId = staff.id;
      patch.scope = dto.scope.trim();
      patch.dueAt = new Date(dto.dueAt);
      if (patch.dueAt.getTime() <= Date.now()) throw new BadRequestException('Hạn đối chiếu phải ở tương lai');
      note = staff.fullName + ' · ' + patch.scope + ' · ' + dto.dueAt.slice(0, 10);
      recipients = [staff.id];
      break;
    }
    case 'review':
      stage = 'REVIEWED';
      patch.review = checkedRows(sheet, dto) as unknown as Prisma.InputJsonValue;
      recipients = managers;
      break;
    case 'recheck':
      stage = 'CHECKING';
      patch.review = Prisma.DbNull;
      recipients = [sheet.assigneeId!];
      break;
    case 'requestCorrection':
      stage = 'CORRECTION';
      recipients = await officeIds(tx);
      break;
    case 'return': {
      stage = 'RETURNED';
      recipients = [sheet.submittedById];
      const unlocked = await tx.indicatorCandidate.updateMany({
        where: { verificationSheetId: sheet.id, status: 'PROPOSED' },
        data: { verificationSheetId: null, version: { increment: 1 } },
      });
      if (unlocked.count !== (sheet.rows as Prisma.JsonArray).length) throw new ConflictException('Dữ liệu bảng đã thay đổi');
      break;
    }
    case 'finalize':
      stage = 'FINALIZED';
      recipients = [sheet.submittedById, sheet.assigneeId!, ...await officeIds(tx)];
      break;
  }
  const history = [...(sheet.history as Prisma.JsonArray), {
    ...event(actor, stage, note),
    ...(dto.action === 'review' ? { result: patch.review } : {}),
  }];
  const claimed = await tx.verificationSheet.updateMany({
    where: { id: sheet.id, stage: sheet.stage, version: dto.expectedVersion },
    data: { ...patch, stage, version: { increment: 1 }, history: history as Prisma.InputJsonValue },
  });
  if (!claimed.count) throw new ConflictException('Bảng đã thay đổi, vui lòng tải lại');
  if (stage === 'FINALIZED') await finalize(tx, actor, sheet);
  const updated = await tx.verificationSheet.findUniqueOrThrow({ where: { id: sheet.id }, select: selectSheet });
  await announce(tx, actor, updated, recipients);
  return { id: updated.id, stage, version: updated.version };
}

@Controller('verification')
@UseGuards(JwtAuthGuard)
export class VerificationController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Req() req: any, @Query('documentId') documentId?: string) {
    const actor = getActor(req);
    const scope = visibleSheets(actor);
    if (!documentId) {
      return this.prisma.verificationSheet.findMany({
        where: { AND: [scope, { stage: { notIn: ['RETURNED', 'FINALIZED'] } }] },
        select: { id: true, department: selectSheet.department, document: selectSheet.document,
          documentId: true, stage: true, revision: true, dueAt: true },
        orderBy: { updatedAt: 'desc' },
      });
    }
    const sheets = await this.prisma.verificationSheet.findMany({
      where: { ...scope, documentId },
      select: { ...selectSheet, candidates: { select: { id: true, createdTargetId: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const staff = actor.role === Role.MANAGER && actor.departmentId ? await this.prisma.user.findMany({
      where: { departmentId: actor.departmentId, isActive: true, role: Role.STAFF },
      select: { id: true, fullName: true }, orderBy: { fullName: 'asc' },
    }) : [];
    return { staff, sheets: sheets.map(sheet => ({ ...sheet, actions: allowedActions(actor, sheet) })) };
  }

  @Get(':id/excel')
  async download(@Req() req: any, @Param('id') id: string, @Res() res: Response) {
    const actor = getActor(req);
    const sheet = await this.prisma.verificationSheet.findFirst({
      where: { AND: [{ id }, visibleSheets(actor)] },
      select: { workbook: true, revision: true, document: { select: { code: true } }, department: { select: { code: true } } },
    });
    if (!sheet) throw new NotFoundException('Không tìm thấy bảng trong phạm vi của bạn');
    const file = (sheet.document.code + '_' + sheet.department.code).replace(/[^a-zA-Z0-9_-]/g, '_');
    return sendWorkbook(res, new Uint8Array(sheet.workbook).buffer, file + '_v' + sheet.revision + '.xlsx');
  }

  @Post(':documentId/submit')
  async submit(@Req() req: any, @Param('documentId') documentId: string, @Body() dto: SubmitSheet) {
    const actor = getActor(req);
    if (actor.role !== Role.CLERK) throw new ForbiddenException('Chỉ Văn thư được trình bảng');
    try {
      return await this.prisma.$transaction(async tx => {
        const recipients = await officeIds(tx);
        const document = await tx.sourceDocument.findUnique({
          where: { id: documentId },
          select: { id: true, code: true, year: true, docNumber: true, title: true, verificationRequired: true, status: true,
            jobs: { where: { status: { in: ['PENDING', 'PROCESSING'] } }, select: { id: true } } },
        });
        if (!document?.verificationRequired) throw new BadRequestException('Văn bản chưa bật đối chiếu theo đơn vị');
        if (document.status !== 'PROCESSED' || document.jobs.length) throw new ConflictException('Chờ xử lý văn bản xong trước khi trình');
        const departmentId = dto.departmentId;
        const last = await tx.verificationSheet.findFirst({
          where: { documentId, departmentId }, orderBy: { revision: 'desc' }, select: { stage: true, revision: true },
        });
        if (last && last.stage !== 'RETURNED') throw new ConflictException('Đơn vị này đã có bảng đang xử lý hoặc đã chốt');
        const records = await tx.indicatorCandidate.findMany({
          where: { documentId, responsibleDepartmentId: departmentId, status: 'PROPOSED', verificationSheetId: null },
          select: CANDIDATE_SELECT,
          orderBy: [{ documentOrder: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
        });
        const versions = new Map(dto.rows.map(item => [item.id, item.version]));
        if (!records.length || records.length !== dto.rows.length || records.some(row => versions.get(row.id) !== row.version)) {
          throw new ConflictException('Danh sách đã thay đổi hoặc có dòng khác đơn vị, hãy tải lại');
        }
        const department = await tx.department.findFirst({ where: { id: departmentId, isActive: true }, select: { name: true } });
        if (!department) throw new BadRequestException('Đơn vị nhận không còn hoạt động');
        const rows = records.map(row => {
          const missing = missingApprovalFields(row);
          if (!row.sourceQuote.trim()) missing.push('trích dẫn nguồn');
          if (!row.direction) missing.push('chiều đánh giá');
          if (missing.length) throw new BadRequestException(row.name + ' cần bổ sung ' + missing.join(', '));
          return {
            id: row.id, version: row.version + 1, ordinal: row.ordinal, name: row.name,
            targetYear: row.targetYear, unit: row.unit, targetValue: row.targetValue, targetText: row.targetText,
            frequency: row.frequency, direction: row.direction, deadline: row.deadline?.toISOString(),
            pageNumber: row.pageNumber, sourceQuote: row.sourceQuote, departmentName: department.name,
            matchClass: row.matchClass, sourceElementIds: row.sourceElementIds,
          };
        });
        const workbook = buildCandidateWorkbook({
          document, creator: actor.fullName, departments: [department.name],
          candidates: records.map(record => ({
            ...record, departmentName: department.name,
            flagged: Array.isArray(record.validationFlags) && record.validationFlags.length > 0,
          })),
        });
        const sheet = await tx.verificationSheet.create({
          data: {
            documentId, departmentId, revision: (last?.revision ?? 0) + 1, submittedById: actor.id,
            history: [event(actor, 'SUBMITTED')], rows: rows as Prisma.InputJsonValue,
            workbook: new Uint8Array(await workbook.xlsx.writeBuffer()),
          },
          select: selectSheet,
        });
        const locked = await tx.indicatorCandidate.updateMany({
          where: { id: { in: [...versions.keys()] }, verificationSheetId: null, status: 'PROPOSED' },
          data: { verificationSheetId: sheet.id, version: { increment: 1 }, autoApproveAt: null },
        });
        if (locked.count !== rows.length) throw new ConflictException('Bảng vừa thay đổi, vui lòng tải lại');
        await announce(tx, actor, sheet, recipients);
        return { id: sheet.id, revision: sheet.revision };
      }, { isolationLevel: 'Serializable', timeout: 30000 });
    } catch (error) {
      if (isTargetCodeAllocationError(error)) throw new ConflictException('Bảng vừa thay đổi, vui lòng tải lại');
      throw error;
    }
  }

  @Post(':id/decision')
  async decision(@Req() req: any, @Param('id') id: string, @Body() dto: Decision) {
    const actor = getActor(req);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
          const sheet = await tx.verificationSheet.findUnique({ where: { id }, select: selectSheet });
          if (!sheet) throw new NotFoundException('Không tìm thấy bảng');
          if (sheet.stage === 'FINALIZED' && dto.action === 'finalize' && actor.role === Role.MANAGER && actor.departmentId === sheet.departmentId) {
            return { id, stage: sheet.stage, version: sheet.version };
          }
          if (sheet.version !== dto.expectedVersion) throw new ConflictException('Phiên bản cũ, hãy tải lại bảng');
          if (!allowedActions(actor, sheet).includes(dto.action)) {
            throw new ForbiddenException('Không đủ quyền hoặc bảng chưa đủ điều kiện cho thao tác này');
          }
          return decide(tx, actor, sheet, dto);
        }, { isolationLevel: 'Serializable', timeout: 60000 });
      } catch (error) {
        if (!isTargetCodeAllocationError(error)) throw error;
        if (attempt >= 2) throw new ConflictException('Bảng đang được xử lý đồng thời. Hãy tải lại.');
      }
    }
  }
}
