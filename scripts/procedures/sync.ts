import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import {
  PROCEDURES_SOURCE, fetchProcedurePage, fetchProcedureDetail, withPublishedForms,
  type ProcedureCatalog, type Procedure,
} from '../../apps/api/src/procedures-source.ts';

const cache = join(process.cwd(), 'work', 'procedures');
const output = join(process.cwd(), 'apps', 'api', 'data', 'procedures');
const snapshot = join(output, 'catalog.json.gz');
const checkpoint = join(cache, 'pages.json.gz');
const details = join(cache, 'details.json.gz');
const args = process.argv.slice(2);

function persist(file: string, value: unknown) {
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, gzipSync(JSON.stringify(value), { level: 6 }));
  renameSync(tmp, file);
}

function load(file: string) {
  return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
}

async function downloadIndex(published?: ProcedureCatalog): Promise<ProcedureCatalog> {
  type Progress = {items: Procedure[]; total: number; lastId: string; started: number};
  let page: Progress = {items: [], total: 0, lastId: '', started: Date.now()};
  if (!args.includes('--refresh')) {
    // A fresh checkout can continue the published snapshot without downloading the index again.
    if (existsSync(checkpoint)) page = load(checkpoint);
    if (published && (!page.total || Date.parse(published.fetchedAt) >= page.started)) return published;
  }
  const ids = new Set(page.items.map(p => p.id));
  while (!page.total || page.items.length < page.total) {
    if (page.total && !page.lastId) throw new Error('Cổng hết trang trước khi đủ số lượng công bố');
    if (page.total) await delay(420);
    const next = await fetchProcedurePage(page.lastId);
    if (page.total && page.total !== next.total) throw new Error('Danh mục vừa thay đổi, chạy lại với --refresh');
    if (!next.items.length || next.lastId === page.lastId) throw new Error('Không thể phân trang tiếp');
    for (const item of next.items) {
      if (ids.has(item.id)) throw new Error('Trùng định danh ' + item.id + ', chạy lại với --refresh');
      ids.add(item.id);
    }
    page.items.push(...next.items);
    page.total = next.total;
    page.lastId = next.lastId;
    persist(checkpoint, page);
    console.log(page.items.length + '/' + page.total);
  }
  if (page.total !== page.items.length || ids.size !== page.total) throw new Error('Số lượng thủ tục không khớp');
  return {source: PROCEDURES_SOURCE, fetchedAt: new Date(page.started).toISOString(), total: page.total, items: page.items};
}

// Bring the most common citizen requests, including all mapped local forms, online first.
function priority(item: Procedure) {
  if (item.type === 'STANDARD_INTERNAL') return 10;
  if (item.type === 'INTERCONNECTED') return 1;
  if (item.type === 'STANDARD' && item.issuer !== 'Bộ Ngoại giao') {
    if (item.categories.some(c => /hộ tịch|cư trú|căn cước/i.test(c))) return 0;
    if (item.categories.some(c => /đất đai|chứng thực|bảo trợ xã hội/i.test(c))) return 1;
    if (/hộ chiếu|hộ kinh doanh|lái xe|đăng ký xe|bảo hiểm|lý lịch tư pháp|giấy phép xây dựng|BHYT|BHXH|thất nghiệp/i.test(item.name)) return 2;
    if (item.departments.some(d => /cấp xã/i.test(d))) return 3;
  }
  if (item.issuer.includes('Hồ Chí Minh')) return 4;
  if (item.targets.includes('Công dân Việt Nam')) return item.type === 'STANDARD' ? 5 : 6;
  return 7;
}

async function enrich(catalog: ProcedureCatalog, count: number) {
  if (existsSync(details)) {
    const recent: ProcedureCatalog = load(details);
    if (recent.fetchedAt === catalog.fetchedAt) {
      const known = new Map(recent.items.map(p => [p.id, p]));
      for (const p of catalog.items) {
        const prior = known.get(p.id);
        if (prior?.code === p.code && prior.detail && (!p.detail || prior.detail.fetchedAt > p.detail.fetchedAt))
          p.detail = prior.detail;
      }
    }
  }
  for (const p of catalog.items) if (p.detail) p.detail = withPublishedForms(p.detail);
  const selected = [...catalog.items].sort((a, b) => priority(a) - priority(b)).slice(0, count);
  const pending = selected.filter(p => !p.detail);
  console.log('Chi tiết cần tải', pending.length);
  let done = 0;
  try {
    for (const item of pending) {
      await delay(420);
      item.detail = await fetchProcedureDetail(item.id, item.code);
      done++;
      if (done % 50 === 0) {
        persist(details, catalog);
        if (done % 250 === 0 && !args.includes('--refresh')) persist(snapshot, catalog);
        console.log('Đã tải thêm ' + done + '/' + pending.length);
      }
    }
  } finally {
    if (done) persist(details, catalog);
  }
}

async function main() {
  if (!existsSync('apps/api/src/procedures-source.ts')) throw new Error('Cần chạy từ thư mục gốc dự án');
  if (args.some(a => a !== '--refresh' && !/^--details=(all|\d+)$/.test(a)))
    throw new Error('Tham số hợp lệ là --refresh và --details=500 hoặc --details=all');
  const amount = args.find(a => a.startsWith('--details='))?.slice('--details='.length) ?? 'all';
  const count = amount === 'all' ? Number.MAX_SAFE_INTEGER : Number(amount);
  if (!Number.isSafeInteger(count) || count < 0 || !amount) throw new Error('Ví dụ --details=500 hoặc --details=all');
  mkdirSync(cache, {recursive: true});
  mkdirSync(output, {recursive: true});
  const catalog = await downloadIndex(!args.includes('--refresh') && existsSync(snapshot) ? load(snapshot) : undefined);
  if (catalog.source !== PROCEDURES_SOURCE || catalog.items.length !== catalog.total ||
      !catalog.total || new Set(catalog.items.map(p => p.id)).size !== catalog.total)
    throw new Error('Bản lưu không hợp lệ, chạy lại với --refresh');
  await enrich(catalog, count);
  persist(snapshot, catalog);
  console.log(catalog.total, 'thủ tục, có chi tiết', catalog.items.filter(p => p.detail).length);
}
main().catch(e => {console.error(e); process.exitCode = 1;});
