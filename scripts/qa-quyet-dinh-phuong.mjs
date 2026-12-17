// Sau khi build API, chạy node scripts/qa-quyet-dinh-phuong.mjs "<thư mục văn bản>".
// Kiểm tra phần chỉ tiêu đánh số trong quyết định, độc lập với PL2, Ollama và CSDL.
import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import assert from 'node:assert/strict';
import { extractText } from 'unpdf';
import { openPdf } from '../apps/api/dist/document-processing.js';
import { chunkFallbackPages, chunkStructuredPages } from '../apps/api/dist/structured-chunking.js';
import { chunkBody } from '../apps/api/dist/extraction-structure.js';
import { sectionKind } from '../apps/api/dist/target-signal.js';
import { numberedIndicators } from '../apps/api/dist/extraction-rules.js';
import { ExtractionWorker } from '../apps/api/dist/extraction-worker.js';
async function candidates(chunks, model = null) {
 let saved=[];
 const tx = {extractionJob:{updateMany: async()=>({count:1}),findUnique:async()=>null},
  indicatorCandidate:{deleteMany:async()=>({}),createMany:async({data})=>{saved=data;}}};
 const prisma = {
  extractionJob:{findUnique:async()=>({status:'PROCESSING',lockedBy:worker.workerId,cancelRequestedAt:null}),updateMany:async()=>({count:1})},
  sourceDocument:{findUnique:async()=>({id:'qa',title:'Quyết định giao chỉ tiêu',docType:'QUYET_DINH',verificationRequired:true,year:2026,status:'PROCESSED'})},
  localityProfile:{findUnique:async()=>({name:'Phường Lái Thiêu',shortName:'Lái Thiêu',setupCompletedAt:new Date()})},
  documentChunk:{findMany:async()=>chunks.map((c,i)=>({...c,id:'c'+i}))},
  documentPage:{findMany:async()=>[]}, indicatorEmbedding:{findMany:async()=>[],upsert:async()=>{},deleteMany:async()=>{}}, department:{findMany:async()=>[]},target:{findMany:async()=>[]},
  $transaction: async fn=>fn(tx),
 };
 const worker=new ExtractionWorker(prisma,{isAvailable:async()=>!!model,extractModel:'mock',numCtx:8192,chatStructured:model,embed:async texts=>texts.map(()=>[1,0])},{get:()=>undefined});
 await worker.processExtractJob({id:'job',documentId:'qa',kind:'INDICATOR_EXTRACT',attempts:1},new AbortController().signal);
 return saved;
}
const dir = process.argv[2] || process.env.FIXTURES;
const signed = join(dir,'QD 333');
const original = (await readdir(signed)).find(f=>/^_QD.*\.pdf$/i.test(f));
const samples = (await readdir(dir)).filter(f=>/^Mau_(chi_tieu|QD333).*\.pdf$/i.test(f)).sort();
const lines = await readFile(join(dir,'qd015-minh-an.jsonl'),'utf8');
const labels = lines.trim().split(/\r?\n/).flatMap(line => JSON.parse(JSON.parse(line).messages.at(-1).content).indicators);
const expected = [...new Set(labels.map(r=>JSON.stringify([r.ordinalNumber,r.targetValue,r.unit,r.valueDirection])))];
assert.equal(expected.length,30);
assert.equal(samples.length,5);
for (const path of [join(signed,original), ...samples.map(f=>join(dir,f))]) {
 const pdf=await openPdf(await readFile(path));
 const {text} = await extractText(pdf,{mergePages:false});
 const chunks=chunkFallbackPages(text.map((t,i)=>({pageNumber:i+1,text:t,ocrUsed:false})));
 const rows=[];
 for (const chunk of chunks) {
  const body=chunkBody(chunk.text);
  const kind=sectionKind(chunk.headingPath);
  const items=kind==='target'?numberedIndicators(body,2026):null;
  if(items) rows.push(...items);
 }
 if (basename(path).startsWith('Mau_chi')) {
   // Giả lập mô hình chỉ trả mức đầu tiên để thử nhánh bổ sung phần còn thiếu.
   const partial = await candidates(chunks,async messages=>{
     const body=messages.at(-1).content;
     const indicators=body.includes('125,5 tỷ đồng') ? [labels[0]] : [];
     return { content:JSON.stringify({indicators}),model:'mock',durationMs:1 };
   });
   assert.equal(partial[0].extractionMethod,'LLM');
   assert.equal(partial[1].extractionMethod,'RULE_BASED');
   assert.deepEqual(partial.map(r=>[r.ordinal,r.targetValue]),rows.map(r=>[r.ordinal,r.targetValue]));
   assert.deepEqual(rows.map(r=>JSON.stringify([r.ordinal,r.targetValue,r.unit,r.direction])),expected);
   assert.match(rows.find(r=>r.ordinal==='5').targetText,/70%\s*đến\s*75%/);
   assert.equal(rows.find(r=>r.ordinal==='15').deadline,'2026-11-30');
   assert.equal(rows.find(r=>r.ordinal==='24').deadline,'2026-09-30');
 } else {
   assert.deepEqual([...new Set(rows.map(r=>r.ordinal))],Array.from({length:26},(_,i)=>String(i+1)));
   assert.deepEqual(rows.map(r=>r.targetValue),[10,9800,30,60,30,2,4,7.5,35,18,31,1,95,58,38,35.3,42,37.7,280,24,35,16,50,25,45,0.8,10.74,28500,27.69,1900,10,5,100,5,5,30,100]);
 }
 if(!path.includes('Du_thao')){
 const res=await candidates(chunks);
 assert.deepEqual(res.map(r=>[r.ordinal,r.targetValue,r.unit,r.direction]),rows.map(r=>[r.ordinal,r.targetValue,r.unit,r.direction]));
 }
 console.log(basename(path),new Set(rows.map(r=>r.ordinal)).size,'mục',rows.length,'mức giao');
 await pdf.cleanup?.();
}
if (process.argv[3]) {
 // Phản hồi /parse của trang 2 bản chính đã chuyển sang PDF ảnh.
 const { pages } = JSON.parse(await readFile(process.argv[3],'utf8'));
 assert.equal(pages.length,1);
 assert.ok(pages[0].ocrUsed);
 const rows = await candidates(chunkStructuredPages(pages));
 assert.deepEqual(rows.map(r=>r.targetValue),[10,9800,30,60,30,2,4,7.5,35,18,31,1,95,58,38,35.3,42,37.7,280,24,35]);
 assert.equal(rows[9].unit,'bác sĩ/10.000 dân');
 console.log('QĐ 333 trang 2, OCR',rows.length,'mức giao');
}