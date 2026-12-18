import { ConnectorKind, ConnectorRunStatus, ConnectorRunTrigger, Prisma } from '@prisma/client';
import { readFile, realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { type Actor, SYSTEM_ACTOR } from '../access';
import {
  asColumns,
  checkRecords,
  DatasetIntakeError,
  type IntakePreview,
  manualRowsByKey,
  MAX_IMPORT_ROWS,
  readWorkbookTable,
  recomputeTargets,
  type RecomputeOutcome,
  writeRecords,
  type WriteOutcome,
} from '../datasets';
import type { PrismaService } from '../prisma.service';
import { lgspToken, readSecrets, type Secrets, TokenCache } from './auth';
import {
  type ConnectorConfig,
  fillTemplate,
  isRemoteFile,
  jsonEscape,
  storedConfigInput,
  type TemplateContext,
  validateConnectorConfig,
  xmlEscape,
} from './config';
import { ConnectorError } from './errors';
import { assertSuccess, checkSourceUrl, hostPolicy, MAX_RESPONSE_BYTES, sourceLabel, type SourceResponse, type Transport } from './http';
import { fieldPaths, locateRecords, mapRecords, type RawRecord } from './mapping';
import { nextRunAt, parseUpdateCycle, retryAt } from './schedule';
import { hasXmlSignature, parseXml, XmlFormatError } from './xml';

// Một lượt lấy dữ liệu của nguồn kết nối, theo đúng ba bước của đường nhập Excel:
//  1. tiếp nhận — gọi LGSP, API hoặc đọc tệp; đọc JSON, XML, Excel; ánh xạ bản ghi về cột của bảng;
//  2. chuẩn hoá và kiểm tra từng dòng (checkRecords dùng chung);
//  3. ghi trong một giao dịch (writeRecords dùng chung), mỗi dòng mang mã lượt lấy làm nguồn gốc.
// Chạy thử chỉ làm bước 1–2 và trả bản xem trước. Mọi lượt đều ghi nhật ký: thời điểm, nguồn, số bản ghi nhận, ghi, lỗi,
// mã lỗi. Nhật ký không chứa dữ liệu nguồn, token hay mật khẩu.

export interface RunDeps {
  transport: Transport;
  tokens: TokenCache;
  env: Record<string, string | undefined>;
  now?: () => Date;
}

export interface RunView {
  id: string;
  trigger: ConnectorRunTrigger;
  status: ConnectorRunStatus;
  source: string;
  actorName: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  receivedCount: number;
  writtenCount: number;
  errorCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  httpStatus: number | null;
  detail: Prisma.JsonValue | null;
}

export type RunReport =
  | { busy: true }
  | {
      busy: false;
      run: RunView;
      preview?: ConnectorPreview;
      outcome?: WriteOutcome;
      recomputed?: RecomputeOutcome[];
    };

/** Kết quả chạy thử: số bản ghi hợp lệ, lỗi, mẫu; tên trường của bản ghi đầu; số dòng nhập tay sẽ được nguồn nhận về. */
export type ConnectorPreview = IntakePreview & { fields: string[]; signed: boolean; manualMatches: number };

type Failure = { code: string; message: string; httpStatus?: number; retryAfter?: number };

/** Một lượt ghi giữ nguồn tối đa 30 phút; quá hạn thì coi như tiến trình đã dừng. */
export const LEASE_MS = 30 * 60_000;
const KEEP_RUNS = 300;

const KIND_LABEL: Record<ConnectorKind, string> = { LGSP: 'LGSP', API: 'API', FILE: 'Tệp' };
const ACCEPT: Record<ConnectorConfig['format'], string> = {
  auto: 'application/json, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5',
  json: 'application/json',
  xml: 'application/xml, text/xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream',
};
const BODY_TYPE: Record<NonNullable<ConnectorConfig['request']['bodyType']>, string> = {
  json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  form: 'application/x-www-form-urlencoded',
};

export function runView(run: {
  id: string; trigger: ConnectorRunTrigger; status: ConnectorRunStatus; source: string; actorName: string | null; startedAt: Date;
  finishedAt: Date | null; receivedCount: number; writtenCount: number; errorCount: number; errorCode: string | null;
  errorMessage: string | null; httpStatus: number | null; detail: Prisma.JsonValue | null;
}): RunView {
  return {
    id: run.id, trigger: run.trigger, status: run.status, source: run.source, actorName: run.actorName, startedAt: run.startedAt,
    finishedAt: run.finishedAt, receivedCount: run.receivedCount, writtenCount: run.writtenCount, errorCount: run.errorCount,
    errorCode: run.errorCode, errorMessage: run.errorMessage, httpStatus: run.httpStatus, detail: run.detail,
  };
}

/** Nhãn nguồn cho nhật ký: loại nguồn, máy chủ và đường dẫn (bỏ tham số truy vấn), hoặc đường dẫn tệp. */
export function describeSource(kind: ConnectorKind, endpoint: string, context: TemplateContext): string {
  if (kind === ConnectorKind.FILE && !isRemoteFile(endpoint)) return `Tệp ${endpoint}`.slice(0, 500);
  try {
    return `${KIND_LABEL[kind]} · ${sourceLabel(new URL(fillTemplate(endpoint, context, encodeURIComponent)))}`;
  } catch {
    return `${KIND_LABEL[kind]} · ${endpoint.split('?')[0]}`.slice(0, 500);
  }
}

function decodeText(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2, 2 + ((buffer.length - 2) & ~1)));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}

function detectFormat(config: ConnectorConfig, buffer: Buffer): 'json' | 'xml' | 'xlsx' {
  if (config.format !== 'auto') return config.format;
  if (buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b) return 'xlsx';
  const head = decodeText(buffer.subarray(0, 1024)).trimStart();
  if (head.startsWith('<')) return 'xml';
  if (head.startsWith('{') || head.startsWith('[')) return 'json';
  throw new ConnectorError('BAD_FORMAT', 'Không nhận ra định dạng dữ liệu nguồn (cần JSON, XML hoặc Excel)');
}

function intakeMessage(error: DatasetIntakeError): string {
  const response = error.getResponse();
  if (response && typeof response === 'object' && typeof (response as { message?: unknown }).message === 'string') {
    return (response as { message: string }).message;
  }
  return error.message;
}

/** Đọc dữ liệu nguồn thành danh sách bản ghi thô. */
async function payloadRecords(config: ConnectorConfig, buffer: Buffer): Promise<{ records: RawRecord[]; signed: boolean }> {
  const format = detectFormat(config, buffer);
  if (format === 'xlsx') {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new ConnectorError('BAD_FORMAT', 'Dữ liệu nguồn không phải tệp Excel .xlsx');
    let table;
    try {
      table = await readWorkbookTable(buffer, config.mapping.sheet);
    } catch (error) {
      if (error instanceof DatasetIntakeError) throw new ConnectorError('BAD_FORMAT', intakeMessage(error));
      throw error;
    }
    const headers = [...table.headers.entries()].filter(([, name]) => name.trim());
    const records: RawRecord[] = [];
    for (const row of table.rows) {
      const value: Record<string, unknown> = Object.create(null);
      let filled = false;
      for (const [index, name] of headers) {
        const cell = row.cells.get(index) ?? null;
        if (cell !== null && cell !== '') filled = true;
        value[name.trim()] = cell;
      }
      if (filled) records.push({ line: row.line, value });
    }
    return { records, signed: false };
  }
  const text = decodeText(buffer);
  if (format === 'json') {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new ConnectorError('BAD_FORMAT', 'Dữ liệu nguồn không phải JSON hợp lệ');
    }
    return { records: locateRecords(data, config.mapping.recordsPath), signed: false };
  }
  let tree: Record<string, unknown>;
  try {
    tree = parseXml(text);
  } catch (error) {
    throw new ConnectorError('BAD_FORMAT', error instanceof XmlFormatError ? error.message : 'Dữ liệu XML không đúng cú pháp');
  }
  return { records: locateRecords(tree, config.mapping.recordsPath), signed: hasXmlSignature(tree) };
}

/** Đọc tệp trong thư mục CONNECTOR_FILE_DIR; không cho thoát ra ngoài thư mục (kể cả qua liên kết tượng trưng). */
async function readSourceFile(config: ConnectorConfig, env: RunDeps['env'], context: TemplateContext): Promise<Buffer> {
  const base = env.CONNECTOR_FILE_DIR?.trim();
  if (!base) throw new ConnectorError('CONFIG', 'Chưa đặt CONNECTOR_FILE_DIR (thư mục chứa tệp nguồn)');
  const relative = fillTemplate(config.endpoint, context);
  const root = path.resolve(base);
  const target = path.resolve(root, relative);
  const inside = (from: string, to: string) => {
    const rest = path.relative(from, to);
    return Boolean(rest) && !rest.startsWith('..') && !path.isAbsolute(rest);
  };
  if (!inside(root, target)) throw new ConnectorError('CONFIG', 'Đường dẫn tệp nằm ngoài thư mục nguồn');
  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    throw new ConnectorError('CONFIG', 'Thư mục CONNECTOR_FILE_DIR không tồn tại');
  }
  let real: string;
  try {
    real = await realpath(target);
  } catch {
    throw new ConnectorError('NOT_FOUND', `Không có tệp ${relative} trong thư mục nguồn`);
  }
  if (!inside(realRoot, real)) throw new ConnectorError('CONFIG', 'Đường dẫn tệp nằm ngoài thư mục nguồn');
  const info = await stat(real);
  if (!info.isFile()) throw new ConnectorError('NOT_FOUND', `${relative} không phải tệp`);
  if (info.size > MAX_RESPONSE_BYTES) throw new ConnectorError('TOO_LARGE', 'Tệp nguồn vượt quá 10 MB');
  return readFile(real);
}

function basicAuth(user: string, password: string) {
  return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}

/** Gọi nguồn một lần kèm xác thực. LGSP trả 401 (token hết hạn phía máy chủ) thì xin token mới và gọi lại một lần. */
async function call(config: ConnectorConfig, secrets: Secrets, deps: RunDeps, url: URL, context: TemplateContext): Promise<SourceResponse> {
  const timeoutMs = config.request.timeoutSeconds * 1000;
  const bodyType = config.request.bodyType ?? 'json';
  const body = config.request.body === undefined
    ? undefined
    : fillTemplate(config.request.body, context, bodyType === 'xml' ? xmlEscape : bodyType === 'json' ? jsonEscape : encodeURIComponent);
  const now = deps.now ?? (() => new Date());
  const send = async (renew: boolean) => {
    const headers: Record<string, string> = { Accept: ACCEPT[config.format], ...config.request.headers };
    if (body !== undefined) headers['Content-Type'] = BODY_TYPE[bodyType];
    const target = new URL(url.href);
    const auth = config.auth;
    if (auth.type === 'lgsp') {
      const token = await lgspToken(auth, config.credentialKey!, secrets, { transport: deps.transport, tokens: deps.tokens, now: () => now().getTime(), timeoutMs }, renew);
      headers[auth.header] = `${auth.prefix}${token}`;
    } else if (auth.type === 'bearer') headers.Authorization = `Bearer ${secrets.TOKEN}`;
    else if (auth.type === 'header') headers[auth.header] = secrets.API_KEY!;
    else if (auth.type === 'query') target.searchParams.set(auth.param, secrets.API_KEY!);
    else if (auth.type === 'basic') headers.Authorization = basicAuth(secrets.USERNAME!, secrets.PASSWORD!);
    return deps.transport({ url: target, method: config.request.method, headers, body, timeoutMs });
  };
  const first = await send(false);
  if (first.status === 401 && config.auth.type === 'lgsp') return send(true);
  return first;
}

/** Bước tiếp nhận: lấy toàn bộ bản ghi (theo trang nếu có) từ nguồn. */
async function collect(config: ConnectorConfig, deps: RunDeps, context: TemplateContext): Promise<{ records: RawRecord[]; signed: boolean; httpStatus?: number }> {
  if (config.kind === ConnectorKind.FILE && !isRemoteFile(config.endpoint)) {
    return payloadRecords(config, await readSourceFile(config, deps.env, context));
  }
  const secrets = readSecrets(config.auth, config.credentialKey, deps.env);
  const base = checkSourceUrl(fillTemplate(config.endpoint, context, encodeURIComponent), hostPolicy(deps.env));
  const pages = config.request.pagination;
  const limit = pages ? pages.maxPages : 1;
  const records: RawRecord[] = [];
  let signed = false;
  let httpStatus: number | undefined;
  for (let index = 0; index < limit; index += 1) {
    const url = new URL(base.href);
    if (pages) {
      url.searchParams.set(pages.param, String(pages.start + index));
      if (pages.sizeParam && pages.size) url.searchParams.set(pages.sizeParam, String(pages.size));
    }
    const response = await call(config, secrets, deps, url, context);
    httpStatus = response.status;
    assertSuccess(response);
    const page = await payloadRecords(config, response.body);
    signed ||= page.signed;
    const offset = records.length;
    records.push(...page.records.map(item => ({ line: offset + item.line, value: item.value })));
    const lastPage = !pages || page.records.length === 0 || (pages.size !== undefined && page.records.length < pages.size);
    if (lastPage || records.length > MAX_IMPORT_ROWS) return { records, signed, httpStatus };
    if (index === limit - 1) throw new ConnectorError('TOO_MANY_PAGES', `Nguồn còn dữ liệu sau ${limit} trang; tăng số trang tối đa hoặc thu hẹp điều kiện lấy`, httpStatus);
  }
  return { records, signed, httpStatus };
}

function classify(error: unknown, phase: 'fetch' | 'write'): Failure {
  if (error instanceof ConnectorError) return { code: error.code, message: error.message, httpStatus: error.httpStatus, retryAfter: error.retryAfterSeconds };
  if (error instanceof DatasetIntakeError) return { code: error.code, message: intakeMessage(error) };
  if (phase === 'write') return { code: 'WRITE_FAILED', message: 'Ghi dữ liệu không thành công; giao dịch đã hoàn tác, bảng giữ nguyên' };
  return { code: 'INTERNAL', message: 'Lỗi không xác định khi xử lý dữ liệu nguồn' };
}

async function pruneRuns(prisma: PrismaService, connectorId: string) {
  const stale = await prisma.connectorRun.findMany({ where: { connectorId }, orderBy: { startedAt: 'desc' }, skip: KEEP_RUNS, take: 200, select: { id: true } });
  if (stale.length) await prisma.connectorRun.deleteMany({ where: { id: { in: stale.map(item => item.id) }, rows: { none: {} } } });
}

/** Lượt đang chạy quá thời hạn giữ nguồn (máy chủ khởi động lại giữa chừng) được đóng lại là lỗi. */
export async function failInterruptedRuns(prisma: PrismaService, now: Date): Promise<number> {
  const result = await prisma.connectorRun.updateMany({
    where: { status: ConnectorRunStatus.RUNNING, startedAt: { lt: new Date(now.getTime() - LEASE_MS) } },
    data: { status: ConnectorRunStatus.FAILED, finishedAt: now, errorCode: 'INTERRUPTED', errorMessage: 'Lượt lấy bị dừng giữa chừng (máy chủ khởi động lại)' },
  });
  return result.count;
}

const notFound = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';

/**
 * Chạy một lượt. `PREVIEW` chỉ lấy về và xem trước, không ghi, không đổi lịch. `MANUAL`, `SCHEDULED` giữ nguồn (lease)
 * để hai lượt ghi không chồng nhau; nguồn đang bận thì trả `{ busy: true }`.
 */
export async function runConnector(
  prisma: PrismaService,
  connectorId: string,
  trigger: ConnectorRunTrigger,
  actor: Actor,
  deps: RunDeps,
): Promise<RunReport | null> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now();
  const connector = await prisma.datasetConnector.findUnique({ where: { id: connectorId }, include: { dataset: true } });
  if (!connector) return null;
  const writes = trigger !== ConnectorRunTrigger.PREVIEW;
  if (writes) {
    const claimed = await prisma.datasetConnector.updateMany({
      where: { id: connector.id, OR: [{ leaseUntil: null }, { leaseUntil: { lt: startedAt } }] },
      data: { leaseUntil: new Date(startedAt.getTime() + LEASE_MS) },
    });
    if (claimed.count !== 1) return { busy: true };
  }
  const context: TemplateContext = { now: startedAt, lastSuccessAt: connector.lastSuccessAt };
  const person = actor.id === SYSTEM_ACTOR.id ? null : actor;
  let released = false;
  try {
    const run = await prisma.connectorRun.create({
      data: {
        connectorId: connector.id,
        datasetId: connector.datasetId,
        trigger,
        status: ConnectorRunStatus.RUNNING,
        source: describeSource(connector.kind, connector.endpoint, context),
        actorId: person?.id ?? null,
        actorName: person?.fullName ?? null,
        startedAt,
      },
    });
    const detail: Record<string, Prisma.InputJsonValue> = {};
    let received = 0;
    let written = 0;
    let errorCount = 0;
    let httpStatus: number | undefined;
    let phase: 'fetch' | 'write' = 'fetch';
    let preview: ConnectorPreview | undefined;
    let outcome: WriteOutcome | undefined;
    let recomputed: RecomputeOutcome[] | undefined;
    let failure: Failure | null = null;
    try {
      const columns = asColumns(connector.dataset.columns);
      const parsed = validateConnectorConfig(storedConfigInput(connector), columns, hostPolicy(deps.env));
      if (!parsed.ok) throw new ConnectorError('CONFIG', `Cấu hình nguồn không còn khớp: ${parsed.errors.join(' ')}`);
      const config = parsed.config;
      const collected = await collect(config, deps, context);
      httpStatus = collected.httpStatus;
      received = collected.records.length;
      if (collected.signed) detail.signed = true;
      const records = mapRecords(columns, collected.records, config.mapping);
      const blank = (value: unknown) => value === null || value === undefined || value === '';
      if (records.length && records.every(item => !item.errors?.length && Object.values(item.values).every(blank))) {
        throw new ConnectorError('MAPPING', 'Ánh xạ không lấy được giá trị nào từ bản ghi nguồn; kiểm tra tên trường');
      }
      const check = checkRecords(columns, records, { keyColumns: config.mapping.keyColumns });
      errorCount = check.invalid;
      preview = { ...check.preview, fields: fieldPaths(collected.records[0]?.value), signed: collected.signed, manualMatches: 0 };
      if (check.invalid) {
        detail.rowErrors = check.preview.errors.slice(0, 20) as unknown as Prisma.InputJsonValue;
        throw new DatasetIntakeError('ROW_ERRORS', `Có ${check.invalid} bản ghi lỗi; không ghi bản ghi nào`);
      }
      const keyColumns = config.mapping.keyColumns ?? [];
      if (!writes && keyColumns.length) {
        const keys = new Set(check.rows.flatMap(item => (item.key === undefined ? [] : [item.key])));
        preview.manualMatches = (await manualRowsByKey(prisma, connector.dataset.id, keyColumns, keys)).size;
      }
      if (writes) {
        phase = 'write';
        outcome = await writeRecords(prisma, connector.dataset, actor, check.rows, {
          mode: config.mapping.mode,
          sourceRunId: run.id,
          keyColumns,
          auditAction: 'DATASET_SYNCED',
          auditMetadata: result => ({
            code: connector.dataset.code,
            trigger,
            connectorKind: connector.kind,
            totalRows: check.rows.length,
            createdRows: result.created,
            changedRows: result.updated,
            unchangedRows: result.unchanged,
            removedRows: result.removed,
            ...(result.adopted ? { adoptedRows: result.adopted } : {}),
          }),
        });
        written = outcome.created + outcome.updated;
        Object.assign(detail, { mode: config.mapping.mode, created: outcome.created, updated: outcome.updated, unchanged: outcome.unchanged, removed: outcome.removed });
        if (outcome.adopted) detail.adopted = outcome.adopted;
        if (outcome.created || outcome.updated || outcome.removed) {
          try {
            recomputed = await recomputeTargets(prisma, actor, { datasetCode: connector.dataset.code });
            detail.recomputed = recomputed.filter(item => item.changed).length;
          } catch {
            detail.recomputeFailed = true;
          }
        }
      }
    } catch (error) {
      failure = classify(error, phase);
    }
    const finishedAt = now();
    const status = failure ? ConnectorRunStatus.FAILED : ConnectorRunStatus.SUCCEEDED;
    let saved = { ...run };
    try {
      saved = await prisma.connectorRun.update({
        where: { id: run.id },
        data: {
          status,
          finishedAt,
          receivedCount: received,
          writtenCount: written,
          errorCount,
          errorCode: failure?.code ?? null,
          errorMessage: failure?.message.slice(0, 1000) ?? null,
          httpStatus: failure?.httpStatus ?? httpStatus ?? null,
          detail: Object.keys(detail).length ? detail : Prisma.DbNull,
        },
      });
    } catch (error) {
      if (!notFound(error)) throw error;
    }
    if (writes) {
      const failures = failure ? connector.failureCount + 1 : 0;
      const cycle = connector.scheduleEnabled ? parseUpdateCycle(connector.dataset.updateCycle) : null;
      const planned = !cycle ? null : failure ? retryAt(finishedAt, failures, failure.retryAfter) : nextRunAt(cycle, finishedAt, startedAt);
      try {
        await prisma.datasetConnector.update({
          where: { id: connector.id },
          data: {
            lastRunAt: startedAt,
            lastStatus: status,
            ...(failure ? {} : { lastSuccessAt: startedAt }),
            failureCount: failures,
            nextRunAt: planned,
            leaseUntil: null,
          },
        });
        released = true;
        await pruneRuns(prisma, connector.id);
      } catch (error) {
        if (!notFound(error)) throw error;
        released = true;
      }
    }
    return { busy: false, run: runView(saved), ...(preview ? { preview } : {}), ...(outcome ? { outcome } : {}), ...(recomputed ? { recomputed } : {}) };
  } finally {
    if (writes && !released) {
      await prisma.datasetConnector.updateMany({ where: { id: connector.id }, data: { leaseUntil: null } }).catch(() => undefined);
    }
  }
}
