/** Offline checks of the packaged public catalogue and the checklists actually shown on screen. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { PROCEDURES_SOURCE, UUID, type Procedure, type Detail } from '../../apps/api/src/procedures-source.ts';
import { planFor } from '../../apps/web/src/pages/procedures/forms/dossier.ts';
import { paperSource } from '../../apps/web/src/pages/procedures/forms/paperEvidence.ts';
import { reviewedCase } from '../../apps/web/src/pages/procedures/forms/caseGroups.ts';
import { scenario } from '../../apps/web/src/pages/procedures/forms/scenarios.ts';
import { formId, templates } from '../../apps/web/src/pages/procedures/forms/model.ts';
import { fillTemplate } from '../../apps/web/src/pages/procedures/forms/word.ts';

const messages = {
  catalog: 'Danh mục sai cấu trúc, nguồn, ngày hoặc số lượng',
  procedure: 'Thông tin thủ tục sai cấu trúc',
  identity: 'Mã định danh thủ tục không hợp lệ',
  duplicateId: 'Trùng định danh thủ tục',
  source: 'Đường dẫn nguồn không khớp thủ tục',
  detail: 'Chi tiết sai cấu trúc, số lượng giấy tờ hoặc liên kết biểu mẫu',
  invalidPlan: 'Không lập được danh sách giấy tờ',
  invalidCase: 'Lựa chọn trường hợp bị trùng hoặc không hợp lệ',
  invalidKey: 'Mã dòng giấy tờ bị trùng hoặc không khớp nguồn',
  wrongGroup: 'Có giấy tờ nằm ngoài trường hợp đã chọn',
  changed: 'Nội dung nhóm đã thay đổi, cần rà soát lại quy tắc chọn trường hợp',
  invalidTarget: 'Liên kết tờ khai không khớp với phương thức nộp hoặc giấy tờ',
  missingTarget: 'Mẫu đã liên kết không còn khớp thủ tục và giấy tờ',
  brokenTemplate: 'Không mở và điền được tệp mẫu kèm theo',
  duplicateCode: 'Nhiều thủ tục có cùng mã',
  duplicateContent: 'Trùng tên, phạm vi và danh sách giấy tờ giữa các mã',
  unusualCode: 'Mã thủ tục khác định dạng thường gặp',
  missingDetail: 'Chưa lưu chi tiết',
  noPaper: 'Chưa có dòng giấy tờ có tên rõ ràng',
  suspectPaper: 'Tên giấy tờ chỉ có ký hiệu hoặc một ký tự',
  partial: 'Đã có một phần giấy tờ, chưa thể xác nhận đầy đủ',
  replaced: 'Có căn cứ bãi bỏ hoặc thay thế cần kiểm tra',
  possibleCases: 'Nhiều nhóm có dấu hiệu phân trường hợp, chưa có lựa chọn riêng',
} as const;

type Finding = { issue: keyof typeof messages; code?: string; index?: number; choice?: number; group?: number; row?: number };
function blankReport() {
  return {
    stats: { records: 0, detailed: 0, emptyDossiers: 0, noSourceRows: 0, assisted: 0, sequential: 0, supplied: 0, unspecified: 0, transfer: 0, multipleGroups: 0, withChoices: 0, choices: 0, plans: 0, mapped: 0, templates: 0 },
    errors: [] as Finding[],
    warnings: [] as Finding[],
  };
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === 'string';
const text = (v: unknown): v is string => string(v) && !!v.trim();
const strings = (v: unknown) => Array.isArray(v) && v.every(text);
const quantity = (v: unknown) => v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
const dated = (v: unknown) => text(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const useful = (name: string) => /[\p{L}\p{N}].*[\p{L}\p{N}]/su.test(name);

function isProcedure(v: unknown): v is Procedure {
  return record(v) && text(v.code) && text(v.name) && text(v.type) && text(v.state) && text(v.issuer)
    && strings(v.categories) && strings(v.departments) && strings(v.targets) && string(v.id) && text(v.url);
}

function isDetail(v: unknown): v is Detail {
  return record(v) && dated(v.fetchedAt) && string(v.decision) && string(v.requirements)
    && strings(v.steps) && strings(v.results)
    && Array.isArray(v.methods) && v.methods.every(m => record(m) && text(m.name)
      && string(m.time) && string(m.description) && strings(m.fees))
    && Array.isArray(v.forms) && v.forms.every(f => record(f) && text(f.name)
      && text(f.url) && /^https:\/\/(?:[a-z0-9-]+\.)+gov\.vn\//i.test(f.url))
    && Array.isArray(v.legalBases) && v.legalBases.every(l => record(l) && string(l.code) && string(l.name))
    && Array.isArray(v.dossiers) && v.dossiers.every(g => record(g) && string(g.name) && Array.isArray(g.documents)
      && g.documents.every(d => record(d) && text(d.name) && quantity(d.original) && quantity(d.copy)));
}

// Never echo raw names, ID strings, URLs or errors in the report. Even code fields
// are untrusted when the input is malformed. Indices below are zero-based.
function publicCode(code: string) {
  return /^\d\.\d{6,7}(?:-Xoa)?$/.test(code) || code === '2.009182739' ? code : undefined;
}

export function auditCatalogue(input: unknown, plan = planFor) {
  const report = blankReport();
  const { errors, warnings, stats } = report;
  if (!record(input) || !Array.isArray(input.items) || !input.items.length || input.total !== input.items.length
      || input.source !== PROCEDURES_SOURCE || !dated(input.fetchedAt)) {
    errors.push({ issue: 'catalog' });
    if (!record(input) || !Array.isArray(input.items)) return report;
  }
  const ids = new Set<string>();
  const codes = new Set<string>();
  const seen = new Map<string, Finding>();
  stats.records = input.items.length;
  for (const [index, item] of input.items.entries()) {
    if (!isProcedure(item)) { errors.push({ issue: 'procedure', index }); continue; }
    const at = { index, code: publicCode(item.code) };
    const id = item.id.toLowerCase();
    if (!UUID.test(id)) errors.push({ issue: 'identity', ...at });
    else if (ids.has(id)) errors.push({ issue: 'duplicateId', ...at });
    ids.add(id);
    if (!/^\d\.\d{6}$/.test(item.code)) warnings.push({ issue: 'unusualCode', ...at });
    if (codes.has(item.code)) warnings.push({ issue: 'duplicateCode', ...at });
    codes.add(item.code);
    const path = item.type === 'INTERCONNECTED' ? 'thu-tuc-hanh-chinh-lien-thong/' : 'thu-tuc-hanh-chinh/';
    if (item.url !== 'https://dichvucong.gov.vn/' + path + item.id) errors.push({ issue: 'source', ...at });
    if (item.detail == null) { warnings.push({ issue: 'missingDetail', ...at }); continue; }
    if (!isDetail(item.detail)) { errors.push({ issue: 'detail', ...at }); continue; }
    stats.detailed++;
    const { dossiers: docs, evidence } = paperSource(item);
    if (!item.detail.dossiers.length) stats.emptyDossiers++;
    if (!item.detail.dossiers.some(g => g.documents.length)) stats.noSourceRows++;
    if (evidence?.status === 'listed') stats.supplied++;
    if (evidence?.status === 'unspecified' || evidence?.status === 'transfer') stats[evidence.status]++;
    if (evidence?.status === 'partial' || evidence?.status === 'replaced') warnings.push({ issue: evidence.status, ...at });
    const identity = JSON.stringify([item.name, item.type, item.issuer, item.departments, item.categories, item.targets, item.detail.dossiers]);
    const original = seen.get(identity);
    if (original) {
      if (!warnings.includes(original)) warnings.push(original);
      warnings.push({ issue: 'duplicateContent', ...at });
    } else seen.set(identity, { issue: 'duplicateContent', ...at });
    for (const [group, g] of docs.entries()) {
      for (const [row, d] of g.documents.entries()) {
        if (!useful(d.name)) warnings.push({ issue: 'suspectPaper', ...at, group, row });
      }
    }

    try {
      const base = plan(item, null, 'paper');
      const cases = base.groupOptions.map(g => g.index);
      const minimum = 'authorization' in base && base.authorization === true ? -1 : 0;
      if (new Set(cases).size !== cases.length || base.groupOptions.some(c =>
        !Number.isSafeInteger(c.index) || c.index < minimum || c.index >= docs.length || !text(c.label))) {
        errors.push({ issue: 'invalidCase', ...at });
        continue;
      }
      if (cases.length) { stats.withChoices++; stats.choices += cases.length; }
      if (!cases.length && (reviewedCase(item.code) || scenario(item, null).outdated)) {
        warnings.push({ issue: 'changed', ...at });
      }
      const groups = docs.filter(g => g.documents.length);
      if (groups.length > 1) stats.multipleGroups++;
      // Merely a review queue. Two groups can also be complementary requirements.
      if (base.review?.mode === 'combine') stats.assisted++;
      if (base.review?.mode === 'steps') stats.sequential++;
      if (!base.review && !cases.length && groups.filter(g => /trường hợp|đối với|^TH\s*\d/iu.test(g.name)).length > 1) {
        warnings.push({ issue: 'possibleCases', ...at });
      }
      const template = formId(item.code, item.name);
      let matched = false;
      for (const choice of cases.length ? cases : [undefined]) {
        const where = { ...at, choice };
        const scope = choice === undefined ? undefined : scenario(item, choice);
        const paper = choice === undefined ? base : plan(item, choice, 'paper');
        const plans = paper.channels ? [paper, plan(item, choice ?? null, 'online')] : [paper];
        for (const [channel, current] of plans.entries()) {
          stats.plans++;
          const keys = new Set<string>();
          for (const row of current.rows) {
            const parts = /^(0|[1-9]\d*)-(0|[1-9]\d*)$/.exec(row.key);
            if (!parts || Number(parts[1]) !== row.group || !docs[row.group]?.documents[Number(parts[2])] || keys.has(row.key)) {
              errors.push({ issue: 'invalidKey', ...where });
            }
            if (scope && !scope.applies(row.group)) errors.push({ issue: 'wrongGroup', ...where, group: row.group });
            keys.add(row.key);
          }
          const exempt = item.code === '3.000670' && choice === 2 && evidence?.status === 'listed';
          if (!current.rows.some(r => !r.blocked && useful(r.label)) && !exempt &&
              !['unspecified', 'transfer', 'replaced'].includes(evidence?.status ?? '')) warnings.push({ issue: 'noPaper', ...where });
          const targets = current.rows.filter(r => r.form);
          const portals = current.rows.filter(r => r.portal);
          if (targets.length > 1 || current.target?.key !== targets[0]?.key || (!template && targets.length)
            || (channel === 0 ? portals.length : targets.length || portals.length !== 1 || portals[0].canSkip)) {
            errors.push({ issue: 'invalidTarget', ...where });
          }
          if (targets.length === 1 && !channel) matched = true;
        }
      }
      if (matched && template) stats.mapped++;
      if (template && !matched) errors.push({ issue: 'missingTarget', ...at });
    } catch { errors.push({ issue: 'invalidPlan', ...at }); }
  }
  return report;
}

export async function auditPackage() {
  const source = readFileSync('apps/api/data/procedures/catalog.json.gz');
  const catalog: unknown = JSON.parse(gunzipSync(source, { maxOutputLength: 256 * 1024 * 1024 }).toString('utf8'));
  const report = auditCatalogue(catalog);
  if (!record(catalog) || !Array.isArray(catalog.items)) return report;
  const resolved = new Set(catalog.items.filter(isProcedure).filter(i => i.detail && formId(i.code, i.name)).map(i => i.code));
  const checked = new Set();
  for (const [id, code] of templates) {
    if (!resolved.has(code)) report.errors.push({ issue: 'missingTarget', code });
    if (checked.has(id)) continue;
    checked.add(id);
    const name = typeof id === 'string' ? id : 'ht-' + id;
    try {
      const file = readFileSync('apps/web/public/procedure-forms/' + name + '.docx');
      await fillTemplate(new Uint8Array(file).buffer, id, {});
      report.stats.templates++;
    } catch { report.errors.push({ issue: 'brokenTemplate', code }); }
  }
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(a => a !== '--json')) {
    console.error('Chỉ hỗ trợ tùy chọn --json. Chạy tại thư mục gốc dự án.');
    process.exitCode = 1;
    return;
  }
  const report = await auditPackage().catch(() => {
    const failed = blankReport();
    failed.errors.push({ issue: 'catalog' });
    return failed;
  });
  const { stats, errors, warnings } = report;
  if (errors.length) process.exitCode = 1;
  if (args.includes('--json')) { console.log(JSON.stringify(report)); return; }
  console.log('Danh mục có %d thủ tục, %d mục có chi tiết, %d mục không có nhóm hồ sơ trong dữ liệu gốc.', stats.records, stats.detailed, stats.emptyDossiers);
  console.log('Nguồn có %d mã không có dòng giấy tờ. Đã bổ sung danh sách cho %d mã, %d mã không có danh sách cố định, %d mã do cơ quan nhận đơn quốc tế.', stats.noSourceRows, stats.supplied, stats.unspecified, stats.transfer);
  console.log('Có %d thủ tục cần người dùng kết hợp nhóm và %d thủ tục theo bước liên tiếp.', stats.assisted, stats.sequential);
  console.log('Đã kiểm tra %d phương án, %d thủ tục có %d lựa chọn trường hợp, %d thủ tục gắn được tờ khai, %d tệp mẫu.', stats.plans, stats.withChoices, stats.choices, stats.mapped, stats.templates);
  console.log('Phát hiện %d lỗi và %d cảnh báo cần đối chiếu.', errors.length, warnings.length);
  for (const findings of [errors, warnings]) {
    const groups = new Map<Finding['issue'], string[]>();
    for (const f of findings) {
      const examples = groups.get(f.issue) ?? [];
      examples.push(f.code ?? (f.index === undefined ? '' : '#' + f.index));
      groups.set(f.issue, examples);
    }
    for (const [name, examples] of groups) {
      console.log('• %d × %s %s', examples.length, messages[name], examples.filter(Boolean).slice(0, 4).join(', '));
    }
  }
}

if (require.main === module) void main();
