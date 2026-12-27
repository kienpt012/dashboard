/** Reconcile the original two review queues against the current local package. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { type Procedure, UUID } from '../../apps/api/src/procedures-source.ts';
import { planFor } from '../../apps/web/src/pages/procedures/forms/dossier.ts';
import { statusTitle } from '../../apps/web/src/pages/procedures/forms/paperEvidence.ts';

const root = 'scripts/procedures/';
const baseline: { possibleCases: string[]; noPaper: string[] } = JSON.parse(readFileSync(root + 'review-baseline.json', 'utf8'));
const { items, fetchedAt }: { items: Procedure[]; fetchedAt: string } = JSON.parse(
  gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString('utf8'));
const index = new Map(items.map(item => [item.code, item]));
const names = { one: 'Chọn một trường hợp', combine: 'Người dùng kết hợp các nhóm', steps: 'Giữ các bước liên tiếp',
  ...statusTitle, changed: 'Cần rà soát lại sau đồng bộ' };
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const link = (url: string, text: string) => '<a target="_blank" rel="noopener noreferrer" href="' + escape(url) + '">' + escape(text) + '</a>';
const codes = [...baseline.noPaper, ...baseline.possibleCases];
if (new Set(codes).size !== codes.length || new Set(items.map(i => i.code)).size !== items.length) throw Error('Trùng mã');
const count = new Map<keyof typeof names, number>();
const rows = codes.map(code => {
  const item = index.get(code);
  const plan = item && planFor(item, null, 'paper');
  const { review, evidence } = plan ?? {};
  const status = review?.mode ?? evidence?.status ?? 'changed';
  count.set(status, 1 + (count.get(status) ?? 0));
  const amount = review ? review.sections.length + ' nhóm' : evidence ?
    (evidence.papers.length + (evidence.cases ?? []).reduce((n, c) => n + c.papers.length, 0)) + ' mục' : '—';
  const lines = review ? review.sections.map(s => (s.index + 1) + '. ' +
    (s.role === 'fixed' ? 'Luôn giữ' : s.role === 'extra' ? 'Kèm theo' : 'Trường hợp') + ' · ' + s.label)
    : [...evidence?.papers ?? [], ...evidence?.cases?.map(c => c.name + ' · ' + (c.papers.join(' / ') || 'Không có mục riêng')) ?? []];
  const info = evidence?.note ?? (review?.proxies ? 'Tự thực hiện hoặc chọn một trong bốn hình thức ủy quyền.' : '');
  const source = evidence?.source ?? item?.url ?? '';
  const official = /^https:\/\/(?:(?:[a-z0-9-]+\.)+gov\.vn|(?:www\.)?evn\.com\.vn|luatvietnam\.vn)\//i.test(source)
    ? link(source, evidence?.location ?? 'Cổng Dịch vụ công') : '';
  const local = item && UUID.test(item.id) ? link('http://127.0.0.1:4179/thu-tuc?ho-so=' + item.id, code) : escape(code);
  return '<tr data-kind="' + status + '"><td>' + local + '</td><td><details><summary>' + escape(item?.name ?? 'Thiếu mã trong bản mới') +
    '</summary><p>' + escape(info) + '</p><ul>' + lines.map(line => '<li>' + escape(line) + '</li>').join('') +
    '</ul></details><small>' + escape(item?.issuer ?? '') + '</small></td><td>' + escape(names[status]) + '<small>' + amount +
    '</small></td><td>' + official + '</td></tr>';
});
const options = [...count].map(([k,n]) => '<option value="' + k + '">' + names[k] + ' (' + n + ')</option>').join('');
const html = `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Đối chiếu danh mục thủ tục</title>
<style>
*{box-sizing:border-box}body{font:15px/1.55 system-ui;color:#19334e;max-width:1280px;margin:28px auto;padding:0 18px}
h1{font-size:26px;margin-bottom:6px}p,small{color:#475c73}small{display:block;margin-top:5px}
a{color:#165da5;text-underline-offset:3px}nav{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:24px 0}
select,input{color:inherit;background:white;border:1px solid #becbd9;padding:10px;border-radius:6px;font:inherit;max-width:100%}
input{flex:auto}table{border-spacing:0;width:100%}td,th{vertical-align:top;border-bottom:1px solid #d6e1ea;padding:14px;text-align:left}
th{background:#edf3f8;position:sticky;top:0}td:nth-child(2){width:46%}td:nth-child(3){width:21%}td:first-child{white-space:nowrap}
summary{cursor:pointer;font-weight:550}li{margin-bottom:6px}ul{padding-left:20px}
@media(max-width:760px){thead{display:none}td,td:nth-child(2),td:nth-child(3){width:100%;display:block;border:none;padding:5px 0}tr:not([hidden]){display:block;padding:12px 0;border-top:1px solid #ddd}select{width:100%}}
</style><h1>Đối chiếu ${codes.length} thủ tục</h1>
<p>Ngày dữ liệu ${new Date(fetchedAt).toLocaleDateString('vi-VN')} · ${baseline.possibleCases.length} mã cần phân trường hợp · ${baseline.noPaper.length} mã thiếu dòng giấy tờ.</p>
<p>Mở tên thủ tục để xem các nhóm và lưu ý. Chọn mã để mở bản chạy thử tại máy. Tổng số mục tính cả các trường hợp khác nhau. Danh sách bổ sung cần kiểm tra lại với cơ quan tiếp nhận.</p>
<nav><input type="search" placeholder="Tìm mã, tên hoặc cơ quan" aria-label="Tìm thủ tục"><select aria-label="Trạng thái"><option value="">Tất cả trạng thái</option>${options}</select><b aria-live="polite"></b></nav>
<table><thead><tr><th>Mã</th><th>Tên thủ tục và cơ quan</th><th>Kết quả</th><th>Đối chiếu</th></tr></thead><tbody>${rows.join('\n')}</tbody></table>
<script>
const clean=s=>s.normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().replaceAll('đ','d').replace(/\\s+/g,' ').trim()
const rows=[...document.querySelectorAll('tbody tr')].map(r=>[r,clean(r.cells[0].textContent+' '+r.querySelector('summary').textContent+' '+r.querySelector('small').textContent)])
function filter(){const kind=document.querySelector('select').value, terms=clean(document.querySelector('input').value).split(' ')
let n=0
for(const [r,t] of rows){r.hidden=!!(kind&&r.dataset.kind!==kind)||!terms.every(w=>t.includes(w))
if(!r.hidden)n++}
document.querySelector('nav b').textContent=n+' / '+rows.length}
document.addEventListener('input',filter)
filter()
</script></html>`;
mkdirSync('work', { recursive: true });
writeFileSync('work/doi-chieu-thu-tuc.html', html);
console.log(Object.fromEntries(count));
if (count.has('changed')) process.exitCode = 1;
