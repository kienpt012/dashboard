import { Controller, Get, HttpException, HttpStatus, Inject, NotFoundException, Optional, Param, Query, Req, Res, ServiceUnavailableException, UseFilters } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DemandCounter } from './procedure-demand';
import { readCatalog } from './procedure-catalog';
import { RetryAfterFilter, spend } from './procedure-public';
import type { Procedure } from './procedures-source';
import { RateLimitService } from './rate-limit';

export const PROCEDURE_FORM_STATE = Symbol('PROCEDURE_FORM_STATE');
export type ProcedureFormState = { state: 'active' | 'locked' | 'review'; reason?: string };
export type ReadProcedureFormState = (id: string, version: string, procedure: string) =>
  ProcedureFormState | undefined | Promise<ProcedureFormState | undefined>;

type Use = { procedure: string; title: string; row: string; original?: number; copy?: number };
type Declaration = {
  id: string; version: string; title: string; validFrom: string; validTo: string | null;
  files: { source: string; template: string }; uses: Use[];
};
type Summary = { id: string; title: string; rows: string[]; reason?: string; mapped?: true };
type Entry = { form: Declaration; json: Buffer; template?: Buffer; reason?: string };
/** Mẫu do trang điền ánh xạ bằng mã, tệp Word nằm cùng trang web. Ở đây chỉ có căn cứ ban hành để theo dõi và khoá. */
export type MappedForm = { id: string; version: string; title: string; number: string; issuedBy: { code: string; annex: string; url: string }; procedures: string[] };

const jsonType = 'application/json; charset=utf-8';
const wordType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const iso = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
  && new Date(date).toISOString().slice(0, 10) === date;
const text = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
const row = (value: string) => text(value).replace(/^[ *•+–-]+/, '');
const directories = (path: string) => readdirSync(path, { withFileTypes: true })
  .filter(d => d.isDirectory()).map(d => d.name).sort();

/** Một dòng duy nhất trong từng trường hợp, kể cả khi có nhiều cách ghi cùng mẫu. */
function matchingRows(item: Procedure | undefined, uses: Use[]) {
  const rows: string[] = [];
  if (!item?.detail || !['ACTIVE', 'UPDATED'].includes(item.state)) return rows;
  const expected = uses.filter(use => text(use.title) === text(item.name));
  item.detail.dossiers.forEach((group, i) => {
    if (/^(lưu ý|ghi chú|phải xuất trình)(?:[\s:]|$)|theo danh sách/u.test(row(group.name))) return;
    const found: string[] = [];
    group.documents.forEach((doc, j) => {
      if (expected.some(use => row(use.row) === row(doc.name)
        && (use.original ?? 1) === doc.original && (use.copy ?? 0) === doc.copy)) found.push(i + '-' + j);
    });
    if (found.length === 1) rows.push(found[0]);
  });
  return rows;
}

function read(path: string) {
  if (!lstatSync(path).isFile()) throw new Error('Không đọc được tệp mẫu.');
  return readFileSync(path);
}

function loadForm(path: string, id: string, version: string, day: string): Entry {
  const json = read(join(path, 'form.json'));
  const form: Declaration = JSON.parse(json.toString('utf8'));
  if (form.id !== id || form.version !== version || form.validFrom !== version || !form.title?.trim()
    || form.validTo !== null && (!iso(form.validTo) || form.validTo < version)
    || !Array.isArray(form.uses) || !form.uses.length
    || form.uses.some(use => !use.procedure?.trim() || !use.title?.trim() || !row(use.row))) {
    throw new Error('Khai báo tờ khai không hợp lệ.');
  }
  if (version > day) return { form, json, reason: 'Mẫu chưa có hiệu lực.' };
  if (form.validTo && form.validTo < day) return { form, json, reason: 'Mẫu đã hết hiệu lực.' };
  try {
    const sources = readdirSync(path).filter(name => /^source\.(docx?|pdf)$/.test(name));
    const template = read(join(path, 'template.docx'));
    if (sources.length === 1 && sha256(read(join(path, sources[0]))) === form.files.source
        && sha256(template) === form.files.template && template.readUInt32LE() === 0x04034b50) {
      return { form, json, template };
    }
  } catch { /* Tệp thiếu hoặc hỏng cũng phải khoá mẫu. */ }
  return { form, json, reason: 'Tệp mẫu hoặc văn bản gốc chưa khớp với khai báo.' };
}

export const formKey = (id: string, version: string) => id + '@' + version;

/**
 * Giữ đúng tệp đã kiểm băm. Dựng lại khi sang ngày mới hoặc thay danh mục.
 * `fillable` là các mẫu dùng được của từng mã thủ tục, chưa xét mẫu bị khoá khi rà soát.
 */
export class ProcedureFormRegistry {
  private snapshot?: { day: string; modified: number; entries: Entry[]; mapped: MappedForm[]; items: Map<string, Procedure>; fillable: Map<string, string[]> };

  constructor(private readonly data = join(__dirname, '../data'), private readonly date = today) {}

  current() {
    const day = this.date();
    const path = join(this.data, 'forms');
    const file = join(this.data, 'procedures/catalog.json.gz');
    try {
      const modified = statSync(file).mtimeMs;
      if (this.snapshot?.day === day && this.snapshot.modified === modified) return this.snapshot;
      const entries: Entry[] = [];
      for (const id of existsSync(path) ? directories(path) : []) {
        if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) continue;
        const versions = directories(join(path, id)).filter(iso);
        // Không quay lại phiên bản cũ khi phiên bản mới nhất bị khoá.
        const version = versions.filter(v => v <= day).at(-1) ?? versions[0];
        if (!version) continue;
        try {
          entries.push(loadForm(join(path, id, version), id, version, day));
        } catch { /* Không công bố khai báo lỗi, vẫn phục vụ các mẫu khác. */ }
      }
      const list = join(this.data, 'mapped-forms.json');
      const mapped: MappedForm[] = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : [];
      const codes = new Set(entries.flatMap(e => e.form.uses.map(use => use.procedure)));
      const items = new Map<string, Procedure>();
      if (codes.size) {
        for (const item of readCatalog(file).items) if (codes.has(item.code)) items.set(item.code, item);
      }
      const fillable = new Map<string, string[]>();
      const add = (code: string, id: string, version: string) => fillable.set(code, [...fillable.get(code) ?? [], formKey(id, version)]);
      for (const { form: { id, version, uses }, reason } of entries) {
        for (const code of reason ? [] : new Set(uses.map(use => use.procedure))) {
          if (matchingRows(items.get(code), uses.filter(use => use.procedure === code)).length) add(code, id, version);
        }
      }
      for (const { id, version, procedures } of mapped) for (const code of procedures) add(code, id, version);
      return this.snapshot = { day, modified, entries, mapped, items, fillable };
    } catch {
      throw new ServiceUnavailableException('Chưa đối chiếu được danh mục thủ tục.');
    }
  }
}

/** Mẫu có thể bị khoá bất cứ lúc nào nên lần nào cũng hỏi lại; tệp không đổi thì chỉ trả 304. */
function send(req: Request, res: Response, bytes: Buffer, type: string) {
  const tag = '"' + sha256(bytes) + '"';
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('ETag', tag);
  const known = req.headers['if-none-match']?.split(',').map(s => s.trim().replace(/^W\//, ''));
  if (known?.includes(tag) || known?.includes('*')) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', bytes.length);
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

@Controller('public/procedures/forms')
@UseFilters(RetryAfterFilter)
export class ProcedureFormsController {
  constructor(
    @Inject(RateLimitService) private readonly rate: RateLimitService,
    @Optional() @Inject(PROCEDURE_FORM_STATE) private readonly readState?: ReadProcedureFormState,
    @Optional() @Inject(ProcedureFormRegistry) private readonly registry = new ProcedureFormRegistry(),
    @Optional() @Inject(DemandCounter) private readonly demand?: DemandCounter,
  ) {}

  private async status(entry: Entry, code: string, item?: Procedure): Promise<Summary> {
    const { id, version, title, uses } = entry.form;
    const rows = matchingRows(item, uses.filter(use => use.procedure === code));
    const summary: Summary = { id, title, rows };
    if (entry.reason) return { ...summary, reason: entry.reason };
    if (!rows.length) return { ...summary, reason: 'Cần đối chiếu lại dòng giấy tờ trong thủ tục.' };
    const reason = await this.closed(id, version, code);
    return reason ? { ...summary, reason } : summary;
  }

  /** Lý do mẫu đang ngừng. Không đọc được trạng thái thì cũng ngừng. */
  private async closed(id: string, version: string, code: string) {
    try {
      const state = await this.readState?.(id, version, code);
      if (state === undefined || state.state === 'active') return undefined;
      return state.reason?.trim() || (state.state === 'review' ? 'Mẫu đang chờ rà soát.' : 'Mẫu đang bị khoá.');
    } catch { return 'Chưa kiểm tra được trạng thái tờ khai.'; }
  }

  /** `word` là mẫu ánh xạ sắp được điền: tệp Word của mẫu nằm cùng trang web nên đếm lượt dùng ở đây. */
  @Get('for/:code')
  async list(@Req() req: Request, @Res() res: Response, @Param('code') code: string, @Query('word') word?: string) {
    spend(this.rate, req, 'read');
    const { entries, mapped, items } = this.registry.current();
    const relevant = entries.filter(entry => entry.form.uses.some(use => use.procedure === code));
    const forms = await Promise.all(relevant.map(entry => this.status(entry, code, items.get(code))));
    // Trang điền đã có sẵn mẫu ánh xạ, chỉ cần biết khi mẫu ngừng dùng.
    for (const { id, version, title, procedures } of mapped) {
      if (!procedures.includes(code)) continue;
      const reason = await this.closed(id, version, code);
      if (reason) forms.push({ id, title, rows: [], mapped: true, reason });
      else if (id === word) this.demand?.add('form', code);
    }
    send(req, res, Buffer.from(JSON.stringify(forms)), jsonType);
  }

  @Get(':id')
  declaration(@Req() req: Request, @Res() res: Response, @Param('id') id: string, @Query('procedure') code?: string) {
    return this.serve(req, res, id, code, false);
  }

  @Get(':id/template')
  template(@Req() req: Request, @Res() res: Response, @Param('id') id: string, @Query('procedure') code?: string) {
    return this.serve(req, res, id, code, true);
  }

  private async serve(req: Request, res: Response, id: string, code: string | undefined, word: boolean) {
    spend(this.rate, req, word ? 'template' : 'read');
    const { entries, items } = this.registry.current();
    const entry = entries.find(e => e.form.id === id);
    if (!entry || code !== undefined && !entry.form.uses.some(use => use.procedure === code)) {
      throw new NotFoundException('Không tìm thấy tờ khai.');
    }
    const codes = new Set(code ? [code] : entry.form.uses.map(use => use.procedure));
    let reason: string | undefined;
    for (const procedure of codes) {
      reason = (await this.status(entry, procedure, items.get(procedure))).reason;
      if (!reason) break;
    }
    // Kiểm tra lại trước khi trả cả phản hồi 304.
    if (reason || !entry.template) throw new HttpException(reason || 'Mẫu đang bị khoá.', HttpStatus.LOCKED);
    if (word) {
      if (code) this.demand?.add('form', code);
      res.setHeader('Content-Disposition', 'attachment; filename="' + id + '.docx"');
    }
    send(req, res, word ? entry.template : entry.json, word ? wordType : jsonType);
  }
}
