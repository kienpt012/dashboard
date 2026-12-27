import { BadRequestException, Body, Controller, Get, Header, HttpCode, Inject, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional, Param, Post, Req, Res, ServiceUnavailableException, StreamableFile, UseFilters } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createReadStream, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { getClientIp, RateLimitService } from './rate-limit';
import { readCatalog } from './procedure-catalog';
import { cacheable, FRESH, RetryAfterFilter, spend } from './procedure-public';
import { containsIdentityData, type Detail, fetchProcedureDetail, type Procedure } from './procedures-source';
import { DemandCounter } from './procedure-demand';
import { formKey, ProcedureFormRegistry } from './procedure-forms';
import { interpret, normalize, ProcedureSearch, type SearchInput } from './procedure-search';
import { summarize } from './procedure-summary';
import { OllamaService } from './ollama';
import { applyWard, detailHash, DIMENSION, packagedContent, quantize, usableContent, type WardContent, type WardData, WardLayer } from './procedure-ward';
import { ProcedureStore } from './procedure-store';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';
import { eachNotice, noticeStamp } from './procedure-updates/library';

const data = join(__dirname, '../data');
const volumeRoot = resolve(__dirname, existsSync(join(__dirname, '../legal-data')) ? '../legal-data' : '../../../legal-data');
const fileHash = (url: string) => createHash('sha256').update(url).digest('hex');
const types = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  rar: 'application/vnd.rar',
};

function governmentFiles() {
  const manifest = join(data, 'laws/government.json.gz');
  const allowed = new Map<string, { extension: keyof typeof types; name: string }>();
  if (!existsSync(manifest)) return allowed;
  const catalog: { items: { files: string[] }[] } = JSON.parse(gunzipSync(readFileSync(manifest), { maxOutputLength: 16000000 }).toString('utf8'));
  for (const item of catalog.items) {
    for (const url of item.files) {
      const match = /^https:\/\/datafiles\.chinhphu\.vn\/[^?#\s]+\.(pdf|docx|rar)$/i.exec(url);
      if (!match) continue;
      const hash = fileHash(url);
      const extension = match[1].toLowerCase() as keyof typeof types;
      const filename = url.split('/').pop()!;
      const name = /^[\w.-]{1,140}$/.test(filename) ? filename : 'van-ban-' + hash.slice(0, 12) + '.' + extension;
      allowed.set(hash, { extension, name });
    }
  }
  return allowed;
}

const allowedFiles = governmentFiles();

function governmentFile(hash: string) {
  // The directory may also contain partial or stale files from earlier syncs.
  const entry = /^[a-f0-9]{64}$/.test(hash) && allowedFiles.get(hash);
  if (!entry) return null;
  const path = join(volumeRoot, 'government', hash + '.' + entry.extension);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size <= 0) return null;
  return { ...entry, path, size: stat.size, modified: stat.mtime.toUTCString() };
}

/** PDF.js requests one inclusive byte interval per GET. Reject multipart or malformed ranges. */
export function pdfRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

const unavailable = () => new ServiceUnavailableException('Kho văn bản tạm thời chưa sẵn sàng.');
const invalid = () => new BadRequestException('Vui lòng kiểm tra lại nội dung và bộ lọc tìm kiếm.');

export function searchInput(body: unknown): SearchInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid();
  const input: SearchInput = { q: '', page: 1, category: '', issuer: '', audience: '', status: '', scope: '', area: '' };
  for (const [field, value] of Object.entries(body)) {
    if (field === 'page') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 20000) throw invalid();
      input.page = value;
    } else if (field === 'q' || field === 'category' || field === 'issuer' || field === 'audience' ||
               field === 'status' || field === 'scope' || field === 'area') {
      if (typeof value !== 'string' || value.length > (field === 'q' ? 160 : 512)) throw invalid();
      input[field] = value.trim();
    } else throw invalid();
  }
  if (!['', 'all', 'local', 'citizen'].includes(input.audience) || !['', 'body'].includes(input.area)) throw invalid();
  if (containsIdentityData(input.q)) throw new BadRequestException('Vui lòng không nhập thông tin định danh vào ô tra cứu.');
  if (input.q && !normalize(input.q)) throw invalid();
  return input;
}

function legalKey(q: string) {
  const code = q.match(/\d{1,5}(?:\.\d+)?\s*\/\s*(?:\d{4}\s*\/\s*)?[\p{L}\d.-]+/u)?.[0];
  return code ? normalize(code).replace(/ /g, '') : '';
}

interface LawStats {
  total: number;
  readable: number;
  corpusAvailable: boolean;
  official: { count: number; extracted: number };
  snapshot: string;
  source: string;
  statuses: string[];
}

class LawLibrary {
  private worker?: Worker;
  private seq = 0;
  private pending = new Map<number, { done: (x: unknown) => void; fail: (err: Error) => void }>();
  /** Luồng đọc hỏng thì lần mở lại chỉ có phần gốc, cần dựng lại phần thêm. */
  lost = false;

  private open(updates = false) {
    const temp = mkdtempSync(join(tmpdir(), 'ioc-vbpl-'));
    const volume = join(volumeRoot, 'content.sqlite');
    const worker = new Worker(join(__dirname, '../src/law-search.worker.cjs'), {
      workerData: { temp, dir: join(data, 'laws'), volume, updates },
    });
    worker.on('message', ({ id, error, result }) => {
      const task = this.pending.get(id);
      if (!task) return;
      this.pending.delete(id);
      if (error) task.fail(unavailable());
      else task.done(result);
    });
    worker.on('error', () => { /* exit closes the worker and rejects all in-flight lookups. */ });
    worker.on('exit', () => {
      if (this.worker === worker) {
        this.worker = undefined;
        this.lost = true;
        for (const { fail } of this.pending.values()) fail(unavailable());
        this.pending.clear();
      }
      rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    });
    this.worker = worker;
    return worker;
  }

  /** Phần gốc cộng văn bản lấy thêm trong CSDL, dựng xong mới đưa vào dùng. */
  static async build(db: PrismaService) {
    const library = new LawLibrary();
    library.open(true);
    try {
      await eachNotice(db, rows => library.call<void>('add', rows));
      await library.call('open');
    } catch (error) {
      library.close();
      throw error;
    }
    return library;
  }

  async call<T>(method: 'stats' | 'search' | 'detail' | 'add' | 'open', input?: unknown) {
    if (this.pending.size >= 24) throw unavailable();
    const worker = this.worker ?? this.open();
    const id = ++this.seq;
    return new Promise<unknown>((done, fail) => {
      this.pending.set(id, { done, fail });
      worker.postMessage({ id, method, input });
    }) as Promise<T>;
  }

  close() { this.worker?.postMessage({ method: 'close' }); }
}

@Controller('public/procedures')
@UseFilters(RetryAfterFilter)
export class ProceduresController implements OnModuleInit, OnModuleDestroy {
  private library = new LawLibrary();
  private index?: ProcedureSearch;
  private info?: { fetchedAt: string; source: string; total: number; detailed: number };
  private links = new Map<string, { id: string; code: string; name: string }[]>();
  private details = new Map<string, { until: number; value: Detail | null }>();
  private loading = new Map<string, Promise<Detail | null>>();

  private ward?: WardLayer;
  private wardBase?: { data: WardData; packed?: Buffer; names: Map<string, string> };
  /** Bản phường đang công bố, lấy từ CSDL. */
  private wardEdits: { code: string; content: WardContent; reviewedHash: string }[] = [];

  constructor(private readonly rate: RateLimitService, @Optional() private readonly ollama?: OllamaService,
    @Optional() private readonly db?: PrismaService, @Optional() store?: ProcedureStore, @Optional() @Inject(DemandCounter) private readonly demand?: DemandCounter,
    @Optional() @Inject(ProcedureFormRegistry) private readonly forms = new ProcedureFormRegistry()) {
    store?.attach({ find: code => this.lookup(code), law: id => this.library.call('detail', id), refresh: () => this.refreshWard() });
  }

  private nextCheck = 0;
  private lastUpdate = 0;

  private catalogue() {
    const path = join(data, 'procedures/catalog.json.gz');
    if (this.index && Date.now() < this.nextCheck) return this.index;
    this.nextCheck = Date.now() + 60000;
    const { mtimeMs } = statSync(path);
    if (!this.index || mtimeMs !== this.lastUpdate) {
      const { fetchedAt, source, items } = readCatalog(path);
      this.info = { fetchedAt, source, total: items.length, detailed: items.filter(i => i.detail).length };
      this.index = new ProcedureSearch(items);
      const directory = join(data, 'ward');
      this.wardBase = { data: WardLayer.read(directory), packed: WardLayer.packed(directory), names: new Map(items.map(i => [i.code, i.name])) };
      this.ward = this.wardLayer();
      this.links.clear();
      this.lastUpdate = mtimeMs;
      for (const { id, code, name, detail } of items) {
        if (!detail) continue;
        for (const basis of detail.legalBases) {
          const key = legalKey(basis.code);
          if (!key) continue;
          const refs = this.links.get(key) ?? [];
          if (!refs.some(ref => ref.id === id)) refs.push({ id, code, name });
          this.links.set(key, refs);
        }
      }
    }
    return this.index;
  }

  private wardLayer(rows = this.wardEdits) {
    const { data, packed, names } = this.wardBase!;
    const edits = rows.filter(edit => names.has(edit.code)).map(({ code, content, reviewedHash }) =>
      [code, { content, stale: detailHash(this.index!.byCode.get(code)?.detail) !== reviewedHash }] as const);
    return new WardLayer(applyWard(data, new Map(edits), names), names, packed, data);
  }

  /** Thủ tục trong danh mục kèm lớp phường gốc, cho màn hình sửa. */
  private lookup(code: string) {
    const item = this.catalogue().byCode.get(code);
    return item && { item, hash: detailHash(item.detail), base: packagedContent(this.wardBase!.data, code), current: this.ward!.current(code) };
  }

  @Get('catalogue')
  async stats(@Req() req?: Request, @Res({ passthrough: true }) res?: Response) {
    spend(this.rate, req, 'read');
    const { categories, issuers } = this.catalogue();
    const laws = await this.library.call<LawStats>('stats').catch(() => null);
    cacheable(res, laws ? FRESH * 5 : 0);
    return { ...this.info, categories, issuers, laws };
  }

  @Post('search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async search(@Req() req: Request, @Body() body: unknown) {
    spend(this.rate, req, 'search');
    const input = searchInput(body), index = this.catalogue();
    const said = this.ward?.readable(input.q) ?? input.q;
    const found = this.found(index, input, await this.meaning(said), said);
    if (input.q && input.page === 1) {
      this.demand?.add('search');
      if (found.match !== 'sure') this.demand?.add(found.match);
    }
    const fillable = this.fillable();
    return { ...found, items: found.items.map(item => fillable(item.code) ? { ...item, form: true } : item) };
  }

  private stoppedForms = new Set<string>();
  /** Danh sách chỉ báo trước; trang thủ tục hỏi lại trạng thái từng mẫu trước khi cho điền. */
  private fillable(): (code: string) => boolean {
    try {
      const { fillable } = this.forms.current();
      return code => !!fillable.get(code)?.some(key => !this.stoppedForms.has(key));
    } catch { return () => false; }
  }

  async refreshForms() {
    const rows = await this.db!.procedureFormState.findMany({ where: { status: { not: 'ACTIVE' } }, select: { formId: true, formVersion: true } });
    this.stoppedForms = new Set(rows.map(row => formKey(row.formId, row.formVersion)));
  }

  private results = { index: undefined as ProcedureSearch | undefined, ward: undefined as WardLayer | undefined, rows: new Map<string, ReturnType<ProcedureSearch['search']>>() };
  /** Nhiều người tìm cùng một câu ("làm khai sinh"), mỗi lần chấm điểm cả danh mục mất khoảng 10 ms. Chỉ giữ trong bộ nhớ, bỏ khi danh mục hoặc phần phường đổi. */
  private found(index: ProcedureSearch, input: SearchInput, vector: Int8Array | undefined, said: string) {
    const { ward } = this;
    if (this.results.index !== index || this.results.ward !== ward) this.results = { index, ward, rows: new Map() };
    const { rows } = this.results, key = JSON.stringify([input, said, !!vector]), known = rows.get(key);
    if (known) return known;
    const found = index.search(input, ward, vector, said);
    if (rows.size >= 500) rows.delete(rows.keys().next().value!);
    rows.set(key, found);
    return found;
  }

  @Get('events')
  events(@Req() req: Request, @Res({ passthrough: true }) res?: Response) {
    spend(this.rate, req, 'read');
    this.catalogue();
    cacheable(res, FRESH);
    return this.ward!.events.filter(e => e.group).map(({ id, group, title, items }) => ({ id, group, title, count: items.length }));
  }

  @Get('events/:event')
  event(@Req() req: Request, @Param('event') id: string, @Res({ passthrough: true }) res?: Response) {
    spend(this.rate, req, 'read');
    const index = this.catalogue(), event = this.ward!.events.find(e => e.id === id);
    if (!event) throw new NotFoundException('Không tìm thấy nội dung này');
    cacheable(res, FRESH);
    return index.situation(event, this.ward!);
  }

  /** Phần phường bổ sung cho bản công bố: tên gọi, nơi nộp, trả lời ngắn và các thủ tục liên quan. */
  private enrich(item: Procedure, detail: Detail | null) {
    const ward = this.ward!, { byCode } = this.index!, { code } = item, updating = ward.updating(code);
    const link = (target: string) => {
      const found = byCode.get(ward.current(target));
      return found && { id: found.id, code: found.code, name: ward.name(found.code) };
    };
    return {
      ...item, ...ward.describe(code, item.departments, item.targets), ...(updating.length && { updating }), detail,
      ...(detail && { summary: summarize(detail, code, ward.supplement) }),
      ...(ward.current(code) !== code && { replacedBy: link(code) }),
      confuse: (ward.everyday[code]?.confuse ?? []).flatMap(({ code: other, why }) => {
        const target = link(other);
        return target && target.code !== code ? [{ ...target, why }] : [];
      }),
      events: ward.eventsOf(code).map(({ id, title }) => ({ id, title })),
    };
  }

  onModuleInit() {
    this.warm();
    // Nạp trước khi nhận yêu cầu, để người đầu tiên không phải chờ và máy chủ không đứng giữa chừng.
    try { this.catalogue(); } catch { this.log.warn('Chưa nạp được danh mục thủ tục.'); }
    this.fillable();
    if (!this.db) return;
    const refresh = () => {
      if (!this.wardBuild) void this.refreshWard();
      void this.refreshForms().catch(() => undefined);
      return this.refreshLaws();
    };
    void refresh().then(() => this.library.call('stats')).catch(() => undefined);
    this.lawTimer = setInterval(refresh, 15_000);
    this.lawTimer.unref();
  }

  private wardBuild?: Promise<void>;
  private wardRevision = 0;
  private wardFailed = false;
  private nextLearn = 0;
  /** Nạp lại lớp của phường khi bộ đếm tăng. Lượt gọi sau chờ lượt trước để luôn thấy bản vừa công bố. */
  refreshWard() {
    const run: Promise<void> = (this.wardBuild ?? Promise.resolve()).then(() => this.rebuildWard(this.db!)).then(() => { this.wardFailed = false; }, () => {
      if (!this.wardFailed) this.log.warn('Chưa nạp được lớp của phường, đang dùng bản trước.');
      this.wardFailed = true;
    }).finally(() => { if (this.wardBuild === run) this.wardBuild = undefined; });
    return this.wardBuild = run;
  }

  private async rebuildWard(db: PrismaService) {
    const revision = (await db.procedureRevision.findUnique({ where: { id: 'default' } }))?.version ?? 0;
    if (revision !== this.wardRevision) {
      const rows = await db.procedureWard.findMany({ where: { published: { not: Prisma.AnyNull } }, orderBy: { code: 'asc' }, select: { code: true, published: true } });
      const edits = rows.map(({ code, published }) => ({ code, ...published as unknown as { content: WardContent; reviewedHash: string } }))
        .filter(({ code, content }) => usableContent(content) || this.log.warn('Bỏ qua bản phường công bố bị hỏng của thủ tục ' + code + '.'));
      // Bộ đếm cũng tăng khi có văn bản mới; lớp phường không đổi thì không dựng lại.
      if (JSON.stringify(edits) !== JSON.stringify(this.wardEdits)) {
        // Dựng xong mới thay, để lỗi giữa chừng thì lần sau còn thử lại.
        if (this.wardBase) this.ward = this.wardLayer(edits);
        this.wardEdits = edits;
        this.nextLearn = 0;
      }
      this.wardRevision = revision;
    }
    await this.learnWard();
  }

  /** Nhúng các câu phường mới thêm. Mô hình chưa sẵn sàng thì câu đó tìm bằng từ khoá, mỗi phút thử lại một lần. */
  private async learnWard() {
    const ward = this.ward, texts = ward?.missing ?? [];
    if (!texts.length || !this.ollama || Date.now() < this.nextLearn) return;
    this.nextLearn = Date.now() + 60000;
    const vectors = await this.ollama.embed(texts, { timeoutMs: 8000, keepAlive: '30m' }).catch(() => []);
    vectors.forEach((vector, i) => { if (vector.length === DIMENSION) ward!.learn(texts[i], quantize(vector)); });
    this.results.rows.clear();
  }

  private lawTimer?: NodeJS.Timeout;
  private lawBuild?: Promise<void>;
  private lawFailed = false;
  private readonly log = new Logger(ProceduresController.name);
  private lawState = { revision: 0, stamp: '' };
  /** Dựng bản mới bên cạnh khi bộ đếm tăng rồi thay cả khối; yêu cầu đang chạy vẫn xong trên bản cũ. */
  refreshLaws() {
    return this.lawBuild ??= this.rebuildLaws(this.db!).then(() => { this.lawFailed = false; }, () => {
      if (!this.lawFailed) this.log.warn('Chưa dựng được phần văn bản mới, đang dùng bản trước.');
      this.lawFailed = true;
    }).finally(() => { this.lawBuild = undefined; });
  }

  private async rebuildLaws(db: PrismaService) {
    const revision = (await db.procedureRevision.findUnique({ where: { id: 'default' } }))?.version ?? 0;
    const lost = this.library.lost && !!this.lawState.stamp;
    if (revision === this.lawState.revision && !lost) return;
    const stamp = await noticeStamp(db);
    if (stamp !== this.lawState.stamp || lost) {
      const next = stamp ? await LawLibrary.build(db) : new LawLibrary();
      if (this.closed) return next.close();
      const previous = this.library;
      this.library = next;
      previous.close();
    }
    this.lawState = { revision, stamp };
  }

  private nextWarm = 0;
  /** Lần gọi gần nhất có trả lời kịp hay không. */
  private responsive = true;
  /** Nạp sẵn mô hình tìm theo nghĩa; mỗi phút thử nhiều nhất một lần. */
  private warm() {
    if (!this.ollama || Date.now() < this.nextWarm) return;
    this.nextWarm = Date.now() + 60000;
    void this.ollama.embed(['khởi động'], { timeoutMs: 90000, keepAlive: '30m' }).then(() => { this.responsive = true; }, () => undefined);
  }

  /** Mô hình chưa sẵn sàng hoặc trả lời chậm thì tìm bằng từ khoá, và không bắt các lượt sau chờ thêm cho tới khi mô hình chạy lại. */
  private async meaning(q: string) {
    if (!this.ward?.semantic || !this.ollama || q.trim().length < 3) return undefined;
    if (!this.responsive) { this.warm(); return undefined; }
    const vectors = await this.ollama.embed([q], { timeoutMs: 400, keepAlive: '30m' }).catch(() => { this.responsive = false; this.warm(); return null; });
    return vectors?.[0]?.length === DIMENSION ? quantize(vectors[0]) : undefined;
  }

  @Post('laws')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async laws(@Req() req: Request, @Body() body: unknown) {
    spend(this.rate, req, 'laws');
    const input = searchInput(body);
    const { raw, law } = interpret(input.q);
    const key = legalKey(input.q);
    const intent = !key && !input.area && !/^(luat|nghi dinh|nghi quyet|thong tu|quyet dinh|bo luat)\b/.test(raw) ? law : '';
    const text = normalize(intent) || raw;
    if (input.area && text.length > 0 && text.length < 3) throw new BadRequestException('Nhập từ khoá dài ít nhất 3 ký tự để tìm trong nội dung.');
    return this.library.call('search', { ...input, text, key, intent });
  }

  @Get('laws/:id')
  async law(@Req() req: Request, @Param('id') id: string, @Res({ passthrough: true }) res?: Response) {
    spend(this.rate, req, 'read');
    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(id)) throw invalid();
    const item = await this.library.call<{ code: string; scope: string; kind: string; ambiguous: boolean; files?: string[] }>('detail', id);
    if (!item) throw new NotFoundException('Không tìm thấy văn bản');
    this.catalogue();
    cacheable(res, FRESH);
    // Different provinces can issue documents with the same number.
    const refs = !item.ambiguous && item.scope === 'Trung ương' && item.kind !== 'Bản dịch văn bản'
      ? this.links.get(legalKey(item.code)) ?? [] : [];
    const files = item.files?.map(url => {
      const hash = fileHash(url);
      const file = governmentFile(hash);
      if (!file) return { url, hash: null, size: null, download: null };
      const download = file.extension === 'pdf' ? '/pdf/' + hash : '/attachment/' + hash + '/' + file.extension;
      return { url, hash, size: file.size, download };
    });
    return { ...item, files, procedures: [...refs].sort((a, b) => a.name.length - b.name.length).slice(0, 16) };
  }

  @Get('pdf/:hash')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length, Content-Disposition, Content-Encoding')
  pdf(@Req() req: Request, @Param('hash') hash: string, @Res({ passthrough: true }) res?: Response) {
    return this.streamFile(req, res, hash, 'pdf');
  }

  @Get('attachment/:hash/:extension')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  attachment(@Req() req: Request, @Param('hash') hash: string, @Param('extension') extension: string,
    @Res({ passthrough: true }) res: Response) {
    if (extension !== 'docx' && extension !== 'rar') throw new NotFoundException('Chưa có tệp đính kèm.');
    return this.streamFile(req, res, hash, extension);
  }

  private streamFile(req: Request, res: Response | undefined, hash: string, extension: keyof typeof types) {
    const range = extension === 'pdf' && req.method === 'GET' ? req.headers.range : undefined;
    // A single long PDF may require hundreds of small requests. Full downloads keep the lower limit.
    spend(this.rate, req, 'fileParts');
    const file = governmentFile(hash);
    if (!file || file.extension !== extension) throw new NotFoundException('Chưa có tệp đính kèm.');
    const { size, modified } = file;
    let start = 0;
    let end = size - 1;
    const partial = range !== undefined && (!req.headers['if-range'] || req.headers['if-range'] === modified);
    if (extension === 'pdf') res?.setHeader('Accept-Ranges', 'bytes');
    if (partial) {
      const bounds = pdfRange(range, size);
      if (!bounds) {
        res?.setHeader('Content-Range', 'bytes */' + size);
        res?.status(416);
        return new StreamableFile(Buffer.alloc(0));
      }
      ({ start, end } = bounds);
    }
    const length = end - start + 1;
    if (!partial || length > 1024 * 1024 || length === size) {
      spend(this.rate, req, 'file');
    }
    if (partial) {
      res?.status(206);
      res?.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
    }
    res?.setHeader('Last-Modified', modified);
    res?.setHeader('Cache-Control', 'public, max-age=3600, no-transform');
    const options = { type: types[extension], disposition: 'attachment; filename="' + file.name + '"', length };
    if (req.method === 'HEAD') return new StreamableFile(Buffer.alloc(0), options);
    const stream = createReadStream(file.path, { start, end });
    // Viewers may abort a full GET as soon as they discover range support.
    res?.once('close', () => stream.destroy());
    return new StreamableFile(stream, options).setErrorHandler((_error, response) => {
      if (response.destroyed) return;
      if (!response.headersSent) response.statusCode = 503;
      response.end();
    });
  }

  @Get(':id')
  async procedure(@Req() req: Request, @Param('id') key: string, @Res({ passthrough: true }) res?: Response) {
    spend(this.rate, req, 'read');
    // Cổng đổi định danh mỗi lần công bố lại, mã thủ tục thì giữ nguyên. Liên kết trên phiếu in và bản lưu dùng mã.
    const { byId, byCode } = this.catalogue();
    const item = byId.get(key) ?? byCode.get(key);
    if (!item) throw new NotFoundException('Không tìm thấy thủ tục');
    const { id } = item;
    this.demand?.add('view', item.code);
    // Bản lấy từ Cổng khi danh mục chưa có chi tiết có thể còn thiếu nên không cho giữ lại.
    cacheable(res, item.detail ? FRESH : 0);
    if (item.detail) return this.enrich(item, item.detail);
    const cached = this.details.get(id);
    if (cached && cached.until > Date.now()) return this.enrich(item, cached.value);
    if (!this.loading.has(id)) {
      // Only public IDs present in the snapshot are sent upstream. Collapse concurrent lookups.
      if (this.loading.size >= 4) return this.enrich(item, null);
      this.rate.consume('load-procedure', getClientIp(req), { limit: 20, windowMs: 60000 });
      this.rate.consume('load-procedure', 'portal', { limit: 45, windowMs: 60000 });
      this.loading.set(id, fetchProcedureDetail(id, item.code).catch(() => null).then(value => {
        this.loading.delete(id);
        if (this.details.size >= 128) this.details.delete(this.details.keys().next().value!);
        this.details.set(id, { value, until: Date.now() + (value ? 3600000 : 60000) });
        return value;
      }));
    }
    return this.enrich(item, await this.loading.get(id) ?? null);
  }

  private closed = false;
  onModuleDestroy() {
    this.closed = true;
    clearInterval(this.lawTimer);
    this.library.close();
  }
}
