/** Read-only, anonymous catalogue exposed by the Cổng Dịch vụ công Quốc gia. */
const PORTAL = 'https://dichvucong.gov.vn';
export const PROCEDURES_SOURCE = PORTAL + '/tra-cuu-thu-tuc/danh-sach';
export const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Keep identity data out of public searches, including the browser query cache. */
export function containsIdentityData(query: string) {
  const text = query.trim().normalize('NFKC');
  // These two published catalogue references are exceptions only as exact queries.
  if (text === '2.009182739' || text === '05/2015/2015') return false;
  if (text.includes('|')) return true;
  // A legal citation can itself have nine digits, e.g. 15423/2008/QĐ-UBND.
  // Mask only the reference, so a separate identity number still triggers the guard.
  const other = text.replace(/(?<!\p{Nd})\d{1,5}\s*\/\s*(?:19|20)\d{2}(?:\s*\/\s*(?:19|20)\d{2})?(?=\s*\/\s*\p{L})/gu, 'VB');
  return /\p{Nd}{9}/u.test(other.replace(/[^\p{L}\p{Nd}]/gu, ''));
}

export interface Procedure {
  id: string;
  code: string;
  name: string;
  categories: string[];
  departments: string[];
  issuer: string;
  targets: string[];
  type: string;
  state: string;
  url: string;
  detail?: Detail;
}
// Keep these source records accessible by exact code and ID. They remain in
// the archive, but should not outrank a verified procedure on a free-text query.
// Re-evaluate on refresh if a new decision or a real dossier becomes available.
export function needsExactCode(item: Procedure) {
  const d = item.detail;
  if (!d || d.dossiers.some(g => g.documents.length)) return false;
  const steps = d.steps.join(' ').trim().toLowerCase();
  return item.code === '1.116139' && item.id === '019fcbca-18c5-769b-939e-26de84a09748' && !d.decision && steps === 'test'
    || item.code === '1.116216' && item.id === '019fefca-f30a-7442-b538-7b00a377f1ce' && d.decision === 'SDBCBCA/1108' &&
        steps === 'cách thức thực hiện'
    || item.code === '1.117185' && item.id === '01a132db-d41a-715e-b3ae-f45467079a6d' && d.decision === '3010/QĐ-UBND' &&
        item.issuer === 'UBND tỉnh Sơn La' && /xét tặng giải thưởng khoa học/iu.test(item.name);
}

export interface Detail {
  fetchedAt: string;
  decision: string;
  steps: string[];
  requirements: string;
  results: string[];
  dossiers: {name: string; documents: {name: string; original: number | null; copy: number | null}[]}[];
  forms: {name: string; url: string}[];
  legalBases: {code: string; name: string}[];
  methods: {name: string; time: string; description: string; fees: string[]}[];
}
export interface ProcedureCatalog {
  source: string;
  fetchedAt: string;
  total: number;
  items: Procedure[];
}
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.filter(isRow) : [];
const clean = (v: unknown): string => typeof v === 'string' ? v.normalize('NFC').trim() : '';
const strings = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.map(clean).filter(Boolean))] : [];

async function read(path: string, payload: Row): Promise<Row> {
  const response = await fetch(PORTAL + '/api/v1/' + path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel();
    throw new Error('Cổng Dịch vụ công Quốc gia trả về HTTP ' + response.status);
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 5_000_000) {
      await reader.cancel();
      throw new Error('Phản hồi của Cổng Dịch vụ công quá lớn');
    }
    parts.push(value);
  }
  const result: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!isRow(result) || result.code !== 'OK' || !isRow(result.data)) {
    throw new Error('Cổng Dịch vụ công trả về dữ liệu không đúng cấu trúc');
  }
  return result.data;
}

export async function fetchProcedurePage(lastId: string) {
  if (lastId && !UUID.test(lastId)) throw new Error('Mã phân trang không hợp lệ');
  const data = await read('submitting/formality/list-all-public-formality-by-citizen', {
    limit: 100, lastId, q: '', categoryId: '', departmentCode: '',
  });
  const total = Number(data.total);
  if (!Number.isSafeInteger(total) || total <= 0 || !Array.isArray(data.items))
    throw new Error('Danh mục thủ tục không hợp lệ');
  const items = data.items.map((row: unknown): Procedure => {
    if (!isRow(row) || !UUID.test(clean(row.id)) || !clean(row.name) || !clean(row.code))
      throw new Error('Thiếu thông tin định danh thủ tục');
    const id = clean(row.id);
    const path = row.type === 'INTERCONNECTED' ? '/thu-tuc-hanh-chinh-lien-thong/' : '/thu-tuc-hanh-chinh/';
    return {
      id, code: clean(row.code), name: clean(row.name), categories: strings(row.categories),
      departments: strings(row.departments), issuer: clean(row.departmentPromulgate),
      targets: strings(row.formalityTargetType), type: clean(row.type), state: clean(row.state),
      url: PORTAL + path + id,
    };
  });
  return { items, total, lastId: clean(data.lastId) };
}

const methodNames: Record<string, string> = {
  ONLINE: 'Trực tuyến', DIRECT: 'Trực tiếp', POSTAL: 'Dịch vụ bưu chính',
};
const periods: Record<string, string> = {
  HOUR: 'giờ', DAY: 'ngày', WORKING_DAY: 'ngày làm việc', WEEK: 'tuần', MONTH: 'tháng', YEAR: 'năm',
};
const quantity = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

function duration(method: Row) {
  const amount = method.processingTime;
  const unit = clean(method.processingTimeUnit);
  // OTHER is common for civil status procedures. A bare "1" is not necessarily one working day.
  if (typeof amount === 'string' && /\p{L}/u.test(amount)) return clean(amount);
  if (typeof amount === 'number' && amount > 0 && Object.hasOwn(periods, unit))
    return amount.toLocaleString('vi-VN') + ' ' + periods[unit];
  return '';
}

function feeText(fee: Row) {
  const description = clean(fee.description);
  // A numeric zero can refer to a locally determined fee, a partial waiver or an unknown fee.
  // Preserve the published qualification and never infer that a procedure is free.
  const amount = typeof fee.value === 'number' && fee.value > 0
    ? fee.value.toLocaleString('vi-VN') + ' ' + (clean(fee.currencyName) || 'VNĐ') : '';
  return [amount, description].filter(Boolean).join(' · ');
}

// The portal frequently lists the required document without a downloadable file.
// Only attach a reviewed public form when the same dossier item names its exact legal version.
const canTho = 'https://congan.cantho.gov.vn/uploads/thu-tuc-hanh-chinh/';
const laiChau = 'https://dichvucong.laichau.gov.vn/public_dir/12/giayto/';
const publishedForms = [
  {
    version: '116/2026/TT-BCA', pattern: /\bmẫu CT01\b/i,
    name: 'CT01 · Tờ khai thay đổi thông tin cư trú',
    url: canTho + 'mau-ct01-to-khai-thay-doi-thong-tin-cu-tru.docx',
  },
  {
    version: '116/2026/TT-BCA', pattern: /\bmẫu CT02\b/i,
    name: 'CT02 · Tờ khai cư trú cho người Việt Nam định cư ở nước ngoài về Việt Nam sinh sống',
    url: 'https://congan.angiang.gov.vn/sites/default/files/2026/10/bieu-mau/CT02-ban%20h%C3%A0nh%20k%C3%A8m%20116.2026.BCA__0.docx',
  },
  {
    version: '69/2026/TT-BCA', pattern: /\bmẫu TK01\b/i,
    name: 'TK01 · Đề nghị cấp hộ chiếu phổ thông cho người từ đủ 14 tuổi',
    url: canTho + 'library-20260723141536-4ceb4f94-31cf-49ef-8a68-0e0413fb7b85-mau-tk01.doc',
  },
  {
    version: '69/2026/TT-BCA', pattern: /\bmẫu TK01a\b/i,
    name: 'TK01a · Đề nghị cấp hộ chiếu phổ thông cho người dưới 14 tuổi',
    url: canTho + 'library-20260723141536-98092dc7-c66f-4885-86f0-814f7c791dc4-mau-tk01a.doc',
  },
  {
    version: '69/2026/TT-BCA', pattern: /\bmẫu TK04\b/i,
    name: 'TK04 · Đề nghị khôi phục giá trị sử dụng hộ chiếu phổ thông',
    url: canTho + 'library-20260723141536-b6a12861-ec93-4ef0-b878-2bf978e11896-mau-tk04_1.doc',
  },
  {
    version: '69/2026/TT-BCA', pattern: /\bmẫu TK05\b/i,
    name: 'TK05 · Trình báo mất hộ chiếu phổ thông',
    url: canTho + 'library-20260723141536-99ae2b68-13a3-4293-8cb5-e66cb31c05fc-mau-tk05.doc',
  },
  {
    version: '151/2025/NĐ-CP', pattern: /đăng ký biến động đất đai.{0,80}mẫu số 18\b/i,
    name: 'Mẫu 18 · Đơn đăng ký biến động đất đai, tài sản gắn liền với đất',
    url: laiChau + '2025/11/Mus18_20251121100217.docx',
  },
  {
    version: '151/2025/NĐ-CP', pattern: /đơn đề nghị tách thửa.{0,65}mẫu số 21\b/i,
    name: 'Mẫu 21 · Đơn đề nghị tách thửa đất, hợp thửa đất',
    url: laiChau + '2025/07/Mus21_20250717103946.docx',
  },
  {
    version: '151/2025/NĐ-CP', pattern: /bản vẽ tách thửa.{0,65}mẫu số 22\b/i,
    name: 'Mẫu 22 · Bản vẽ tách thửa đất, hợp thửa đất',
    url: laiChau + '2025/07/Mus22_20250717103946.docx',
  },
];

export function withPublishedForms(detail: Detail): Detail {
  const forms = detail.forms.filter(f => f.url.startsWith(PORTAL + '/'));
  const documents = detail.dossiers.flatMap(group => group.documents.map(d => d.name.replace(/\s+/g, ' ')));
  for (const {version, pattern, name, url} of publishedForms) {
    if (documents.some(doc => pattern.test(doc) && doc.split(/[\s(),;.]+/).includes(version))) {
      forms.push({ name: name + ' (' + version + ')', url });
    }
  }
  return { ...detail, forms };
}

export function normalizeProcedureDetail(id: string, data: unknown, fetchedAt: string): Detail {
  if (!UUID.test(id) || !isRow(data) || data.id !== id || !clean(data.code) || !clean(data.name))
    throw new Error('Thông tin thủ tục không trùng với yêu cầu');
  const proposal = isRow(data.procedureProposal) ? data.procedureProposal : {};
  const cases = rows(data.executionCases);
  if (!cases.length && rows(data.profileComponents).length) cases.push({ profileComponents: data.profileComponents });
  const forms = new Map<string, string>();
  const dossiers = cases.map(group => ({
    name: clean(group.name),
    documents: rows(group.profileComponents).map(doc => {
      const detail = isRow(doc.detail) ? doc.detail : {};
      const source = isRow(detail.data) ? detail.data : doc;
      for (const attachment of rows(source.attachments)) {
        const fileName = clean(attachment.fileName);
        const fileUrl = clean(attachment.url);
        // The portal also returns opaque POST-only attachment IDs, which are not download URLs.
        if (fileName && /^https:\/\/dichvucong\.gov\.vn\//i.test(fileUrl)) forms.set(fileUrl, fileName);
      }
      return {
        name: clean(detail.name) || clean(doc.name),
        original: quantity(doc.originalQty), copy: quantity(doc.copyQty),
      };
    }).filter(doc => doc.name),
  })).filter(group => group.documents.length || group.name);
  return withPublishedForms({
    fetchedAt,
    decision: clean(data.decisionNo) || clean(proposal.decisionNumber) || clean(proposal.proposalNumber),
    steps: rows(data.executionSteps).map(step => [clean(step.name), clean(step.description)].filter(Boolean).join('\n')).filter(Boolean),
    requirements: clean(data.requirementsAndConditions),
    results: strings(rows(data.resultsDetails).map(row => row.name)),
    dossiers,
    forms: [...forms].map(([url, name]) => ({ url, name })),
    legalBases: rows(data.legalBasisesDetails)
      .map(law => ({ code: clean(law.code), name: clean(law.name) })).filter(law => law.code || law.name),
    methods: rows(data.executionMethods).map(method => ({
      name: Object.hasOwn(methodNames, clean(method.submissionMethod))
        ? methodNames[clean(method.submissionMethod)] : 'Hình thức khác',
      time: duration(method),
      description: clean(method.description),
      fees: strings(rows(method.fees).map(feeText)),
    })),
  });
}

export async function fetchProcedureDetail(id: string, expectedCode?: string): Promise<Detail> {
  if (!UUID.test(id)) throw new Error('Mã thủ tục không hợp lệ');
  const data = await read('configuring/formality/get-formality-by-citizen', {id});
  if (expectedCode && clean(data.code) !== expectedCode) throw new Error('Mã thủ tục trên cổng đã thay đổi');
  return normalizeProcedureDetail(id, data, new Date().toISOString());
}
