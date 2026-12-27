import type { Procedure } from '../types';
import { formId, type Values } from './model';
import { clean, scenario } from './scenarios';
export { caseName, clean } from './scenarios';
import { chosenHouse, accessory, groupSummary, validGroups, type GroupSelection } from './groupReview';
import { matchingRows } from './readiness';
import type { FormOption } from './declarations';
import type { Declaration } from './schema';

export type Channel = 'paper' | 'online';
export type Row = {
  alternatives?: { label: string; counts: string }[];
  blocked?: boolean;
  incompleteSource?: boolean;
  accessory?: boolean;
  key: string; group: number; groupName: string; label: string; counts: string; form: boolean; portal: boolean; canSkip: boolean;
  /** Mẫu dạng khai báo đang dùng cho dòng này, hoặc lý do mẫu chưa điền được. */
  declaration?: Declaration;
  locked?: string;
  /** Dòng có nhiều mẫu theo loại việc. Mẫu đang chọn nằm ở declaration. */
  options?: FormOption[];
  /** Ai nộp hoặc khi nào nộp giấy này, khi nguồn không ghi. */
  audience?: string;
  /** Mọi người làm thủ tục đều nộp, dù nguồn viết kèm điều kiện. */
  always?: boolean;
};
export type RecordState = {
  files: File[];
  status: 'missing' | 'selected' | 'draft' | 'attached' | 'generated' | 'verified' | 'paper' | 'skipped' | 'recheck' | 'portal';
  values?: Values;
  declaration?: Declaration;
  reason?: string;
  choice?: number;
};
export type Dossier = Record<string, RecordState>;
export const emptyRow: RecordState = { status: 'missing', files: [] };
export const labels: Record<RecordState['status'], string> = {
  selected: 'Đã chọn loại giấy tờ', portal: 'Đã tự xác nhận kê khai', recheck: 'Cần xác nhận lại', missing: 'Chưa chuẩn bị', draft: 'Đang điền', attached: 'Chờ đối chiếu', generated: 'Đã tạo tờ khai',
  verified: 'Đã đối chiếu', paper: 'Đã có bản giấy', skipped: 'Không áp dụng',
};
const application = /^(?:\(?[\da-zđ][.)]\s*)?(?:Đơn|Tờ khai|(?:Giấy|Phiếu|Văn bản) (?:đề nghị|yêu cầu))\s/iu;
const condition = /(?<!\p{L})(?:nếu|trường hợp)(?!\p{L})|^(?:đối với|khi)\s|^(?:công dân|người|cá nhân)\s[^;.]*?\sphải (?:nộp|xuất trình)\s/iu;
const interactive = /^(?:mẫu (?:hộ tịch )?|tờ khai [^.;(]*)điện tử tương tác/iu;
/** Giấy tờ chính kèm câu quy định cho một hoàn cảnh, như Giấy chứng sinh; trường hợp không có thì nộp văn bản khác. */
const fallback = /^(.{8,}?)[;.,]\s*(?=(?:trường hợp|nếu)\s(?:[^;.]|\.(?=\S))*?(?:\sthì\s|không có|không phải (?:nộp|xuất trình)|đã nộp|khai thác)|đối với\s[^;.]*?ủy quyền)/iu;
/** Chỉ người nhờ người khác làm thay mới có, dù nguồn không ghi điều kiện. */
const delegated = /^(?:bản sao )?văn bản ủy quyền (?:cho cá nhân thực hiện|của các thành viên hộ gia đình cho một thành viên|mẫu số|yêu cầu cấp)/iu;
/** Giấy tờ mà nguồn chỉ yêu cầu trong một số hoàn cảnh. */
export function situational({ canSkip, form, label, audience, always }: Row) {
  if (always || audience) return !always;
  const paper = fallback.exec(label)?.[1] ?? label;
  return canSkip && !form && (delegated.test(label) || condition.test(paper) || !application.test(label) && /(?<!\p{L})đối với\s/iu.test(paper));
}

const measured = 'Chỉ nộp khi muốn đo lại để xác định kích thước, diện tích thửa đất.';
/**
 * Nguồn liệt kê chung giấy tờ của mọi trường hợp đăng ký biến động đất đai. Người nộp được ghi theo Phần B mục II của Quy định
 * kèm theo Quyết định 44/2026/QĐ-UBND của Ủy ban nhân dân Thành phố; `true` là giấy ai cũng nộp.
 */
const land: Record<string, [RegExp, string | true][]> = {
  '1.115924': [
    [/^Giấy chứng nhận đã cấp/iu, true],
    [/^Hợp đồng hoặc văn bản về việc chuyển quyền/iu, true],
    [/^Giấy chứng nhận đăng ký doanh nghiệp/iu, 'Chỉ dành cho doanh nghiệp, tổ chức.'],
    [/^Mảnh trích đo/iu, measured],
    [/^Văn bản .*khoáng sản/iu, 'Chỉ nộp khi chuyển nhượng quyền khai thác khoáng sản.'],
  ],
  '1.115928': [
    [/^mẫu Bản vẽ tách thửa đất/iu, 'Chỉ nộp khi phải tách thửa hoặc hợp thửa.'],
    [/^Mảnh trích đo/iu, measured],
  ],
};
function landUse(code: string, label: string): Pick<Row, 'always' | 'audience'> {
  const use = land[code]?.find(([paper]) => paper.test(label))?.[1];
  return use === true ? { always: true } : use ? { audience: use } : {};
}
/** Số nhóm giấy tờ dành cho từng trường hợp, người nộp chỉ cần nhóm của mình. */
export const caseCount = (rows: Row[]) => new Set(rows.filter(r =>
  /(?<!\p{L})(?:nếu|trường hợp|đối với)(?!\p{L})|^TH\s*\d/iu.test(r.groupName)).map(r => r.group)).size;
export function complete(row: Row, record?: RecordState) {
  if (!record || row.blocked) return false;
  if (row.alternatives && !validChoice(row, record.choice)) return false;
  if (row.portal) return record.status === 'portal';
  return record.status === 'paper' || record.files.length > 0 &&
    (record.status === 'verified' || row.form && record.status === 'generated');
}

// A declaration anchors the other confirmations to the people and facts on it.
// Keep the user's evidence but require fresh review when that anchor changes.
// Một hồ sơ có thể gồm nhiều tờ khai riêng, sửa tờ này không làm mất hiệu lực của tờ kia.
export function amend(dossier: Dossier, row: Row, entry: RecordState, rows: Row[] = []): Dossier {
  const own = (r: Row) => r.declaration || r.options;
  const separate = new Set(own(row) ? rows.filter(own).map(r => r.key) : []);
  const next = { ...dossier };
  if (row.form || row.portal) {
    for (const [key, state] of Object.entries(dossier)) {
      if (key === row.key || separate.has(key)) continue;
      if (state.status === 'verified') next[key] = { status: 'attached', files: state.files };
      if (state.status === 'generated') next[key] = { status: 'draft', values: state.values, files: [],
        ...(state.declaration ? { declaration: state.declaration } : {}) };
      if (state.status === 'paper' || state.status === 'skipped' || state.status === 'portal') {
        next[key] = { ...state, status: 'recheck' };
      }
    }
  }
  if (entry.status === 'missing') delete next[row.key];
  else next[row.key] = entry;
  return next;
}
export function validChoice(row: Row, choice?: number) {
  return choice !== undefined && Number.isSafeInteger(choice) && !!row.alternatives?.[choice];
}

export function choiceLabel(row: Row, state?: RecordState) {
  const choice = state?.choice === undefined ? undefined : row.alternatives?.[state.choice];
  return choice ? [choice.label, choice.counts].filter(Boolean).join(' · ') : '';
}

function amounts(doc: { original: number | null; copy: number | null }) {
  return [doc.original && doc.original + ' bản chính', doc.copy && doc.copy + ' bản sao'].filter(Boolean).join(' · ');
}

/** Nhóm ghi cả tờ khai giấy lẫn mẫu điện tử tương tác: mỗi cách nộp chỉ dùng một loại. Mỗi mẫu giấy có một mẫu điện tử tương ứng. */
function pair(documents: { name: string }[]) {
  const find = (pattern: RegExp) => documents.flatMap((doc, j) => pattern.test(clean(doc.name)) ? [j] : []);
  const online = find(interactive);
  const papers = find(/^tờ khai\s/iu).filter(j => !online.includes(j));
  return online.length && (papers.length === 1 || papers.length > 1 && papers.length === online.length) ? { online, papers } : undefined;
}

export function planFor(item: Procedure, selected: number | null, channel: Channel, groups?: GroupSelection) {
  const plan = scenario(item, selected);
  const docs = plan.documents;
  const evidence = plan.evidence;
  const targets = new Set(matchingRows(item.code, item.name, docs));
  const form = formId(item.code, item.name);
  const groupOptions = plan.choices;
  const attention: string[] = [];
  if (evidence?.papers.length || evidence?.cases?.length) attention.push(...(evidence.status === 'partial' ? ['Danh sách một phần. Chưa đủ căn cứ xác nhận hồ sơ.'] : []),
    evidence.note, evidence.location + ' · ' + evidence.source);
  const review = plan.review;
  const scope = review && validGroups(review, groups) ? groupSummary(review, groups) : undefined;
  if (review?.mode === 'steps') attention.push('Các nhóm là những bước nối tiếp. Hãy kiểm tra giấy tờ của từng bước theo trách nhiệm của đơn vị thực hiện.');
  const house = scope && chosenHouse(review, groups);
  if (house) attention.push(...scope.detail, 'Giấy tờ về đất đã có trên cơ sở dữ liệu quốc gia thì không phải nộp. Hỏi nơi tiếp nhận nếu nhà thuộc khu bảo vệ di sản.');
  else if (scope) attention.push(scope.omitted.length
    ? 'Đã loại ' + scope.omitted.length + ' nhóm theo lựa chọn cá nhân. Kiểm tra lại giấy tờ kèm theo và các nhóm đã loại trước khi nộp.'
    : 'Đang giữ toàn bộ nhóm. Hãy đối chiếu các điều kiện áp dụng, bao gồm cả giấy tờ kèm theo.');
  if (plan.outdated) attention.push('Danh mục đã thay đổi. Đang hiển thị các nhóm theo nguồn, chưa thể tách theo trường hợp. Hãy kiểm tra trên Cổng Dịch vụ công.');
  const references = plan.refs.map(i => docs[i]);
  if (!review && !plan.outdated && !groupOptions.length && docs.filter(g => g.documents.length && /trường hợp|đối với|^TH\s*\d/iu.test(g.name)).length > 1) {
    attention.push('Nguồn chia thành nhiều nhóm. Hãy xem điều kiện của từng nhóm và giữ lại cả giấy tờ dùng chung. Bộ lọc bên dưới chỉ thay đổi phần đang xem.');
  }
  const rows: Row[] = [];
  const notes: string[] = [];
  let channels = false;
  const mapped = typeof form === 'number' && !!form;
  const applies = (i: number) => plan.applies(i) && !plan.refs.includes(i);
  const pairs = docs.map((group, i) => mapped || !applies(i) ? undefined : pair(group.documents));
  const paperAlternative = mapped || pairs.some(Boolean);
  const first = new Set<string>();
  docs.forEach((group, i) => {
    if (!applies(i)) return;
    const name = clean(group.name);
    const note = /^(lưu ý|ghi chú)(\s|:|$)/iu.test(name);
    if (plan.checked && item.code === '1.002759' && i === 27) {
      // This is an employer endorsement on the participant's TK1-TS, not a second form.
      attention.push(name);
      return;
    }
    if (plan.checked && item.code === '1.001667' && i === 0) {
      attention.push(name);
      return;
    }
    if (plan.checked && item.code === '1.001667' && (i === 10 || i === 3)) attention.push(name);
    // Only collapse explicitly reviewed alternatives. Preserve every source description.
    if (plan.checked && group.documents.length > 1 &&
      /một trong (?:các|những|các loại) (giấy tờ|văn bản|tài liệu) sau(?: đây)?$/iu.test(name)) {
      const alternatives = group.documents.map(doc => ({
        label: clean(doc.name), counts: /bản chính hoặc bản sao/iu.test(name + ' ' + doc.name) ? '' : amounts(doc),
      }));
      const core = item.code === '1.001667' && (i === 1 || i === 2) || item.code === '1.014752';
      rows.push({ key: i + '-0', group: i, groupName: '', label: name, counts: 'Chọn 1 trong ' + alternatives.length,
        form: false, portal: false, canSkip: !core, alternatives });
      return;
    }
    if (name && !group.documents.length) notes.push(name);
    // Keep all instructions even when their group was excluded.
    group.documents.forEach((doc, j) => {
      const key = i + '-' + j;
      const label = clean(doc.name);
      const target = targets.has(key);
      if (item.code === '3.000228' && /đăng ký mẫu con dấu/iu.test(label)) {
        attention.push('Nguồn có một dòng về đăng ký mẫu con dấu của cơ quan. Dòng này chưa được tính vào giấy tờ cá nhân. Đối chiếu bước 2 trong Cách thực hiện và xác nhận lại tại nơi tiếp nhận.');
        notes.push('Dòng cần đối chiếu với nguồn — ' + label);
        return;
      }
      if (!/[\p{L}\p{N}].*[\p{L}\p{N}]/su.test(label)) {
        rows.push({ key, group: i, groupName: name, label: 'Nguồn chưa ghi rõ tên giấy tờ. Hãy đối chiếu tại cơ quan tiếp nhận.',
          counts: '', form: false, portal: false, canSkip: false, blocked: true });
        return;
      }
      const guidance = paperAlternative && !doc.original && !doc.copy &&
        /^(?:trường hợp (?:các thông tin cá nhân trong|giấy tờ tùy thân sử dụng|không khai thác được thông tin|gửi hồ sơ qua hệ thống bưu chính|cơ quan đăng ký hộ tịch khai thác được|người yêu cầu đã nộp bản điện tử)|người (?:có )?yêu cầu .+thực hiện việc nộp\/xuất trình)/iu.test(label);
      if (guidance || note || /^(?:(?:lưu ý|ghi chú)\s*:|giá trị sử dụng của giấy tờ\s|người nộp thuế không phải nộp\s)/iu.test(label) || /^người có yêu cầu .*(?:các )?giấy tờ sau$/iu.test(label)) {
        notes.push(label);
        return;
      }
      const online = interactive.test(label);
      const declared = target || pairs[i]?.papers.includes(j);
      const digital = pairs[i]?.online ?? [];
      if (paperAlternative && (online || declared)) {
        channels = true;
        if (channel === (online ? 'paper' : 'online')) return;
        first.add(key);
      }
      if (online && digital.length > 1) {
        // Mỗi việc hộ tịch có một mẫu điện tử riêng, một hồ sơ chỉ kê khai một mẫu.
        if (j === digital[0]) rows.push({ key, group: i, groupName: name, label: 'Mẫu điện tử tương tác của việc cần làm',
          counts: 'Chọn 1 trong ' + digital.length, form: false, portal: true, canSkip: false,
          alternatives: digital.map(n => ({ label: clean(group.documents[n].name), counts: '' })) });
        return;
      }
      if (/^\p{L}{0,4}ờng hợp nộp hồ sơ trực tuyến thì thành phần hồ sơ/iu.test(label) ||
          /^công dân khai báo thông tin theo/iu.test(label)) {
        notes.push(label);
        return;
      }
      const counts = amounts(doc);
      // A selected rental case needs both its declaration and the rental document.
      // Other rows may be conditional. A skipped row always needs a reason.
      const rental = form === 'ct01' && /do thuê, mượn, ở nhờ/i.test(name) && /^hợp đồng, văn bản về việc cho thuê/i.test(label);
      const portal = paperAlternative && online && channel === 'online';
      const primary = plan.checked && (
        (item.code === '1.002759' || item.code === '1.001939') && label.includes('(Mẫu TK1-TS)') ||
        item.code === '3.000228' || item.code === '1.001667' && (i === 26 || i === 6 || i === 21 || i === 22 && !j) ||
        item.code === '2.000693' && (i === 0 || i === 14 || i === 15 && !j)
      );
      const proxy = plan.authorization && (selected === i || i === 0 && j === 0);
      const core = !plan.outdated && (
        item.code === '1.012786' && (/^\(1\) Đơn đăng ký biến động/iu.test(label) || /^\(2\) Bản gốc Giấy chứng nhận/iu.test(label)) ||
        item.code === '1.115971' && j < 2 ||
        form === 'ct01' && /(tờ khai thay đổi thông tin cư trú \(của từng người\)|^văn bản đề nghị (gia hạn|đăng ký) tạm trú)/iu.test(label)
      );
      const canSkip = !review?.proxies?.includes(i) && !core && !primary && !proxy && !portal && !rental && !(pairs[i]?.papers.length === 1 && declared) && (!target || form === 18) && !(form === 'tk01' && /^ảnh mới chụp/iu.test(label));
      rows.push({ key, label, group: i, groupName: name, counts: portal ? '' : counts, form: target, portal, canSkip, ...landUse(item.code, label) });
    });
  });
  if (evidence) {
    for (const row of rows) {
      if (evidence.status !== 'listed') row.incompleteSource = true;
      if (item.code === '1.117128' && !row.label.startsWith('Nếu ')) row.canSkip = false;
      if (item.code === '1.116228') {
        if (row.group === 0) row.canSkip = false;
        // The portal embeds its five alternatives at the end of three step
        // descriptions. These indices are protected by the evidence version.
        if (row.label.startsWith('Chọn một giấy tờ làm căn cứ')) {
          const lines = item.detail!.steps[row.group - 1].split('\n');
          const start = lines.findIndex(line => line.includes('Một trong các loại giấy tờ sau'));
          const choices = lines.slice(start + 1).map(s => s.replace(/^[-\s]+/u, '').trim()).filter(Boolean);
          if (start < 0 || choices.length !== 5) row.blocked = true;
          else {
            row.alternatives = choices.map(label => ({ label, counts: '' }));
            row.counts = 'Chọn 1 trong 5';
          }
        }
      }
      if (/^(?:Đơn |Tờ (?:trình|khai) |Thông báo |Báo cáo |Giấy đề nghị |Văn bản đề nghị )/iu.test(row.label) &&
        !/nếu |khi |trường hợp |hoặc /iu.test(row.label)) row.canSkip = false;
    }
  }
  // Hồ sơ chỉ có một lá đơn và nguồn không ghi điều kiện thì đơn đó luôn phải nộp.
  const requests = rows.filter(r => application.test(r.label));
  if (!plan.outdated && requests.length === 1 && caseCount(rows) < 2 && !situational(requests[0])) requests[0].canSkip = false;
  const visible = scope && groups ? rows.filter(r => groups.included.includes(r.group)
    && (!house || Object.hasOwn(house.papers, r.key.split('-')[1]))) : rows;
  if (house) for (const row of visible) row.label = house.papers[Number(row.key.split('-')[1])] ?? row.label;
  if (review && review.mode !== 'steps') {
    const extras = new Set(review.sections.filter(accessory).map(s => s.index));
    for (const row of visible) if (extras.has(row.group)) row.accessory = true;
  }
  const leads = (r: Row) => Number(r.form || r.portal || first.has(r.key));
  // Trong một nhóm, giấy tờ ai cũng cần đứng trước giấy tờ chỉ dùng cho hoàn cảnh riêng.
  const place = new Map([...new Set(visible.map(r => r.group))].map((group, i) => [group, i]));
  visible.sort((a, b) => leads(b) - leads(a) || place.get(a.group)! - place.get(b.group)! || (evidence ? 0 : Number(situational(a)) - Number(situational(b))));
  return { rows: visible, review, scope, evidence, notes, groupOptions, channels, attention, references, authorization: plan.authorization, outdated: plan.outdated, target: visible.find(r => r.form) };
}

export function progress(rows: Row[], dossier: Dossier) {
  const excluded = (row: Row) => row.canSkip && dossier[row.key]?.status === 'skipped' && !!dossier[row.key]?.reason?.trim();
  const pending = rows.filter(row => !complete(row, dossier[row.key]) && !excluded(row));
  const skipped = rows.filter(excluded).length;
  const count = rows.length - skipped;
  const done = count - pending.length;
  const onlyExtras = count > 0 && rows.every(r => r.accessory || excluded(r));
  return { count, skipped, done, pending, ...(onlyExtras ? { onlyExtras } : {}),
    ready: count > 0 && done === count && !onlyExtras && !rows.some(r => r.incompleteSource) };
}

export function listing(title: string, code: string, url: string, label: string, rows: Row[], dossier: Dossier, attention: string[] = []) {
  return [title, code, label, url, 'Phiếu tự kiểm tra giấy tờ. Chưa gửi hồ sơ tới cơ quan tiếp nhận.', ...attention, '',
    ...rows.map((row, i) => {
      const state = dossier[row.key] ?? emptyRow;
      const selected = choiceLabel(row, state);
      return [row.groupName && rows[i - 1]?.group !== row.group && row.groupName !== label ? row.groupName : '', '[' + row.key + '] ' + row.label, row.counts, labels[state.status], state.reason,
        selected || row.alternatives?.map((a, i) => '  ' + (i + 1) + '. ' + a.label + ' ' + a.counts).join('\n'),
        ...state.files.map(file => '  ' + file.name), '\n'].filter(Boolean).join('\n');
    })].join('\n');
}
