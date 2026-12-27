import type { Prisma, ProcedureSource } from '@prisma/client';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { createGunzip, gunzipSync } from 'node:zlib';
import { identity } from './parse';
import { legalCode } from './relations';

type Series = Map<string, Set<number>>;
const laws = join(__dirname, '../../data/laws');
const cityIssuer = 'UBND Thành phố Hồ Chí Minh';

// Chỉ quy về một dãy để kiểm kê. Giữ nguyên số hiệu nguồn khi hiển thị.
export function serial(code: string, city: boolean) {
  const value = legalCode(code.replace(/^\s*Số\s+/iu, '')).replace('/TT/', '/TT-');
  const match = /^([1-9]\d{0,3})\/(\d{4})\/(NĐ-CP|QĐ-TTG|QĐ-UBND|TT-[A-ZĐ]{2,10})$/.exec(value);
  if (!match || (match[3] === 'QĐ-UBND') !== city) return;
  const kind = match[3] === 'QĐ-TTG' ? 'QĐ-TTg' : match[3];
  return { number: Number(match[1]), year: Number(match[2]), kind };
}

function include(groups: Series, kind: string, number: number) {
  const numbers = groups.get(kind) ?? new Set<number>();
  numbers.add(number);
  groups.set(kind, numbers);
}

type Base = { years: Map<number, Series>; central: Set<string>; city: Set<string>; portal: Set<string> };

async function loadBase(): Promise<Base> {
  const years = new Map<number, Series>();
  const central = new Set<string>(), city = new Set<string>(), portal = new Set<string>();
  const recent = new Date().getFullYear() - 1;
  function collect(code: string, issuer: string) {
    // Bản ghi của Bộ GDĐT trong kho gốc có một số hiệu đảo hai ký tự.
    if (issuer === 'Bộ Giáo dục và Đào tạo') code = code.replace('TT-BGĐDT', 'TT-BGDĐT');
    const item = serial(code, issuer === cityIssuer);
    if (!item) return;
    const groups = years.get(item.year) ?? new Map();
    include(groups, item.kind, item.number);
    years.set(item.year, groups);
  }

  const temp = await mkdtemp(join(tmpdir(), 'ioc-kiem-ke-'));
  try {
    const path = join(temp, 'laws.sqlite');
    await pipeline(createReadStream(join(laws, 'catalog.sqlite.gz')), createGunzip(), createWriteStream(path, { flags: 'wx' }));
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const rows = db.prepare("SELECT code, issuer, issued, scope FROM laws WHERE (scope='Trung ương' OR issuer IN (?, 'HĐND Thành phố Hồ Chí Minh')) AND kind <> 'Bản dịch văn bản'");
      for (const row of rows.iterate(cityIssuer)) {
        const code = String(row.code), issued = String(row.issued);
        collect(code, String(row.issuer));
        if (Number(issued.slice(-4)) >= recent) (row.scope === 'Trung ương' ? central : city).add(identity(code, issued));
      }
    } finally { db.close(); }
  } finally { await rm(temp, { recursive: true, force: true, maxRetries: 3 }); }
  const bytes = await readFile(join(laws, 'government.json.gz'));
  const government = JSON.parse(gunzipSync(bytes, { maxOutputLength: 16_000_000 }).toString('utf8'));
  for (const row of government.items) {
    collect(row.code, '');
    portal.add(identity(row.code, row.issued));
  }
  return { years, central, city, portal };
}

let base: Promise<Base> | undefined;
export function prepareInventory() {
  base ??= loadBase().catch(error => { base = undefined; throw error; });
  return base;
}

/** Văn bản kho gốc đã có. Bản Công báo vẫn được lấy khi kho gốc chỉ có mục của Cổng văn bản, vì có thêm bản chữ. */
export async function knownCodes(source: ProcedureSource) {
  const { central, city, portal } = await prepareInventory();
  return source === 'CITY' ? city : source === 'GOVERNMENT' ? new Set([...central, ...portal]) : central;
}

async function inventory(tx: Prisma.TransactionClient, year: number) {
  const { years } = await prepareInventory();
  const groups: Series = new Map();
  for (const [kind, numbers] of years.get(year) ?? []) groups.set(kind, new Set(numbers));
  const notices = await tx.legalNotice.findMany({ where: { code: { contains: String(year) } }, select: { code: true, source: true } });
  for (const row of notices) {
    const item = serial(row.code, row.source === 'CITY');
    if (item?.year === year) include(groups, item.kind, item.number);
  }
  return groups;
}

export async function gapSummary(tx: Prisma.TransactionClient, year: number) {
  const groups = await inventory(tx, year);
  return [...groups].map(([kind, numbers]) => {
    const total = Math.max(...numbers);
    return { kind, year, found: numbers.size, total, missing: total - numbers.size };
  }).sort((a, b) => a.kind.localeCompare(b.kind, 'vi'));
}

export async function reconcileGaps(tx: Prisma.TransactionClient, year: number) {
  const groups = await inventory(tx, year);
  const rows = await tx.legalGap.findMany({ where: { year }, select: { kind: true, number: true, status: true } });
  const known: Series = new Map(), filled: Series = new Map(), reopened: Series = new Map();
  for (const { kind, number, status } of rows) {
    include(known, kind, number);
    const numbers = groups.get(kind);
    if (numbers?.has(number)) {
      if (status !== 'FILLED') include(filled, kind, number);
    } else if (status === 'FILLED' && numbers && number <= Math.max(...numbers)) include(reopened, kind, number);
  }
  const missing: Prisma.LegalGapCreateManyInput[] = [];
  for (const [kind, numbers] of groups) {
    const total = Math.max(...numbers);
    for (let number = 1; number <= total; number++) {
      if (!numbers.has(number) && !known.get(kind)?.has(number)) missing.push({ kind, year, number });
    }
  }
  if (missing.length) await tx.legalGap.createMany({ data: missing, skipDuplicates: true });
  async function mark(changes: Series, status: string) {
    if (!changes.size) return 0;
    const OR = [...changes].map(([kind, numbers]) => ({ kind, number: { in: [...numbers] } }));
    const result = await tx.legalGap.updateMany({ where: { year, OR }, data: { status, version: { increment: 1 } } });
    return result.count;
  }
  await mark(reopened, 'MISSING');
  return mark(filled, 'FILLED');
}
