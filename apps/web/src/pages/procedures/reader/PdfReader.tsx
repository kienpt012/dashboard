import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Maximize, Minimize, Minus,
  MoveHorizontal, Plus, RotateCw, Search, X,
} from 'lucide-react';
import {
  getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findMatches, fold, highlight, type PdfHit } from './pdfText';
import './pdf-reader.css';

GlobalWorkerOptions.workerSrc = workerUrl;
const assets = import.meta.env.BASE_URL + 'pdfjs/';
const maxMatches = 2500;
const zooms = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const gap = 14;
const emptyHits: PdfHit[] = [];
type Position = { initialPage?: number; onPage?: (page: number) => void };
type Pdf = { doc: PDFDocumentProxy; first: number };
type PageProps = {
  doc: PDFDocumentProxy;
  number: number;
  width: number;
  matches: PdfHit[];
  active?: PdfHit;
  onRatio: (n: number, ratio: number) => void;
  onMark: (active: PdfHit, mark: HTMLElement) => void;
};

function ratioOf(page: PDFPageProxy) {
  const size = page.getViewport({ scale: 1 });
  return size.height / size.width;
}

function Page({ doc, number, width, matches, active, onRatio, onMark }: PageProps) {
  const picture = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [runs, setRuns] = useState<HTMLElement[]>();

  useEffect(() => {
    const canvas = picture.current!;
    const container = text.current!;
    let cancelled = false;
    let rendered: PDFPageProxy | undefined;
    let task: RenderTask | undefined;
    let layer: TextLayer | undefined;
    async function paint() {
      const page = await doc.getPage(number);
      if (cancelled) return;
      rendered = page;
      onRatio(number, ratioOf(page));
      const base = page.getViewport({ scale: 1 });
      const scale = width / base.width;
      const viewport = page.getViewport({ scale });
      // Stay under both mobile canvas limits and the memory budget of a long scan.
      const ratio = Math.min(window.devicePixelRatio || 1, 2,
        Math.sqrt(12_000_000 / (width * viewport.height)), 8192 / Math.max(width, viewport.height));
      canvas.width = Math.ceil(width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      task = page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      await task.promise;
      if (cancelled) return;
      setReady(true);
      // A scan or an unreadable text layer should still show the original paper.
      try {
        container.style.setProperty('--total-scale-factor', String(scale * page.userUnit));
        layer = new TextLayer({ container, viewport, textContentSource: page.streamTextContent() });
        await layer.render();
        if (!cancelled) setRuns(layer.textDivs);
      } catch { if (!cancelled) container.replaceChildren(); }
    }
    setError(false);
    setReady(false);
    setRuns(undefined);
    void paint().catch(() => { if (!cancelled) setError(true); });
    return () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
      rendered?.cleanup();
      container.replaceChildren();
      canvas.width = canvas.height = 0;
    };
  }, [doc, number, width, onRatio, retry]);

  useLayoutEffect(() => {
    if (!runs) return;
    const target = highlight(runs, matches, active);
    if (active && target) onMark(active, target);
  }, [runs, matches, active, onMark]);

  return <>
    <canvas ref={picture} aria-label={'Trang ' + number} />
    <div ref={text} className="pc-pdf-text" />
    {!ready && <div className="pc-pdf-status" role="status">
      {error ? <>Không thể hiển thị trang {number}.
        <button type="button" onClick={() => setRetry(n => n + 1)}><RotateCw size={15}/> Tải lại trang</button>
      </> : <>Đang mở trang {number}…</>}
    </div>}
  </>;
}

// The layout stores only numbers. Mount canvases near the viewport, even for
// very large appendices. Correct estimated heights when the actual pages load.
function pageAt(tops: number[], position: number) {
  let low = 0, high = tops.length;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (tops[mid] <= position) low = mid;
    else high = mid;
  }
  return low;
}

const initial = { hits: emptyHits, index: 0, scanned: 0, skipped: 0, readable: false, running: false };

function Reader({ doc, first, title, initialPage = 1, onPage }: Pdf & Position & { title: string }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<PdfHit>(undefined);
  const sequence = useRef(0);
  const anchor = useRef({ index: 0, offset: 0, center: 0.5 });
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [ratios, setRatios] = useState<Record<number, number>>({});
  const [visible, setVisible] = useState({ start: 0, end: 0, current: 1 });
  const [editing, setEditing] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(initial);
  const total = doc.numPages;
  const { hits, index, running, scanned, skipped, readable } = result;
  const current = visible.current;
  const paper = Math.round(Math.max(100, width - (width < 520 ? 16 : 36)) * zoom);
  const zoomIndex = zooms.indexOf(zoom);
  const onRatio = useCallback((num: number, ratio: number) => {
    setRatios(previous => (previous[num] ?? first) === ratio ? previous : { ...previous, [num]: ratio });
  }, [first]);
  const layout = useMemo(() => {
    let y = gap;
    const tops = Array.from({ length: total }, (_, i) => {
      const top = y;
      y += Math.round(paper * (ratios[i + 1] ?? first)) + gap;
      return top;
    });
    return { tops, bottom: y };
  }, [first, paper, ratios, total]);

  const measure = useCallback(() => {
    const el = pane.current!;
    const y = el.scrollTop;
    const bottom = y + el.clientHeight;
    const start = pageAt(layout.tops, y - 200);
    const end = pageAt(layout.tops, bottom + 200);
    const atBottom = y > 0 && bottom >= el.scrollHeight - 1;
    const current = atBottom ? total : 1 + pageAt(layout.tops, y + Math.min(110, el.clientHeight / 4));
    const n = pageAt(layout.tops, y + gap);
    anchor.current = { index: n, offset: (y + gap - layout.tops[n]) / paper,
      center: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth };
    setVisible(prev => prev.start === start && prev.end === end && prev.current === current ? prev : { start, end, current });
  }, [layout, paper, total]);

  useLayoutEffect(() => {
    const el = pane.current!;
    const resize = new ResizeObserver(() => setWidth(el.clientWidth));
    resize.observe(el);
    setWidth(el.clientWidth);
    return () => resize.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = pane.current!;
    const pos = anchor.current;
    el.scrollTop = Math.round(layout.tops[pos.index] - gap + pos.offset * paper);
    el.scrollLeft = Math.round(pos.center * el.scrollWidth - el.clientWidth / 2);
    measure();
  }, [layout, paper, measure, searching]);

  const go = useCallback((page: number) => {
    const num = Math.min(total, Math.max(1, page));
    setEditing(undefined);
    pane.current!.scrollTop = layout.tops[num - 1] - gap;
    measure();
  }, [layout, measure, total]);

  const openedAt = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!width || openedAt.current === initialPage || !Number.isSafeInteger(initialPage)) return;
    openedAt.current = initialPage;
    if (initialPage > 1 && initialPage <= total) go(initialPage);
  }, [initialPage, width, go, total]);
  useEffect(() => { onPage?.(current); }, [current, onPage]);

  const onMark = useCallback((hit: PdfHit, mark: HTMLElement) => {
    if (pending.current !== hit) return;
    pending.current = undefined;
    const el = pane.current!;
    const rect = mark.getBoundingClientRect();
    const outer = el.getBoundingClientRect();
    el.scrollBy({ top: rect.top - outer.top - outer.height / 3,
      left: rect.left - outer.left - (outer.width - rect.width) / 2 });
  }, []);

  useEffect(() => () => { sequence.current++; }, []);

  function reset() {
    sequence.current++;
    pending.current = undefined;
    setResult(initial);
  }

  function toggleSearch(open: boolean) {
    setSearching(open);
    if (open) requestAnimationFrame(() => input.current?.focus());
    else {
      reset();
      setQuery('');
      pane.current?.focus({ preventScroll: true });
    }
  }

  function step(delta: number) {
    if (!hits.length) return;
    const next = (index + delta + hits.length) % hits.length;
    pending.current = hits[next];
    setResult(state => ({ ...state, index: next }));
    go(hits[next].page);
    if (next === index) {
      const mark = pane.current?.querySelector<HTMLElement>('.pc-pdf-match');
      if (mark) onMark(hits[next], mark);
    }
  }

  async function search() {
    if (!fold(query)) return;
    const run = ++sequence.current;
    const found: PdfHit[] = [];
    let content = false;
    let failures = 0;
    setResult({ ...initial, running: true });
    for (let n = 1; n <= total; n++) {
      let firstHit = false;
      try {
        const page = await doc.getPage(n);
        if (sequence.current !== run) return;
        const text = await page.getTextContent();
        if (sequence.current !== run) return;
        const { matches, hasText } = findMatches(n, text.items, query, maxMatches - found.length);
        content ||= hasText;
        firstHit = !!matches.length && !found.length;
        if (firstHit) pending.current = matches[0];
        found.push(...matches);
      } catch {
        if (sequence.current !== run) return;
        failures++;
      }
      const done = n === total || found.length >= maxMatches;
      if (done || n === 1 || n % 5 === 0 || firstHit) {
        const copy = [...found];
        setResult(previous => ({ hits: copy, index: previous.index, running: !done, scanned: n, skipped: failures, readable: content }));
      }
      if (done) break;
    }
  }

  const active = hits[index];
  useLayoutEffect(() => {
    if (active && pending.current === active) go(active.page);
  }, [active, go]);

  const byPage = useMemo(() => {
    const group = new Map<number, PdfHit[]>();
    for (const hit of hits) {
      if (!group.has(hit.page)) group.set(hit.page, []);
      group.get(hit.page)!.push(hit);
    }
    return group;
  }, [hits]);

  useEffect(() => {
    const sync = () => setExpanded(document.fullscreenElement === wrapper.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  async function toggleFull() {
    if (document.fullscreenElement === wrapper.current) {
      await document.exitFullscreen();
    } else if (expanded) setExpanded(false);
    else {
      try { await wrapper.current!.requestFullscreen(); }
      catch { setExpanded(true); }
    }
  }

  useEffect(() => {
    if (!expanded) return;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) setExpanded(false);
    };
    document.addEventListener('keydown', exit);
    return () => {
      document.body.style.overflow = old;
      document.removeEventListener('keydown', exit);
    };
  }, [expanded]);

  const fullLabel = expanded ? 'Thoát toàn màn hình' : 'Toàn màn hình';
  const hitCount = hits.length ? (index + 1) + ' / ' + hits.length + (hits.length >= maxMatches ? '+' : '') : '';
  const empty = skipped === total ? 'Không thể đọc lớp chữ.' : !readable ? 'Tệp này không có lớp chữ để tìm.' : 'Không tìm thấy.';
  return <div className={'pc-pdf' + (expanded ? ' pc-pdf-full' : '')} ref={wrapper} role="region" aria-label={'Đọc PDF · ' + title}
    onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        toggleSearch(true);
      }
    }}>
    <div className="pc-pdf-bar">
      <div className="pc-pdf-group">
        <button type="button" title="Trang trước" aria-label="Trang trước" onClick={() => go(current - 1)} disabled={current === 1}><ChevronLeft/></button>
        <span className="pc-pdf-label">Trang</span>
        <input aria-label="Số trang" inputMode="numeric" autoComplete="off" maxLength={String(total).length}
          value={editing ?? current} onFocus={e => e.target.select()} onChange={e => setEditing(e.target.value.replace(/\D/g, ''))}
          onBlur={() => editing ? go(+editing) : setEditing(undefined)}
          onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') { e.preventDefault(); setEditing(undefined); e.currentTarget.select(); }
          }}/>
        <span className="pc-pdf-count">/ {total}</span>
        <button type="button" title="Trang sau" aria-label="Trang sau" onClick={() => go(current + 1)} disabled={current === total}><ChevronRight/></button>
      </div>
      <div className="pc-pdf-group">
        <button type="button" title="Thu nhỏ" aria-label="Thu nhỏ" onClick={() => setZoom(zooms[zoomIndex - 1])} disabled={zoomIndex === 0}><Minus/></button>
        <button type="button" className="pc-pdf-fit" title="Vừa chiều rộng" aria-label="Vừa chiều rộng" onClick={() => setZoom(1)}>
          <span>{Math.round(zoom * 100)}%</span><MoveHorizontal/>
        </button>
        <button type="button" title="Phóng to" aria-label="Phóng to" onClick={() => setZoom(zooms[zoomIndex + 1])} disabled={zoomIndex === zooms.length - 1}><Plus/></button>
      </div>
      <div className="pc-pdf-group">
        <button type="button" title="Tìm trong PDF" aria-label="Tìm trong PDF" aria-pressed={searching}
          onClick={() => toggleSearch(!searching)}><Search/><span className="pc-pdf-label">Tìm trong PDF</span></button>
        <button type="button" title={fullLabel} aria-label={fullLabel} onClick={toggleFull}>{expanded ? <Minimize/> : <Maximize/>}</button>
      </div>
    </div>
    {searching && <form className="pc-pdf-find" onSubmit={e => {
      e.preventDefault();
      if (running || scanned) step(1);
      else void search();
    }}>
      <input ref={input} aria-label="Từ khóa trong PDF" autoComplete="off" placeholder="Từ khóa trong PDF" maxLength={140} value={query}
        onChange={e => { reset(); setQuery(e.target.value); }}
        onKeyDown={e => {
          if (e.key === 'Escape') toggleSearch(false);
          if (e.key === 'Enter' && e.shiftKey && hits.length) { e.preventDefault(); step(-1); }
        }}/>
      <button type="submit" disabled={!fold(query)}>Tìm</button>
      <span role="status">{hitCount}
        {running ? ' Đang tìm · ' + scanned + '/' + total + ' trang' : scanned && !hits.length ? empty : ''}
        {!running && skipped > 0 && skipped < total ? ' Bỏ qua ' + skipped + ' trang lỗi.' : ''}
      </span>
      <button type="button" aria-label="Kết quả trước" title="Kết quả trước" disabled={!hits.length} onClick={() => step(-1)}><ChevronUp/></button>
      <button type="button" aria-label="Kết quả sau" title="Kết quả sau" disabled={!hits.length} onClick={() => step(1)}><ChevronDown/></button>
      <button type="button" aria-label="Đóng tìm kiếm" title="Đóng tìm kiếm" onClick={() => toggleSearch(false)}><X/></button>
    </form>}
    <div className="pc-pdf-scroll" ref={pane} onScroll={measure} tabIndex={0} aria-label="Các trang PDF"
      onKeyDown={e => {
        if (e.key === 'PageUp' || e.key === 'PageDown') {
          e.preventDefault();
          go(e.key === 'PageUp' ? current - 1 : current + 1);
        }
      }}>
      {!!width && <div className="pc-pdf-strip" style={{ width: paper, height: layout.bottom }}>
        {layout.tops.slice(visible.start, visible.end + 1).map((top, i) => {
          const number = visible.start + i + 1;
          return <div key={number} className="pc-pdf-sheet" data-page={number}
            style={{ top, height: (layout.tops[number] ?? layout.bottom) - top - gap }}>
            <Page doc={doc} number={number} width={paper} onRatio={onRatio} matches={byPage.get(number) || emptyHits}
              active={active?.page === number ? active : undefined} onMark={onMark}/>
          </div>;
        })}
      </div>}
    </div>
  </div>;
}

export function PdfReader({ url, title, file, initialPage, onPage }: Position & { url: string; title: string; file?: File }) {
  const [pdf, setPdf] = useState<Pdf>();
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setPdf(undefined);
    setProgress(0);
    setError(false);
    let task: ReturnType<typeof getDocument> | undefined;
    async function open() {
      // Read user attachments entirely on this device. Never fetch a blob URL
      // or use it as the document's base for relative URLs.
      const source = file ? { data: await file.arrayBuffer() }
        : { url, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1024 * 1024 };
      if (!alive) return;
      task = getDocument({
        ...source, wasmUrl: assets + 'wasm/', cMapUrl: assets + 'cmaps/', cMapPacked: true,
        standardFontDataUrl: assets + 'standard_fonts/', iccUrl: assets + 'iccs/',
      });
      task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
        if (alive && total > 0) setProgress(Math.min(100, Math.round(loaded / total * 100)));
      };
      const doc = await task.promise;
      if (!alive) return;
      const first = ratioOf(await doc.getPage(1));
      if (alive) setPdf({ doc, first });
    }
    void open().catch(() => { if (alive) setError(true); });
    return () => {
      alive = false;
      void task?.destroy().catch(() => undefined);
    };
  }, [url, file, retry]);

  if (pdf) return <Reader {...pdf} title={title} initialPage={initialPage} onPage={onPage}/>;
  return <div className="pc-pdf"><div className="pc-pdf-status" role="status">
    {error ? <>Không mở được PDF. Hãy thử lại hoặc tải tệp gốc để đọc.
      <button type="button" onClick={() => setRetry(n => n + 1)}><RotateCw size={16}/> Thử lại</button>
    </> : <>Đang mở bản PDF…{progress > 0 && progress < 100 && ' ' + progress + '%'}</>}
  </div></div>;
}
