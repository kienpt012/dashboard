import { visibleDocuments } from './verification-access';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  DocumentStatus,
  DocumentType,
  ExtractionJobKind,
  ExtractionJobStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { audit, getActor, isGlobalRole, resolveDepartmentScope, WORKING_ROLES } from './access';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import { correctionRates } from './correction-rate';
import { CONVERTED_KINDS, detectDocumentKind } from './document-processing';
import { VALIDATION_RULE_LABELS, type ValidationFlag } from './extraction-validation';
import { resolveOcrServiceConfig } from './ocr-service';
import { ExtractionWorker } from './extraction-worker';
import { PrismaService } from './prisma.service';
import { uploadFileName } from './upload-name';

const Trim = () => Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const ValidateIfDefined = () => ValidateIf((_object, value) => value !== undefined);

export const DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
const DOCUMENT_CODE_PREFIX = 'VB';

export function nextDocumentCode(year: number, existingCodes: string[]): string {
  const prefix = `${DOCUMENT_CODE_PREFIX}-${year}-`;
  const highest = existingCodes.reduce((max, code) => {
    if (!code.startsWith(prefix)) return max;
    const sequence = Number(code.slice(prefix.length));
    return Number.isSafeInteger(sequence) && sequence > max ? sequence : max;
  }, 0);
  return `${prefix}${String(highest + 1).padStart(4, '0')}`;
}

class UploadDocumentDto {
  @ValidateIfDefined() @Trim() @IsString() @MinLength(3, { message: 'Tiêu đề tài liệu phải có ít nhất 3 ký tự' })
  @MaxLength(300, { message: 'Tiêu đề tài liệu không được vượt quá 300 ký tự' })
  title?: string;

  @ValidateIfDefined() @IsEnum(DocumentType, { message: 'Loại văn bản không hợp lệ' })
  docType?: DocumentType;

  @ValidateIfDefined() @Trim() @IsString() @MaxLength(100, { message: 'Số văn bản không được vượt quá 100 ký tự' })
  docNumber?: string;

  @ValidateIfDefined() @Trim() @IsString() @MaxLength(200, { message: 'Cơ quan ban hành không được vượt quá 200 ký tự' })
  issuedBy?: string;

  @ValidateIfDefined()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày ban hành phải có định dạng YYYY-MM-DD' })
  @IsDateString({ strict: true }, { message: 'Ngày ban hành không hợp lệ' })
  issuedDate?: string;

  @ValidateIfDefined() @Type(() => Number) @IsInt({ message: 'Năm kế hoạch không hợp lệ' })
  @Min(2000, { message: 'Năm kế hoạch không hợp lệ' }) @Max(2100, { message: 'Năm kế hoạch không hợp lệ' })
  year?: number;

  @ValidateIfDefined() @Trim() @IsString()
  departmentId?: string;

  @ValidateIfDefined() @Trim() @IsString() @MaxLength(1000, { message: 'Mô tả không được vượt quá 1000 ký tự' })
  description?: string;

  // false: chỉ lưu và đọc văn bản để tra cứu, định vị nguồn — không tự chạy AI trích xuất chỉ tiêu (gửi qua form: "false").
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean({ message: 'Lựa chọn trích xuất không hợp lệ' })
  autoExtract?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean()
  verificationRequired?: boolean;
}

// Sửa thông tin văn bản (không đổi tệp): tiêu đề, số hiệu, cơ quan, ngày ban hành… Gửi chuỗi rỗng để xoá trường.
class UpdateDocumentDto {
  @IsInt({ message: 'Thiếu phiên bản văn bản' }) @Min(1) expectedVersion!: number;

  @ValidateIfDefined() @Trim() @IsString() @MinLength(3, { message: 'Tiêu đề tài liệu phải có ít nhất 3 ký tự' })
  @MaxLength(300, { message: 'Tiêu đề tài liệu không được vượt quá 300 ký tự' })
  title?: string;

  @ValidateIfDefined() @IsEnum(DocumentType, { message: 'Loại văn bản không hợp lệ' })
  docType?: DocumentType;

  @ValidateIfDefined() @Trim() @IsString() @MaxLength(100, { message: 'Số văn bản không được vượt quá 100 ký tự' })
  docNumber?: string;

  @ValidateIfDefined() @Trim() @IsString() @MaxLength(200, { message: 'Cơ quan ban hành không được vượt quá 200 ký tự' })
  issuedBy?: string;

  @ValidateIf((_object, value) => value !== undefined && value !== '')
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày ban hành phải có định dạng YYYY-MM-DD' })
  @IsDateString({ strict: true }, { message: 'Ngày ban hành không hợp lệ' })
  issuedDate?: string;

  // null: bỏ năm áp dụng.
  @ValidateIf((_object, value) => value !== undefined && value !== null) @IsInt({ message: 'Năm kế hoạch không hợp lệ' })
  @Min(2000, { message: 'Năm kế hoạch không hợp lệ' }) @Max(2100, { message: 'Năm kế hoạch không hợp lệ' })
  year?: number | null;

  @ValidateIfDefined() @Trim() @IsString()
  departmentId?: string;

  @ValidateIfDefined() @Trim() @IsString() @MaxLength(1000, { message: 'Mô tả không được vượt quá 1000 ký tự' })
  description?: string;

  @ValidateIfDefined() @IsBoolean({ message: 'Lựa chọn trích xuất không hợp lệ' })
  autoExtract?: boolean;
}

const DOCUMENT_LIST_SELECT = {
  id: true,
  code: true,
  title: true,
  originalName: true,
  mimeType: true,
  size: true,
  docType: true,
  docNumber: true,
  issuedBy: true,
  issuedDate: true,
  description: true,
  status: true,
  processingError: true,
  pageCount: true,
  hasTextLayer: true,
  ocrUsed: true,
  parserVersion: true,
  autoExtract: true,
  verificationRequired: true,
  year: true,
  departmentId: true,
  department: { select: { id: true, code: true, name: true, color: true } },
  uploadedBy: { select: { id: true, username: true, fullName: true } },
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SourceDocumentSelect;

@Controller('documents')
@UseGuards(JwtAuthGuard)
export class DocumentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly extractionWorker: ExtractionWorker,
  ) {}

  private async checkSource(tx: Prisma.TransactionClient, id: string, role: Role) {
    const source = await tx.sourceDocument.findUnique({
      where: { id }, select: { verificationRequired: true, _count: { select: { verificationSheets: true } } },
    });
    if (!source?.verificationRequired) return;
    if (source._count.verificationSheets) throw new ConflictException('Văn bản đã lập bảng đối chiếu, cần giữ nguyên hồ sơ nguồn');
    if (role !== Role.CLERK && role !== Role.ADMIN) throw new ForbiddenException('Chỉ Văn thư hoặc quản trị được xử lý lại hồ sơ nguồn');
  }

  @Get()
  async list(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('departmentId') departmentId?: string,
    @Query('search') search?: string,
  ) {
    const actor = getActor(req);
    // Văn bản điều hành dùng chung trong phường: mọi vai trò đăng nhập đều xem được
    // danh mục; bộ lọc phòng ban là tùy chọn, không phải rào chắn phạm vi.
    const where: Prisma.SourceDocumentWhereInput = visibleDocuments(actor);
    if (status && status in DocumentStatus) {
      where.status = status as DocumentStatus;
    }
    if (departmentId?.trim()) where.departmentId = departmentId.trim();
    const trimmedSearch = search?.trim();
    if (trimmedSearch) {
      where.OR = [
        { title: { contains: trimmedSearch, mode: 'insensitive' } },
        { code: { contains: trimmedSearch, mode: 'insensitive' } },
        { docNumber: { contains: trimmedSearch, mode: 'insensitive' } },
        { originalName: { contains: trimmedSearch, mode: 'insensitive' } },
      ];
    }
    const documents = await this.prisma.sourceDocument.findMany({
      where,
      select: {
        ...DOCUMENT_LIST_SELECT,
        _count: { select: { candidates: true, pages: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return documents.map(document => ({
      ...document,
      candidateCount: document._count.candidates,
      _count: undefined,
    }));
  }

  /**
   * B17. Theo dõi chất lượng quy trình xử lý văn bản: tỷ lệ dòng OCR phải rà soát, tỷ lệ bản ghi trượt từng luật B10,
   * tỷ lệ bản ghi do luật dự phòng thay vì Qwen, số chỉ tiêu gần trùng, thời gian xử lý mỗi trang, tỷ lệ người duyệt phải
   * sửa từng trường và tỷ lệ đề xuất bị loại theo nguồn (Qwen, đọc bảng, luật).
   */
  @Get('quality')
  async quality(@Req() req: any, @Query('days') daysRaw?: string) {
    const scope = visibleDocuments(getActor(req));
    const days = Math.min(365, Math.max(1, Number.parseInt(daysRaw ?? '', 10) || 90));
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1_000);
    const jobs = await this.prisma.extractionJob.findMany({
      where: { document: scope, status: ExtractionJobStatus.COMPLETED, finishedAt: { gte: since } },
      select: {
        id: true, kind: true, stats: true, documentId: true, finishedAt: true, model: true,
        document: { select: { code: true, title: true, parserVersion: true, pageCount: true } },
      },
      orderBy: { finishedAt: 'desc' },
      take: 1000,
    });
    const candidates = await this.prisma.indicatorCandidate.findMany({
      where: { document: scope, createdAt: { gte: since }, origin: 'AI' },
      select: { documentId: true, extractionMethod: true, promptVersion: true, validationFlags: true, matchClass: true, status: true, humanEdited: true, editedFields: true, warnings: true },
      take: 20_000,
    });
    const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    const statsOf = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
    const parseJobs = jobs.filter(job => job.kind === ExtractionJobKind.DOCUMENT_PARSE);
    const extractJobs = jobs.filter(job => job.kind === ExtractionJobKind.INDICATOR_EXTRACT);
    const ocrElements = parseJobs.reduce((sum, job) => sum + num(statsOf(job.stats).ocrElements), 0);
    const ocrFlagged = parseJobs.reduce((sum, job) => sum + num(statsOf(job.stats).ocrFlaggedElements), 0);
    const pages = parseJobs.reduce((sum, job) => sum + num(statsOf(job.stats).pages), 0);
    const parseMs = parseJobs.reduce((sum, job) => sum + num(statsOf(job.stats).elapsedMs), 0);
    const llmChunks = extractJobs.reduce((sum, job) => sum + num(statsOf(job.stats).llmChunks), 0);
    const llmBroken = extractJobs.reduce((sum, job) => sum + num(statsOf(job.stats).llmFailed) + num(statsOf(job.stats).llmParseErrors), 0);
    const extractMs = extractJobs.reduce((sum, job) => sum + num(statsOf(job.stats).elapsedMs), 0);
    const ruleCounts: Record<string, number> = Object.fromEntries(Object.keys(VALIDATION_RULE_LABELS).map(rule => [rule, 0]));
    let flagged = 0;
    for (const candidate of candidates) {
      const flags = Array.isArray(candidate.validationFlags) ? (candidate.validationFlags as unknown as ValidationFlag[]) : [];
      if (flags.length) flagged += 1;
      for (const rule of new Set(flags.map(flag => flag.rule))) ruleCounts[rule] = (ruleCounts[rule] ?? 0) + 1;
    }
    const total = candidates.length;
    const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : null);
    // Nhiệm vụ bóc từ câu giao việc cũng do luật tạo nhưng không phải "luật thay Qwen": đếm riêng.
    const isProseTask = (candidate: { promptVersion: string | null }) => candidate.promptVersion === 'task-v1';
    const byMethod = (method: string) => candidates.filter(candidate => candidate.extractionMethod === method && !isProseTask(candidate)).length;
    const perDocument = new Map<string, { candidates: number; flagged: number; rule: number; near: number }>();
    for (const candidate of candidates) {
      if (!candidate.documentId) continue;
      const entry = perDocument.get(candidate.documentId) ?? { candidates: 0, flagged: 0, rule: 0, near: 0 };
      entry.candidates += 1;
      if (Array.isArray(candidate.validationFlags) && candidate.validationFlags.length) entry.flagged += 1;
      if (candidate.extractionMethod === 'RULE_BASED' && !isProseTask(candidate)) entry.rule += 1;
      if (candidate.matchClass === 'GAN_TRUNG') entry.near += 1;
      perDocument.set(candidate.documentId, entry);
    }
    const seen = new Set<string>();
    const documents = [];
    for (const job of parseJobs) {
      if (seen.has(job.documentId) || documents.length >= 30) continue;
      seen.add(job.documentId);
      const stats = statsOf(job.stats);
      const extract = extractJobs.find(item => item.documentId === job.documentId);
      const extractStats = statsOf(extract?.stats);
      documents.push({
        documentId: job.documentId,
        code: job.document.code,
        title: job.document.title,
        parser: job.document.parserVersion,
        pages: num(stats.pages) || job.document.pageCount || 0,
        ocrPages: num(stats.ocrPages),
        ocrReviewRate: ratio(num(stats.ocrFlaggedElements), num(stats.ocrElements)),
        msPerPage: num(stats.msPerPage) || null,
        llmChunks: num(extractStats.llmChunks),
        llmBroken: num(extractStats.llmFailed) + num(extractStats.llmParseErrors),
        model: extract?.model ?? null,
        ...(perDocument.get(job.documentId) ?? { candidates: 0, flagged: 0, rule: 0, near: 0 }),
        finishedAt: job.finishedAt,
      });
    }
    return {
      days,
      documents: parseJobs.length,
      pages,
      ocr: { elements: ocrElements, flagged: ocrFlagged, reviewRate: ratio(ocrFlagged, ocrElements) },
      candidates: {
        total,
        flagged,
        flaggedRate: ratio(flagged, total),
        byRule: Object.entries(ruleCounts).map(([rule, count]) => ({
          rule, label: VALIDATION_RULE_LABELS[rule as keyof typeof VALIDATION_RULE_LABELS] ?? rule, count, rate: ratio(count, total),
        })),
        llm: byMethod('LLM'),
        rule: byMethod('RULE_BASED'),
        form: byMethod('FORM_TEMPLATE'),
        table: byMethod('TABLE'),
        task: candidates.filter(isProseTask).length,
        ruleRate: ratio(byMethod('RULE_BASED'), total),
        nearDuplicates: candidates.filter(candidate => candidate.matchClass === 'GAN_TRUNG').length,
        duplicates: candidates.filter(candidate => candidate.matchClass === 'TRUNG').length,
        humanEdited: candidates.filter(candidate => candidate.humanEdited).length,
      },
      llm: { chunks: llmChunks, broken: llmBroken, brokenRate: ratio(llmBroken, llmChunks) },
      // Người duyệt phải sửa trường nào, theo nguồn đề xuất: độ chính xác đo trên văn bản thật.
      corrections: correctionRates(candidates.filter(candidate => !isProseTask(candidate))),
      timing: {
        parseMsPerPage: pages ? Math.round(parseMs / pages) : null,
        extractMsPerPage: pages ? Math.round(extractMs / pages) : null,
      },
      recent: documents,
    };
  }

  @Get(':id')
  async detail(@Req() req: any, @Param('id') id: string) {
    const actor = getActor(req);
    const document = await this.prisma.sourceDocument.findUnique({
      where: { id, AND: visibleDocuments(actor) },
      select: {
        ...DOCUMENT_LIST_SELECT,
        description: true,
        sha256: true,
        jobs: {
          select: {
            id: true,
            kind: true,
            status: true,
            attempts: true,
            lastError: true,
            model: true,
            promptVersion: true,
            note: true,
            chunksTotal: true,
            chunksDone: true,
            pagesTotal: true,
            pagesDone: true,
            stats: true,
            startedAt: true,
            finishedAt: true,
            cancelRequestedAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
        _count: { select: { candidates: true, pages: true, chunks: true, verificationSheets: true } },
      },
    });
    if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
    const candidateStats = await this.prisma.indicatorCandidate.groupBy({
      by: ['status'],
      where: { documentId: id },
      _count: { _all: true },
    });
    return {
      ...document,
      hasVerificationSheets: document._count.verificationSheets > 0,
      counts: {
        candidates: document._count.candidates,
        pages: document._count.pages,
        chunks: document._count.chunks,
        candidatesByStatus: Object.fromEntries(
          candidateStats.map(row => [row.status, row._count._all]),
        ),
      },
      _count: undefined,
    };
  }

  @Get(':id/text')
  async text(@Req() req: any, @Param('id') id: string) {
    const actor = getActor(req);
    const document = await this.prisma.sourceDocument.findUnique({
      where: { id, AND: visibleDocuments(actor) },
      select: { id: true, code: true, title: true, status: true, pageCount: true },
    });
    if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
    const pages = await this.prisma.documentPage.findMany({
      where: { documentId: id },
      select: { pageNumber: true, text: true, ocrUsed: true, ocrConfidence: true },
      orderBy: { pageNumber: 'asc' },
    });
    return { ...document, pages };
  }

  @Get(':id/download')
  async download(
    @Req() req: any,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const actor = getActor(req);
    const document = await this.prisma.sourceDocument.findUnique({
      where: { id, AND: visibleDocuments(actor) },
      select: { originalName: true, mimeType: true, size: true, data: true },
    });
    if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
    const safeName = document.originalName.replace(/[^\x20-\x7e]/g, '_');
    response.setHeader('Content-Type', document.mimeType);
    response.setHeader('Content-Length', String(document.size));
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(document.originalName)}`,
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(document.data));
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES)
  @UseInterceptors(FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { files: 1, fileSize: DOCUMENT_MAX_BYTES },
  }))
  async upload(
    @Req() req: any,
    @Body() dto: UploadDocumentDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const actor = getActor(req);
    if (dto.verificationRequired && actor.role !== Role.CLERK) {
      throw new ForbiddenException('Văn thư tiếp nhận hồ sơ cần đối chiếu theo đơn vị');
    }
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Vui lòng chọn tệp tài liệu để tải lên');
    }
    if (file.size > DOCUMENT_MAX_BYTES) {
      throw new BadRequestException('Tệp vượt quá dung lượng tối đa 25MB');
    }
    const detected = detectDocumentKind(file.buffer);
    if (!detected) {
      throw new BadRequestException('Chỉ chấp nhận tệp PDF, Word (DOCX, DOC, ODT, RTF), Excel (XLSX, XLS, ODS) hoặc ảnh JPEG, PNG, WEBP, TIFF hợp lệ');
    }
    if (CONVERTED_KINDS.includes(detected.kind) && !resolveOcrServiceConfig().baseUrl) {
      throw new BadRequestException('Tệp .doc, .xls, .odt, .ods, .rtf cần bật ocr-service để chuyển đổi. Hãy lưu lại thành .docx/.xlsx rồi tải lên.');
    }
    const departmentId = dto.departmentId?.trim() || undefined;
    if (departmentId) {
      // Không dùng resolveDepartmentScope vì tài liệu có thể gắn phòng ban khác khi
      // văn thư tải hộ; chỉ cần phòng ban tồn tại và đang hoạt động.
      const department = await this.prisma.department.findUnique({ where: { id: departmentId } });
      if (!department || !department.isActive) {
        throw new BadRequestException('Phòng ban được gắn không tồn tại hoặc đã ngừng hoạt động');
      }
    }
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const duplicate = await this.prisma.sourceDocument.findUnique({
      where: { sha256 },
      select: { id: true, code: true, title: true },
    });
    if (duplicate) {
      throw new ConflictException(
        `Tài liệu này đã được tải lên trước đó với mã ${duplicate.code} (${duplicate.title})`,
      );
    }
    const originalName = sanitizeDocumentFileName(uploadFileName(file.originalname));
    const title = dto.title?.trim() || originalName.replace(/\.[a-z0-9]+$/i, '');
    const issuedDate = dto.issuedDate ? new Date(`${dto.issuedDate}T00:00:00.000+07:00`) : undefined;
    const year = dto.year ?? (issuedDate ? issuedDate.getUTCFullYear() : new Date().getUTCFullYear());

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const existingCodes = await tx.sourceDocument.findMany({
            where: { code: { startsWith: `${DOCUMENT_CODE_PREFIX}-${year}-` } },
            select: { code: true },
          });
          const code = nextDocumentCode(year, existingCodes.map(document => document.code));
          const created = await tx.sourceDocument.create({
            data: {
              code,
              title,
              originalName,
              mimeType: detected.mimeType,
              size: file.size,
              sha256,
              data: Uint8Array.from(file.buffer),
              autoExtract: dto.autoExtract ?? true,
              verificationRequired: dto.verificationRequired ?? false,
              docType: dto.docType ?? DocumentType.KHAC,
              docNumber: dto.docNumber?.trim() || undefined,
              issuedBy: dto.issuedBy?.trim() || undefined,
              issuedDate,
              description: dto.description?.trim() || undefined,
              status: DocumentStatus.UPLOADED,
              year,
              departmentId,
              uploadedById: actor.id,
            },
            select: DOCUMENT_LIST_SELECT,
          });
          await tx.extractionJob.create({
            data: {
              documentId: created.id,
              kind: ExtractionJobKind.DOCUMENT_PARSE,
              createdById: actor.id,
            },
          });
          await audit(tx, actor, {
            action: 'DOCUMENT_UPLOADED',
            entityType: 'SourceDocument',
            entityId: created.id,
            departmentId: departmentId ?? null,
            metadata: { code: created.code, mimeType: detected.mimeType, size: file.size },
          });
          return created;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (isCodeAllocationError(error) && attempt < 3) continue;
        if (isCodeAllocationError(error)) {
          throw new ConflictException('Hệ thống chưa thể cấp mã tài liệu do có thao tác đồng thời. Vui lòng thử lại.');
        }
        throw error;
      }
    }
    throw new ConflictException('Hệ thống chưa thể cấp mã tài liệu. Vui lòng thử lại.');
  }

  @Post(':id/extract')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES)
  async reExtract(@Req() req: any, @Param('id') id: string) {
    const actor = getActor(req);
    return this.prisma.$transaction(async (tx) => {
      await this.checkSource(tx, id, actor.role);
      const document = await tx.sourceDocument.findUnique({
        where: { id },
        select: { id: true, code: true, status: true, departmentId: true },
      });
      if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
      if (document.status !== DocumentStatus.PROCESSED) {
        throw new ConflictException('Tài liệu chưa được xử lý xong nên chưa thể trích xuất lại');
      }
      const activeJob = await tx.extractionJob.findFirst({
        where: {
          documentId: id,
          status: { in: [ExtractionJobStatus.PENDING, ExtractionJobStatus.PROCESSING] },
        },
        select: { id: true },
      });
      if (activeJob) {
        throw new ConflictException('Tài liệu đang có tiến trình xử lý, vui lòng chờ hoàn tất');
      }
      const job = await tx.extractionJob.create({
        data: {
          documentId: id,
          kind: ExtractionJobKind.INDICATOR_EXTRACT,
          createdById: actor.id,
        },
        select: { id: true, kind: true, status: true, createdAt: true },
      });
      await audit(tx, actor, {
        action: 'DOCUMENT_EXTRACTION_REQUESTED',
        entityType: 'SourceDocument',
        entityId: id,
        departmentId: document.departmentId,
        metadata: { code: document.code },
      });
      return job;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  /**
   * Đọc lại văn bản (B2–B7) bằng bộ đọc hiện tại, vd sau khi bật ocr-service cho văn bản đã đọc bằng bộ dự phòng.
   * Đề xuất đã duyệt/sửa giữ nguyên; job trích xuất tự chạy lại sau khi đọc xong (nếu văn bản bật tự trích xuất).
   */
  @Post(':id/reparse')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES)
  async reParse(@Req() req: any, @Param('id') id: string) {
    const actor = getActor(req);
    return this.prisma.$transaction(async (tx) => {
      await this.checkSource(tx, id, actor.role);
      const document = await tx.sourceDocument.findUnique({
        where: { id },
        select: { id: true, code: true, status: true, departmentId: true },
      });
      if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
      if (document.status !== DocumentStatus.PROCESSED && document.status !== DocumentStatus.FAILED) {
        throw new ConflictException('Tài liệu đang được xử lý, vui lòng chờ hoàn tất');
      }
      const activeJob = await tx.extractionJob.findFirst({
        where: { documentId: id, status: { in: [ExtractionJobStatus.PENDING, ExtractionJobStatus.PROCESSING] } },
        select: { id: true },
      });
      if (activeJob) throw new ConflictException('Tài liệu đang có tiến trình xử lý, vui lòng chờ hoàn tất');
      await tx.sourceDocument.update({ where: { id }, data: { status: DocumentStatus.PROCESSING, processingError: null } });
      const job = await tx.extractionJob.create({
        data: { documentId: id, kind: ExtractionJobKind.DOCUMENT_PARSE, createdById: actor.id },
        select: { id: true, kind: true, status: true, createdAt: true },
      });
      await audit(tx, actor, {
        action: 'DOCUMENT_REPARSE_REQUESTED',
        entityType: 'SourceDocument',
        entityId: id,
        departmentId: document.departmentId,
        metadata: { code: document.code },
      });
      return job;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  @Post(':id/extraction-jobs/:jobId/cancel')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES)
  async cancelExtractionJob(
    @Req() req: any,
    @Param('id') id: string,
    @Param('jobId') jobId: string,
  ) {
    const actor = getActor(req);
    let cancelledJob;
    try {
      cancelledJob = await this.prisma.$transaction(async (tx) => {
        const document = await tx.sourceDocument.findUnique({
          where: { id },
          select: { id: true, code: true, departmentId: true },
        });
        if (!document) throw new NotFoundException('Không tìm thấy tài liệu');

        const job = await tx.extractionJob.findUnique({
          where: { id: jobId },
          select: {
            id: true,
            documentId: true,
            kind: true,
            status: true,
            chunksTotal: true,
            chunksDone: true,
            cancelRequestedAt: true,
            finishedAt: true,
          },
        });
        if (!job || job.documentId !== document.id) {
          throw new NotFoundException('Không tìm thấy tiến trình trích xuất của tài liệu');
        }
        if (job.kind !== ExtractionJobKind.INDICATOR_EXTRACT) {
          throw new ConflictException('Chỉ có thể dừng tiến trình trích xuất chỉ tiêu AI');
        }
        if (job.status === ExtractionJobStatus.CANCELLED) return job;
        if (job.status !== ExtractionJobStatus.PENDING && job.status !== ExtractionJobStatus.PROCESSING) {
          throw new ConflictException('Tiến trình trích xuất đã kết thúc nên không thể dừng');
        }

        const now = new Date();
        const changed = await tx.extractionJob.updateMany({
          where: {
            id: job.id,
            documentId: document.id,
            kind: ExtractionJobKind.INDICATOR_EXTRACT,
            status: { in: [ExtractionJobStatus.PENDING, ExtractionJobStatus.PROCESSING] },
            cancelRequestedAt: null,
          },
          data: {
            status: ExtractionJobStatus.CANCELLED,
            cancelRequestedAt: now,
            finishedAt: now,
            lockedAt: null,
            lockedBy: null,
            lastError: null,
            note: 'Đã dừng theo yêu cầu của người dùng.',
          },
        });
        if (changed.count !== 1) {
          throw new ConflictException('Tiến trình trích xuất vừa được xử lý ở nơi khác. Vui lòng tải lại.');
        }
        await audit(tx, actor, {
          action: 'DOCUMENT_EXTRACTION_CANCELLED',
          entityType: 'ExtractionJob',
          entityId: job.id,
          departmentId: document.departmentId,
          metadata: { code: document.code },
        });
        return {
          ...job,
          status: ExtractionJobStatus.CANCELLED,
          cancelRequestedAt: now,
          finishedAt: now,
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaMutationConflict(error)) {
        throw new ConflictException('Tiến trình trích xuất vừa được xử lý ở nơi khác. Vui lòng tải lại.');
      }
      throw error;
    }

    // Chỉ phát tín hiệu sau khi trạng thái CANCELLED đã commit. Worker vẫn kiểm tra DB
    // trước khi ghi kết quả, còn tín hiệu này giúp đóng ngay luồng fetch đang giữ Ollama.
    this.extractionWorker.requestCancellation(jobId);
    return cancelledJob;
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(...WORKING_ROLES)
  async update(@Req() req: any, @Param('id') id: string, @Body() dto: UpdateDocumentDto) {
    const actor = getActor(req);
    const { expectedVersion, ...changes } = dto;
    const blank = (value: string | undefined) => (value === undefined ? undefined : value || null);
    if (changes.departmentId) {
      const department = await this.prisma.department.findUnique({ where: { id: changes.departmentId } });
      if (!department || !department.isActive) throw new BadRequestException('Phòng ban được gắn không tồn tại hoặc đã ngừng hoạt động');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.checkSource(tx, id, actor.role);
      const document = await tx.sourceDocument.findUnique({ where: { id }, select: { id: true, uploadedById: true, departmentId: true } });
      if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
      // Người tải lên, văn thư, lãnh đạo, quản trị sửa được; cán bộ phòng sửa văn bản của phòng mình.
      const allowed = isGlobalRole(actor.role) || document.uploadedById === actor.id || (document.departmentId !== null && document.departmentId === actor.departmentId);
      if (!allowed) throw new ForbiddenException('Bạn không có quyền sửa thông tin văn bản này');
      const changed = await tx.sourceDocument.updateMany({
        where: { id, version: expectedVersion },
        data: {
          title: changes.title,
          docType: changes.docType,
          docNumber: blank(changes.docNumber),
          issuedBy: blank(changes.issuedBy),
          issuedDate: changes.issuedDate === undefined ? undefined : changes.issuedDate ? new Date(`${changes.issuedDate}T00:00:00.000+07:00`) : null,
          year: changes.year,
          departmentId: blank(changes.departmentId),
          description: blank(changes.description),
          autoExtract: changes.autoExtract,
          version: { increment: 1 },
        },
      });
      if (changed.count !== 1) throw new ConflictException('Văn bản vừa được người khác cập nhật. Vui lòng tải lại.');
      await audit(tx, actor, {
        action: 'DOCUMENT_UPDATED',
        entityType: 'SourceDocument',
        entityId: id,
        departmentId: document.departmentId,
        metadata: { fields: Object.keys(changes).filter(key => changes[key as keyof typeof changes] !== undefined) },
      });
      return tx.sourceDocument.findUniqueOrThrow({ where: { id }, select: DOCUMENT_LIST_SELECT });
    });
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  async remove(@Req() req: any, @Param('id') id: string) {
    const actor = getActor(req);
    return this.prisma.$transaction(async (tx) => {
      await this.checkSource(tx, id, actor.role);
      const document = await tx.sourceDocument.findUnique({
        where: { id },
        select: { id: true, code: true, title: true, departmentId: true },
      });
      if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
      const approvedCount = await tx.indicatorCandidate.count({
        where: { documentId: id, status: 'APPROVED' },
      });
      if (approvedCount > 0) {
        throw new ConflictException(
          'Tài liệu đã có chỉ tiêu được duyệt nên không thể xóa để bảo toàn nguồn gốc dữ liệu',
        );
      }
      const publicationCount = await tx.documentPublication.count({
        where: { sourceDocumentId: id },
      });
      if (publicationCount > 0) {
        throw new ConflictException(
          'Văn bản đã từng được công bố nên phải được giữ lại để bảo toàn lịch sử và khả năng truy vết',
        );
      }
      await tx.sourceDocument.delete({ where: { id } });
      await audit(tx, actor, {
        action: 'DOCUMENT_DELETED',
        entityType: 'SourceDocument',
        entityId: id,
        departmentId: document.departmentId,
        metadata: { code: document.code },
      });
      return { deleted: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}

function isCodeAllocationError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError
    && (error.code === 'P2002' || error.code === 'P2034');
}

function isPrismaMutationConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError
    && (error.code === 'P2002' || error.code === 'P2025' || error.code === 'P2034');
}

export function sanitizeDocumentFileName(value: string): string {
  const normalized = (value || 'tai-lieu')
    .split(/[\\/]/)
    .pop()!
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return normalized || 'tai-lieu';
}
