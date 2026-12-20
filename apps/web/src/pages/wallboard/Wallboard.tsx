import { BrandMark } from '@/components/BrandMark';
import { CaretRightOutlined, CloseOutlined, FullscreenExitOutlined, FullscreenOutlined, LeftOutlined, PauseOutlined, ReloadOutlined, RightOutlined } from '@ant-design/icons';
import { Button, Spin } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { PublicLocality } from '@/app/locality';
import { useUser } from '@/app/session';
import { STATUS, STATUS_ORDER } from '@/components/Tags';
import { useReadScope } from '@/components/ReadScope';
import { ForecastWall } from '../forecast/ForecastViews';
import type { ForecastList } from '../forecast/types';
import { useApi } from '@/hooks/useApi';
import { errorText } from '@/lib/api';
import { currentYear, num, vn } from '@/lib/format';
import { can, FRAMEWORK_EDITORS } from '@/lib/roles';
import type { FrameworkSummary, TargetBrief, TargetStatusKey } from '@/types/domain';
import './wallboard.css';

// Bảng trình chiếu giữ chiều cao chuẩn và nới chiều ngang theo tỉ lệ màn hình.
type WallTarget = TargetBrief & { missingPeriods?: string[]; explanationRequested?: boolean };
type FrameworkSlide = { type: 'framework'; id: string; title: string; kind: string; kindLabel: string; legalBasis?: string | null; summary: FrameworkSummary; targets: WallTarget[] };
type DepartmentSlide = { type: 'department'; id: string; title: string; color: string; targets: WallTarget[] };
type Slide = FrameworkSlide | DepartmentSlide;
type Stalled = WallTarget & { reason?: string; bounceCount?: number };
type Wall = { year: number; generatedAt: string; rotateSeconds: number; locality: PublicLocality; slides: Slide[]; stalled: Stalled[] };

type Frame =
  | { kind: 'forecast'; key: string; group: number }
  | { kind: 'overview'; key: string; group: number }
  | { kind: 'slide'; key: string; group: number; slide: Slide; rows: WallTarget[]; page: number; pages: number }
  | { kind: 'stalled'; key: string; group: number; rows: Stalled[]; page: number; pages: number };

const HEIGHT = 1080;
const WEIGHT: Record<TargetStatusKey, number> = { OVERDUE: 0, AT_RISK: 1, NOT_STARTED: 2, ON_TRACK: 3, COMPLETED: 4 };

function useCanvasStyle() {
  const [style, setStyle] = useState<CSSProperties>();
  useLayoutEffect(() => {
    const update = () => {
      const width = Math.min(2440, Math.max(1800, HEIGHT * window.innerWidth / window.innerHeight));
      const scale = Math.min(window.innerWidth / width, window.innerHeight / HEIGHT);
      setStyle(window.innerWidth <= 980 ? undefined : {
        width, height: HEIGHT, transform: `scale(${scale})`,
        left: (window.innerWidth - width * scale) / 2, top: (window.innerHeight - HEIGHT * scale) / 2,
      });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return style;
}

const REDUCED = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const longPlan = (target: WallTarget) => target.kind !== 'STAT' && (target.targetText?.length ?? 0) > 16;

/** Mỗi trang có tối đa 6 dòng. Chia lại phần cuối để tránh trang chỉ còn một chỉ tiêu. */
function paginate<T extends WallTarget>(list: T[], charsPerLine: number) {
  const pages: T[][] = [];
  const budget = 680;
  const height = (item: WallTarget) => {
    const lines = Math.min(6, Math.max(1, Math.ceil(item.title.length / charsPerLine)));
    const planLines = longPlan(item) ? Math.min(4, Math.ceil(item.targetText!.length / (charsPerLine * 1.3))) : 0;
    return 100 + (lines - 1) * 31 + planLines * 23;
  };
  let current: T[] = [];
  let used = 0;
  for (const item of list) {
    const size = height(item);
    if (current.length && (current.length === 6 || used + size > budget)) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += size;
  }
  const previous = pages.at(-1);
  while (previous && previous.length > current.length + 1) {
    const last = previous[previous.length - 1];
    if (used + height(last) > budget) break;
    current.unshift(last);
    previous.pop();
    used += height(last);
  }
  if (current.length) pages.push(current);
  return pages;
}

function sortTargets(targets: WallTarget[]) {
  return [...targets].sort((a, b) => WEIGHT[a.status] - WEIGHT[b.status] || (a.progress ?? 0) - (b.progress ?? 0));
}

function Clock() {
  const [now, setNow] = useState(() => vn());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(vn()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="wb-clock">
      <span>{now.format('dddd, DD/MM/YYYY')}</span>
      <strong>{now.format('HH:mm')}</strong>
    </div>
  );
}

type Result = { value: number; suffix?: string; sub: string };

const boardColors: Record<TargetStatusKey, string> = {
  COMPLETED: '#35e6b6',
  ON_TRACK: '#41cdff',
  AT_RISK: '#ffc36b',
  OVERDUE: '#ff7387',
  NOT_STARTED: '#6986a6',
};

type CountsMap = Partial<Record<TargetStatusKey, number>>;

/** Vạch chia cố định, các cung mảnh quay độc lập với phần dữ liệu. */
function DialScale() {
  return <>
    <circle className="wb-ticks" cx="100" cy="100" r="96" pathLength="120" strokeDasharray=".24 .76" strokeWidth="4" />
    <circle className="wb-ticks-major" cx="100" cy="100" r="94" pathLength="60" strokeDasharray=".18 4.82" strokeWidth="8" />
    <g className="wb-orbit">
      <circle cx="100" cy="100" r="89" pathLength="100" strokeDasharray="18 1 2 12 7 1 2 7 18 1 2 12 7 1 2 7" strokeWidth="1.25" />
      <circle cx="100" cy="11" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="100" cy="189" r="1.9" fill="currentColor" stroke="none" />
    </g>
    <g className="wb-beacon">
      <circle cx="100" cy="10.8" r="3.7" fill="#38dcff" opacity=".26" />
      <circle cx="100" cy="10.8" r="1.8" fill="#d9fcff" />
    </g>
    <circle className="wb-trace" cx="100" cy="100" r="71" pathLength="100" strokeDasharray="22 3 12 13" strokeWidth=".8" />
    <circle className="wb-inner" cx="100" cy="100" r="66" pathLength="100" strokeDasharray=".3 .7" strokeWidth="1.2" />
  </>;
}

function Donut({ counts, result, small = false }: { counts: CountsMap; result: Result; small?: boolean }) {
  const keys = STATUS_ORDER.filter(key => counts[key]);
  const total = keys.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  let offset = 0;
  return (
    <div className={`wb-donut${small ? ' small' : ''}`}>
      <svg viewBox="0 0 200 200" fill="none" aria-hidden="true">
        {!small && <DialScale />}
        {small && <circle className="wb-ticks" cx="100" cy="100" r="96" pathLength="80" strokeDasharray=".32 .68" strokeWidth="4" />}
        <g transform="rotate(-90 100 100)" strokeWidth={small ? 11 : 8}>
          <circle cx="100" cy="100" r="81" stroke="#14304a" />
          {keys.map(key => {
            const length = 100 * counts[key]! / total;
            const start = offset;
            offset += length;
            const gap = keys.length > 1 ? Math.min(.75, length / 3) : 0;
            return <circle key={key} cx="100" cy="100" r="81" pathLength="100" stroke={boardColors[key]}
              strokeDashoffset={-start} strokeDasharray={`${length - gap} 100`} />;
          })}
        </g>
      </svg>
      <div className="wb-donut-center">
        <strong>{num(result.value)}{result.suffix}</strong>
        <span>{result.sub}</span>
      </div>
    </div>
  );
}

function Counts({ counts, statistics }: { counts: CountsMap; statistics: boolean }) {
  const keys: TargetStatusKey[] = statistics ? ['ON_TRACK', 'NOT_STARTED'] : STATUS_ORDER;
  return (
    <div className="wb-counts">
      {keys.map(key => (
        <div key={key}>
          <i style={{ background: boardColors[key] }} />
          <span>{statistics ? (key === 'ON_TRACK' ? 'Có số liệu' : 'Chưa có số liệu') : STATUS[key].label}</span>
          <b>{num(counts[key] ?? 0)}</b>
        </div>
      ))}
    </div>
  );
}

function countsOf(targets: WallTarget[]) {
  return targets.reduce<Partial<Record<TargetStatusKey, number>>>((acc, target) => ({ ...acc, [target.status]: (acc[target.status] ?? 0) + 1 }), {});
}

function frameworkResult(slide: FrameworkSlide): Result {
  const s = slide.summary;
  if (slide.kind === 'SCORE' && s.score !== null) return { value: s.score, sub: `/ ${num(s.maxScore ?? 100)} điểm` };
  if (slide.kind === 'STAT') return { value: s.reported, suffix: `/${num(s.total)}`, sub: 'có số liệu' };
  return { value: s.progress ?? 0, suffix: '%', sub: 'tiến độ' };
}

function Rows({ rows, showDepartment }: { rows: WallTarget[]; showDepartment: boolean }) {
  const statOnly = rows.every(target => target.kind === 'STAT');
  const commonDepartment = showDepartment && rows.every(target => target.departmentId === rows[0].departmentId);
  const commonAssignee = !showDepartment && rows[0].assigneeName && rows.every(target => target.assigneeName === rows[0].assigneeName);
  const groupLabel = commonDepartment ? rows[0].departmentName : commonAssignee ? `Phụ trách · ${rows[0].assigneeName}` : '';
  const awaitingData = statOnly && rows.every(target => !target.hasReport);
  return (
    <div className={`wb-table${statOnly ? ' stat' : ''}${awaitingData ? ' waiting' : ''}`}>
      <div className={groupLabel || awaitingData ? 'wb-thead common' : 'wb-thead'}>
        <span>{groupLabel || 'Chỉ tiêu'}</span>
        <span className="right">{awaitingData ? 'Chưa có số liệu' : statOnly ? 'Số liệu' : 'Thực hiện'}</span>
        {!statOnly && <><span className="right">Kế hoạch</span><span>Tiến độ</span></>}
      </div>
      {rows.map((target, index) => {
        const plan = longPlan(target);
        const who = groupLabel ? null : showDepartment ? target.departmentName
          : target.assigneeName ?? (target.valueSource === 'MANUAL' ? 'Chưa giao người' : 'Tự tính');
        const notes = [
          target.missingPeriods?.length && `Thiếu ${target.missingPeriods.slice(-2).join(', ')}`,
          target.explanationRequested && 'Đang giải trình',
        ].filter(Boolean).join(' · ');
        const unit = target.kind === 'SCORE' ? 'điểm' : target.unit;
        const progress = Math.round(target.progress ?? 0);
        return (
          <div className={awaitingData ? 'wb-row awaiting' : 'wb-row'} key={target.id} style={{ '--i': index, '--state': boardColors[target.status] } as CSSProperties}>
            <div className="wb-row-main">
              <span className="wb-row-title">{target.title}</span>
              {(who || notes) && <span className="wb-row-sub">{who}{notes && <em>{who && ' · '}{notes}</em>}</span>}
              {plan && <span className="wb-row-plan">Kế hoạch · {target.targetText}</span>}
            </div>
            {!awaitingData && <div className={`wb-row-value${target.hasReport ? '' : ' missing'}`}>
              {target.hasReport ? <>{num(target.currentValue)} <small>{unit}</small></> : statOnly ? 'Chưa có số liệu' : '—'}
            </div>}
            {!statOnly && <>
              <div className="wb-row-plan-value">
                {target.kind !== 'STAT' && (target.targetText && !plan ? target.targetText : <>{num(target.targetValue)} <small>{unit}</small></>)}
              </div>
              <div className="wb-row-progress">
                {target.kind !== 'STAT' && (target.hasReport ? <>
                  <div className="wb-bar">
                    <i style={{ width: `${Math.min(100, Math.max(0, target.progress ?? 0))}%` }} />
                  </div>
                  <b>{num(progress)}%</b>
                </> : <span>{STATUS[target.status].label}</span>)}
              </div>
            </>}
          </div>
        );
      })}
    </div>
  );
}

function Pager({ page, pages }: { page: number; pages: number }) {
  if (pages <= 1) return null;
  return <span className="wb-pager">Trang <b>{page + 1}</b> / {pages}</span>;
}

function SlideView({ frame }: { frame: Extract<Frame, { kind: 'slide' }> }) {
  const slide = frame.slide;
  const framework = slide.type === 'framework';
  const statistics = framework && slide.kind === 'STAT';
  const total = framework ? slide.summary.total : slide.targets.length;
  const counts: CountsMap = statistics
    ? { ON_TRACK: slide.summary.reported, NOT_STARTED: total - slide.summary.reported }
    : framework ? slide.summary.counts : countsOf(slide.targets);
  const result: Result = statistics
    ? { value: Math.round(100 * slide.summary.reported / Math.max(1, total)), suffix: '%', sub: 'có số liệu' }
    : framework ? frameworkResult(slide) : { value: departmentAverage(slide), suffix: '%', sub: 'tiến độ bình quân' };
  const extra = framework
    ? [
        { label: 'Có chỉ đạo', value: slide.summary.withDirective },
        { label: 'Đã đánh giá', value: slide.summary.withEvaluation },
      ]
    : [
        { label: 'Thiếu báo cáo', value: slide.targets.filter(target => target.missingPeriods?.length).length },
        { label: 'Đang giải trình', value: slide.targets.filter(target => target.explanationRequested).length },
      ];
  const figures = [{ label: 'Chỉ tiêu', value: total }, ...extra.filter(item => item.value > 0)];
  return (
    <div className="wb-slide">
      <aside className={`wb-side${statistics ? ' statistics' : ''}`}>
        <span className="wb-chip">{framework ? slide.kindLabel : 'Phòng ban'}</span>
        <Donut counts={counts} result={result} />
        <Counts counts={counts} statistics={statistics} />
        <div className="wb-mini">
          {figures.map(item => <div key={item.label}><b>{num(item.value)}</b><span>{item.label}</span></div>)}
        </div>
      </aside>
      <section className="wb-main">
        <h2><span>{slide.title}</span><Pager page={frame.page} pages={frame.pages} /></h2>
        <Rows key={frame.key} rows={frame.rows} showDepartment={framework} />
      </section>
    </div>
  );
}

function departmentAverage(slide: DepartmentSlide) {
  const planned = slide.targets.filter(target => target.kind !== 'STAT');
  return planned.length ? Math.round(planned.reduce((sum, target) => sum + Math.min(100, target.progress ?? 0), 0) / planned.length) : 0;
}

function OverviewView({ data }: { data: Wall }) {
  const frameworks = data.slides.filter((slide): slide is FrameworkSlide => slide.type === 'framework').slice(0, 4);
  const departments = data.slides
    .filter((slide): slide is DepartmentSlide => slide.type === 'department')
    .map(slide => ({ ...slide, avg: departmentAverage(slide) }))
    .sort((a, b) => b.avg - a.avg);
  return (
    <div className={`wb-overview${departments.length ? '' : ' single'}`}>
      <section>
        <h2>Kết quả theo bộ chỉ tiêu</h2>
        <div className="wb-fw-grid">
          {frameworks.map((slide, index) => {
            const { total, counts } = slide.summary;
            const flagged = (counts.AT_RISK ?? 0) + (counts.OVERDUE ?? 0);
            return (
              <div className="wb-fw" key={slide.id} style={{ '--i': index } as CSSProperties}>
                <Donut counts={counts} result={frameworkResult(slide)} small />
                <div className="wb-fw-text">
                  <strong>{slide.title}</strong>
                  <span>
                    {slide.kindLabel} · {num(total)} chỉ tiêu
                    {slide.kind !== 'STAT' && <> · {num(counts.COMPLETED ?? 0)} hoàn thành</>}
                    {flagged > 0 && <em> · {num(flagged)} cần chú ý</em>}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="wb-legend">
          {STATUS_ORDER.map(key => (
            <span key={key}><i style={{ background: boardColors[key] }} />{STATUS[key].label}</span>
          ))}
        </div>
      </section>
      {departments.length > 0 && (
        <section>
          <h2>Tiến độ bình quân theo phòng</h2>
          <div className="wb-dept-list">
            {departments.slice(0, 8).map((item, index) => (
              <div className="wb-dept" key={item.id} style={{ '--i': index } as CSSProperties}>
                <div className="wb-dept-head">
                  <span>{item.title}</span>
                  <b>{num(item.avg)}%</b>
                </div>
                <div className="wb-bar">
                  <i style={{ width: `${Math.max(0, item.avg)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function StalledView({ frame }: { frame: Extract<Frame, { kind: 'stalled' }> }) {
  return (
    <div className="wb-slide single">
      <section className="wb-main">
        <h2>
          <span>Việc bị treo</span><Pager page={frame.page} pages={frame.pages} />
        </h2>
        <div className="wb-table">
          <div className="wb-thead stalled">
            <span>Chỉ tiêu</span>
            <span>Lý do</span>
          </div>
          {frame.rows.map((item, index) => (
            <div className="wb-row stalled hot" key={item.id} style={{ '--i': index } as CSSProperties}>
              <div className="wb-row-main">
                <span className="wb-row-title">{item.title}</span>
                <span className="wb-row-sub">
                  {item.departmentName}
                </span>
              </div>
              <div className="wb-row-reason">{item.reason ?? (item.explanationRequested ? 'Quá hạn trả lời giải trình' : 'Chưa giao người phụ trách')}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function Wallboard() {
  const navigate = useNavigate();
  const user = useUser();
  const [params] = useSearchParams();
  const requested = Number(params.get('year'));
  const year = Number.isInteger(requested) && requested >= 2000 && requested <= 2100 ? requested : currentYear();
  const backPath = `/admin/dieu-hanh?year=${year}`;
  const canvasStyle = useCanvasStyle();
  const readScope = useReadScope();
  const forecasts = useApi<ForecastList>(`/forecast?year=${year}&scope=${readScope.scope}`, { refetchInterval: 120_000 });
  const wall = useApi<Wall>(`/ioc/wallboard?year=${year}&scope=${readScope.scope}`, { refetchInterval: 120_000 });
  const data = wall.data;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [full, setFull] = useState(false);

  const frames = useMemo<Frame[]>(() => {
    if (!data) return [];
    const list: Frame[] = [];
    let group = 0;
    if (data.slides.some(slide => slide.type === 'framework')) list.push({ kind: 'overview', key: 'overview', group: group++ });
    for (const slide of data.slides) {
      if (!slide.targets.length) continue;
      const perLine = slide.targets.every(target => target.kind === 'STAT') ? 61 : 39;
      const pages = paginate(slide.type === 'department' ? slide.targets : sortTargets(slide.targets), perLine);
      pages.forEach((rows, page) => list.push({ kind: 'slide', key: `${slide.type}-${slide.id}-${page}`, group, slide, rows, page, pages: pages.length }));
      group += 1;
    }
    if (data.stalled.length) {
      const pages = paginate(data.stalled, 80);
      pages.forEach((rows, page) => list.push({ kind: 'stalled', key: `stalled-${page}`, group, rows, page, pages: pages.length }));
      group += 1;
    }
    if (forecasts.data?.items.length) list.push({ kind: 'forecast', key: 'forecast', group });
    return list;
  }, [data, forecasts.data?.items.length]);

  const total = frames.length;
  const position = total ? index % total : 0;
  const frame = frames[position];
  const groups = useMemo(() => {
    const list: { pages: number; first: number; title: string }[] = [];
    frames.forEach((item, at) => {
      if (!list[item.group]) {
        const title = item.kind === 'slide' ? item.slide.title : item.kind === 'overview' ? 'Tổng quan' : item.kind === 'forecast' ? 'Dự báo' : 'Việc bị treo';
        list[item.group] = { pages: 0, first: at, title };
      }
      list[item.group].pages += 1;
    });
    return list;
  }, [frames]);
  const stageRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (stageRef.current) stageRef.current.scrollTop = 0;
  }, [frame?.key]);
  const page = frame && 'page' in frame ? frame.page : 0;
  // Trang con của cùng một bộ lật nhanh hơn để cả bộ không quá dài.
  const seconds = frame && 'pages' in frame && frame.pages > 1 ? Math.max(8, Math.round((data?.rotateSeconds ?? 20) * 0.6)) : data?.rotateSeconds ?? 20;

  const go = useCallback((delta: number) => setIndex(value => (total ? (((value + delta) % total) + total) % total : 0)), [total]);

  // Tự chuyển trang khi vạch tiến độ chạy hết (animationend). Bộ hẹn giờ chỉ là dự phòng khi trình duyệt tắt hiệu ứng;
  // mỗi trang chỉ được tự chuyển một lần để hai nguồn cùng kích hoạt không làm nhảy cóc trang.
  const advanced = useRef(-1);
  const advance = useCallback(
    (from: number) => {
      if (advanced.current === from) return;
      advanced.current = from;
      go(1);
    },
    [go],
  );
  useEffect(() => {
    advanced.current = -1;
  }, [index]);
  useEffect(() => {
    if (paused || total < 2) return;
    const timer = window.setTimeout(() => advance(index), seconds * 1000 + (REDUCED ? 0 : 500));
    return () => window.clearTimeout(timer);
  }, [index, paused, total, seconds, advance]);

  useEffect(() => {
    document.title = `Trình chiếu · ${data?.locality.brandName ?? 'IOC'}`;
  }, [data?.locality.brandName]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === ' ' && event.target instanceof HTMLButtonElement) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') go(1);
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') go(-1);
      else if (event.key === ' ') {
        event.preventDefault();
        setPaused(value => !value);
      } else if (event.key.toLowerCase() === 'f') void toggleFull();
      else if (event.key === 'Escape' && !document.fullscreenElement) navigate(backPath);
    };
    const onFull = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
    };
  }, [go, navigate, backPath]);

  async function toggleFull() {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    else await document.documentElement.requestFullscreen().catch(() => undefined);
  }

  let body: ReactNode;
  if (!data) {
    body = wall.error ? (
      <div className="wb-empty">
        <span>{errorText(wall.error, 'Không tải được dữ liệu trình chiếu')}</span>
        <Button size="large" icon={<ReloadOutlined />} onClick={() => void wall.refetch()}>
          Thử lại
        </Button>
      </div>
    ) : (
      <div className="wb-empty">
        <Spin size="large" />
      </div>
    );
  } else if (!frame) {
    body = (
      <div className="wb-empty">
        <span>Chưa có bộ chỉ tiêu nào bật trình chiếu</span>
        {can(user, FRAMEWORK_EDITORS) && (
          <Button size="large" type="primary" onClick={() => navigate('/admin/bo-chi-tieu')}>
            Mở Bộ chỉ tiêu
          </Button>
        )}
      </div>
    );
  } else {
    body = (
      <main ref={stageRef} className="wb-stage" key={frame.kind === 'slide' ? frame.slide.id : frame.key}>
        {frame.kind === 'overview' ? <OverviewView data={data} /> : frame.kind === 'slide' ? <SlideView frame={frame} /> : frame.kind === 'forecast' ? <ForecastWall items={forecasts.data?.items ?? []} sourceLabel={forecasts.data?.model.sourceLabel} /> : <StalledView frame={frame} />}
      </main>
    );
  }

  return (
    <div className="wb-viewport" data-paused={paused}>
      <div className="wb" style={canvasStyle}>
        <header className="wb-top">
          <div className="wb-brand">
            <BrandMark size={54} />
            <div className="wb-brand-text" title={data?.locality.agencyName}>
              <strong>{data?.locality.brandName ?? 'IOC'}</strong>
              {data && <span>Năm {data.year}</span>}
            </div>
          </div>
          <div className="wb-story" role="tablist" aria-label="Tiến trình trình chiếu">
            {groups.map((group, at) => {
              const active = frame?.group === at;
              const past = frame ? at < frame.group : false;
              return (
                <button
                  key={at}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={active ? 'on' : past ? 'past' : ''}
                  style={active ? ({ '--pages': group.pages } as CSSProperties) : undefined}
                  onClick={() => setIndex(group.first)}
                  title={group.title}
                  aria-label={`${group.title}${group.pages > 1 ? `, ${group.pages} trang` : ''}`}
                >
                  {active &&
                    Array.from({ length: group.pages }, (_, part) => (
                      <i
                        key={part === page ? `run-${index}` : part}
                        className={part < page ? 'done' : part === page ? 'run' : ''}
                        style={part === page ? { animationDuration: `${seconds}s`, animationPlayState: paused || total < 2 ? 'paused' : 'running' } : undefined}
                        onAnimationEnd={part === page ? () => advance(index) : undefined}
                      />
                    ))}
                </button>
              );
            })}
          </div>
          <Clock />
        </header>
        {body}
        <footer className="wb-bottom">
          <span className="wb-live"><i />{data && `Cập nhật lúc ${vn(data.generatedAt).format('HH:mm')}`}</span>
          <span className="wb-position">{total > 1 && `${position + 1} / ${total}`}</span>
          <div className="wb-controls">
            <button type="button" disabled={total < 2} onClick={() => go(-1)} aria-label="Trang trước">
              <LeftOutlined />
            </button>
            <button type="button" disabled={total < 2} onClick={() => setPaused(value => !value)} aria-label={paused ? 'Chạy tiếp' : 'Tạm dừng'}>
              {paused ? <CaretRightOutlined /> : <PauseOutlined />}
            </button>
            <button type="button" disabled={total < 2} onClick={() => go(1)} aria-label="Trang sau">
              <RightOutlined />
            </button>
            <button type="button" onClick={() => void toggleFull()} aria-label={full ? 'Thoát toàn màn hình' : 'Toàn màn hình'}>
              {full ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            </button>
            <button type="button" onClick={() => navigate(backPath)} aria-label="Thoát trình chiếu">
              <CloseOutlined />
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
