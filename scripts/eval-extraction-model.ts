// Đo một hay nhiều model trích xuất trên cùng một bộ đề: cùng đoạn văn bản, cùng prompt, cùng schema, cùng cách làm sạch
// đầu ra như production (LlmIndicatorExtractor). Dùng để so model gốc với model đã fine-tune (trước/sau huấn luyện).
//
//   cd apps/api
//   node --import tsx ../../scripts/eval-extraction-model.ts \
//     --set ../../eval/sets/model-v1.json \
//     --models qwen3:4b-instruct-2507-q4_K_M,qwen3-chitieu:v2-fix \
//     --out ../../eval/results/model-v1 [--resume] [--no-gating] [--only qd015,synth-test-01]
//
// Chạy từ thư mục apps/api để tsx dùng tsconfig của API (decorator của NestJS).
//
// Bộ đề (--set) là JSON: { name, documents: [{ id, source, gold, context, headingIncludes?, split? }] }.
//   - source: tệp .pages.json (mảng { page, elements } xuất từ DocumentPage) thì chia đoạn lại bằng bộ chia đoạn hiện tại;
//     tệp .chunks.json ({ chunks: [{ text, kind, headingPath }] }) thì dùng nguyên.
//   - gold: đáp án theo định dạng eval/gold-v2 (tên, giá trị, đơn vị, số thứ tự, ký hiệu kế hoạch, chiều đánh giá).
//   - headingIncludes: chỉ gửi các đoạn có đề mục chứa chuỗi này (đáp án chỉ phủ phần đó của văn bản).
//
// Chấm ở mức model: không chạy các bước hậu xử lý của worker (bỏ trùng theo phần, nhóm, lĩnh vực theo đề mục, B10), nên
// "Nhóm" và "Lĩnh vực" không được chấm ở đây. Đầu ra thô của từng model lưu ở <out>/<model>/raw.jsonl; chạy lại với
// --resume thì dùng lại câu trả lời đã có (khoá theo model + digest + prompt + đoạn văn), không gọi model lần nữa.

import { createReadStream } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { ConfigService } from '@nestjs/config';
import { TargetDirection } from '@prisma/client';
import { chunkLikelyHasIndicators } from '../apps/api/src/extraction-rules';
import { EXTRACTION_PROMPT_VERSION, extractionCacheKey, LlmIndicatorExtractor, type LlmExtractedIndicator, type LlmResultCache } from '../apps/api/src/extraction-llm';
import { scoreExtraction, type ExtractionScore, type GoldDocument, type ScoredCandidate, type ScoredField } from '../apps/api/src/extraction-scoring';
import { chunkBody } from '../apps/api/src/extraction-structure';
import { OllamaService } from '../apps/api/src/ollama';
import type { StructuredElement } from '../apps/api/src/ocr-service';
import { chunkStructuredPages, resolveChunkingOptions } from '../apps/api/src/structured-chunking';
import { hasTargetFigure, sectionKind } from '../apps/api/src/target-signal';

interface SetDocument {
  id: string;
  source: string;
  gold: string;
  context?: { documentTitle?: string; docNumber?: string | null; defaultYear?: number | null };
  headingIncludes?: string | null;
  split?: string;
  note?: string;
}

interface EvalSet {
  name: string;
  description?: string;
  documents: SetDocument[];
}

interface EvalChunk {
  chunkIndex: number;
  kind: string;
  text: string;
  headingPath: string[];
}

interface ChunkRun {
  document: string;
  chunkIndex: number;
  kind: string;
  durationMs: number;
  cached: boolean;
  parseError: boolean;
  repaired: boolean;
  retried: boolean;
  indicators: number;
  quoteMismatch: number;
  error?: string;
}

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const flag = (name: string) => args.includes(name);

const setPath = option('--set') ?? '';
const models = (option('--models') ?? '').split(',').map(item => item.trim()).filter(Boolean);
const outDir = option('--out') ?? '';
const only = new Set((option('--only') ?? '').split(',').map(item => item.trim()).filter(Boolean));
const resume = flag('--resume');
const gating = !flag('--no-gating');
const baseUrl = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');

if (!setPath || !models.length || !outDir) {
  console.error('Cách dùng: node --import tsx ../../scripts/eval-extraction-model.ts --set <bộ đề.json> --models <model1,model2> --out <thư mục> [--resume] [--no-gating] [--only id1,id2]');
  process.exit(2);
}

const setFile = path.resolve(setPath);
const setDir = path.dirname(setFile);
const resolveFromSet = (file: string) => (path.isAbsolute(file) ? file : path.resolve(setDir, file));
const safeName = (model: string) => model.replace(/[^a-zA-Z0-9._-]+/g, '_');
const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : 0);
const percent = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${(Math.round(value * 1000) / 10).toFixed(1)}%`);

async function loadChunks(document: SetDocument): Promise<EvalChunk[]> {
  const raw = JSON.parse((await readFile(resolveFromSet(document.source), 'utf8')).replace(/^﻿/, '')) as unknown;
  let chunks: EvalChunk[];
  if (Array.isArray(raw)) {
    // Trang + phần tử như DocumentPage: chia đoạn lại bằng đúng bộ chia đoạn production hiện tại.
    const pages = (raw as { page: number; elements: StructuredElement[] | null }[]).map(page => ({ page: page.page, elements: page.elements ?? [] }));
    chunks = chunkStructuredPages(pages, resolveChunkingOptions({})).map(chunk => ({
      chunkIndex: chunk.chunkIndex, kind: chunk.kind, text: chunk.text, headingPath: chunk.headingPath,
    }));
  } else {
    const list = (raw as { chunks?: Partial<EvalChunk>[] }).chunks ?? [];
    chunks = list.map((chunk, index) => ({
      chunkIndex: chunk.chunkIndex ?? index,
      kind: chunk.kind ?? 'section',
      text: chunk.text ?? '',
      headingPath: Array.isArray(chunk.headingPath) ? chunk.headingPath : [],
    }));
  }
  return chunks.filter((chunk) => {
    if (document.headingIncludes && !chunk.headingPath.join(' > ').includes(document.headingIncludes)) return false;
    if (chunk.kind === 'form') return false;
    if (!gating) return /\d/.test(chunk.text);
    // Cùng cổng lọc với worker: đoạn không có chữ số, không có dấu hiệu chỉ tiêu, hoặc không có con số mục tiêu thì
    // production không gửi Qwen, nên ở đây cũng không gửi.
    const body = chunkBody(chunk.text);
    if (!/\d/.test(body)) return false;
    if (!chunkLikelyHasIndicators(chunk.text)) return false;
    return hasTargetFigure(body, sectionKind(chunk.headingPath) === 'task');
  });
}

async function modelDigest(model: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/tags`);
  const payload = (await response.json()) as { models?: { name?: string; model?: string; digest?: string }[] };
  const found = payload.models?.find(item => item.name === model || item.model === model);
  if (!found?.digest) throw new Error(`Không thấy model "${model}" trong Ollama (${baseUrl}).`);
  return found.digest;
}

async function unload(model: string) {
  await fetch(`${baseUrl}/api/generate`, { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }) }).catch(() => undefined);
}

async function readRaw(file: string): Promise<Map<string, { content: string; durationMs: number }>> {
  const stored = new Map<string, { content: string; durationMs: number }>();
  try {
    const lines = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line) as { key: string; content: string; durationMs: number };
      stored.set(entry.key, { content: entry.content, durationMs: entry.durationMs });
    }
  } catch {
    // chưa có tệp
  }
  return stored;
}

function toCandidate(item: LlmExtractedIndicator): ScoredCandidate {
  return {
    name: item.name,
    targetValue: item.targetValue,
    unit: item.unit,
    ordinal: item.ordinal,
    category: item.category,
    sourceQuote: item.sourceQuote,
    direction: item.direction,
    targetText: null,
    extractionMethod: 'LLM',
  };
}

function aggregate(scores: ExtractionScore[]) {
  const gold = scores.reduce((sum, score) => sum + score.gold, 0);
  const candidates = scores.reduce((sum, score) => sum + score.candidates, 0);
  const matched = scores.reduce((sum, score) => sum + score.matched, 0);
  const recall = ratio(matched, gold);
  const precision = ratio(matched, candidates);
  const fields: Record<string, { checked: number; correct: number; accuracy: number | null }> = {};
  for (const score of scores) {
    for (const [field, value] of Object.entries(score.fields)) {
      const entry = fields[field] ?? { checked: 0, correct: 0, accuracy: null };
      entry.checked += value.checked;
      entry.correct += value.correct;
      fields[field] = entry;
    }
  }
  for (const entry of Object.values(fields)) entry.accuracy = entry.checked ? ratio(entry.correct, entry.checked) : null;
  return {
    gold, candidates, matched, recall, precision,
    f1: recall + precision ? Math.round(((2 * recall * precision) / (recall + precision)) * 1000) / 1000 : 0,
    fields,
  };
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function main() {
  const evalSet = JSON.parse((await readFile(setFile, 'utf8')).replace(/^﻿/, '')) as EvalSet;
  const documents = evalSet.documents.filter(document => !only.size || only.has(document.id));
  const prepared = await Promise.all(documents.map(async (document) => {
    const gold = JSON.parse((await readFile(resolveFromSet(document.gold), 'utf8')).replace(/^﻿/, '')) as GoldDocument;
    // Mức model: nhóm và lĩnh vực do các bước sau của worker quyết định theo đề mục, không chấm ở đây.
    const indicators = gold.indicators.map(({ group: _group, category: _category, ...rest }) => rest);
    return { document, gold: { ...gold, indicators }, chunks: await loadChunks(document) };
  }));

  console.log(`Bộ đề ${evalSet.name}: ${prepared.length} văn bản, ${prepared.reduce((sum, item) => sum + item.chunks.length, 0)} đoạn gửi model, ${prepared.reduce((sum, item) => sum + item.gold.indicators.length, 0)} chỉ tiêu đáp án.`);
  if (flag('--dry-run')) {
    // Chỉ in các đoạn sẽ gửi model để kiểm tra cổng lọc và bộ chia đoạn, không gọi model.
    for (const item of prepared) {
      console.log(`\n### ${item.document.id}: ${item.chunks.length} đoạn, ${item.gold.indicators.length} chỉ tiêu đáp án`);
      for (const chunk of item.chunks) console.log(`--- đoạn ${chunk.chunkIndex} (${chunk.kind})\n${chunk.text.slice(0, 400)}`);
    }
    return;
  }
  await mkdir(path.resolve(outDir), { recursive: true });

  const summary: Record<string, unknown> = {
    set: evalSet.name,
    description: evalSet.description ?? null,
    promptVersion: EXTRACTION_PROMPT_VERSION,
    gating,
    ranAt: new Date().toISOString(),
    documents: prepared.map(item => ({ id: item.document.id, split: item.document.split ?? null, chunks: item.chunks.length, gold: item.gold.indicators.length, note: item.document.note ?? null })),
    models: {} as Record<string, unknown>,
  };

  for (const model of models) {
    const digest = await modelDigest(model);
    const modelDir = path.resolve(outDir, safeName(model));
    await mkdir(modelDir, { recursive: true });
    const rawFile = path.join(modelDir, 'raw.jsonl');
    const stored = resume ? await readRaw(rawFile) : new Map<string, { content: string; durationMs: number }>();
    if (!resume) await writeFile(rawFile, '');
    const config = new ConfigService({
      OLLAMA_BASE_URL: baseUrl,
      OLLAMA_EXTRACT_MODEL: model,
      OLLAMA_NUM_CTX: process.env.OLLAMA_NUM_CTX ?? '8192',
      OLLAMA_TIMEOUT_MS: process.env.OLLAMA_TIMEOUT_MS ?? '1800000',
      OLLAMA_NUM_GPU: process.env.OLLAMA_NUM_GPU ?? '',
      // Model có bước suy nghĩ (qwen3.5, gemma4): đặt OLLAMA_THINK=false như production, nếu không mỗi đoạn sinh thêm rất nhiều token.
      OLLAMA_THINK: process.env.OLLAMA_THINK ?? '',
      OLLAMA_KEEP_ALIVE: '10m',
    });
    const extractor = new LlmIndicatorExtractor(new OllamaService(config));
    let currentDocument = '';
    let currentChunk = 0;
    const store: LlmResultCache = {
      get: async key => stored.get(key)?.content ?? null,
      put: async (key, entry) => {
        stored.set(key, { content: entry.content, durationMs: entry.durationMs });
        await appendFile(rawFile, `${JSON.stringify({ key, document: currentDocument, chunkIndex: currentChunk, model: entry.model, durationMs: entry.durationMs, content: entry.content })}\n`);
      },
    };
    const cache = { store, modelDigest: digest };

    const runs: ChunkRun[] = [];
    const perDocument: { id: string; split: string | null; score: ExtractionScore; raw: number }[] = [];
    const startedAt = Date.now();
    let done = 0;
    const total = prepared.reduce((sum, item) => sum + item.chunks.length, 0);
    for (const { document, gold, chunks } of prepared) {
      const found: LlmExtractedIndicator[] = [];
      for (const chunk of chunks) {
        currentDocument = document.id;
        currentChunk = chunk.chunkIndex;
        const context = {
          documentTitle: document.context?.documentTitle,
          docNumber: document.context?.docNumber ?? null,
          defaultYear: document.context?.defaultYear ?? null,
        };
        try {
          const key = extractionCacheKey(model, digest, chunk.text, context);
          const result = await extractor.extractFromChunk(chunk.text, context, undefined, undefined, cache);
          // Câu trả lời dùng lại (--resume) vẫn báo thời gian đo được ở lần gọi thật.
          const durationMs = result.cached ? stored.get(key)?.durationMs ?? 0 : result.durationMs;
          runs.push({
            document: document.id, chunkIndex: chunk.chunkIndex, kind: chunk.kind,
            durationMs,
            cached: result.cached, parseError: result.parseError, repaired: result.repaired, retried: result.retried,
            indicators: result.indicators.length,
            quoteMismatch: result.indicators.filter(item => item.warnings.some(warning => /không khớp nguyên văn/.test(warning))).length,
          });
          found.push(...result.indicators);
        } catch (error) {
          runs.push({
            document: document.id, chunkIndex: chunk.chunkIndex, kind: chunk.kind, durationMs: 0, cached: false,
            parseError: true, repaired: false, retried: false, indicators: 0, quoteMismatch: 0,
            error: error instanceof Error ? error.message.slice(0, 200) : 'lỗi',
          });
        }
        done += 1;
        const elapsed = Math.round((Date.now() - startedAt) / 1000);
        console.log(`[${model}] ${done}/${total} · ${document.id} đoạn ${chunk.chunkIndex} (${chunk.kind}) · ${runs[runs.length - 1].indicators} chỉ tiêu · ${elapsed}s`);
      }
      // Đoạn chồng lấn có thể cho hai bản giống hệt: giữ một (cùng tên, giá trị, đơn vị).
      const seen = new Set<string>();
      const unique = found.filter((item) => {
        const key = `${item.name.toLowerCase().trim()}|${item.targetValue ?? ''}|${(item.unit ?? '').toLowerCase().trim()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const score = scoreExtraction(gold.indicators, unique.map(toCandidate));
      perDocument.push({ id: document.id, split: document.split ?? null, score, raw: found.length });
      await writeFile(path.join(modelDir, `${document.id}.json`), `${JSON.stringify({ document: document.id, candidates: unique, score }, null, 2)}\n`);
    }
    await unload(model);

    const durations = runs.filter(run => !run.error && run.durationMs > 0).map(run => run.durationMs);
    const indicatorsOut = runs.reduce((sum, run) => sum + run.indicators, 0);
    const overall = aggregate(perDocument.map(item => item.score));
    const bySplit: Record<string, ReturnType<typeof aggregate>> = {};
    for (const split of new Set(perDocument.map(item => item.split ?? 'khác'))) {
      bySplit[split] = aggregate(perDocument.filter(item => (item.split ?? 'khác') === split).map(item => item.score));
    }
    (summary.models as Record<string, unknown>)[model] = {
      digest,
      overall,
      bySplit,
      documents: perDocument.map(item => ({
        id: item.id, split: item.split, gold: item.score.gold, candidates: item.score.candidates, matched: item.score.matched,
        recall: item.score.recall, precision: item.score.precision, f1: item.score.f1,
        fields: item.score.fields, missing: item.score.missing.length, extra: item.score.extra.length,
      })),
      chunks: {
        sent: runs.length,
        errors: runs.filter(run => run.error).length,
        parseErrors: runs.filter(run => run.parseError && !run.error).length,
        repaired: runs.filter(run => run.repaired).length,
        retried: runs.filter(run => run.retried).length,
        empty: runs.filter(run => !run.error && !run.parseError && run.indicators === 0).length,
        cached: runs.filter(run => run.cached).length,
        indicatorsOut,
        quoteMismatch: runs.reduce((sum, run) => sum + run.quoteMismatch, 0),
        quoteMismatchRate: ratio(runs.reduce((sum, run) => sum + run.quoteMismatch, 0), indicatorsOut),
        secondsTotal: Math.round(durations.reduce((sum, value) => sum + value, 0) / 1000),
        secondsPerChunkMean: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length / 100) / 10 : null,
        secondsPerChunkMedian: durations.length ? Math.round(median(durations) / 100) / 10 : null,
      },
    };
    await writeFile(path.join(modelDir, 'chunks.json'), `${JSON.stringify(runs, null, 2)}\n`);
    console.log(`[${model}] xong: recall ${percent(overall.recall)}, precision ${percent(overall.precision)}, F1 ${percent(overall.f1)}`);
  }

  await writeFile(path.resolve(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);

  // Báo cáo chữ: một bảng tổng, một bảng theo tập, một bảng theo văn bản, chi tiết vận hành.
  const modelEntries = Object.entries(summary.models as Record<string, any>);
  const fieldNames: ScoredField[] = ['unit', 'ordinal', 'plan', 'direction'];
  const fieldLabels: Record<string, string> = { unit: 'Đơn vị tính', ordinal: 'Số thứ tự', plan: 'Ký hiệu kế hoạch', direction: 'Chiều đánh giá' };
  const lines: string[] = [
    `# Kết quả đo model trích xuất · ${evalSet.name}`,
    '',
    `Chạy ${new Date().toLocaleString('vi-VN')} · prompt \`${EXTRACTION_PROMPT_VERSION}\` · ${gating ? 'cùng cổng lọc đoạn với production' : 'gửi mọi đoạn có chữ số'} · chấm ở mức model (không qua hậu xử lý của worker).`,
    '',
    '## Tổng hợp',
    '',
    `| Model | Recall | Precision | F1 | ${fieldNames.map(field => fieldLabels[field]).join(' | ')} | JSON hỏng | Trích dẫn không khớp | Giây/đoạn (trung vị) |`,
    `|---|---|---|---|${fieldNames.map(() => '---').join('|')}|---|---|---|`,
    ...modelEntries.map(([model, entry]) => `| \`${model}\` | ${percent(entry.overall.recall)} (${entry.overall.matched}/${entry.overall.gold}) | ${percent(entry.overall.precision)} (${entry.overall.matched}/${entry.overall.candidates}) | ${percent(entry.overall.f1)} | ${fieldNames.map(field => entry.overall.fields[field]?.checked ? `${percent(entry.overall.fields[field].accuracy)} (${entry.overall.fields[field].correct}/${entry.overall.fields[field].checked})` : '—').join(' | ')} | ${entry.chunks.parseErrors}/${entry.chunks.sent} | ${percent(entry.chunks.quoteMismatchRate)} | ${entry.chunks.secondsPerChunkMedian ?? '—'} |`),
    '',
  ];
  const splits = [...new Set(modelEntries.flatMap(([, entry]) => Object.keys(entry.bySplit)))];
  if (splits.length > 1) {
    lines.push('## Theo tập', '', '| Tập | Model | Recall | Precision | F1 |', '|---|---|---|---|---|');
    for (const split of splits) {
      for (const [model, entry] of modelEntries) {
        const value = entry.bySplit[split];
        if (value) lines.push(`| ${split} | \`${model}\` | ${percent(value.recall)} | ${percent(value.precision)} | ${percent(value.f1)} |`);
      }
    }
    lines.push('');
  }
  lines.push('## Theo văn bản', '', '| Văn bản | Model | Đáp án | Đề xuất | Khớp | Recall | Precision | F1 |', '|---|---|---|---|---|---|---|---|');
  for (const document of prepared) {
    for (const [model, entry] of modelEntries) {
      const value = entry.documents.find((item: { id: string }) => item.id === document.document.id);
      if (value) lines.push(`| ${document.document.id} | \`${model}\` | ${value.gold} | ${value.candidates} | ${value.matched} | ${percent(value.recall)} | ${percent(value.precision)} | ${percent(value.f1)} |`);
    }
  }
  lines.push('', '## Vận hành', '', '| Model | Đoạn gửi | Lỗi gọi | JSON hỏng | Vá JSON cắt | Gọi lại | Đoạn trả rỗng | Tổng giây | Giây/đoạn (TB) |', '|---|---|---|---|---|---|---|---|---|');
  for (const [model, entry] of modelEntries) {
    const chunks = entry.chunks;
    lines.push(`| \`${model}\` | ${chunks.sent} | ${chunks.errors} | ${chunks.parseErrors} | ${chunks.repaired} | ${chunks.retried} | ${chunks.empty} | ${chunks.secondsTotal} | ${chunks.secondsPerChunkMean ?? '—'} |`);
  }
  lines.push('', 'Chi tiết từng văn bản (đề xuất, thiếu, thừa, sai trường) nằm trong `<model>/<văn bản>.json`; đầu ra thô của model trong `<model>/raw.jsonl`.', '');
  await writeFile(path.resolve(outDir, 'report.md'), lines.join('\n'));
  console.log(`Đã ghi ${path.resolve(outDir, 'report.md')}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
