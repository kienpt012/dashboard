// Chấm CẢ QUY TRÌNH trích xuất (worker thật: cổng lọc, Qwen, bộ đọc bảng, kiểm tra đủ mục, bỏ trùng, thứ tự, số thứ tự,
// nhóm, lĩnh vực, B10) trên văn bản có đáp án, KHÔNG cần CSDL và KHÔNG gọi model: câu trả lời của Qwen lấy từ đầu ra thô
// đã lưu bởi scripts/eval-extraction-model.ts (<raw-dir>/<model>/raw.jsonl). Lời gọi Qwen không có trong bản lưu (ví dụ
// lượt hỏi lại mục thiếu của D-020) trả danh sách rỗng và được đếm riêng. Không có Ollama nên so trùng dùng Dice và lĩnh
// vực không so nghĩa bằng bge-m3 (chỉ theo đề mục, tên, gợi ý của model).
//
//   cd apps/api
//   node --import tsx ../../scripts/eval-pipeline-offline.ts --set ../../eval/sets/model-real-v1.json \
//     --models qwen3:4b-instruct-2507-q4_K_M,qwen3-chitieu:v2-fix --raw-dir ../../eval/results/model-real-v1 \
//     [--only qd015] [--out ../../eval/results/pipeline-real-v1]

import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExtractionJobKind } from '@prisma/client';
import { ExtractionWorker } from '../apps/api/src/extraction-worker';
import { scoreExtraction, type GoldDocument, type ScoredCandidate } from '../apps/api/src/extraction-scoring';
import { diceSimilarity } from '../apps/api/src/matching';
import type { StructuredElement } from '../apps/api/src/ocr-service';
import { chunkStructuredPages, resolveChunkingOptions } from '../apps/api/src/structured-chunking';

interface SetDocument {
  id: string;
  source: string;
  gold: string;
  context?: { documentTitle?: string; docNumber?: string | null; defaultYear?: number | null };
  headingIncludes?: string | null;
  docType?: string;
}

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const setPath = path.resolve(option('--set') ?? '');
const models = (option('--models') ?? '').split(',').map(item => item.trim()).filter(Boolean);
const rawDir = path.resolve(option('--raw-dir') ?? '');
const outDir = option('--out') ? path.resolve(option('--out')!) : null;
const only = new Set((option('--only') ?? '').split(',').map(item => item.trim()).filter(Boolean));
const safeName = (model: string) => model.replace(/[^a-zA-Z0-9._-]+/g, '_');
const pct = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${(Math.round(value * 1000) / 10).toFixed(1)}%`);
const START = '-----BẮT ĐẦU VĂN BẢN-----\n';
const END = '\n-----KẾT THÚC VĂN BẢN-----';

async function rawAnswers(model: string) {
  const answers = new Map<string, string>();
  // Không có bản lưu (ví dụ chỉ đo bộ đọc bảng bằng code): mọi lời gọi Qwen trả rỗng và được đếm.
  if (!existsSync(path.join(rawDir, safeName(model), 'raw.jsonl'))) return answers;
  const lines = createInterface({ input: createReadStream(path.join(rawDir, safeName(model), 'raw.jsonl'), 'utf8'), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as { document: string; chunkIndex: number; content: string };
    answers.set(`${entry.document}#${entry.chunkIndex}`, entry.content);
  }
  return answers;
}

/** Thứ tự: trong các cặp chỉ tiêu đáp án đã ghép, bao nhiêu cặp giữ đúng trước–sau như văn bản. */
function orderAgreement(gold: GoldDocument['indicators'], candidates: ScoredCandidate[]) {
  const pairs: { gold: number; candidate: number; score: number }[] = [];
  gold.forEach((expected, goldIndex) => candidates.forEach((candidate, candidateIndex) => {
    const similarity = diceSimilarity(expected.name, candidate.name);
    const sameValue = expected.value === null || (candidate.targetValue !== null && Math.abs(candidate.targetValue - expected.value) <= 1e-6 * Math.max(1, Math.abs(expected.value)));
    if (sameValue && similarity >= (expected.value === null ? 0.8 : 0.35)) pairs.push({ gold: goldIndex, candidate: candidateIndex, score: similarity });
  }));
  pairs.sort((a, b) => b.score - a.score);
  const byGold = new Map<number, number>();
  const used = new Set<number>();
  for (const pair of pairs) {
    if (byGold.has(pair.gold) || used.has(pair.candidate)) continue;
    byGold.set(pair.gold, pair.candidate);
    used.add(pair.candidate);
  }
  const matched = [...byGold.entries()].sort((a, b) => a[0] - b[0]).map(([, candidate]) => candidate);
  let agree = 0;
  let total = 0;
  for (let i = 0; i < matched.length; i += 1) {
    for (let j = i + 1; j < matched.length; j += 1) {
      total += 1;
      if (matched[i] < matched[j]) agree += 1;
    }
  }
  return { agree, total, rate: total ? agree / total : null };
}

async function runDocument(model: string, answers: Map<string, string>, document: SetDocument, setDir: string) {
  const pages = (JSON.parse((await readFile(path.resolve(setDir, document.source), 'utf8')).replace(/^﻿/, '')) as { page: number; elements: StructuredElement[] | null }[])
    .map(page => ({ page: page.page, elements: page.elements ?? [] }));
  const chunks = chunkStructuredPages(pages, resolveChunkingOptions({})).map(chunk => ({
    id: `c${chunk.chunkIndex}`, chunkIndex: chunk.chunkIndex, pageFrom: chunk.pageFrom, pageTo: chunk.pageTo, text: chunk.text,
    kind: chunk.kind, hasDigits: chunk.hasDigits, headingPath: chunk.headingPath, elementIds: chunk.elementIds, leadSentence: chunk.leadSentence,
  }));
  const byText = new Map(chunks.map(chunk => [chunk.text, chunk.chunkIndex]));
  const calls = { cached: 0, missing: [] as string[] };
  const ollama = {
    extractModel: model,
    embedModel: 'bge-m3',
    numCtx: 8192,
    healthTimeoutMs: 1000,
    isAvailable: async () => true,
    modelDigest: async () => null,
    modelOnGpu: async () => false,
    embed: async () => { throw new Error('Chấm offline: không có Ollama để nhúng'); },
    chatStructured: async (messages: { role: string; content: string }[]) => {
      const user = String(messages[messages.length - 1]?.content ?? '');
      const text = user.includes(START) ? user.slice(user.indexOf(START) + START.length, user.lastIndexOf(END)) : '';
      const index = byText.get(text);
      const content = index === undefined ? undefined : answers.get(`${document.id}#${index}`);
      if (content === undefined) {
        calls.missing.push(index === undefined ? `lời gọi khác (${text.split('\n').find(line => line && !line.startsWith('['))?.slice(0, 60) ?? ''})` : `đoạn ${index}`);
        return { content: '{"indicators": []}', model, durationMs: 1 };
      }
      calls.cached += 1;
      return { content, model, durationMs: 1 };
    },
  };
  let completed: any = null;
  let created: any[] = [];
  const tx = {
    extractionJob: { updateMany: async ({ data }: any) => { completed = data; return { count: 1 }; }, findUnique: async () => null },
    indicatorCandidate: { deleteMany: async () => ({}), createMany: async ({ data }: any) => { created = data; } },
  };
  const workerRef: { id?: string } = {};
  const prisma = {
    extractionJob: {
      findUnique: async () => ({ status: 'PROCESSING', lockedBy: workerRef.id, cancelRequestedAt: null }),
      updateMany: async () => ({ count: 1 }),
      findMany: async () => [],
    },
    sourceDocument: {
      findUnique: async () => ({
        id: document.id, title: document.context?.documentTitle ?? document.id, docNumber: document.context?.docNumber ?? null,
        year: document.context?.defaultYear ?? null, status: 'PROCESSED', docType: document.docType ?? 'QUYET_DINH',
      }),
      updateMany: async () => ({ count: 1 }),
    },
    documentChunk: { findMany: async () => chunks },
    documentPage: { findMany: async () => pages.map(page => ({ pageNumber: page.page, elements: page.elements })) },
    localityProfile: { findUnique: async () => null },
    department: { findMany: async () => [] },
    llmExtractionCache: { findUnique: async () => null, upsert: async () => ({}), deleteMany: async () => ({}) },
    target: { findMany: async () => [] },
    indicatorEmbedding: { findMany: async () => [], upsert: async () => ({}), deleteMany: async () => ({}) },
    $queryRaw: async () => [],
    $transaction: async (fn: any) => fn(tx),
  };
  const worker = new ExtractionWorker(prisma as any, ollama as any, new ConfigService({ EXTRACTION_LLM_CACHE_DAYS: '0' })) as any;
  workerRef.id = worker.workerId;
  await worker.processExtractJob(
    { id: `offline-${document.id}`, documentId: document.id, kind: ExtractionJobKind.INDICATOR_EXTRACT, attempts: 1, createdById: 'offline' },
    new AbortController().signal,
  );
  return { completed, created, calls };
}

async function main() {
  Logger.overrideLogger(['error']);
  const set = JSON.parse((await readFile(setPath, 'utf8')).replace(/^﻿/, '')) as { name: string; documents: SetDocument[] };
  const setDir = path.dirname(setPath);
  const lines: string[] = [`# Chấm cả quy trình (offline) · ${set.name}`, ''];
  const table: string[] = [];
  const detail: string[] = [];
  for (const model of models) {
    const answers = await rawAnswers(model);
    for (const document of set.documents.filter(item => !only.size || only.has(item.id))) {
      const gold = JSON.parse((await readFile(path.resolve(setDir, document.gold), 'utf8')).replace(/^﻿/, '')) as GoldDocument;
      const { completed, created, calls } = await runDocument(model, answers, document, setDir);
      // Chỉ chấm chỉ tiêu mới, trong phần văn bản mà đáp án phủ; nhiệm vụ (loại TASK) chấm riêng, không tính ở đây.
      const inScope = created.filter((row) => (!row.kind || row.kind === 'NEW_INDICATOR')
        && (!document.headingIncludes || (Array.isArray(row.headingPath) ? row.headingPath.join(' > ') : '').includes(document.headingIncludes)));
      const tasks = inScope.filter(row => row.targetKind === 'TASK').length;
      const scored: ScoredCandidate[] = inScope.filter(row => row.targetKind !== 'TASK').map(row => ({
        name: row.name, targetValue: row.targetValue ?? null, unit: row.unit ?? null, ordinal: row.ordinal ?? null,
        groupName: row.groupName ?? null, category: row.category ?? null, targetText: row.targetText ?? null,
        sourceQuote: row.sourceQuote ?? null, direction: row.direction ?? null, extractionMethod: row.extractionMethod,
        flags: Array.isArray(row.validationFlags) ? row.validationFlags.map((flag: { rule: string }) => flag.rule).join(', ') : '',
      }));
      const score = scoreExtraction(gold.indicators, scored);
      const order = orderAgreement(gold.indicators, scored);
      const field = (name: string) => {
        const entry = score.fields[name as keyof typeof score.fields];
        return entry?.checked ? `${pct(entry.accuracy)} (${entry.correct}/${entry.checked})` : '—';
      };
      const byMethod = scored.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.extractionMethod ?? '?']: (acc[row.extractionMethod ?? '?'] ?? 0) + 1 }), {});
      table.push(`| ${document.id} | \`${model}\` | ${pct(score.recall)} (${score.matched}/${score.gold}) | ${pct(score.precision)} (${score.matched}/${score.candidates}) | ${pct(score.f1)} | ${field('unit')} | ${field('ordinal')} | ${field('plan')} | ${field('direction')} | ${field('group')} | ${field('category')} | ${order.total ? `${pct(order.rate)} (${order.agree}/${order.total})` : '—'} |`);
      detail.push(
        `### ${document.id} · \`${model}\``,
        '',
        `Nguồn đề xuất: ${Object.entries(byMethod).map(([method, count]) => `${method} ${count}`).join(', ') || '—'}${tasks ? `; ${tasks} nhiệm vụ không chấm` : ''}. Câu trả lời Qwen dùng lại: ${calls.cached}; lời gọi không có trong bản lưu (trả rỗng): ${calls.missing.length}${calls.missing.length ? ` (${calls.missing.slice(0, 5).join('; ')})` : ''}.`,
        '',
        `Ghi chú của lượt: ${completed?.note ?? '—'}`,
        '',
        ...(score.missing.length ? ['Thiếu:', ...score.missing.map(item => `- ${item.ordinal ? `(${item.ordinal}) ` : ''}${item.name} = ${item.value ?? '—'} ${item.unit ?? ''}`), ''] : []),
        ...(score.extra.length ? ['Thừa:', ...score.extra.map(item => `- ${item.name} = ${item.targetValue ?? '—'} ${item.unit ?? ''} (${item.extractionMethod}${(item as { flags?: string }).flags ? `; luật gắn cờ: ${(item as { flags?: string }).flags}` : '; không có cờ'})`), ''] : []),
        ...(score.mismatches.length ? ['Sai trường:', ...score.mismatches.map(item => `- ${item.name}: ${item.field} đáp án "${item.expected}", máy "${item.actual ?? '—'}"`), ''] : []),
      );
      console.log(`${document.id} · ${model}: F1 ${pct(score.f1)}, nhóm ${field('group')}, lĩnh vực ${field('category')}, thứ tự ${pct(order.rate)}; thiếu ${calls.missing.length} câu trả lời`);
    }
  }
  lines.push(
    'Worker thật chạy trên đoạn chia lại bằng bộ chia đoạn hiện tại; câu trả lời Qwen lấy từ bản lưu; không có bge-m3 (so trùng Dice, lĩnh vực không so nghĩa).',
    '',
    '| Văn bản | Model | Recall | Precision | F1 | Đơn vị | Số thứ tự | Ký hiệu mức | Chiều | Nhóm | Lĩnh vực | Thứ tự |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...table,
    '',
    ...detail,
  );
  const report = lines.join('\n');
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'report.md'), report);
    console.log(`Đã ghi ${path.join(outDir, 'report.md')}`);
  } else {
    console.log(report);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
