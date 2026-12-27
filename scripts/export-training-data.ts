// Xuất dữ liệu huấn luyện thật từ kết quả người duyệt (vòng học từ người duyệt): mỗi đoạn văn bản đã gửi Qwen mà mọi đề
// xuất của nó đã có quyết định thành một mẫu {"messages":[system,user,assistant]} cùng định dạng với
// scripts/generate-training-data.ts. Đáp án là các đề xuất ĐÃ DUYỆT với giá trị SAU KHI người duyệt sửa; đề xuất bị loại
// không có trong đáp án (dạy model không sinh bản ghi thừa).
//
//   cd apps/api
//   node --import tsx ../../scripts/export-training-data.ts [--out ../../training/real-reviewed] [--since 2026-01-01] [--holdout 0.2]
//
// Đọc CSDL theo DATABASE_URL (tệp .env ở gốc dự án). Đầu ra là văn bản thật của địa phương: thư mục training/real-*/ đã
// nằm trong .gitignore, không đưa lên kho mã hay dịch vụ ngoài.
//
// Giới hạn: chỉ tiêu người duyệt tự thêm tay (không gắn đoạn) không vào được đáp án, nên đoạn có chỉ tiêu bị máy bỏ sót
// vẫn thiếu dòng đó. Mỗi văn bản chỉ nằm trọn ở train hoặc test (--holdout tách theo văn bản, không theo đoạn).

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CandidateStatus, ExtractionMethod, PrismaClient } from '@prisma/client';
import { buildExtractionMessages, EXTRACTION_PROMPT_VERSION, normalizeQuoteForComparison } from '../apps/api/src/extraction-llm';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1] ?? fallback : fallback);
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(option('--out', path.join(ROOT, 'training', 'real-reviewed')));
const SINCE = new Date(option('--since', '2000-01-01'));
const HOLDOUT = Math.min(0.5, Math.max(0, Number(option('--holdout', '0.2'))));

function dumps(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(dumps).join(', ')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${dumps(item)}`).join(', ')}}`;
  return JSON.stringify(value);
}

// Tên hiển thị của thành phần là "Cha — Con" (sanitizeLlmIndicators ghép); đáp án cho model tách lại như lúc model sinh.
function splitName(name: string, parent: string | null) {
  if (parent && name.startsWith(`${parent} — `)) return name.slice(parent.length + 3);
  return name;
}

/** Văn bản vào tập kiểm tra theo băm mã văn bản: ổn định giữa các lần xuất. */
function isHoldout(code: string) {
  const bucket = createHash('sha256').update(code).digest().readUInt32BE(0) / 0xffffffff;
  return bucket < HOLDOUT;
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const chunks = await prisma.documentChunk.findMany({
      where: { candidates: { some: { extractionMethod: ExtractionMethod.LLM, origin: 'AI', createdAt: { gte: SINCE } } } },
      select: {
        id: true, chunkIndex: true, text: true,
        document: { select: { code: true, title: true, docNumber: true, year: true } },
        candidates: {
          where: { origin: 'AI' },
          orderBy: { documentOrder: 'asc' },
          select: {
            status: true, extractionMethod: true, humanEdited: true, name: true, ordinal: true, parentName: true, targetValue: true,
            unit: true, direction: true, frequency: true, targetYear: true, responsibleDepartmentName: true,
            responsibleDepartment: { select: { name: true } }, sourceQuote: true, confidence: true, fieldConfidence: true,
          },
        },
      },
    });
    const out = { train: [] as string[], test: [] as string[] };
    const skipped: Record<string, number> = { chuaDuyetHet: 0, coBanGhiKhongPhaiQwen: 0, trichDanKhongKhop: 0 };
    let approved = 0;
    let rejected = 0;
    let edited = 0;
    const documents = new Set<string>();
    for (const chunk of chunks) {
      // Đoạn còn đề xuất chưa quyết định: đáp án chưa chắc, chờ duyệt xong.
      if (chunk.candidates.some(candidate => candidate.status === CandidateStatus.PROPOSED || candidate.status === CandidateStatus.SUBMITTED)) {
        skipped.chuaDuyetHet += 1;
        continue;
      }
      // Đoạn có bản ghi từ bảng hoặc luật: phần đó Qwen không đọc, đáp án của đoạn không phải đầu ra mong muốn của Qwen.
      if (chunk.candidates.some(candidate => candidate.extractionMethod !== ExtractionMethod.LLM)) {
        skipped.coBanGhiKhongPhaiQwen += 1;
        continue;
      }
      const text = normalizeQuoteForComparison(chunk.text);
      const kept = chunk.candidates.filter(candidate => candidate.status === CandidateStatus.APPROVED);
      if (kept.some(candidate => !text.includes(normalizeQuoteForComparison(candidate.sourceQuote)))) {
        skipped.trichDanKhongKhop += 1;
        continue;
      }
      approved += kept.length;
      rejected += chunk.candidates.length - kept.length;
      edited += kept.filter(candidate => candidate.humanEdited).length;
      documents.add(chunk.document.code);
      const field = (value: unknown, fallback: number) => (typeof value === 'number' ? value : fallback);
      const indicators = kept.map((candidate) => {
        const fc = (candidate.fieldConfidence ?? {}) as Record<string, unknown>;
        const department = candidate.responsibleDepartment?.name ?? candidate.responsibleDepartmentName ?? null;
        return {
          indicatorName: splitName(candidate.name, candidate.parentName),
          ordinalNumber: candidate.parentName ? null : candidate.ordinal,
          parentIndicator: candidate.parentName,
          targetValue: candidate.targetValue,
          unit: candidate.unit,
          valueDirection: candidate.direction ?? 'HIGHER_IS_BETTER',
          reportingFrequency: candidate.frequency === 'MONTHLY' || candidate.frequency === 'QUARTERLY' || candidate.frequency === 'YEARLY' ? candidate.frequency : null,
          targetYear: candidate.targetYear ?? chunk.document.year,
          responsibleDepartment: department,
          sourceQuote: candidate.sourceQuote,
          // Bản đã được người xác nhận: độ tin cao cho trường có giá trị, thấp cho trường trống.
          confidence: 0.95,
          fieldConfidence: {
            name: 0.95,
            targetValue: candidate.targetValue === null ? 0.3 : 0.95,
            unit: candidate.unit ? 0.95 : 0.3,
            frequency: candidate.frequency ? 0.9 : field(fc.frequency, 0.2),
            deadline: 0.2,
            responsibleDepartment: department ? 0.9 : 0.2,
          },
        };
      });
      const messages = buildExtractionMessages(chunk.text, {
        documentTitle: chunk.document.title,
        docNumber: chunk.document.docNumber,
        defaultYear: chunk.document.year,
      });
      const line = JSON.stringify({ messages: [...messages, { role: 'assistant', content: dumps({ indicators }) }] });
      (isHoldout(chunk.document.code) ? out.test : out.train).push(line);
    }
    await mkdir(OUT, { recursive: true });
    await writeFile(path.join(OUT, 'train.jsonl'), out.train.length ? `${out.train.join('\n')}\n` : '');
    await writeFile(path.join(OUT, 'test.jsonl'), out.test.length ? `${out.test.join('\n')}\n` : '');
    const manifest = {
      exporter: 'scripts/export-training-data.ts',
      synthetic: false,
      promptVersion: EXTRACTION_PROMPT_VERSION,
      exportedAt: new Date().toISOString(),
      since: SINCE.toISOString(),
      holdout: HOLDOUT,
      documents: documents.size,
      examples: { train: out.train.length, test: out.test.length },
      candidates: { approved, rejected, humanEdited: edited },
      skippedChunks: skipped,
    };
    await writeFile(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
