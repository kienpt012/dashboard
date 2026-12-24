import type { ProcedureSource } from '@prisma/client';
import { SourceError, type SourceHttp } from './http';
import type { NoticeData } from './notices';
import { attributes, day, decode, feed, page, plain, slug, yearOf } from './parse';
import { clean, vietnamTime } from './shared';

/** Mục trên trang danh sách. `mark` đổi thì phải đọc lại trang chi tiết; danh sách rút gọn không có `mark`. */
export type Item = { id: string; code: string; title: string; issued: string; url: string; mark?: string; effective?: string; issuer?: string };
export type Listing = { items: Item[]; next: string | null };
export type NoticeSource = {
  source: Exclude<ProcedureSource, 'NATIONAL'>;
  /** Mục mới nhất, kèm mốc để lượt sau biết đã đọc tới đâu. */
  latest(http: SourceHttp, since?: number): Promise<{ items: Item[]; seen?: number }>;
  first(year: number): string;
  list(http: SourceHttp, cursor: string, year: number): Promise<Listing>;
  /** Trả null khi văn bản không thuộc phạm vi theo dõi. */
  detail(http: SourceHttp, item: Item): Promise<NoticeData | null>;
  covers(kind: string): boolean;
};

const required = (value: string | undefined) => {
  if (!value) throw new SourceError('BAD_FORMAT');
  return value;
};
const topic = /thủ tục hành chính|dịch vụ công|bãi bỏ|thay thế/iu;

/** Văn bản quy phạm có năm hoặc khoá trong số hiệu. Văn bản khác chỉ lấy khi liên quan thủ tục hoặc hiệu lực. */
export const relevant = (item: Item) => /^\d+-(?:19|20)\d\d-|-(?:qh|ubtvqh)\d+$/.test(slug(item.code)) || topic.test(item.title);

const MAX_ISSUES = 8;
/** Số Công báo mới hơn mốc, cũ trước mới sau, mỗi lượt có giới hạn. */
function unread<T extends { key: number }>(issues: T[], since?: number) {
  const rows = issues.sort((a, b) => a.key - b.key);
  return since === undefined ? rows.slice(-3) : rows.filter(row => row.key > since).slice(0, MAX_ISSUES);
}

const gazetteHost = 'https://congbao.chinhphu.vn';
const gazettePath = /^\/van-ban\/([a-z0-9-]+)-(\d+)(?:\/\d+)?\.htm$/;
function gazetteItem(path: string, title: string, issued: string | undefined): Item {
  const match = gazettePath.exec(path);
  if (!match || !issued) throw new SourceError('BAD_FORMAT');
  const number = /(?:^|\s)số\s+(\d[^\s,;]*\/[^\s,;]+)/iu.exec(title)?.[1];
  return { id: match[2], code: number ?? /(?:^|-)so-(\d.*)$/.exec(match[1])?.[1] ?? '', title: title || match[1], issued,
    url: gazetteHost + '/van-ban/' + match[1] + '-' + match[2] + '.htm' };
}

export const gazette: NoticeSource = {
  source: 'GAZETTE',
  covers: kind => kind !== 'QĐ-UBND',
  first: () => '1',

  async latest(http, since) {
    const items = feed(await http.read(gazetteHost + '/cac-van-ban-moi-ban-hanh.rss', 'xml')).map(row =>
      gazetteItem(new URL(row.link).pathname, row.summary, day(row.date.toISOString().slice(0, 10).split('-').reverse().join('/'))));
    const issues = feed(await http.read(gazetteHost + '/cac-so-cong-bao-moi-dang.rss', 'xml')).map(row => {
      const match = /^\/cong-bao\/[a-z0-9-]+-(\d+)\.htm$/.exec(new URL(row.link).pathname);
      return { key: Number(required(match?.[1])), url: gazetteHost + match![0] };
    });
    let seen = since;
    for (const issue of unread(issues, since)) {
      const html = page(await http.read(issue.url, 'html'));
      const blocks = html.split('class="item-child"').flatMap(block => {
        const link = /<a href="(\/van-ban\/[^"]+)"[^>]*title="([^"]*)"/.exec(block);
        return link ? [{ block, link }] : [];
      });
      if (!blocks.length) throw new SourceError('BAD_FORMAT');
      for (const { block, link } of blocks) {
        items.push(gazetteItem(link[1], clean(decode(link[2])), day(plain(block.slice(link.index)))));
      }
      seen = issue.key;
    }
    return { items, seen };
  },

  async list(http, cursor, year) {
    const base = gazetteHost + '/van-ban-dang-cong-bao';
    const html = page(await http.read(cursor === '1' ? base + '.htm' : base + '/trang-' + cursor + '.htm', 'html'));
    const items = html.split(/(?=<a href="\/van-ban\/[^"#]+" title="[^"]*" class="sapo">)/).slice(1).flatMap(block => {
      const [, path, title] = /^<a href="([^"]+)" title="([^"]*)"/.exec(block)!;
      const text = plain(block);
      // Khung "Văn bản đáng chú ý" dùng cùng mẫu nhưng không ghi ngày.
      if (!text.includes('[Ban hành:')) return [];
      const item = gazetteItem(path, clean(decode(title)), day(/\[Ban hành:([^\]]*)\]/.exec(text)?.[1]));
      const issues = [...text.matchAll(/Công báo số (\S+(?: \+ \d+)?) ngày/g)].map(match => match[1]);
      return [{ ...item, mark: [item.title, day(/\[Hiệu lực:([^\]]*)\]/.exec(text)?.[1]) ?? '', [...new Set(issues)].sort().join(',')].join('|') }];
    });
    if (!items.length) throw new SourceError('BAD_FORMAT');
    return { items, next: yearOf(items.at(-1)!.issued) < year ? null : String(Number(cursor) + 1) };
  },

  async detail(http, item) {
    const html = page(await http.read(item.url, 'html'));
    const start = html.indexOf('popup__detail--thuoctinh');
    const end = html.indexOf('congbaoinvanban', start);
    if (start < 0 || end < 0) throw new SourceError('BAD_FORMAT');
    const row = attributes(html.slice(html.indexOf('>', start) + 1, html.lastIndexOf('<', end)),
      ['Loại văn bản', 'Số, ký hiệu', 'Cơ quan ban hành', 'Ngày ban hành', 'Trích yếu', 'Người ký', 'Ngày hiệu lực']);
    const files = [...html.matchAll(/\shref="(https:\/\/g7\.cdnchinhphu\.vn\/api\/download\/stream\?[^"]+)"/g)]
      .map(match => decode(match[1])).filter(url => /\.(?:docx?|pdf)$/i.test(url));
    return {
      sourceId: item.id, url: item.url, files, code: required(row['Số, ký hiệu'] || item.code),
      title: required(row['Trích yếu'] || item.title), kind: row['Loại văn bản'], issuer: row['Cơ quan ban hành'],
      issued: required(day(row['Ngày ban hành'])), effective: day(row['Ngày hiệu lực']), relations: diagram(html),
    };
  },
};

/** Chỉ lấy chiều "văn bản này tác động văn bản khác". */
const effects: [RegExp, string][] = [
  [/bị thay thế.*một phần/iu, 'Bãi bỏ một phần '],
  [/bị thay thế/iu, 'Bãi bỏ '],
  [/(?:được|bị) sửa đổi/iu, 'Sửa đổi, bổ sung '],
];
export function effect(label: string, codes: string[]) {
  const verb = effects.find(([pattern]) => pattern.test(label))?.[1];
  return verb ? codes.map(code => verb + clean(code)) : [];
}

function diagram(html: string) {
  const start = html.indexOf('popup__detail--luocdo');
  const end = html.indexOf('popup__detail--thuoctinh', start);
  if (start < 0) return [];
  return html.slice(start, end).split('class="item--forr"').slice(1).flatMap(block => {
    const label = plain(/class="text-l">([\s\S]*?)<span class="number"/.exec(block)?.[1] ?? '');
    const codes = [...block.matchAll(/<a [^>]*>([\s\S]*?)<\/a>/g)]
      .map(match => /\d+\/[^\s,;]+/.exec(plain(match[1]))?.[0]).filter(code => code !== undefined);
    return effect(label, codes);
  });
}

const cityHost = 'https://congbao.hochiminhcity.gov.vn';
const cityPath = /^(\/cong-bao\/van-ban\/[^/"]+\/so\/([^/"]+)\/ngay\/(\d\d-\d\d-\d{4}))\/noi-dung\/(\d+)(?:\/\d+)?$/;
// Cơ quan cấp Thành phố trong mục lục theo năm: UBND rồi HĐND.
const agencies = ['262/uy-ban-nhan-dan-thanh-pho', '263/hoi-dong-nhan-dan-thanh-pho'];
function cityItem(path: string, title: string): Item | null {
  const match = cityPath.exec(path);
  if (!match) return null;
  const code = /(?:^|\s)số\s+(\d[^\s,;]*\/[^\s,;]+)/iu.exec(title)?.[1] ?? match[2];
  return { id: match[4], code, title, issued: required(day(match[3])), url: cityHost + match[1] + '/' + match[4] };
}

export const city: NoticeSource = {
  source: 'CITY',
  covers: kind => kind === 'QĐ-UBND',
  first: year => year + ':0:1',

  async latest(http, since) {
    const issues = feed(await http.read(cityHost + '/cong-bao/rss/index', 'xml')).map(row => {
      const match = /^\/cong-bao\/so\/(?:\d+-)?(\d+)\/\d\d-\d\d-(\d{4})$/.exec(new URL(row.link).pathname);
      return { key: Number(required(match?.[2])) * 10000 + Number(match![1]), url: cityHost + match![0] };
    });
    const items: Item[] = [];
    let seen = since;
    for (const issue of unread(issues, since)) {
      const html = page(await http.read(issue.url, 'html'));
      if (!html.includes('class="current_meta"')) throw new SourceError('BAD_FORMAT');
      for (const [, path, title] of html.matchAll(/<a href="(\/cong-bao\/van-ban\/[^"]+\/noi-dung\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
        const item = cityItem(path, plain(title));
        if (item) items.push(item);
      }
      seen = issue.key;
    }
    const year = vietnamTime(new Date()).getUTCFullYear();
    for (const [index] of agencies.entries()) items.push(...(await city.list(http, year + ':' + index + ':1', year)).items);
    return { items, seen };
  },

  async list(http, cursor) {
    const [year, agency, number] = cursor.split(':').map(Number);
    const base = cityHost + '/muc-luc/van-ban/nam/' + year + '/co-quan/' + required(agencies[agency]);
    const html = page(await http.read(number === 1 ? base : base + '?page=' + number, 'html'));
    if (!html.includes('class="table_content"')) throw new SourceError('BAD_FORMAT');
    const items = html.split(/<tr>/).flatMap(row => {
      const link = /<a href="([^"]+\/noi-dung\/\d+)"[^>]*>([\s\S]*?)<\/a>/.exec(row);
      const item = link && cityItem(link[1], plain(link[2]));
      if (!item) return [];
      const status = /<span style="color: *([^";]+)/.exec(row.slice(link.index + link[0].length));
      const effective = day(plain(row.slice(link.index + link[0].length)));
      return [{ ...item, effective, issuer: plain(/<b>([^<]*)<\/b>/.exec(link[2])?.[1] ?? ''),
        mark: [item.title, effective ?? '', status?.[1] ?? ''].join('|') }];
    });
    const more = html.includes('?page=' + (number + 1) + '"');
    if (!items.length && number > 1) throw new SourceError('BAD_FORMAT');
    const next = more ? [year, agency, number + 1] : agencies[agency + 1] ? [year, agency + 1, 1]
      : year < vietnamTime(new Date()).getUTCFullYear() ? [year + 1, 0, 1] : null;
    return { items, next: next && next.join(':') };
  },

  async detail(http, item) {
    const path = new URL(item.url).pathname;
    // Địa chỉ tải của nguồn không có đuôi tệp; phần sau dấu # không gửi đi, chỉ để trang đọc ghi đúng loại tệp.
    const file = (code: string) => cityHost + path.replace(/\/(\d+)$/, '/tai-ve/$1') + '#' + slug(code) + '.pdf';
    let html;
    try { html = page(await http.read(item.url, 'html')); }
    catch (error) {
      // Trang thuộc tính của một số văn bản luôn báo lỗi 500; danh sách của cơ quan ban hành vẫn đủ thông tin chính.
      if (!(error instanceof SourceError) || error.code !== 'HTTP_500') throw error;
      if (!item.issuer) return null;
      const { id, code, url, issued, effective, issuer } = item;
      return { sourceId: id, code, url, issued, effective, issuer, files: [file(code)], kind: /^\D*?(?=\s+số\s)/iu.exec(item.title)?.[0],
        title: item.title.split(issuer).slice(1).join(issuer).trim() || item.title };
    }
    const start = html.indexOf('class="meta_tag"');
    const links = html.indexOf('class="meta_tag"', start + 1);
    if (start < 0) throw new SourceError('BAD_FORMAT');
    const row = attributes(html.slice(start + 17, links < 0 ? undefined : links), ['Các thuộc tính', 'Loại văn bản', 'Ngày ban hành',
      'Tình trạng hiệu lực', 'Ngày hiệu lực', 'Số, ký hiệu', 'Ngày hết hiệu lực', 'Cơ quan ban hành', 'Trích yếu', 'Lĩnh vực', 'Người ký', 'Công báo']);
    if (!/^(?:chủ tịch )?(?:ủy|uỷ) ban nhân dân (?:thành phố|tp)|^hội đồng nhân dân (?:thành phố|tp)/iu.test(required(row['Cơ quan ban hành']))) return null;
    const code = required(row['Số, ký hiệu'] || item.code);
    const relations = links < 0 ? [] : html.slice(links).split(/<td rowspan="\d+"/).slice(1).flatMap(block => effect(
      plain('<td' + block.slice(0, block.indexOf('</td>'))), [...block.matchAll(/Số hiệu:\s*([^<]+)</g)].map(match => decode(match[1]))));
    return {
      sourceId: item.id, url: item.url, files: html.includes('/tai-ve/' + item.id + '"') ? [file(code)] : [], code,
      title: required(row['Trích yếu'] || item.title), kind: row['Loại văn bản'], issuer: row['Cơ quan ban hành'],
      issued: required(day(row['Ngày ban hành'])), effective: day(row['Ngày hiệu lực']), status: row['Tình trạng hiệu lực'], relations,
    };
  },
};

const portalHost = 'https://vanban.chinhphu.vn';
const portalList = portalHost + '/he-thong-van-ban?classid=1&mode=1';
/** Danh sách chuyển trang bằng biểu mẫu nên phải đi lần lượt từ trang đầu trong cùng một phiên. */
const sessions = new WeakMap<SourceHttp, { number: number; html: string }>();
async function portalPage(http: SourceHttp, number: number) {
  let session = sessions.get(http);
  if (!session || session.number > number || number === 1) {
    session = { number: 1, html: (await http.read(portalList, 'html')).toString('utf8') };
  }
  while (session.number < number) {
    const target = /__doPostBack\((?:'|&#39;)([\w$]+)(?:'|&#39;),(?:'|&#39;)Page\$/.exec(session.html)?.[1];
    const fields = new URLSearchParams();
    for (const [input] of session.html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
      const name = /\sname="([^"]*)"/.exec(input)?.[1];
      if (name) fields.set(decode(name), decode(/\svalue="([^"]*)"/.exec(input)?.[1] ?? ''));
    }
    fields.set('__EVENTTARGET', required(target));
    fields.set('__EVENTARGUMENT', 'Page$' + (session.number + 1));
    session = { number: session.number + 1, html: (await http.read(portalList, 'html', fields)).toString('utf8') };
  }
  sessions.set(http, session);
  return session.html;
}

const portalFiles = (html: string) => [...html.matchAll(/href="(https:\/\/datafiles\.chinhphu\.vn\/[^"]+)"/g)].map(match => decode(match[1]));

export const government: NoticeSource = {
  source: 'GOVERNMENT',
  covers: kind => kind !== 'QĐ-UBND',
  first: () => '1',

  async latest(http) {
    return { items: (await government.list(http, '1', 0)).items };
  },

  async list(http, cursor, year) {
    const html = page(Buffer.from(await portalPage(http, Number(cursor))));
    const items = html.split(/<tr>/).filter(row => row.includes('class="code"')).map(row => {
      const id = /href='\/\?pageid=27160&(?:amp;)?docid=(\d+)&(?:amp;)?classid=1'/.exec(row)?.[1];
      const text = (name: string) => plain(new RegExp('class="' + name + '">([\\s\\S]*?)</span>').exec(row)?.[1] ?? '');
      const title = required(text('substract'));
      return { id: required(id), code: required(text('code')), title, issued: required(day(text('issued-date'))),
        url: portalHost + '/?pageid=27160&docid=' + id + '&classid=1', mark: [title, ...portalFiles(row)].join('|') };
    });
    if (!items.length) throw new SourceError('BAD_FORMAT');
    return { items, next: yearOf(items.at(-1)!.issued) < year ? null : String(Number(cursor) + 1) };
  },

  async detail(http, item) {
    const html = page(await http.read(item.url, 'html'));
    const start = html.search(/<div id="[^"]*_Content" class="Content">/);
    const end = html.indexOf('class="similar-document-control"', start);
    // Danh sách cập nhật trước, trang chi tiết có khi vài giờ sau mới mở.
    if (html.includes('Không tìm thấy văn bản này')) throw new SourceError('HTTP_404');
    if (start < 0 || end < 0) throw new SourceError('BAD_FORMAT');
    const block = html.slice(start, end);
    const row = attributes(block, ['Số ký hiệu', 'Ngày ban hành', 'Ngày có hiệu lực', 'Ngày hết hiệu lực', 'Loại văn bản', 'Cơ quan ban hành',
      'Người ký', 'Trích yếu', 'Tài liệu đính kèm']);
    return {
      sourceId: item.id, url: item.url, files: portalFiles(block), code: required(row['Số ký hiệu']), title: required(row['Trích yếu'] || item.title),
      kind: row['Loại văn bản'], issuer: row['Cơ quan ban hành'], issued: required(day(row['Ngày ban hành'])), effective: day(row['Ngày có hiệu lực']),
    };
  },
};
