import { Body, ConflictException, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Put, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { audit, getActor, PROCEDURE_ROLES } from './access';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import { fold } from './datasets';
import { PrismaService } from './prisma.service';
import { NoStoreInterceptor } from './procedure-public';
import { ProcedureStore } from './procedure-store';
import { bump, plain, stale, write } from './procedure-updates/shared';
import type { WardContent } from './procedure-ward';
import { checkWardContent } from './procedure-ward-check';

const Trim = () => Transform(({ value }: { value: unknown }) => typeof value === 'string' ? plain(value) : value);
/** WITHDRAWN: đã trả về dữ liệu gốc, không còn bản phường đang dùng. */
const STATUSES = ['DRAFT', 'PUBLISHED', 'WITHDRAWN'] as const;

export class ProcedureWardsQueryDto {
  @IsOptional() @IsIn(STATUSES, { message: 'Trạng thái không hợp lệ' }) status?: typeof STATUSES[number];
  @IsOptional() @Trim() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SaveProcedureWardDto {
  /** 0 khi thủ tục chưa có bản phường sửa. */
  @IsInt() @Min(0) expectedVersion!: number;
  @IsObject({ message: 'Nội dung không đúng cấu trúc' }) content!: Record<string, unknown>;
}

export class PublishProcedureWardDto {
  @IsInt() @Min(1) expectedVersion!: number;
}

export class RestoreProcedureWardDto {
  @IsInt() @Min(1) expectedVersion!: number;
  /** 0 là dữ liệu gốc, trước khi phường sửa lần đầu. */
  @IsInt({ message: 'Bản cần quay lại không hợp lệ' }) @Min(0, { message: 'Bản cần quay lại không hợp lệ' }) number!: number;
  @Trim() @IsString() @MinLength(10, { message: 'Lý do quay lại cần ít nhất 10 ký tự' }) @MaxLength(500) reason!: string;
}

type Published = { number: number; content: WardContent; reviewedHash: string };
/** Bản đang dùng đã đổi sau lần lưu nháp gần nhất, do có người quay lại bản khác. */
const superseded = (draft: { updatedAt: Date }, last?: { publishedAt: Date } | null) => !!last && last.publishedAt > draft.updatedAt;
const json = (value: object) => value as unknown as Prisma.InputJsonValue;

@Controller('procedure-admin/wards')
@UseInterceptors(NoStoreInterceptor)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...PROCEDURE_ROLES['procedures:read'])
export class ProcedureWardController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService, @Inject(ProcedureStore) private readonly store: ProcedureStore) {}

  @Get()
  async wards(@Query() query: ProcedureWardsQueryDto) {
    const { page = 1, pageSize = 20 } = query, words = fold(query.q ?? '').split(' ');
    const rows = await this.db.procedureWard.findMany({ where: { status: query.status }, orderBy: [{ updatedAt: 'desc' }, { code: 'asc' }], omit: { content: true } });
    const found = rows.map(({ published, reviewedHash, ...row }) => {
      const procedure = this.store.find(row.code), live = published as Published | null;
      return { ...row, name: procedure?.item.name ?? row.code, live: live?.number ?? null,
        outdated: (live?.reviewedHash ?? reviewedHash) !== procedure?.hash };
    }).filter(row => { const text = fold(row.code + ' ' + row.name); return words.every(word => text.includes(word)); });
    const items = found.slice((page - 1) * pageSize, page * pageSize), people = await this.people(items.flatMap(row => [row.authorId, row.publisherId]));
    return { items: items.map(({ authorId, publisherId, ...row }) => ({ ...row, author: people(authorId), publisher: people(publisherId) })), total: found.length, page, pageSize };
  }

  @Get(':code')
  async ward(@Param('code') code: string) {
    const { item, hash, base, current } = this.procedure(code);
    const [row, versions] = await Promise.all([
      this.db.procedureWard.findUnique({ where: { code } }),
      this.db.procedureWardVersion.findMany({ where: { code }, orderBy: { number: 'desc' }, take: 50 }),
    ]);
    const people = await this.people([row?.authorId, ...versions.flatMap(version => [version.authorId, version.publisherId])]);
    const live = row?.published as Published | null | undefined;
    return {
      code, id: item.id, name: item.name, base, version: row?.version ?? 0, status: row?.status ?? null, ...(current !== code && { replacedBy: current }),
      draft: row?.status === 'DRAFT' ? { content: row.content, author: people(row.authorId), updatedAt: row.updatedAt, outdated: row.reviewedHash !== hash,
        superseded: superseded(row, versions[0]) } : null,
      live: live ? { number: live.number, content: live.content, outdated: live.reviewedHash !== hash } : null,
      versions: versions.map(({ code: _, reviewedHash, authorId, publisherId, ...version }) => ({ ...version, author: people(authorId), publisher: people(publisherId), outdated: reviewedHash !== hash })),
    };
  }

  @Put(':code')
  async save(@Req() req: any, @Param('code') code: string, @Body() dto: SaveProcedureWardDto) {
    const actor = getActor(req), { hash, current } = this.procedure(code);
    if (current !== code) throw new ConflictException('Thành phố đã công bố thủ tục riêng thay cho bản này. Vui lòng sửa ở thủ tục mã ' + current + '.');
    const content = json(await checkWardContent(dto.content, code, this.store));
    await write(this.db, async tx => {
      const row = await tx.procedureWard.findUnique({ where: { code }, select: { version: true, status: true } });
      if ((row?.version ?? 0) !== dto.expectedVersion) throw stale();
      const data = { content, reviewedHash: hash, status: 'DRAFT', authorId: actor.id };
      if (row) {
        const result = await tx.procedureWard.updateMany({ where: { code, version: dto.expectedVersion }, data: { ...data, version: { increment: 1 } } });
        if (result.count !== 1) throw stale();
      } else await tx.procedureWard.create({ data: { ...data, code } });
      await audit(tx, actor, { action: 'PROCEDURE_WARD_DRAFTED', entityType: 'ProcedureWard', entityId: code,
        metadata: { code, ...(row && { fromStatus: row.status }), toStatus: 'DRAFT', changedFields: Object.keys(dto.content) } });
    });
    return this.ward(code);
  }

  @Post(':code/publish')
  @Roles(...PROCEDURE_ROLES['procedures:review'])
  async publish(@Req() req: any, @Param('code') code: string, @Body() dto: PublishProcedureWardDto) {
    const actor = getActor(req), { hash } = this.procedure(code);
    const draft = await this.db.procedureWard.findUnique({ where: { code } });
    if (!draft) throw new NotFoundException('Thủ tục này chưa có bản nháp.');
    if (draft.version !== dto.expectedVersion) throw stale();
    if (draft.status !== 'DRAFT') throw new ConflictException('Không có bản nháp nào chờ công bố.');
    if (draft.authorId === actor.id) throw new ForbiddenException('Người soạn không được tự công bố. Cần một người khác duyệt.');
    if (draft.reviewedHash !== hash) throw new ConflictException('Bản công bố của thủ tục đã đổi sau khi soạn. Cần rà lại và lưu bản nháp mới.');
    const last = await this.db.procedureWardVersion.findFirst({ where: { code }, orderBy: { number: 'desc' }, select: { publishedAt: true } });
    if (superseded(draft, last)) throw new ConflictException('Bản đang dùng đã đổi sau khi soạn. Cần xem lại và lưu bản nháp mới.');
    // Văn bản căn cứ có thể hết hiệu lực trong lúc bản nháp chờ duyệt.
    const content = await checkWardContent(draft.content, code, this.store);
    await this.release(actor, code, dto.expectedVersion, { content, reviewedHash: hash, authorId: draft.authorId }, { action: 'PROCEDURE_WARD_PUBLISHED' });
    return this.ward(code);
  }

  @Post(':code/restore')
  @Roles(...PROCEDURE_ROLES['procedures:review'])
  async restore(@Req() req: any, @Param('code') code: string, @Body() dto: RestoreProcedureWardDto) {
    const actor = getActor(req);
    this.procedure(code);
    const [row, target] = await Promise.all([
      this.db.procedureWard.findUnique({ where: { code } }),
      dto.number ? this.db.procedureWardVersion.findUnique({ where: { code_number: { code, number: dto.number } } }) : null,
    ]);
    if (!row || dto.number && !target) throw new NotFoundException('Không tìm thấy bản cần quay lại.');
    if (row.version !== dto.expectedVersion) throw stale();
    const live = row.published as Published | null, content = target?.content ?? null;
    if (content ? live?.number === dto.number : !live) throw new ConflictException('Bản này đang được dùng.');
    const checked = content ? await checkWardContent(content, code, this.store) : null;
    await this.release(actor, code, dto.expectedVersion, { content: checked, reviewedHash: target?.reviewedHash ?? row.reviewedHash, authorId: target?.authorId ?? actor.id },
      { action: 'PROCEDURE_WARD_RESTORED', restoredFrom: dto.number, note: dto.reason });
    return this.ward(code);
  }

  /** Đổi bản đang dùng. Bản nháp đang soạn được giữ khi quay lại bản cũ. */
  private async release(actor: ReturnType<typeof getActor>, code: string, expected: number,
    next: { content: WardContent | null; reviewedHash: string; authorId: string }, { action, restoredFrom, note }: { action: string; restoredFrom?: number; note?: string }) {
    const { content, reviewedHash, authorId } = next;
    await write(this.db, async tx => {
      const row = await tx.procedureWard.findUnique({ where: { code }, select: { version: true, status: true, published: true, updatedAt: true } });
      if (row?.version !== expected) throw stale();
      const { _max } = await tx.procedureWardVersion.aggregate({ where: { code }, _max: { number: true } });
      const number = (_max.number ?? 0) + 1, keepDraft = note !== undefined && row.status === 'DRAFT', status = content ? 'PUBLISHED' : 'WITHDRAWN';
      await tx.procedureWardVersion.create({ data: { code, number, content: content ? json(content) : Prisma.DbNull, reviewedHash, authorId, publisherId: actor.id, restoredFrom, note, publishedAt: new Date() } });
      const result = await tx.procedureWard.updateMany({ where: { code, version: expected }, data: {
        // Giữ giờ lưu nháp để biết nháp soạn trước khi đổi bản đang dùng.
        ...(keepDraft ? { updatedAt: row.updatedAt } : { content: json(content ?? {}), reviewedHash, authorId, status }),
        published: content ? json({ number, content, reviewedHash }) : Prisma.DbNull, publisherId: actor.id, version: { increment: 1 },
      } });
      if (result.count !== 1) throw stale();
      await bump(tx);
      const previous = (row.published as Published | null)?.number;
      await audit(tx, actor, { action, entityType: 'ProcedureWard', entityId: code, metadata: { code, publicationVersion: number, fromStatus: row.status,
        toStatus: keepDraft ? 'DRAFT' : status, ...(previous && { previousVersion: previous }), ...(note && { reason: note }) } });
    });
    await this.store.refresh();
  }

  private procedure(code: string) {
    const found = this.store.find(code);
    if (!found) throw new NotFoundException('Không tìm thấy thủ tục.');
    return found;
  }

  private async people(ids: (string | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    const users = wanted.length ? await this.db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, fullName: true } }) : [];
    return (id?: string | null) => users.find(user => user.id === id) ?? null;
  }
}
