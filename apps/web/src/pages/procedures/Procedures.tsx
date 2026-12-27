import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Input, Skeleton } from 'antd';
import { ArrowLeft, ChevronRight, ExternalLink, FilePenLine, FileSearch, FolderOpen, Landmark, Search, SlidersHorizontal } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '@/hooks/useApi';
import { errorText, http } from '@/lib/api';
import { PublicShell } from '../public/PublicShell';
import { containsIdentityData } from '../../../../api/src/procedures-source';
import { DeskBar, readDesk } from './Desk';
import type { Restored } from './forms/backup';
import { clearLocation } from './reader/position';
import { fold, type Query } from './query';
import { SituationHint, SituationIndex, SituationView } from './Situations';
import { BASE, date, external, fmt, placeNames, type Catalogue, type Law, type Procedure, type Results } from './types';
import './procedures.css';

// Trang tra cứu mở trước; phần hồ sơ và trình đọc văn bản tải khi rảnh hoặc khi mở.
const details = () => import('./Details');
if (new URLSearchParams(window.location.search).has('ho-so')) void details().catch(() => undefined);
const ProcedureView = lazy(() => details().then(m => ({ default: m.ProcedureView })));
const LawView = lazy(() => import('./reader/LawReader').then(m => ({ default: m.LawView })));
const BackupDialog = lazy(() => import('./BackupDialog').then(m => ({ default: m.BackupDialog })));
const Filters = lazy(() => import('./Filters'));
const Pagination = lazy(() => import('antd/es/pagination'));
const loading = <Skeleton active paragraph={{ rows: 8 }}/>;

const empty: Query = { q: '', page: 1, category: '', issuer: '', audience: '', scope: '', status: '', area: '' };
const examples = ['Làm giấy cho bé', 'Xin giấy độc thân', 'Thuê trọ', 'Mất CCCD', 'Sang tên sổ đỏ'];
const lawExamples = ['Luật Hộ tịch', 'Luật Đất đai', '60/2014/QH13', 'Căn cước'];
const privacyWarning = 'Không nhập số căn cước hoặc mã QR vào ô tra cứu. Bạn có thể quét thẻ sau khi chọn thủ tục.';
const desktop = window.matchMedia('(min-width: 851px)');
const watchDesktop = (update: () => void) => { desktop.addEventListener('change', update); return () => desktop.removeEventListener('change', update); };

/** Giữ chữ đang gõ ở riêng ô tìm để danh sách bên dưới không vẽ lại theo từng phím. */
function SearchBox({ mode, initial, submit }: { mode: boolean; initial: string; submit: (q: string) => void }) {
  const [draft, setDraft] = useState(initial);
  const [warning, setWarning] = useState('');
  const search = (q: string) => {
    if (containsIdentityData(q)) {
      setWarning(privacyWarning);
      setDraft('');
      return;
    }
    setDraft(q);
    setWarning('');
    submit(q.trim());
  };
  return <>
    <form className="pc-search" role="search" onSubmit={e => { e.preventDefault(); search(draft); }}>
      <Search size={22}/>
      <Input aria-label="Nội dung tra cứu" variant="borderless" autoComplete="off" allowClear maxLength={160}
        placeholder={mode ? 'Tên hoặc số hiệu văn bản' : 'Bạn cần làm gì?'}
        value={draft} onChange={e => { setDraft(e.target.value); if (!e.target.value) search(''); }} />
      <Button htmlType="submit" type="primary" size="large">Tra cứu</Button>
    </form>
    {warning && <div className="pc-warn" role="alert">{warning}</div>}
    <div className="pc-hints">
      {(mode ? lawExamples : examples).map(text => <button key={text} onClick={() => search(text)}>{text}</button>)}
    </div>
  </>;
}

export default function Procedures() {
  const [params, setParams] = useSearchParams();
  const docId = params.get('van-ban');
  const itemId = params.get('ho-so');
  const law = params.has('luat');
  const basis = params.get('can-cu');
  const event = params.get('viec');
  const [desk] = useState(readDesk);
  const [unlock, setUnlock] = useState(false);
  const [restore, setRestore] = useState<Restored>();
  const received = useCallback(() => setRestore(undefined), []);
  // Transfer once, without persisting the opened file in URL, history or query cache.
  useEffect(() => {
    if (!restore) return;
    // Phần hồ sơ tải sau, chỉ bỏ dữ liệu khi trang hồ sơ đã nhận hoặc người dùng mở thủ tục khác.
    if (itemId === restore.item.code) return;
    if (itemId) { setRestore(undefined); return; }
    const timer = window.setTimeout(() => setRestore(undefined), 5000);
    return () => clearTimeout(timer);
  }, [restore, itemId]);
  const [criteria, setCriteria] = useState(empty);
  const [filters, setFilters] = useState(false);
  const wide = useSyncExternalStore(watchDesktop, () => desktop.matches);
  const { data: info } = useApi<Catalogue>(BASE + '/catalogue', { staleTime: 600000 });
  // Mở thẳng một thủ tục: lấy dữ liệu cùng lúc với tải phần hồ sơ, không chờ nối tiếp.
  const client = useQueryClient();
  useEffect(() => {
    if (!itemId) return;
    const path = BASE + '/' + encodeURIComponent(itemId);
    void client.prefetchQuery({ queryKey: [path], queryFn: ({ signal }) => http.get<Procedure>(path, signal), staleTime: 300000 });
  }, [client, itemId]);
  // Cổng đổi định danh mỗi lần công bố lại nên địa chỉ luôn giữ mã thủ tục, liên kết chép ra dùng được lâu dài.
  const rename = useCallback((item: Procedure) => {
    client.setQueryData([BASE + '/' + encodeURIComponent(item.code)], item);
    setParams(prev => { const next = new URLSearchParams(prev); next.set('ho-so', item.code); return next; }, { replace: true });
  }, [client, setParams]);
  const mode = law || !!basis;
  const blockedBasis = !!basis && containsIdentityData(basis);
  const query = basis ? { ...empty, q: blockedBasis ? '' : basis, page: Number(params.get('trang')) || 1 } : criteria;
  const path = BASE + (mode ? '/laws' : '/search');
  const results = useQuery({
    queryKey: [path, query], enabled: !blockedBasis && !docId && !event && (!itemId || !!basis),
    queryFn: () => http.post<Results<Law | Procedure>>(path, query),
    retry: false, staleTime: 60000,
  });
  useEffect(() => { window.scrollTo(0, 0); }, [docId, itemId, basis, event, mode, criteria.page]);
  const ready = !!results.data;
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => void details().catch(() => undefined), 1500);
    return () => clearTimeout(timer);
  }, [ready]);
  const change = (fields: Partial<typeof empty>) => setCriteria(prev => ({ ...prev, ...fields, page: 1 }));
  const switchMode = (laws: boolean) => {
    setParams(laws ? { luat: '1' } : {});
    setCriteria({ ...empty, q: criteria.q });
  };
  const hasFilters = !!(query.category || query.issuer || query.audience || query.scope || query.status || query.area);
  const back = () => {
    const next = new URLSearchParams(params);
    if (docId) { next.delete('van-ban'); clearLocation(next); }
    else if (basis) { next.delete('can-cu'); next.delete('trang'); }
    else next.delete(itemId ? 'ho-so' : 'viec');
    setParams(next);
  };
  const locationFor = (row: Procedure | Law) => {
    const next = new URLSearchParams(params);
    clearLocation(next);
    if ('name' in row) next.set('ho-so', row.code);
    else next.set('van-ban', row.id);
    return '?' + next.toString();
  };
  const data = blockedBasis ? undefined : results.data;
  const header = (docId || itemId || basis || event) && <button type="button" className="pc-back" onClick={back}>
    <ArrowLeft size={17} />{basis && !docId ? 'Về hồ sơ thủ tục' : docId && itemId ? 'Về thủ tục' : 'Về danh sách'}
  </button>;

  return <PublicShell title="Tra cứu thủ tục và văn bản" width={docId ? 1520 : 1390}>
    <div className={desk ? 'pc pc-desk' : 'pc'}>
      {itemId && <div className="pub-container pc-page" hidden={!!(docId || basis)}>
        {!(docId || basis) && header}
        <Suspense fallback={loading}><ProcedureView key={itemId} id={itemId} search={criteria.q} restored={restore?.item.code === itemId ? restore : undefined} received={received} rename={rename}/></Suspense>
      </div>}
      {docId ? <div className="pub-container pc-page pc-reading">
        <div className="pc-links">{header}{itemId && <Link to={'?ho-so=' + itemId}>Về hồ sơ đang chuẩn bị</Link>}</div>
        <Suspense fallback={loading}><LawView key={docId} id={docId} /></Suspense>
      </div> : itemId && !basis ? null : event ? <div className="pub-container pc-page">
        {header}
        <SituationView key={event} id={event}/>
      </div> : <>
        {!basis && <div className="pc-hero">
          <div className="pub-container">
            <div className="pc-title">
              <h1>Tra cứu thủ tục và văn bản</h1>
              {!mode && <Button icon={<FolderOpen size={16}/>} onClick={() => setUnlock(true)}>Mở hồ sơ đã lưu</Button>}
            </div>
            {unlock && !mode && <Suspense><BackupDialog close={() => setUnlock(false)} onOpen={data => {
              setUnlock(false); setRestore(data); setParams({ 'ho-so': data.item.code });
            }}/></Suspense>}
            <div className="pc-modes" role="group" aria-label="Phạm vi tìm kiếm">
              <button aria-pressed={!mode} onClick={() => switchMode(false)}>Thủ tục hành chính</button>
              <button aria-pressed={mode} onClick={() => switchMode(true)}>Văn bản pháp luật</button>
            </div>
            <SearchBox key={String(mode)} mode={mode} initial={criteria.q} submit={q => setCriteria(prev => ({ ...prev, q, page: 1 }))}/>
          </div>
        </div>}
        <div className="pub-container pc-page">
          {header}
          <div className="pc-layout">
            <aside>
              {!basis && <div className="pc-panel pc-filters">
                <button type="button" aria-expanded={filters} className="pc-filter-btn" onClick={() => setFilters(!filters)}>
                  <SlidersHorizontal size={17}/> Bộ lọc{hasFilters && ' (đã chọn)'}
                </button>
                <div className="pc-filter-heading"><SlidersHorizontal size={17}/> Bộ lọc</div>
                <div className={filters ? 'pc-options open' : 'pc-options'}>
                  {(filters || wide) && <Suspense><Filters mode={mode} query={query} info={info} change={change}/></Suspense>}
                  {hasFilters && <Button onClick={() => setCriteria({ ...empty, q: query.q })}>Bỏ bộ lọc</Button>}
                </div>
              </div>}
              {info && <div className="pc-sources">
                {mode ? info.laws && <>
                  <strong>{fmt(info.laws.total)} bản ghi văn bản</strong>
                  <span>{fmt(info.laws.readable)} bản có nội dung dạng chữ. Trạng thái hiệu lực của kho VBPL ghi nhận ngày {date(info.laws.snapshot)}.</span>
                  <a href={info.laws.source} {...external}>Thịnh Ngô · VBPL · CC BY 4.0 <ExternalLink size={13}/></a>
                  {info.laws.official && <><span>Đã bổ sung {fmt(info.laws.official.count)} mục có liên kết gốc ngày {date(info.laws.official.fetchedAt)}.
                    {!!info.laws.official.extracted && ' Trong đó có ' + fmt(info.laws.official.extracted) + ' bản trích chữ từ PDF.'}</span>
                    <a href={info.laws.official.url} {...external}>Cổng Thông tin Chính phủ <ExternalLink size={13}/></a></>}
                </> : <>
                  <strong>{fmt(info.total)} thủ tục trong danh mục</strong>
                  <span>Cập nhật ngày {date(info.fetchedAt)}. {info.detailed === info.total
                    ? 'Đã lưu chi tiết cho toàn bộ danh mục này.'
                    : 'Đã lưu chi tiết ' + fmt(info.detailed) + ' thủ tục. Các thủ tục khác được tải khi mở.'}</span>
                  <a href={info.source} {...external}>Cổng Dịch vụ công quốc gia <ExternalLink size={13}/></a>
                  {!desk && <a href="/thu-tuc?quay=1">Dùng trên máy đặt tại quầy</a>}
                </>}
              </div>}
            </aside>
            <section className="pc-results" aria-label="Kết quả tra cứu" aria-live="polite">
              {!mode && !query.q && !hasFilters && query.page === 1 && <>
                <div className="pc-count"><h2>Theo tình huống</h2></div>
                <SituationIndex/>
              </>}
              <div className="pc-count">
                <h2>{blockedBasis ? 'Căn cứ pháp lý' : basis ? 'Căn cứ pháp lý · ' + basis : query.q || hasFilters ? 'Kết quả tra cứu' : mode ? 'Văn bản theo ngày ban hành' : 'Thủ tục thường gặp'}</h2>
                {data && <span>{fmt(data.total)} {mode ? 'văn bản' : 'thủ tục'}</span>}
              </div>
              {data?.event && <SituationHint event={data.event}/>}
              {data?.match === 'near' && data.total > 0 && <p className="pc-intent">Chưa có thủ tục khớp hẳn. Các thủ tục gần nhất:</p>}
              {data?.match !== 'near' && data?.intent && fold(data.intent) !== fold(query.q) && <p className="pc-intent">Gợi ý từ khóa <strong>{data.intent}</strong></p>}
              {blockedBasis ? <Alert showIcon type="warning" title={privacyWarning}/>
                : results.isError ? <Alert showIcon type="warning" title={errorText(results.error)} action={<Button onClick={() => void results.refetch()}>Thử lại</Button>}/>
                : !data ? <Skeleton active paragraph={{ rows: 8 }}/>
                : !data.total ? <>
                  <div className="pc-panel pc-none"><p>{basis ? 'Chưa có văn bản khớp số hiệu trong bản dữ liệu này.' : mode ? 'Không tìm thấy văn bản. Hãy thử từ khóa ngắn hơn hoặc bỏ bộ lọc.'
                    : 'Không tìm thấy thủ tục phù hợp. Hãy thử cách nói khác, chọn theo tình huống hoặc hỏi trực tiếp tại Trung tâm Phục vụ hành chính công phường.'}</p>
                    {mode && <a href="https://vbpl.vn/" {...external}>Tra cứu trên VBPL <ExternalLink size={14}/></a>}
                  </div>
                  {!mode && <><div className="pc-count pc-more"><h2>Chọn theo tình huống</h2></div><SituationIndex/></>}
                </>
                : <div className="pc-list">{data.items.map(row => <Link className="pc-row" key={row.id} to={locationFor(row)}>
                  <div>
                    <div className="pc-meta"><span>{'name' in row ? row.categories[0] : row.kind}</span>{row.code}
                      {'name' in row && row.form && <strong><FilePenLine size={14}/> Điền tờ khai</strong>}
                    </div>
                    <h3>{'name' in row ? row.short ?? row.name : row.title || row.code}</h3>
                    {'name' in row && row.short && <p className="pc-official">{row.name}</p>}
                    <div className="pc-sub"><Landmark size={15}/><span>{'name' in row
                      ? row.receiver || row.place && placeNames[row.place] ? row.receiver || placeNames[row.place!] : [row.departments.slice(0, 2).join(', ') || row.issuer, row.type === 'SPECIFIC' && row.issuer, row.reviewing && 'Đang cập nhật'].filter(Boolean).join(' · ')
                      : [row.id.startsWith('cp-') ? 'Cổng Chính phủ' : row.issuer, row.issued, row.status].filter(Boolean).join(' · ')}</span></div>
                  </div>
                  <ChevronRight size={20} aria-hidden />
                </Link>)}</div>}
              {data && data.total > 10 && <Suspense><Pagination align="center" className="pc-pages" showLessItems showSizeChanger={false}
                current={data.page} total={data.total} pageSize={10} onChange={page => {
                  if (basis) { const next = new URLSearchParams(params); next.set('trang', String(page)); setParams(next); }
                  else setCriteria({ ...criteria, page });
                }}/></Suspense>}
              {mode && <p className="pc-note"><FileSearch size={17}/>Hãy đối chiếu văn bản gốc và tình trạng hiệu lực hiện tại trên <a href="https://vbpl.vn/" {...external}>VBPL</a>.</p>}
            </section>
          </div>
        </div>
      </>}
    </div>
    {desk && <DeskBar/>}
  </PublicShell>;
}
