import { Alert, Button, Empty, Input, Select, Skeleton, Tooltip } from 'antd';
import { ArrowDown, ArrowUp, BookOpen, Check, ChevronRight, Copy, Download, ExternalLink, FileText, Files, Search, Type } from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '@/hooks/useApi';
import { apiBaseUrl, errorText } from '@/lib/api';
import { BASE, date, external, type Document } from '../types';
import { clearLocation, headingKey, shareParams } from './position';
import { WordText } from './WordText';
import './reader.css';

export const PdfReader = lazy(() => import('./PdfReader').then(m => ({ default: m.PdfReader })));
type FileEntry = NonNullable<Document['files']>[number];
export function fileSize(n: number | null) {
  if (!n) return '';
  return n > 1048576 ? (n / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' MB' : Math.ceil(n / 1024) + ' KB';
}
const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const local = (file: FileEntry) => file.download ? apiBaseUrl + BASE + file.download :
  file.hash && /\.pdf$/i.test(file.url) ? apiBaseUrl + BASE + '/pdf/' + file.hash : '';
const isPDF = (file: FileEntry) => /\.pdf$/i.test(file.url) && !!local(file);
const filename = (file: FileEntry) => file.url.split('/').pop() || 'Tệp gốc';
const classify = (file: FileEntry, i: number) => i === 0 ? 'Văn bản chính' :
  /kem|phuluc|phu-luc|[-_.]pl/i.test(filename(file)) ? 'Phụ lục ' + i : 'Tệp đính kèm ' + i;

function showHeading(viewport: HTMLElement, key: string) {
  const target = document.getElementById(key);
  if (!target || !viewport.contains(target)) return;
  viewport.scrollTop += target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 16;
  const box = viewport.parentElement!.getBoundingClientRect();
  const inset = (document.querySelector('.pub-header')?.getBoundingClientRect().bottom ?? 0) + 12;
  if (box.top < inset || box.top > window.innerHeight / 2) window.scrollBy({ top: box.top - inset, behavior: 'instant' });
}

function TextReader({ doc, initial, onHeading }: { doc: Document; initial: string; onHeading: (key: string) => void }) {
  const [size, setSize] = useState(18);
  const [input, setInput] = useState('');
  const [cursor, setCursor] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(fold(input.trim())); setCursor(0); }, 200);
    return () => clearTimeout(timer);
  }, [input]);
  const parts = useMemo(() => {
    const seen = new Map<string, number>();
    return doc.text.normalize('NFC').split(/(?=^Điều\s+\d+[a-z]?[.: ]|^Chương\s+[IVXLC\d]+\s*$)/gmiu)
      .map((str, i) => {
        const end = str.indexOf('\n');
        const label = end > 0 && /^(Điều|Chương)\s/i.test(str) ? str.slice(0, end) : '';
        const body = label ? str.slice(end + 1) : str;
        return { value: headingKey(label, seen) || 'section-' + i, label, body, folded: [fold(label), fold(body)] };
      });
  }, [doc.text]);
  const headings = useMemo(() => parts.filter(s => s.label).map(({ label, value }) => ({ label, value })), [parts]);
  const selected = headings.find(h => h.value === initial);
  useLayoutEffect(() => {
    if (!selected || !panel.current) return;
    const frame = requestAnimationFrame(() => showHeading(panel.current!, selected.value));
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  const view = useMemo(() => {
    let hits = 0;
    function mark(text: string, plain: string) {
      if (!query || hits >= 1000) return text;
      const segments = [];
      let start = 0, pos = plain.indexOf(query);
      while (pos >= 0 && hits < 1000) {
        segments.push(text.slice(start, pos), <mark key={hits} data-hit={hits++}>{text.slice(pos, pos + query.length)}</mark>);
        start = pos + query.length;
        pos = plain.indexOf(query, start);
      }
      return segments.length ? [...segments, text.slice(start)] : text;
    }
    const rendered = parts.map(({ value, label, body, folded }) => <section key={value}>
      {label && <strong id={value}>{mark(label, folded[0])}</strong>}{mark(body, folded[1])}
    </section>);
    return { hits, rendered };
  }, [parts, query]);
  useEffect(() => {
    const hit = panel.current?.querySelector<HTMLElement>('[data-hit="' + cursor + '"]');
    if (!hit) return;
    hit.classList.add('active');
    const viewport = panel.current!;
    viewport.scrollTop += hit.getBoundingClientRect().top - viewport.getBoundingClientRect().top - viewport.clientHeight / 2;
    return () => hit.classList.remove('active');
  }, [cursor, view]);
  const remember = () => {
    const top = panel.current!.getBoundingClientRect().top + 32;
    let a = 0, b = headings.length;
    while (a < b) {
      const mid = Math.floor((a + b) / 2);
      const el = document.getElementById(headings[mid].value);
      if (el && el.getBoundingClientRect().top <= top) a = mid + 1;
      else b = mid;
    }
    onHeading(headings[a - 1]?.value ?? '');
  };
  const move = (step: number) => { if (view.hits) setCursor(i => (i + step + view.hits) % view.hits); };
  return <div className="lr-text">
    <div className="lr-controls">
      {!!headings.length && <div className="pc-jump">
        <Select aria-label="Đến chương hoặc điều" placeholder="Chọn chương, điều" defaultValue={selected?.value} allowClear
          showSearch={{ filterOption: (q, option) => fold(String(option?.label)).includes(fold(q)) }} options={headings}
          onChange={value => {
            if (panel.current && value) showHeading(panel.current, value);
          }}/>
      </div>}
      <Input aria-label="Tìm trong bản chữ" prefix={<Search size={15}/>} placeholder="Tìm trong bản chữ" allowClear
        value={input} maxLength={140} onChange={e => setInput(e.target.value)}
        onPressEnter={e => move(e.shiftKey ? -1 : 1)}/>
      {!!query && <div className="lr-compact" aria-live="polite">
        <span>{view.hits ? cursor + 1 : 0}/{view.hits}{view.hits === 1000 ? '+' : ''}</span>
        <button disabled={!view.hits} aria-label="Kết quả trước" onClick={() => move(-1)}><ArrowUp/></button>
        <button disabled={!view.hits} aria-label="Kết quả sau" onClick={() => move(1)}><ArrowDown/></button>
      </div>}
      <div className="lr-compact">
        <button disabled={size <= 15} aria-label="Giảm cỡ chữ" onClick={() => setSize(size - 1)}>A−</button>
        <button disabled={size >= 25} aria-label="Tăng cỡ chữ" onClick={() => setSize(size + 1)}>A+</button>
      </div>
    </div>
    <div className="lr-scroll" tabIndex={0} aria-label="Nội dung văn bản" ref={panel} onScroll={remember}>
      <div className="pc-law" style={{ fontSize: size }}>
        <p className="lr-disclaimer">{doc.files ? 'Phần chữ được trích tự động từ tệp đầu tiên. Khi cần đối chiếu số hiệu, ngày ký và bảng biểu, hãy mở bản PDF.' :
          'Bản chữ có thể thiếu bảng, hình ảnh hoặc phụ lục. Cần đối chiếu văn bản gốc trước khi sử dụng.'}</p>
        {view.rendered}
      </div>
    </div>
  </div>;
}

export function LawView({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const page = useApi<Document>(BASE + '/laws/' + encodeURIComponent(id), { staleTime: 600000 });
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState('');
  const position = useRef<number | string>('');
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const doc = page.data;
  if (!doc) return page.error ? <Alert type="warning" showIcon title={errorText(page.error)}
    action={<Button onClick={() => void page.refetch()}>Thử lại</Button>}/> : <Skeleton active paragraph={{ rows: 8 }}/>;
  const files = doc.files ?? [];
  const defaultIndex = files.findIndex(isPDF);
  const requested = params.get('tep');
  const idx = requested === 'chu' && doc.text ? -1 : requested && /^\d+$/.test(requested) && files[Number(requested) - 1]
    ? Number(requested) - 1 : defaultIndex < 0 && !doc.text && files.length ? 0 : defaultIndex;
  const current = files[idx];
  const change = (index: number) => {
    const next = new URLSearchParams(params);
    position.current = '';
    clearLocation(next);
    if (index !== defaultIndex) next.set('tep', index < 0 ? 'chu' : String(index + 1));
    setParams(next, { replace: true, preventScrollReset: true });
    setManual('');
    setCopied(false);
  };
  const copy = async () => {
    const share = shareParams(id, idx, position.current, !!files.length);
    const url = location.origin + location.pathname + '?' + share;
    try { await navigator.clipboard.writeText(url); setCopied(true); setManual(''); } catch { setManual(url); }
  };
  const hasFiles = !!files.length;
  return <article className="pc-doc lr">
    <header className="lr-heading">
      <div>
        <div className="pc-meta"><b>{doc.kind} {doc.code}</b>{doc.issued && <span>Ban hành ngày {doc.issued}</span>}</div>
        <h1>{doc.title || doc.code}</h1>
      </div>
      <div className="lr-actions">
        <Tooltip title="Sao chép liên kết đến vị trí đang đọc"><Button aria-label="Sao chép liên kết" onClick={copy} icon={copied ? <Check size={17}/> : <Copy size={17}/>}>{copied && 'Đã chép'}</Button></Tooltip>
        {current && <a className="lr-download pc-download" href={local(current) || current.url} {...(!local(current) ? external : {})}>
          <Download size={17}/>Tải {filename(current).split('.').pop()?.toUpperCase()}
        </a>}
      </div>
    </header>
    {manual && <Input readOnly aria-label="Liên kết văn bản" onFocus={e => e.target.select()} value={manual}/>}
    {doc.ambiguous && <Alert type="warning" showIcon title="Trùng số hiệu với văn bản khác. Hãy kiểm tra tên và cơ quan ban hành."/>}
    <div className="lr-grid">
      <aside className="lr-rail">
        {hasFiles && <nav className="lr-files" aria-label="Tệp đính kèm văn bản">
          <h2><Files size={17}/>Tài liệu <span>{files.length}</span></h2>
          <div className="lr-file-list">
            {files.map((file, i) => <button key={i} type="button" aria-pressed={idx === i} onClick={() => change(i)}>
              <FileText size={18}/><span><b>{classify(file, i)}</b><small>{filename(file)}{file.size ? ' · ' + fileSize(file.size) : ''}</small></span>
              <ChevronRight size={15}/>
            </button>)}
          </div>
          {doc.text && <button type="button" aria-pressed={idx < 0} onClick={() => change(-1)}>
            <Type size={17}/><span><b>Đọc bản chữ</b><small>Tìm theo chương, điều</small></span><ChevronRight size={15}/>
          </button>}
        </nav>}
        <details className="lr-info" open={!hasFiles || window.innerWidth > 850}>
          <summary>Thông tin văn bản</summary>
          <dl>
            {doc.issuer && <><dt>Cơ quan ban hành</dt><dd>{doc.issuer}</dd></>}
            <dt>Hiệu lực</dt><dd>{doc.status || 'Chưa xác định'}</dd>
            {doc.effective && <><dt>Có hiệu lực từ</dt><dd>{doc.effective}</dd></>}
            {doc.expires && <><dt>Hết hiệu lực</dt><dd>{doc.expires}</dd></>}
            {doc.scope && <><dt>Phạm vi</dt><dd>{doc.scope}</dd></>}
          </dl>
          <p>Dữ liệu ngày {date(doc.snapshot)}. Kiểm tra hiệu lực tại nguồn trước khi sử dụng.</p>
          <a href={doc.source} {...external}>{hasFiles ? 'Cổng Thông tin Chính phủ' : 'Thịnh Ngô · CC BY 4.0'} <ExternalLink size={13}/></a>
          <a href="https://vbpl.vn/" {...external}>Cơ sở dữ liệu quốc gia <ExternalLink size={13}/></a>
          {current && <a href={current.url} {...external}>Mở tệp tại nguồn <ExternalLink size={13}/></a>}
        </details>
        {!!doc.procedures?.length && <details className="lr-info pc-refs">
          <summary>Thủ tục dẫn chiếu văn bản ({doc.procedures.length})</summary>
          {doc.procedures.map(p => <Link key={p.id} to={'?ho-so=' + p.code}>{p.name}</Link>)}
        </details>}
        {!!doc.related.length && <details className="lr-info">
          <summary>Văn bản liên quan ({doc.related.length})</summary>
          {doc.related.map((other, i) => {
            const next = new URLSearchParams(params);
            next.set('van-ban', other.id);
            clearLocation(next);
            return <Link key={i} to={'?' + next.toString()}>{other.relation} · {other.code || other.title}</Link>;
          })}
        </details>}
      </aside>
      <div className="pc-reader-stage">
        {current ? isPDF(current) ?
          <Suspense fallback={<Skeleton active paragraph={{ rows: 9 }}/>}>
            <PdfReader key={current.url} title={filename(current)} url={local(current)}
              initialPage={Number(params.get('trang-pdf'))} onPage={page => { position.current = page; }}/>
          </Suspense> :
          /\.docx$/i.test(current.url) && local(current) ? <WordText key={current.url} source={local(current)}/> :
          <div className="lr-empty"><Files size={34}/><h3>{filename(current)}</h3>
            <p>{/\.pdf$/i.test(current.url) ? 'Chưa có bản PDF cục bộ.' : 'Định dạng này cần ứng dụng tương thích để mở.'}</p>
            <a href={current.url} {...external}>Xem tệp tại nguồn <ExternalLink size={15}/></a></div>
          : doc.text ? <TextReader doc={doc} initial={params.get('muc') ?? ''} onHeading={key => { position.current = key; }}/> :
          <div className="lr-empty"><BookOpen size={32}/><Empty description="Chưa có bản đọc trong kho."/>
            <a href={hasFiles ? doc.source : 'https://vbpl.vn/'} {...external}>Tra cứu tại nguồn <ExternalLink size={14}/></a></div>}
      </div>
    </div>
  </article>;
}
