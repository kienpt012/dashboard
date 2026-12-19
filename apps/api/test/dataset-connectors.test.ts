import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConnectorKind, ConnectorRunStatus, ConnectorRunTrigger, Prisma, Role } from '@prisma/client';
import ExcelJS from 'exceljs';
import { type Actor, SYSTEM_ACTOR } from '../src/access';
import { DatasetsController } from '../src/datasets';
import type { PrismaService } from '../src/prisma.service';
import { RateLimitService } from '../src/rate-limit';
import { TokenCache } from '../src/connectors/auth';
import { ConnectorsController } from '../src/connectors/controller';
import { createTransport, hostPolicy } from '../src/connectors/http';
import { LEASE_MS, type RunDeps, runConnector, type RunReport } from '../src/connectors/run';
import { ConnectorWorker } from '../src/connectors/worker';

// Kiểm thử nguồn kết nối với máy chủ giả lập chạy tại 127.0.0.1 (không gọi hệ thống thật) và CSDL giả có giao dịch:
// lỗi trong giao dịch trả toàn bộ dữ liệu về trạng thái trước đó, như PostgreSQL.

// ───────────────────────────── CSDL giả ─────────────────────────────

type Rec = Record<string, any>;

const ADMIN: Actor = { id: 'admin-1', username: 'admin', fullName: 'Quản trị viên', role: Role.ADMIN, isActive: true, departmentId: null };
const adminRequest = { user: ADMIN };

const COLUMNS = [
  { key: 'ma_ho_so', label: 'Mã hồ sơ', type: 'text', required: true },
  { key: 'linh_vuc', label: 'Lĩnh vực', type: 'text' },
  { key: 'ngay_tiep_nhan', label: 'Ngày tiếp nhận', type: 'date', required: true },
  { key: 'so_ngay_xu_ly', label: 'Số ngày xử lý', type: 'number' },
  { key: 'trang_thai', label: 'Trạng thái', type: 'enum', options: ['Đúng hạn', 'Trễ hạn', 'Đang xử lý'] },
  { key: 'truc_tuyen', label: 'Nộp trực tuyến', type: 'boolean' },
];

function matchValue(actual: unknown, condition: any): boolean {
  if (condition === null) return actual === null || actual === undefined;
  if (condition instanceof Date) return actual instanceof Date && actual.getTime() === condition.getTime();
  if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
    if ('not' in condition) return !matchValue(actual, condition.not);
    if ('in' in condition) return condition.in.some((item: unknown) => matchValue(actual, item));
    if ('lt' in condition) return actual !== null && actual !== undefined && (actual as any) < condition.lt;
    if ('lte' in condition) return actual !== null && actual !== undefined && (actual as any) <= condition.lte;
  }
  return actual === condition;
}

class FakeDb {
  datasets: Rec[] = [];
  connectors: Rec[] = [];
  runs: Rec[] = [];
  rows: Rec[] = [];
  audits: Rec[] = [];
  transactions: unknown[] = [];
  failures: { model: string; op: string; error: unknown }[] = [];
  private sequence = 0;

  private nextId(prefix: string) {
    this.sequence += 1;
    return `${prefix}-${this.sequence}`;
  }

  private fail(model: string, op: string) {
    const index = this.failures.findIndex(item => item.model === model && item.op === op);
    if (index >= 0) throw this.failures.splice(index, 1)[0].error;
  }

  private where(record: Rec, where: Rec | undefined, model?: string): boolean {
    if (!where) return true;
    return Object.entries(where).every(([key, condition]) => {
      if (key === 'OR') return (condition as Rec[]).some(item => this.where(record, item, model));
      if (key === 'rows' && model === 'run') return !this.rows.some(row => row.sourceRunId === record.id);
      return matchValue(record[key], condition);
    });
  }

  private apply(record: Rec, data: Rec) {
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === 'object' && 'increment' in value) record[key] += value.increment;
      else if (value === Prisma.DbNull || value === Prisma.JsonNull) record[key] = null;
      else record[key] = structuredClone(value);
    }
    if ('updatedAt' in record) record.updatedAt = new Date();
  }

  private snapshot() {
    return structuredClone({ datasets: this.datasets, connectors: this.connectors, runs: this.runs, rows: this.rows, audits: this.audits });
  }

  async $transaction(fn: (tx: FakeDb) => Promise<unknown>, options?: unknown) {
    this.transactions.push(options);
    const before = this.snapshot();
    try {
      return await fn(this);
    } catch (error) {
      Object.assign(this, before);
      throw error;
    }
  }

  addDataset(input: Partial<Rec> = {}) {
    const dataset = {
      id: this.nextId('dataset'), code: 'ho_so_mot_cua', name: 'Hồ sơ thủ tục hành chính', description: null, columns: COLUMNS,
      ownerDepartmentId: null, updateCycle: 'Hằng tháng, ngày 20', sourceSystem: 'Hệ thống thông tin giải quyết TTHC', collectionGuide: null,
      lastDataAt: null, version: 1, createdById: ADMIN.id, createdAt: new Date(), updatedAt: new Date(), ...input,
    };
    this.datasets.push(dataset);
    return dataset;
  }

  addConnector(datasetId: string, input: Rec) {
    const connector = {
      id: this.nextId('connector'), datasetId, kind: input.kind, endpoint: input.endpoint, format: input.format ?? 'auto',
      request: input.request ?? null, auth: input.auth ?? null, credentialKey: input.credentialKey ?? null, mapping: input.mapping,
      scheduleEnabled: input.scheduleEnabled ?? false, nextRunAt: input.nextRunAt ?? null, leaseUntil: input.leaseUntil ?? null,
      lastRunAt: null, lastStatus: null, lastSuccessAt: input.lastSuccessAt ?? null, failureCount: input.failureCount ?? 0, version: 1,
      createdById: ADMIN.id, updatedById: ADMIN.id, createdAt: new Date(), updatedAt: new Date(),
    };
    this.connectors.push(connector);
    return connector;
  }

  addRow(datasetId: string, data: Rec, extra: Partial<Rec> = {}) {
    const row = {
      id: this.nextId('row'), datasetId, data, version: 1, createdById: ADMIN.id, updatedById: null, sourceRunId: null, sourceKey: null,
      createdAt: new Date(), updatedAt: new Date(), ...extra,
    };
    this.rows.push(row);
    return row;
  }

  private withDataset(connector: Rec, include?: Rec) {
    const result: Rec = structuredClone(connector);
    if (include?.dataset) result.dataset = structuredClone(this.datasets.find(item => item.id === connector.datasetId));
    if (include?.runs) result.runs = this.runs.filter(run => run.connectorId === connector.id).sort((a, b) => b.startedAt - a.startedAt).slice(0, include.runs.take ?? 1);
    return result;
  }

  dataset = {
    findUnique: async ({ where, include }: Rec) => {
      const found = this.datasets.find(item => (where.id ? item.id === where.id : item.code === where.code));
      if (!found) return null;
      const result: Rec = structuredClone(found);
      if (include?.ownerDepartment) result.ownerDepartment = null;
      if (include?.connector) {
        const connector = this.connectors.find(item => item.datasetId === found.id);
        result.connector = connector ? structuredClone(connector) : null;
      }
      return result;
    },
    findMany: async ({ where }: Rec) => this.datasets.filter(item => this.where(item, where)).map(item => structuredClone(item)),
    update: async ({ where, data }: Rec) => {
      const found = this.datasets.find(item => item.id === where.id);
      if (!found) throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' });
      this.apply(found, data);
      return structuredClone(found);
    },
  };

  datasetConnector = {
    findUnique: async ({ where, include }: Rec) => {
      const found = this.connectors.find(item => (where.id ? item.id === where.id : item.datasetId === where.datasetId));
      return found ? this.withDataset(found, include) : null;
    },
    findMany: async ({ where, take, include, select }: Rec) => {
      const found = this.connectors.filter(item => this.where(item, where)).sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0)).slice(0, take ?? 1000);
      if (select?.dataset) return found.map(item => ({ id: item.id, dataset: { code: this.datasets.find(d => d.id === item.datasetId)?.code } }));
      return found.map(item => this.withDataset(item, include));
    },
    create: async ({ data }: Rec) => this.addConnector(data.datasetId, data),
    update: async ({ where, data }: Rec) => {
      this.fail('datasetConnector', 'update');
      const found = this.connectors.find(item => item.id === where.id);
      if (!found) throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' });
      this.apply(found, data);
      return structuredClone(found);
    },
    updateMany: async ({ where, data }: Rec) => {
      const found = this.connectors.filter(item => this.where(item, where));
      for (const item of found) this.apply(item, data);
      return { count: found.length };
    },
    deleteMany: async ({ where }: Rec) => {
      const before = this.connectors.length;
      const removed = this.connectors.filter(item => this.where(item, where)).map(item => item.id);
      this.connectors = this.connectors.filter(item => !removed.includes(item.id));
      this.runs = this.runs.filter(run => !removed.includes(run.connectorId));
      return { count: before - this.connectors.length };
    },
  };

  connectorRun = {
    create: async ({ data }: Rec) => {
      const run = {
        id: this.nextId('run'), status: ConnectorRunStatus.RUNNING, actorId: null, actorName: null, startedAt: new Date(), finishedAt: null,
        receivedCount: 0, writtenCount: 0, errorCount: 0, errorCode: null, errorMessage: null, httpStatus: null, detail: null, ...data,
      };
      this.runs.push(run);
      return structuredClone(run);
    },
    update: async ({ where, data }: Rec) => {
      const found = this.runs.find(item => item.id === where.id);
      if (!found) throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' });
      this.apply(found, data);
      return structuredClone(found);
    },
    updateMany: async ({ where, data }: Rec) => {
      const found = this.runs.filter(item => this.where(item, where, 'run'));
      for (const item of found) this.apply(item, data);
      return { count: found.length };
    },
    findMany: async ({ where, skip, take }: Rec) =>
      this.runs.filter(item => this.where(item, where, 'run')).sort((a, b) => b.startedAt - a.startedAt).slice(skip ?? 0, (skip ?? 0) + (take ?? 1000)).map(item => structuredClone(item)),
    count: async ({ where }: Rec) => this.runs.filter(item => this.where(item, where, 'run')).length,
    deleteMany: async ({ where }: Rec) => {
      const before = this.runs.length;
      this.runs = this.runs.filter(item => !this.where(item, where, 'run'));
      return { count: before - this.runs.length };
    },
  };

  datasetRow = {
    findMany: async ({ where }: Rec) => this.rows.filter(item => this.where(item, where)).map(item => structuredClone(item)),
    findFirst: async ({ where }: Rec) => {
      const found = this.rows.find(item => this.where(item, where));
      return found ? structuredClone(found) : null;
    },
    count: async ({ where }: Rec) => this.rows.filter(item => this.where(item, where)).length,
    createMany: async ({ data }: Rec) => {
      this.fail('datasetRow', 'createMany');
      for (const item of data as Rec[]) {
        if (item.sourceKey && this.rows.some(row => row.datasetId === item.datasetId && row.sourceKey === item.sourceKey)) {
          throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' });
        }
        this.addRow(item.datasetId, item.data, { createdById: item.createdById, sourceRunId: item.sourceRunId ?? null, sourceKey: item.sourceKey ?? null });
      }
      return { count: (data as Rec[]).length };
    },
    updateMany: async ({ where, data }: Rec) => {
      this.fail('datasetRow', 'updateMany');
      const found = this.rows.filter(item => this.where(item, where));
      for (const item of found) this.apply(item, data);
      return { count: found.length };
    },
    update: async ({ where, data }: Rec) => {
      const found = this.rows.find(item => item.id === where.id)!;
      this.apply(found, data);
      return structuredClone(found);
    },
    deleteMany: async ({ where }: Rec) => {
      const before = this.rows.length;
      this.rows = this.rows.filter(item => !this.where(item, where));
      return { count: before - this.rows.length };
    },
  };

  auditLog = {
    create: async ({ data }: Rec) => {
      this.audits.push(structuredClone(data));
      return data;
    },
  };

  target = { findMany: async () => [] };
}

const asPrisma = (db: FakeDb) => db as unknown as PrismaService;

// ───────────────────────────── Máy chủ giả lập ─────────────────────────────

interface Seen { method: string; url: string; headers: IncomingHttpHeaders; body: string }

async function serve(handler: (request: Seen, response: ServerResponse) => void) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const entry = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      seen.push(entry);
      handler(entry, res);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

function reply(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const CLIENT_ID = 'ioc-laithieu';
const CLIENT_SECRET = 'lgsp-client-secret-0f9c';
const API_KEY = 'dvc-api-key-77ab';

const LGSP_RECORDS = [
  { MaHoSo: 'H01.01-261201-0001', LinhVuc: 'Hộ tịch', NgayTiepNhan: '2026-12-01T08:15:00+07:00', SoNgayXuLy: '3', TrangThai: '1', TrucTuyen: true },
  { MaHoSo: 'H01.01-261202-0002', LinhVuc: 'Đất đai', NgayTiepNhan: '2026-12-01T20:30:00Z', SoNgayXuLy: 7.5, TrangThai: '2', TrucTuyen: false },
  { MaHoSo: 'H01.01-261203-0003', LinhVuc: 'Chứng thực', NgayTiepNhan: '03/12/2026', SoNgayXuLy: '1.5', TrangThai: '3', TrucTuyen: 'true' },
];

const LGSP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ns2:KetQuaTraCuu xmlns:ns2="urn:lgsp:hoso:v1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
  <ns2:DanhSachHoSo>
    <ns2:HoSo MaHoSo="H01.01-261201-0001">
      <ns2:LinhVuc>Hộ tịch</ns2:LinhVuc><ns2:NgayTiepNhan>20261201</ns2:NgayTiepNhan>
      <ns2:SoNgayXuLy>3</ns2:SoNgayXuLy><ns2:TrangThai>1</ns2:TrangThai><ns2:TrucTuyen>1</ns2:TrucTuyen>
    </ns2:HoSo>
    <ns2:HoSo MaHoSo="H01.01-261202-0002">
      <ns2:LinhVuc xsi:nil="true"/><ns2:NgayTiepNhan>20261202</ns2:NgayTiepNhan>
      <ns2:SoNgayXuLy>7</ns2:SoNgayXuLy><ns2:TrangThai>2</ns2:TrangThai><ns2:TrucTuyen>0</ns2:TrucTuyen>
    </ns2:HoSo>
  </ns2:DanhSachHoSo>
  <ds:Signature><ds:SignedInfo><ds:Reference URI=""/></ds:SignedInfo><ds:SignatureValue>c2lnbmF0dXJl</ds:SignatureValue></ds:Signature>
</ns2:KetQuaTraCuu>`;

const STATUS_MAP = { 1: 'Đúng hạn', 2: 'Trễ hạn', 3: 'Đang xử lý' };

/** LGSP giả: cấp token OAuth 2.0 (client_credentials, mã ứng dụng qua Basic) và API đại diện trả JSON hoặc XML. */
async function lgspServer() {
  const state = {
    issued: 0,
    valid: new Set<string>(),
    expiresIn: 3600 as number | undefined,
    tokenStatus: 200,
    api: 'json' as 'json' | 'xml' | '401' | '429' | '500',
    records: LGSP_RECORDS as Rec[],
  };
  const server = await serve((req, res) => {
    if (req.url === '/oauth2/token' && req.method === 'POST') {
      if (state.tokenStatus !== 200) return reply(res, state.tokenStatus, { error: 'invalid_client' });
      const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
      if (req.headers.authorization !== basic || new URLSearchParams(req.body).get('grant_type') !== 'client_credentials') {
        return reply(res, 401, { error: 'invalid_client' });
      }
      state.issued += 1;
      const token = `lgsp-access-${state.issued}-a1b2c3`;
      state.valid.add(token);
      return reply(res, 200, { access_token: token, token_type: 'bearer', ...(state.expiresIn ? { expires_in: state.expiresIn } : {}) });
    }
    if (req.url.startsWith('/ApiDaiDien/HoSoMotCua')) {
      if (state.api === '429') return reply(res, 429, { message: 'Vượt hạn mức' }, { 'Retry-After': '3600' });
      if (state.api === '500') return reply(res, 500, { message: 'Lỗi hệ thống' });
      const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (state.api === '401' || !state.valid.has(token)) return reply(res, 401, { message: 'Token hết hạn' });
      if (state.api === 'xml') return reply(res, 200, LGSP_XML, { 'Content-Type': 'application/xml; charset=utf-8' });
      return reply(res, 200, { status: 200, message: 'Thành công', data: { total: state.records.length, items: state.records } });
    }
    reply(res, 404, { message: 'Không có dịch vụ' });
  });
  return { ...server, state, apiCalls: () => server.seen.filter(item => item.url.startsWith('/ApiDaiDien')) };
}

function lgspConnector(base: string, extra: Rec = {}) {
  return {
    kind: ConnectorKind.LGSP,
    endpoint: `${base}/ApiDaiDien/HoSoMotCua?tuNgay={{dau_thang:vn}}&denNgay={{hom_nay:vn}}`,
    auth: { type: 'lgsp', tokenUrl: `${base}/oauth2/token` },
    credentialKey: 'LGSP_HCM',
    mapping: {
      recordsPath: 'data.items',
      fields: [
        { column: 'ma_ho_so', source: 'MaHoSo' },
        { column: 'linh_vuc', source: 'LinhVuc' },
        { column: 'ngay_tiep_nhan', source: 'NgayTiepNhan' },
        { column: 'so_ngay_xu_ly', source: 'SoNgayXuLy' },
        { column: 'trang_thai', source: 'TrangThai', map: STATUS_MAP },
        { column: 'truc_tuyen', source: 'TrucTuyen' },
      ],
    },
    ...extra,
  };
}

const ENV = {
  CONNECTOR_ALLOWED_HOSTS: '127.0.0.1',
  CONNECTOR_LGSP_HCM_CLIENT_ID: CLIENT_ID,
  CONNECTOR_LGSP_HCM_CLIENT_SECRET: CLIENT_SECRET,
  CONNECTOR_DVC_API_KEY: API_KEY,
};

function makeDeps(overrides: Partial<RunDeps> & { at?: () => Date } = {}): RunDeps {
  const env = overrides.env ?? ENV;
  return {
    transport: overrides.transport ?? createTransport(hostPolicy(env)),
    tokens: overrides.tokens ?? new TokenCache(),
    env,
    now: overrides.now ?? overrides.at ?? (() => new Date('2026-12-18T03:00:00Z')),
  };
}

function finished(report: RunReport | null) {
  assert.ok(report && !report.busy, 'run should not be busy');
  return report as Extract<RunReport, { busy: false }>;
}

const secretsIn = (value: unknown) => {
  const text = JSON.stringify(value);
  return [CLIENT_ID, CLIENT_SECRET, API_KEY, 'lgsp-access-'].filter(secret => text.includes(secret));
};

// ───────────────────────────── LGSP ─────────────────────────────

test('LGSP: access token is issued with the connection account, reused, and JSON records are written with provenance', async () => {
  const lgsp = await lgspServer();
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const manual = db.addRow(dataset.id, { ma_ho_so: 'NHAP-TAY-01', linh_vuc: 'Khác', ngay_tiep_nhan: '2026-11-30', so_ngay_xu_ly: 1, trang_thai: 'Đúng hạn', truc_tuyen: false });
    const connector = db.addConnector(dataset.id, lgspConnector(lgsp.base));
    const tokens = new TokenCache();

    const first = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ tokens })));
    assert.equal(first.run.status, ConnectorRunStatus.SUCCEEDED);
    assert.deepEqual(
      { received: first.run.receivedCount, written: first.run.writtenCount, errors: first.run.errorCount, code: first.run.errorCode, http: first.run.httpStatus },
      { received: 3, written: 3, errors: 0, code: null, http: 200 },
    );
    assert.equal(first.run.source, `LGSP · ${lgsp.base}/ApiDaiDien/HoSoMotCua`, 'log keeps host and path, not the query');
    assert.equal(first.run.actorName, ADMIN.fullName);

    const tokenRequest = lgsp.seen.find(item => item.url === '/oauth2/token')!;
    assert.equal(tokenRequest.headers['content-type'], 'application/x-www-form-urlencoded');
    const call = lgsp.apiCalls()[0];
    assert.equal(call.headers.authorization, 'Bearer lgsp-access-1-a1b2c3');
    assert.match(call.url, /tuNgay=01%2F12%2F2026&denNgay=18%2F12%2F2026$/);

    const synced = db.rows.filter(row => row.sourceRunId === first.run.id).map(row => row.data);
    assert.deepEqual(synced, [
      { ma_ho_so: 'H01.01-261201-0001', linh_vuc: 'Hộ tịch', ngay_tiep_nhan: '2026-12-01', so_ngay_xu_ly: 3, trang_thai: 'Đúng hạn', truc_tuyen: true },
      { ma_ho_so: 'H01.01-261202-0002', linh_vuc: 'Đất đai', ngay_tiep_nhan: '2026-12-02', so_ngay_xu_ly: 7.5, trang_thai: 'Trễ hạn', truc_tuyen: false },
      { ma_ho_so: 'H01.01-261203-0003', linh_vuc: 'Chứng thực', ngay_tiep_nhan: '2026-12-03', so_ngay_xu_ly: 1.5, trang_thai: 'Đang xử lý', truc_tuyen: true },
    ]);
    assert.ok(db.rows.some(row => row.id === manual.id && row.sourceRunId === null), 'rows entered by hand stay untouched');
    assert.equal(db.audits.length, 1);
    assert.equal(db.audits[0].action, 'DATASET_SYNCED');
    assert.deepEqual(db.audits[0].metadata, {
      code: 'ho_so_mot_cua', trigger: 'MANUAL', connectorKind: 'LGSP', totalRows: 3, createdRows: 3, changedRows: 0, unchangedRows: 0, removedRows: 0,
    });
    assert.deepEqual(db.transactions.at(-1), { isolationLevel: 'Serializable', maxWait: 10_000, timeout: 60_000 });
    const saved = db.connectors[0];
    assert.equal(saved.lastStatus, ConnectorRunStatus.SUCCEEDED);
    assert.equal(saved.leaseUntil, null);
    assert.equal(saved.failureCount, 0);

    const second = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ tokens })));
    assert.equal(second.run.status, ConnectorRunStatus.SUCCEEDED);
    assert.equal(lgsp.state.issued, 1, 'cached token reused until it expires');
    assert.deepEqual(second.run.detail, { mode: 'replace', created: 3, updated: 0, unchanged: 0, removed: 3, recomputed: 0 });
    assert.equal(db.rows.length, 4, 'replace swaps the rows of the previous run, keeps manual rows');
    assert.deepEqual(secretsIn({ runs: db.runs, audits: db.audits, connectors: db.connectors }), [], 'no secret or token is stored');
  } finally {
    await lgsp.close();
  }
});

test('LGSP: token revoked or expired on the server (401) is renewed once and the call retried', async () => {
  const lgsp = await lgspServer();
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const connector = db.addConnector(dataset.id, lgspConnector(lgsp.base));
    const tokens = new TokenCache();
    finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ tokens })));
    lgsp.state.valid.clear();
    const report = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ tokens })));
    assert.equal(report.run.status, ConnectorRunStatus.SUCCEEDED);
    assert.equal(lgsp.state.issued, 2);
    const calls = lgsp.apiCalls();
    assert.equal(calls.length, 3);
    assert.equal(calls[1].headers.authorization, 'Bearer lgsp-access-1-a1b2c3');
    assert.equal(calls[2].headers.authorization, 'Bearer lgsp-access-2-a1b2c3');
  } finally {
    await lgsp.close();
  }
});

test('LGSP: token is renewed before its declared expiry without a failed call', async () => {
  const lgsp = await lgspServer();
  lgsp.state.expiresIn = 60;
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const connector = db.addConnector(dataset.id, lgspConnector(lgsp.base));
    const tokens = new TokenCache();
    let clock = new Date('2026-12-18T03:00:00Z');
    const deps = makeDeps({ tokens, now: () => clock });
    finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.PREVIEW, ADMIN, deps));
    clock = new Date(clock.getTime() + 20_000);
    finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.PREVIEW, ADMIN, deps));
    assert.equal(lgsp.state.issued, 1, 'still valid after 20 s');
    clock = new Date(clock.getTime() + 25_000);
    finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.PREVIEW, ADMIN, deps));
    assert.equal(lgsp.state.issued, 2, '60 s token is replaced 30 s early');
    assert.equal(lgsp.seen.filter(item => item.url.startsWith('/ApiDaiDien')).length, 3, 'no 401 round trip');
  } finally {
    await lgsp.close();
  }
});

test('LGSP: XML response with namespaces and digital signature block is read; preview writes nothing', async () => {
  const lgsp = await lgspServer();
  lgsp.state.api = 'xml';
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const connector = db.addConnector(dataset.id, lgspConnector(lgsp.base, {
      format: 'xml',
      mapping: {
        recordsPath: 'KetQuaTraCuu.DanhSachHoSo.HoSo',
        fields: [
          { column: 'ma_ho_so', source: '@MaHoSo' },
          { column: 'linh_vuc', source: 'LinhVuc' },
          { column: 'ngay_tiep_nhan', source: 'NgayTiepNhan' },
          { column: 'so_ngay_xu_ly', source: 'SoNgayXuLy' },
          { column: 'trang_thai', source: 'TrangThai', map: STATUS_MAP },
          { column: 'truc_tuyen', source: 'TrucTuyen' },
        ],
      },
    }));
    const report = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.PREVIEW, ADMIN, makeDeps()));
    assert.equal(report.run.status, ConnectorRunStatus.SUCCEEDED);
    assert.equal(report.run.trigger, ConnectorRunTrigger.PREVIEW);
    assert.equal(lgsp.apiCalls()[0].headers.accept, 'application/xml, text/xml');
    assert.ok(report.preview);
    assert.equal(report.preview.signed, true);
    assert.deepEqual(report.run.detail, { signed: true });
    assert.deepEqual(report.preview.sample, [
      { ma_ho_so: 'H01.01-261201-0001', linh_vuc: 'Hộ tịch', ngay_tiep_nhan: '2026-12-01', so_ngay_xu_ly: 3, trang_thai: 'Đúng hạn', truc_tuyen: true },
      { ma_ho_so: 'H01.01-261202-0002', linh_vuc: null, ngay_tiep_nhan: '2026-12-02', so_ngay_xu_ly: 7, trang_thai: 'Trễ hạn', truc_tuyen: false },
    ]);
    assert.deepEqual(report.preview.fields, ['@MaHoSo', 'LinhVuc', 'NgayTiepNhan', 'SoNgayXuLy', 'TrangThai', 'TrucTuyen']);
    assert.equal(report.run.writtenCount, 0);
    assert.equal(db.rows.length, 0);
    assert.equal(db.audits.length, 0);
    assert.equal(db.connectors[0].lastRunAt, null, 'preview does not move the schedule');
    assert.equal(db.transactions.length, 0);
  } finally {
    await lgsp.close();
  }
});

test('LGSP: rejected connection account, persistent 401, 429 and 500 are logged with their codes and nothing is written', async () => {
  const lgsp = await lgspServer();
  try {
    const db = new FakeDb();
    const dataset = db.addDataset({ updateCycle: 'Hằng ngày' });
    db.addRow(dataset.id, { ma_ho_so: 'CU-01', linh_vuc: null, ngay_tiep_nhan: '2026-11-01', so_ngay_xu_ly: null, trang_thai: null, truc_tuyen: null }, { sourceRunId: 'run-old', sourceKey: null });
    const connector = db.addConnector(dataset.id, lgspConnector(lgsp.base, { scheduleEnabled: true, lastSuccessAt: new Date('2026-12-17T01:00:00Z') }));
    const at = new Date('2026-12-18T03:00:00Z');
    const run = async () => finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.SCHEDULED, SYSTEM_ACTOR, makeDeps({ now: () => at }))).run;

    lgsp.state.tokenStatus = 401;
    const rejected = await run();
    assert.deepEqual([rejected.status, rejected.errorCode, rejected.httpStatus], [ConnectorRunStatus.FAILED, 'TOKEN_FAILED', 401]);
    assert.match(rejected.errorMessage!, /từ chối tài khoản kết nối/);
    assert.equal(db.connectors[0].failureCount, 1);
    assert.equal(db.connectors[0].nextRunAt.toISOString(), '2026-12-18T03:15:00.000Z', 'retry in 15 minutes');

    lgsp.state.tokenStatus = 200;
    lgsp.state.api = '401';
    const unauthorized = await run();
    assert.deepEqual([unauthorized.errorCode, unauthorized.httpStatus], ['UNAUTHORIZED', 401]);
    assert.equal(lgsp.state.issued, 2, 'one fresh token is tried before giving up');
    assert.equal(db.connectors[0].failureCount, 2);
    assert.equal(db.connectors[0].nextRunAt.toISOString(), '2026-12-18T03:30:00.000Z');

    lgsp.state.api = '429';
    const limited = await run();
    assert.deepEqual([limited.errorCode, limited.httpStatus], ['RATE_LIMITED', 429]);
    assert.equal(db.connectors[0].nextRunAt.toISOString(), '2026-12-18T04:00:00.000Z', 'Retry-After: 3600 is honoured');

    lgsp.state.api = '500';
    const broken = await run();
    assert.deepEqual([broken.errorCode, broken.httpStatus], ['SOURCE_ERROR', 500]);
    assert.equal(db.connectors[0].failureCount, 4);
    assert.equal(db.connectors[0].lastStatus, ConnectorRunStatus.FAILED);
    assert.equal(db.connectors[0].lastSuccessAt.toISOString(), '2026-12-17T01:00:00.000Z');

    lgsp.state.api = 'json';
    const recovered = await run();
    assert.equal(recovered.status, ConnectorRunStatus.SUCCEEDED);
    assert.equal(db.connectors[0].failureCount, 0);
    assert.equal(db.connectors[0].nextRunAt.toISOString(), '2026-12-18T17:00:00.000Z', 'next day 00:00 Vietnam time');
    assert.equal(recovered.actorName, null, 'scheduled runs are not attributed to a person');

    assert.equal(db.runs.length, 5);
    assert.deepEqual(db.audits.map(item => item.action), ['DATASET_SYNCED']);
    assert.deepEqual(secretsIn({ runs: db.runs, connectors: db.connectors, audits: db.audits }), []);
  } finally {
    await lgsp.close();
  }
});

// ───────────────────────────── API trực tiếp ─────────────────────────────

test('direct API: key header, POST body template and pagination', async () => {
  const pages: Rec[][] = [
    [{ ma: 'D-01', ngay: '2026-12-01', tt: '1' }, { ma: 'D-02', ngay: '2026-12-02', tt: '2' }],
    [{ ma: 'D-03', ngay: '2026-12-03', tt: '1' }, { ma: 'D-04', ngay: '2026-12-04', tt: '3' }],
    [{ ma: 'D-05', ngay: 'ngày không rõ', tt: '1' }],
  ];
  const server = await serve((req, res) => {
    if (req.headers['x-api-key'] !== API_KEY) return reply(res, 401, {});
    const page = Number(new URL(req.url, 'http://x').searchParams.get('trang'));
    reply(res, 200, { ketQua: pages[page - 1] ?? [] });
  });
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const connector = db.addConnector(dataset.id, {
      kind: ConnectorKind.API,
      endpoint: `${server.base}/api/v1/ho-so`,
      request: {
        method: 'POST',
        headers: { 'X-Don-Vi': 'LAI_THIEU' },
        body: '{"tuNgay":"{{dau_thang}}","denNgay":"{{hom_nay}}","donVi":"Phường Lái Thiêu"}',
        pagination: { param: 'trang', start: 1, sizeParam: 'soBanGhi', size: 2, maxPages: 10 },
      },
      auth: { type: 'header', header: 'X-API-Key' },
      credentialKey: 'DVC',
      mapping: {
        recordsPath: 'ketQua',
        fields: [
          { column: 'ma_ho_so', source: 'ma' },
          { column: 'ngay_tiep_nhan', source: 'ngay' },
          { column: 'trang_thai', source: 'tt', map: STATUS_MAP },
          { column: 'linh_vuc', value: 'Hộ tịch' },
        ],
      },
    });
    const report = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.equal(server.seen.length, 3, 'third page is shorter than the page size: last page');
    assert.deepEqual(server.seen.map(item => new URL(item.url, 'http://x').search), ['?trang=1&soBanGhi=2', '?trang=2&soBanGhi=2', '?trang=3&soBanGhi=2']);
    assert.equal(server.seen[0].method, 'POST');
    assert.equal(server.seen[0].headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(server.seen[0].headers['x-don-vi'], 'LAI_THIEU');
    assert.deepEqual(JSON.parse(server.seen[0].body), { tuNgay: '2026-12-01', denNgay: '2026-12-18', donVi: 'Phường Lái Thiêu' });

    assert.equal(report.run.status, ConnectorRunStatus.FAILED);
    assert.equal(report.run.errorCode, 'ROW_ERRORS');
    assert.deepEqual([report.run.receivedCount, report.run.writtenCount, report.run.errorCount], [5, 0, 1]);
    assert.deepEqual(report.run.detail, { rowErrors: [{ line: 5, errors: ['Giá trị cột «Ngày tiếp nhận» không hợp lệ.'] }] });
    assert.equal(db.rows.length, 0, 'a single bad record stops the whole run, as with Excel import');
    assert.equal(db.audits.length, 0);

    pages[2] = [{ ma: 'D-05', ngay: '05/12/2026', tt: '1' }];
    const fixed = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.equal(fixed.run.status, ConnectorRunStatus.SUCCEEDED);
    assert.deepEqual(db.rows.map(row => [row.data.ma_ho_so, row.data.linh_vuc, row.data.trang_thai]), [
      ['D-01', 'Hộ tịch', 'Đúng hạn'], ['D-02', 'Hộ tịch', 'Trễ hạn'], ['D-03', 'Hộ tịch', 'Đúng hạn'], ['D-04', 'Hộ tịch', 'Đang xử lý'], ['D-05', 'Hộ tịch', 'Đúng hạn'],
    ]);
  } finally {
    await server.close();
  }
});

test('direct API: key in query string and bearer token never reach the run log; redirects are refused', async () => {
  let mode: 'query' | 'bearer' | 'redirect' = 'query';
  const server = await serve((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (mode === 'redirect') return reply(res, 302, {}, { Location: 'http://169.254.169.254/latest/meta-data' });
    const ok = mode === 'query' ? url.searchParams.get('apikey') === API_KEY : req.headers.authorization === `Bearer ${API_KEY}`;
    if (!ok) return reply(res, 401, {});
    reply(res, 200, [{ 'Mã hồ sơ': 'Q-01', 'Ngày tiếp nhận': '2026-12-10' }]);
  });
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const env = { ...ENV, CONNECTOR_DVC_TOKEN: API_KEY };
    const query = db.addConnector(dataset.id, {
      kind: ConnectorKind.API, endpoint: `${server.base}/du-lieu?nam={{nam}}`, auth: { type: 'query', param: 'apikey' }, credentialKey: 'DVC', mapping: { fields: [] },
    });
    const first = finished(await runConnector(asPrisma(db), query.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ env })));
    assert.equal(first.run.status, ConnectorRunStatus.SUCCEEDED, first.run.errorMessage ?? '');
    assert.match(server.seen[0].url, /^\/du-lieu\?nam=2026&apikey=dvc-api-key-77ab$/);
    assert.equal(first.run.source, `API · ${server.base}/du-lieu`);
    assert.deepEqual(db.rows.map(row => row.data.ma_ho_so), ['Q-01'], 'fields matched by column label');

    mode = 'bearer';
    db.connectors[0].auth = { type: 'bearer' };
    const second = finished(await runConnector(asPrisma(db), query.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ env })));
    assert.equal(second.run.status, ConnectorRunStatus.SUCCEEDED);

    mode = 'redirect';
    const third = finished(await runConnector(asPrisma(db), query.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ env })));
    assert.deepEqual([third.run.errorCode, third.run.httpStatus], ['REDIRECT', 302]);
    assert.equal(server.seen.length, 3, 'redirect target was not followed');
    assert.deepEqual(secretsIn({ runs: db.runs, audits: db.audits }), []);
  } finally {
    await server.close();
  }
});

test('direct API: upsert by key updates changed rows, keeps unchanged ones and adds new ones', async () => {
  let records: Rec[] = [
    { ma: 'U-01', ngay: '2026-12-01', tt: '1' },
    { ma: 'U-02', ngay: '2026-12-02', tt: '3' },
    { ma: 'U-03', ngay: '2026-12-03', tt: '3' },
  ];
  const server = await serve((_req, res) => reply(res, 200, { data: records }));
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const connector = db.addConnector(dataset.id, {
      kind: ConnectorKind.API,
      endpoint: `${server.base}/ho-so`,
      mapping: {
        recordsPath: 'data', mode: 'upsert', keyColumns: ['ma_ho_so'],
        fields: [{ column: 'ma_ho_so', source: 'ma' }, { column: 'ngay_tiep_nhan', source: 'ngay' }, { column: 'trang_thai', source: 'tt', map: STATUS_MAP }],
      },
    });
    const first = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.deepEqual(first.outcome, { created: 3, updated: 0, unchanged: 0, removed: 0, adopted: 0 });
    assert.deepEqual(db.rows.map(row => row.sourceKey), ['["U-01"]', '["U-02"]', '["U-03"]']);

    records = [
      { ma: 'U-01', ngay: '2026-12-01', tt: '1' },
      { ma: 'U-02', ngay: '2026-12-02', tt: '1' },
      { ma: 'U-04', ngay: '2026-12-04', tt: '3' },
    ];
    const second = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.deepEqual(second.outcome, { created: 1, updated: 1, unchanged: 1, removed: 0, adopted: 0 });
    assert.equal(second.run.writtenCount, 2);
    const byKey = new Map(db.rows.map(row => [row.data.ma_ho_so, row]));
    assert.equal(byKey.get('U-02')!.data.trang_thai, 'Đúng hạn');
    assert.equal(byKey.get('U-02')!.version, 2);
    assert.equal(byKey.get('U-02')!.sourceRunId, second.run.id);
    assert.equal(byKey.get('U-01')!.version, 1);
    assert.equal(byKey.get('U-01')!.sourceRunId, first.run.id, 'unchanged row keeps its original run');
    assert.ok(byKey.has('U-03'), 'upsert does not delete rows missing from the source');
    assert.equal(db.rows.length, 4);

    records = [{ ma: 'U-05', ngay: '2026-12-05', tt: '1' }, { ma: 'U-05', ngay: '2026-12-06', tt: '2' }];
    const duplicate = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.equal(duplicate.run.errorCode, 'ROW_ERRORS');
    assert.deepEqual(duplicate.run.detail, { rowErrors: [{ line: 2, errors: ['Trùng khoá với dòng 1.'] }] });
  } finally {
    await server.close();
  }
});

test('rows entered by hand with the same key are taken over by the source instead of duplicated; preview counts them', async () => {
  const records: Rec[] = [
    { ma: 'M-01', ngay: '2026-11-01', tt: '1' },
    { ma: 'M-02', ngay: '2026-11-02', tt: '2' },
    { ma: 'M-03', ngay: '2026-11-03', tt: '1' },
  ];
  const server = await serve((_req, res) => reply(res, 200, { data: records }));
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const changed = db.addRow(dataset.id, { ma_ho_so: 'M-01', ngay_tiep_nhan: '2026-11-01', trang_thai: 'Trễ hạn' });
    const same = db.addRow(dataset.id, { ma_ho_so: 'M-02', ngay_tiep_nhan: '2026-11-02', trang_thai: 'Trễ hạn' });
    const other = db.addRow(dataset.id, { ma_ho_so: 'M-09', ngay_tiep_nhan: '2026-10-09', trang_thai: 'Đúng hạn' });
    const connector = db.addConnector(dataset.id, {
      kind: ConnectorKind.API,
      endpoint: `${server.base}/ho-so`,
      mapping: {
        recordsPath: 'data', mode: 'replace', keyColumns: ['ma_ho_so'],
        fields: [{ column: 'ma_ho_so', source: 'ma' }, { column: 'ngay_tiep_nhan', source: 'ngay' }, { column: 'trang_thai', source: 'tt', map: STATUS_MAP }],
      },
    });

    const preview = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.PREVIEW, ADMIN, makeDeps()));
    assert.equal(preview.preview!.manualMatches, 2);
    assert.equal(db.rows.length, 3, 'preview writes nothing');
    assert.ok(db.rows.every(row => row.sourceRunId === null));

    const run = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.deepEqual(run.outcome, { created: 1, updated: 1, unchanged: 1, removed: 0, adopted: 2 });
    assert.equal(db.rows.length, 4, 'one row per key: two taken over, one added, the other manual row kept');
    const byKey = new Map(db.rows.map(row => [row.data.ma_ho_so, row]));
    assert.equal(byKey.get('M-01')!.id, changed.id);
    assert.equal(byKey.get('M-01')!.data.trang_thai, 'Đúng hạn');
    assert.equal(byKey.get('M-01')!.version, 2);
    assert.equal(byKey.get('M-01')!.sourceRunId, run.run.id);
    assert.equal(byKey.get('M-01')!.sourceKey, '["M-01"]');
    assert.equal(byKey.get('M-02')!.id, same.id);
    assert.equal(byKey.get('M-02')!.sourceRunId, run.run.id);
    assert.equal(byKey.get('M-09')!.id, other.id);
    assert.equal(byKey.get('M-09')!.sourceRunId, null, 'manual rows with other keys stay manual');
    assert.equal((run.run.detail as Rec).adopted, 2);
    assert.equal(db.audits.find(item => item.action === 'DATASET_SYNCED')!.metadata.adoptedRows, 2);

    const again = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.deepEqual(again.outcome, { created: 3, updated: 0, unchanged: 0, removed: 3, adopted: 0 });
    assert.equal(db.rows.length, 4);
    assert.equal(db.rows.filter(row => row.sourceRunId === null).length, 1);
  } finally {
    await server.close();
  }
});

// ───────────────────────────── Giao dịch ─────────────────────────────

test('write failure inside the transaction rolls everything back and releases the source', async () => {
  const server = await serve((_req, res) => reply(res, 200, [
    { 'Mã hồ sơ': 'T-01', 'Ngày tiếp nhận': '2026-12-01' },
    { 'Mã hồ sơ': 'T-02', 'Ngày tiếp nhận': '2026-12-02' },
  ]));
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const connector = db.addConnector(dataset.id, { kind: ConnectorKind.API, endpoint: `${server.base}/x`, mapping: { fields: [] } });
    db.addRow(dataset.id, { ma_ho_so: 'CU-01', ngay_tiep_nhan: '2026-11-01' }, { sourceRunId: 'run-old' });
    db.addRow(dataset.id, { ma_ho_so: 'CU-02', ngay_tiep_nhan: '2026-11-02' }, { sourceRunId: 'run-old' });
    const before = structuredClone(db.rows);

    db.failures.push({ model: 'datasetRow', op: 'createMany', error: new Error('could not extend file') });
    const failed = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.deepEqual([failed.run.status, failed.run.errorCode, failed.run.writtenCount], [ConnectorRunStatus.FAILED, 'WRITE_FAILED', 0]);
    assert.equal(failed.run.errorMessage, 'Ghi dữ liệu không thành công; giao dịch đã hoàn tác, bảng giữ nguyên');
    assert.deepEqual(db.rows, before, 'rows deleted earlier in the same transaction are back');
    assert.equal(db.audits.length, 0);
    assert.equal(db.datasets[0].lastDataAt, null);
    assert.equal(db.connectors[0].leaseUntil, null);
    assert.equal(db.connectors[0].lastStatus, ConnectorRunStatus.FAILED);

    db.failures.push({ model: 'datasetRow', op: 'createMany', error: new Prisma.PrismaClientKnownRequestError('could not serialize', { code: 'P2034', clientVersion: 'test' }) });
    const conflict = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.equal(conflict.run.errorCode, 'CONFLICT');
    assert.deepEqual(db.rows, before);

    const ok = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.equal(ok.run.status, ConnectorRunStatus.SUCCEEDED);
    assert.deepEqual(db.rows.map(row => row.data.ma_ho_so), ['T-01', 'T-02']);
  } finally {
    await server.close();
  }
});

test('a run that would push the table past 20,000 rows is rolled back', async () => {
  const server = await serve((_req, res) => reply(res, 200, [
    { 'Mã hồ sơ': 'F-01', 'Ngày tiếp nhận': '2026-12-01' },
    { 'Mã hồ sơ': 'F-02', 'Ngày tiếp nhận': '2026-12-02' },
  ]));
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    for (let index = 0; index < 19_999; index += 1) db.addRow(dataset.id, { ma_ho_so: `M-${index}`, ngay_tiep_nhan: '2026-01-01' });
    const connector = db.addConnector(dataset.id, { kind: ConnectorKind.API, endpoint: `${server.base}/x`, mapping: { fields: [] } });
    const report = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps()));
    assert.equal(report.run.errorCode, 'DATASET_FULL');
    assert.equal(db.rows.length, 19_999);
    assert.ok(db.rows.every(row => row.sourceRunId === null));
  } finally {
    await server.close();
  }
});

test('a write run holds the source: a second write waits, a preview still works, a stale lease expires', async () => {
  const server = await serve((_req, res) => reply(res, 200, [{ 'Mã hồ sơ': 'L-01', 'Ngày tiếp nhận': '2026-12-01' }]));
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const at = new Date('2026-12-18T03:00:00Z');
    const connector = db.addConnector(dataset.id, {
      kind: ConnectorKind.API, endpoint: `${server.base}/x`, mapping: { fields: [] }, leaseUntil: new Date(at.getTime() + 10 * 60_000),
    });
    const busy = await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ now: () => at }));
    assert.deepEqual(busy, { busy: true });
    assert.equal(db.runs.length, 0);
    const preview = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.PREVIEW, ADMIN, makeDeps({ now: () => at })));
    assert.equal(preview.run.status, ConnectorRunStatus.SUCCEEDED);
    const later = new Date(at.getTime() + LEASE_MS);
    const report = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ now: () => later })));
    assert.equal(report.run.status, ConnectorRunStatus.SUCCEEDED);
    assert.equal(db.connectors[0].leaseUntil, null);
  } finally {
    await server.close();
  }
});

test('source host outside CONNECTOR_ALLOWED_HOSTS is refused without any request', async () => {
  const server = await serve((_req, res) => reply(res, 200, []));
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const connector = db.addConnector(dataset.id, { kind: ConnectorKind.API, endpoint: `${server.base}/x`, mapping: { fields: [] } });
    const report = finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.MANUAL, ADMIN, makeDeps({ env: {} })));
    assert.equal(report.run.errorCode, 'CONFIG');
    assert.match(report.run.errorMessage!, /CONNECTOR_ALLOWED_HOSTS/);
    assert.equal(server.seen.length, 0);
  } finally {
    await server.close();
  }
});

// ───────────────────────────── Tệp ─────────────────────────────

test('file source: JSON, XML and Excel files inside CONNECTOR_FILE_DIR; paths cannot leave the folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ioc-ketnoi-'));
  try {
    const folder = path.join(root, 'nguon');
    await mkdir(path.join(folder, 'mot-cua'), { recursive: true });
    await writeFile(path.join(root, 'ngoai.json'), JSON.stringify([{ 'Mã hồ sơ': 'NGOAI', 'Ngày tiếp nhận': '2026-12-01' }]));
    await writeFile(path.join(folder, 'mot-cua', 'ho-so-2026-12.json'), `\uFEFF${JSON.stringify({ items: [{ 'Mã hồ sơ': 'J-01', 'Ngày tiếp nhận': '2026-12-01' }] })}`);
    await writeFile(path.join(folder, 'ho-so.xml'), '<DanhSach><HoSo><ma_ho_so>X-01</ma_ho_so><ngay_tiep_nhan>2026-12-02</ngay_tiep_nhan></HoSo></DanhSach>');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Hồ sơ');
    sheet.addRow(['Mã hồ sơ', 'Ngày tiếp nhận', 'Số ngày xử lý']);
    sheet.addRow(['E-01', new Date(Date.UTC(2026, 11, 3)), 2]);
    sheet.addRow(['E-02', '04/12/2026', '1,5']);
    await writeFile(path.join(folder, 'ho-so.xlsx'), Buffer.from(await workbook.xlsx.writeBuffer()));

    const env = { CONNECTOR_FILE_DIR: folder };
    const db = new FakeDb();
    const dataset = db.addDataset();
    const run = async (endpoint: string, mapping: Rec = { fields: [] }) => {
      db.connectors = [];
      const connector = db.addConnector(dataset.id, { kind: ConnectorKind.FILE, endpoint, mapping });
      return finished(await runConnector(asPrisma(db), connector.id, ConnectorRunTrigger.PREVIEW, ADMIN, makeDeps({ env })));
    };

    const json = await run('mot-cua/ho-so-{{nam}}-{{thang}}.json', { recordsPath: 'items', fields: [] });
    assert.equal(json.run.status, ConnectorRunStatus.SUCCEEDED, json.run.errorMessage ?? '');
    assert.equal(json.run.source, 'Tệp mot-cua/ho-so-{{nam}}-{{thang}}.json');
    assert.deepEqual(json.preview!.sample.map(row => row.ma_ho_so), ['J-01']);

    const xml = await run('ho-so.xml', { recordsPath: 'DanhSach.HoSo', fields: [] });
    assert.deepEqual(xml.preview!.sample.map(row => [row.ma_ho_so, row.ngay_tiep_nhan]), [['X-01', '2026-12-02']]);

    const xlsx = await run('ho-so.xlsx');
    assert.equal(xlsx.run.status, ConnectorRunStatus.SUCCEEDED, xlsx.run.errorMessage ?? '');
    assert.deepEqual(xlsx.preview!.sample.map(row => [row.ma_ho_so, row.ngay_tiep_nhan, row.so_ngay_xu_ly]), [['E-01', '2026-12-03', 2], ['E-02', '2026-12-04', 1.5]]);

    const missing = await run('khong-co.json');
    assert.equal(missing.run.errorCode, 'NOT_FOUND');
    const escape = await run('../ngoai.json');
    assert.equal(escape.run.errorCode, 'CONFIG', 'stored configuration is checked again before each run');
    const noFolder = finished(await runConnector(asPrisma(db), db.addConnector(dataset.id, { kind: ConnectorKind.FILE, endpoint: 'ho-so.xml', mapping: { fields: [] } }).id, ConnectorRunTrigger.PREVIEW, ADMIN, makeDeps({ env: {} })));
    assert.equal(noFolder.run.errorCode, 'CONFIG');
    assert.match(noFolder.run.errorMessage!, /CONNECTOR_FILE_DIR/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// ───────────────────────────── Lập lịch ─────────────────────────────

test('scheduler runs due sources as the system, closes interrupted runs and logs no secrets', async () => {
  const lgsp = await lgspServer();
  const saved = { ...process.env };
  Object.assign(process.env, ENV);
  try {
    const db = new FakeDb();
    const dataset = db.addDataset({ updateCycle: 'Hằng tháng, ngày 20' });
    const idle = db.addDataset({ code: 'khac', name: 'Bảng khác' });
    const connector = db.addConnector(dataset.id, lgspConnector(lgsp.base, { scheduleEnabled: true, nextRunAt: new Date(Date.now() - 60_000) }));
    db.addConnector(idle.id, lgspConnector(lgsp.base, { scheduleEnabled: true, nextRunAt: new Date(Date.now() + 86_400_000) }));
    db.runs.push({
      id: 'run-stale', connectorId: connector.id, datasetId: dataset.id, trigger: ConnectorRunTrigger.SCHEDULED, status: ConnectorRunStatus.RUNNING,
      source: 'LGSP', startedAt: new Date(Date.now() - LEASE_MS - 60_000), finishedAt: null, errorCode: null,
    });
    const worker = new ConnectorWorker(asPrisma(db), { get: () => undefined } as any);
    const logs: string[] = [];
    (worker as any).logger = { log: (message: string) => logs.push(message), warn: (message: string) => logs.push(message), error: (message: string) => logs.push(message) };

    assert.equal(await worker.runDue(new Date()), 1);
    const stale = db.runs.find(run => run.id === 'run-stale')!;
    assert.deepEqual([stale.status, stale.errorCode], [ConnectorRunStatus.FAILED, 'INTERRUPTED']);
    const scheduled = db.runs.find(run => run.trigger === ConnectorRunTrigger.SCHEDULED && run.id !== 'run-stale')!;
    assert.equal(scheduled.status, ConnectorRunStatus.SUCCEEDED);
    assert.equal(scheduled.actorId, null);
    assert.equal(db.audits[0].actorId, SYSTEM_ACTOR.id);
    assert.ok(db.connectors[0].nextRunAt > new Date(), 'next period is planned');
    assert.equal(db.connectors[1].lastRunAt, null, 'source not yet due is left alone');
    assert.deepEqual(logs, ['Nguồn kết nối của bảng ho_so_mot_cua: nhận 3, ghi 3']);
    assert.deepEqual(secretsIn(logs), []);
    assert.equal(await worker.runDue(new Date()), 0, 'nothing due any more');
  } finally {
    process.env = saved;
    await lgsp.close();
  }
});

// ───────────────────────────── API quản trị ─────────────────────────────

test('admin API: saving a source validates it, stores no secret and reports only whether variables are set', async () => {
  const saved = { ...process.env };
  process.env.CONNECTOR_ALLOWED_HOSTS = 'lgsp.tphcm.gov.vn';
  process.env.CONNECTOR_LGSP_HCM_CLIENT_ID = CLIENT_ID;
  delete process.env.CONNECTOR_LGSP_HCM_CLIENT_SECRET;
  const db = new FakeDb();
  const rate = new RateLimitService();
  try {
    const dataset = db.addDataset({ updateCycle: 'Sau mỗi kỳ họp' });
    const controller = new ConnectorsController(asPrisma(db), {} as ConnectorWorker, rate);
    const body = {
      kind: ConnectorKind.LGSP,
      endpoint: 'https://lgsp.tphcm.gov.vn/ApiDaiDien/HoSoMotCua',
      auth: { tokenUrl: 'https://lgsp.tphcm.gov.vn/oauth2/token' },
      credentialKey: 'lgsp_hcm',
      mapping: { recordsPath: 'data.items', fields: [{ column: 'ma_ho_so', source: 'MaHoSo' }, { column: 'ngay_tiep_nhan', source: 'NgayTiepNhan' }] },
    };
    await assert.rejects(
      controller.save(adminRequest, dataset.code, { ...body, request: { headers: { Authorization: `Bearer ${CLIENT_SECRET}` } } } as any),
      (error: unknown) => error instanceof BadRequestException && /mã tài khoản kết nối/.test(String((error.getResponse() as Rec).message)),
    );
    assert.equal(db.connectors.length, 0);

    const detail = await controller.save(adminRequest, dataset.code, body as any);
    assert.equal(db.connectors.length, 1);
    assert.equal(db.connectors[0].credentialKey, 'LGSP_HCM');
    assert.equal(db.connectors[0].scheduleEnabled, false, 'new sources start without a schedule');
    assert.deepEqual(detail.connector!.secrets, [
      { name: 'CONNECTOR_LGSP_HCM_CLIENT_ID', required: true, present: true },
      { name: 'CONNECTOR_LGSP_HCM_CLIENT_SECRET', required: true, present: false },
    ]);
    assert.deepEqual(detail.environment, { allowedHosts: ['lgsp.tphcm.gov.vn'], fileDir: false });
    assert.deepEqual(secretsIn(detail), []);
    assert.equal(db.audits.at(-1)!.action, 'DATASET_CONNECTOR_SAVED');

    await assert.rejects(controller.save(adminRequest, dataset.code, { ...body, expectedVersion: 7 } as any), ConflictException);
    await assert.rejects(controller.schedule(adminRequest, dataset.code, { enabled: true, expectedVersion: 1 }), /không có lịch cố định/);
    db.datasets[0].updateCycle = 'Hằng tháng, ngày 20';
    await assert.rejects(controller.schedule(adminRequest, dataset.code, { enabled: true, expectedVersion: 1 }), /CONNECTOR_LGSP_HCM_CLIENT_SECRET/);
    process.env.CONNECTOR_LGSP_HCM_CLIENT_SECRET = CLIENT_SECRET;
    const scheduled = await controller.schedule(adminRequest, dataset.code, { enabled: true, expectedVersion: 1 });
    assert.equal(scheduled.connector!.scheduleEnabled, true);
    assert.ok(scheduled.connector!.nextRunAt instanceof Date);
    assert.equal(scheduled.cycle, 'Mỗi tháng, từ ngày 20');
    await assert.rejects(controller.schedule(adminRequest, dataset.code, { enabled: false, expectedVersion: 1 }), ConflictException);
    await assert.rejects(controller.detail('feedback'), BadRequestException);
    await assert.rejects(controller.remove(adminRequest, dataset.code, '1'), ConflictException);
    assert.deepEqual(await controller.remove(adminRequest, dataset.code, '2'), { ok: true });
    assert.equal(db.connectors.length, 0);
  } finally {
    process.env = saved;
    rate.onModuleDestroy();
  }
});

test('admin API: switching to upsert keys rows already taken from the source; duplicate keys are refused', async () => {
  const saved = { ...process.env };
  process.env.CONNECTOR_ALLOWED_HOSTS = '127.0.0.1';
  const rate = new RateLimitService();
  try {
    const db = new FakeDb();
    const dataset = db.addDataset();
    const base = { kind: ConnectorKind.API, endpoint: 'http://127.0.0.1:9/ho-so', mapping: { fields: [] } };
    const controller = new ConnectorsController(asPrisma(db), {} as ConnectorWorker, rate);
    await controller.save(adminRequest, dataset.code, base as any);
    db.addRow(dataset.id, { ma_ho_so: 'K-01', ngay_tiep_nhan: '2026-12-01' }, { sourceRunId: 'run-a' });
    db.addRow(dataset.id, { ma_ho_so: 'K-02', ngay_tiep_nhan: '2026-12-02' }, { sourceRunId: 'run-a' });
    db.addRow(dataset.id, { ma_ho_so: 'K-01', ngay_tiep_nhan: '2026-12-03' });
    await controller.save(adminRequest, dataset.code, { ...base, expectedVersion: 1, mapping: { fields: [], mode: 'upsert', keyColumns: ['ma_ho_so'] } } as any);
    assert.deepEqual(db.rows.map(row => row.sourceKey), ['["K-01"]', '["K-02"]', null], 'manual rows are not keyed');

    db.addRow(dataset.id, { ma_ho_so: 'K-02', ngay_tiep_nhan: '2026-12-02' }, { sourceRunId: 'run-b' });
    await assert.rejects(
      controller.save(adminRequest, dataset.code, { ...base, expectedVersion: 2, mapping: { fields: [], mode: 'upsert', keyColumns: ['ngay_tiep_nhan', 'ma_ho_so'] } } as any),
      (error: unknown) => error instanceof ConflictException,
    );
    assert.equal(db.connectors[0].version, 2, 'refused change is rolled back');
    assert.deepEqual(db.rows.map(row => row.sourceKey), ['["K-01"]', '["K-02"]', null, null]);
  } finally {
    process.env = saved;
    rate.onModuleDestroy();
  }
});

// ───────────────────────────── Nhập Excel dùng chung ─────────────────────────────

async function workbook(rows: unknown[][]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Dữ liệu');
  for (const row of rows) sheet.addRow(row);
  const buffer = Buffer.from(await book.xlsx.writeBuffer());
  return { originalname: 'ho-so.xlsx', size: buffer.length, buffer, mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } as Express.Multer.File;
}

test('Excel import goes through the same intake steps: preview, refuse on row errors, write in one transaction', async () => {
  const db = new FakeDb();
  const dataset = db.addDataset();
  const controller = new DatasetsController(asPrisma(db));
  const bad = await workbook([['Mã hồ sơ', 'Ngày tiếp nhận', 'Trạng thái'], ['X-01', '01/12/2026', 'Đúng hạn'], ['', '02/12/2026', 'Không rõ']]);
  const preview = await controller.importRows(adminRequest, dataset.code, bad);
  assert.equal(preview.applied, false);
  assert.deepEqual([preview.total, preview.valid], [2, 1]);
  assert.deepEqual(preview.errors, [{ line: 3, errors: ['Cột «Mã hồ sơ» là bắt buộc', 'Giá trị cột «Trạng thái» không hợp lệ.'] }]);
  await assert.rejects(controller.importRows(adminRequest, dataset.code, bad, 'true'), /1 dòng lỗi/);
  assert.equal(db.rows.length, 0);

  const missing = await workbook([['Lĩnh vực'], ['Hộ tịch']]);
  await assert.rejects(controller.importRows(adminRequest, dataset.code, missing), /Thiếu cột bắt buộc: Mã hồ sơ, Ngày tiếp nhận/);

  const good = await workbook([['Mã hồ sơ', 'ngay_tiep_nhan', 'Số ngày xử lý'], ['X-01', '01/12/2026', '1.234,5'], ['X-02', new Date(Date.UTC(2026, 11, 2)), 3]]);
  const applied = await controller.importRows(adminRequest, dataset.code, good, 'true');
  assert.equal(applied.applied, true);
  assert.deepEqual(db.rows.map(row => [row.data.ma_ho_so, row.data.ngay_tiep_nhan, row.data.so_ngay_xu_ly, row.sourceRunId]), [
    ['X-01', '2026-12-01', 1234.5, null],
    ['X-02', '2026-12-02', 3, null],
  ]);
  assert.deepEqual(db.audits.map(item => [item.action, item.metadata]), [['DATASET_IMPORTED', { code: 'ho_so_mot_cua', totalRows: 2 }]]);
  assert.deepEqual(db.transactions.at(-1), { isolationLevel: 'Serializable', maxWait: 10_000, timeout: 60_000 });
  assert.ok(db.datasets[0].lastDataAt instanceof Date);
});

test('rows taken from a source are read-only in the table screen', async () => {
  const db = new FakeDb();
  const dataset = db.addDataset();
  const synced = db.addRow(dataset.id, { ma_ho_so: 'S-01', ngay_tiep_nhan: '2026-12-01' }, { sourceRunId: 'run-1' });
  const manual = db.addRow(dataset.id, { ma_ho_so: 'M-01', ngay_tiep_nhan: '2026-12-01' });
  const controller = new DatasetsController(asPrisma(db));
  const data = { ma_ho_so: 'S-01', ngay_tiep_nhan: '2026-12-05' };
  await assert.rejects(controller.updateRow(adminRequest, dataset.code, synced.id, { data, expectedVersion: 1 } as any), (error: unknown) => error instanceof ConflictException && /nguồn kết nối/.test((error as Error).message));
  await assert.rejects(controller.deleteRow(adminRequest, dataset.code, synced.id), ConflictException);
  assert.equal(db.rows.length, 2);
  assert.equal(db.rows[0].data.ngay_tiep_nhan, '2026-12-01');
  assert.deepEqual(await controller.updateRow(adminRequest, dataset.code, manual.id, { data: { ma_ho_so: 'M-01', ngay_tiep_nhan: '2026-12-07' }, expectedVersion: 1 } as any), { ok: true, recomputed: [] });
  assert.equal(db.rows[1].data.ngay_tiep_nhan, '2026-12-07');
});
