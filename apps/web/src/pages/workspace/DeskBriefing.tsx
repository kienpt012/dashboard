import { ArrowRight, ArrowUpRight, Bell, CalendarDays, ClipboardCheck, FileClock, ListChecks, StickyNote } from 'lucide-react';
import { Alert, Button, Drawer, Empty, Segmented, Spin } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '@/app/session';
import { useApi } from '@/hooks/useApi';
import { dateTime } from '@/lib/format';
import { lunarLabel } from '@/lib/lunar';
import { APPROVERS, can } from '@/lib/roles';
import type { DeskBriefingData, DeskBriefingItem } from './desk-api';
import { useDeskOverview } from './useDeskOverview';
import { dueLabel } from './DeskNotes';
import './desk.css';

function BriefingItem({ item, onFollow }: { item: DeskBriefingItem; onFollow?: () => void }) {
  const me = useMe();
  const content = <>
    <strong>{item.title}</strong>
    <span>
      {item.kind === 'note' ? 'Ghi chú đến hạn' : item.status}
      {item.assignee && item.assignee.username !== me.username && ` · ${item.assignee.fullName}`}
      {item.dueAt && item.kind !== 'schedule' && !item.autoApproveAt && ` · ${dateTime(item.dueAt)}`}
    </span>
    {item.autoApproveAt && <small>Tự thông qua · {dueLabel(item.autoApproveAt)}</small>}
  </>;
  const className = `desk-agenda-item desk-agenda-${item.kind}`;
  return item.href ? <Link className={className} to={item.href} onClick={onFollow}>{content}</Link> : <div className={className}>{content}</div>;
}

type Period = 'today' | 'tomorrow' | 'week';
const periods: { value: Period; label: string }[] = [{ value: 'today', label: 'Hôm nay' }, { value: 'tomorrow', label: 'Ngày mai' }, { value: 'week', label: 'Tuần này' }];
const localZone = 'Asia/Ho_Chi_Minh';

export function DeskCalendarWidget({ initial = 'today', onFollow }: { initial?: Period; onFollow?: () => void }) {
  const [period, setPeriod] = useState<Period>(initial);
  const briefing = useApi<DeskBriefingData>('/workspace/briefing', { refetchInterval: 30_000 });
  const events = briefing.data?.[period] ?? [];
  return <div className="desk-calendar-widget">
    <Segmented<Period> value={period} onChange={setPeriod} options={periods} />
    {briefing.error ? <Alert type="warning" title="Chưa tải được lịch" /> : briefing.isLoading ? <Spin /> : <div className="desk-agenda-list">
      {events.map(item => <div key={item.id}>
        {period === 'week' && item.dueAt && <time dateTime={item.dueAt}>{new Date(item.dueAt).toLocaleDateString('vi-VN', { timeZone: localZone, weekday: 'long', day: '2-digit', month: '2-digit' })}</time>}
        <BriefingItem item={item} onFollow={onFollow} />
      </div>)}
      {!events.length && <Empty description="Chưa có lịch" image={Empty.PRESENTED_IMAGE_SIMPLE} />}
    </div>}
  </div>;
}

/** Hình minh họa bờ sông trên ô lịch cá nhân. */
function Riverfront() {
  return <svg aria-hidden="true" className="desk-river" viewBox="0 0 200 140" fill="none">
    <circle cx="154" cy="54" r="26" fill="#ffe5aa" />
    <path d="M72 90V72h13v-8h8v19h11V52h11v27h15V69h10v26h23V60h17v24h11v-7h9v30H61Z" fill="#96c7ff" />
    <path d="M24 111Q86 91 107 99T145 97T200 84V140H0Z" fill="#3174d1" />
    <path d="M12 114Q122 103 200 101V140H0Z" fill="#70ceeb" />
    <path d="M129 117h37m-60 9h35m31 0h17m-51 9h24m-1-24h12" stroke="#ceeffa" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M68 95 126 47l58 45m-103 3 45-43 47 41M91 95l35-38 37 36m-61 2 24-32 27 30m-41 2 14-25 17 23" stroke="#eff9ff" strokeWidth="1.15" />
    <path d="M74 95v15m94-18v16m-42-66v73" stroke="#244ea7" strokeWidth="6" />
    <path d="M72 95v14m94-17v15m-42-65v72" stroke="#eff9ff" strokeWidth="3" />
    <path d="M12 100L202 91" stroke="#244ea7" strokeWidth="5" />
    <path d="M12 98L202 89" stroke="#eff9ff" strokeWidth="2" />
    <path d="M40 140Q51 122 94 117T104 108H84V96q-5-15-13-3Q65 82 59 95Q49 72 43 88L2 105V140Z" fill="#2352ae"/>
    <path d="M91 33q6 0 9 4 3-6 9-6m-29 9q4 0 6 3 2-4 7-4" stroke="#dbeaff" strokeWidth="1.7" strokeLinecap="round" />
  </svg>;
}

export function DeskBriefingHeader({ now }: { now: Date }) {
  const me = useMe();
  const briefing = useApi<DeskBriefingData>('/workspace/briefing', { refetchInterval: 30_000 });
  const [day, setDay] = useState<Period | null>(null);
  const [panel, setPanel] = useState<string>();
  // Các tài khoản chỉ theo dõi không có danh sách nhắc việc cá nhân.
  const monitoring = ['ADMIN', 'LEADER', 'VIEWER'].includes(me.role);
  const overview = useDeskOverview(undefined, monitoring);
  const totals = overview.data?.totals;
  const data = briefing.data;
  const counts = data?.counts;
  const today = data?.today.length ?? 0;
  const tomorrow = data?.tomorrow.length ?? 0;
  const active = today ? 'today' : tomorrow ? 'tomorrow' : 'today';
  const time = now.toLocaleTimeString('vi-VN', { timeZone: localZone, hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString('vi-VN', { timeZone: localZone, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  const calendarLabel = today ? `Hôm nay · ${today} mục` : tomorrow ? `Ngày mai · ${tomorrow} mục` : 'Xem lịch';
  const metrics = [
    { key: 'work', Icon: ListChecks, title: monitoring ? 'Việc bị treo' : 'Việc cần làm', count: monitoring ? totals?.stalled : counts?.work, href: monitoring ? '/admin/dieu-hanh?tab=stalled' : null },
    { key: 'reports', Icon: FileClock, title: monitoring ? 'Thiếu báo cáo' : 'Báo cáo đến hạn', count: monitoring ? totals?.missingReports : counts?.reports, href: monitoring ? '/admin/dieu-hanh?tab=departments' : null },
    ...(can(me, APPROVERS) ? [{ key: 'approvals', Icon: ClipboardCheck, title: 'Chờ duyệt', count: counts?.approvals, href: '/admin/approvals' }] : []),
    { key: 'notes', Icon: StickyNote, title: 'Ghi chú mới', count: counts?.notes, href: null },
  ];
  const reminders = (data?.systemNotes ?? []).filter(item => panel !== 'reports' || item.kind === 'report');
  return <section className="desk-briefing" aria-label="Lịch và công việc">
    <button className="desk-date" type="button" onClick={() => setDay(active)}>
      <Riverfront />
      <time dateTime={now.toISOString()}>{time}</time>
      <span>{date}</span>
      <span className="desk-date-link"><CalendarDays size={15} />{calendarLabel}<ArrowRight size={14} /></span>
    </button>
    {briefing.error && !data ? <Alert type="warning" title="Chưa tải được công việc" action={<Button onClick={() => void briefing.refetch()}>Thử lại</Button>} /> :
      <nav className={`desk-counts desk-counts-${metrics.length}`} aria-label="Số việc cần xử lý">
        {metrics.map(({ key, Icon, title, count, href }) => {
          const body = <>
            <span className="desk-metric-label"><Icon size={18} strokeWidth={1.9} />{title}</span>
            <strong>{count?.toLocaleString('vi-VN') ?? '—'}</strong>
            <ArrowUpRight className="desk-open" size={16} />
          </>;
          const className = `desk-metric desk-metric-${key}`;
          return href ? <Link key={key} className={className} to={href}>{body}</Link>
            : <button key={key} className={className} onClick={() => key === 'notes' ? window.dispatchEvent(new Event('ioc:desk-notes-open')) : setPanel(key)}>{body}</button>;
        })}
      </nav>
    }
    <Drawer title={metrics.find(metric => metric.key === panel)?.title} open={!!panel} onClose={() => setPanel(undefined)} size={540} extra={<Link to="/admin/viec-cua-toi">Việc của tôi</Link>}>
      {panel && <div className="desk-agenda-list">
        {reminders.map(item => <div key={item.id}><BriefingItem item={item} onFollow={() => setPanel(undefined)} /></div>)}
        {!reminders.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có việc cần xử lý" />}
      </div>}
    </Drawer>
    <Drawer title="Lịch của tôi" open={!!day} onClose={() => setDay(null)} size={520} extra={<Link to="/admin/lich-lam-viec">Lịch làm việc</Link>}>
      <p className="desk-day-detail">{date} · {lunarLabel(now)} âm lịch</p>
      {day && <DeskCalendarWidget initial={day} onFollow={() => setDay(null)} />}
    </Drawer>
  </section>;
}

function tomorrowVietnam() {
  const date = new Date(Date.now() + 7 * 3_600_000);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) - 7 * 3_600_000;
}

export function DeskSystemNotes() {
  const me = useMe();
  const key = `ioc:desk-hidden:${me.id}`;
  const [hidden, setHidden] = useState<Record<string, number>>(() => { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; } });
  const [open, setOpen] = useState(false);
  const briefing = useApi<DeskBriefingData>('/workspace/briefing', { refetchInterval: 30_000 });
  const rows = (briefing.data?.systemNotes ?? []).filter(item => !(hidden[item.id] > Date.now()));
  function hide(id: string) { const next = { ...Object.fromEntries(Object.entries(hidden).filter(([, until]) => until > Date.now())), [id]: tomorrowVietnam() }; setHidden(next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Hiding remains active in this tab when storage is unavailable. */ } }
  const cards = (list: DeskBriefingItem[]) => list.map(item => <article className="desk-system-paper" key={item.id}>
    <BriefingItem item={item} onFollow={() => setOpen(false)} />
    <Button type="text" size="small" onClick={() => hide(item.id)}>Ẩn đến mai</Button>
  </article>);
  if (!rows.length) return null;
  return <section className="desk-system-notes" aria-label="Nhắc việc">
    <div className="desk-section-heading">
      <h2><Bell size={16} /> Nhắc việc <span>{rows.length}</span></h2>
      {rows.length > 2 && <Button size="small" type="link" onClick={() => setOpen(true)}>Xem tất cả</Button>}
    </div>
    {cards(rows.slice(0, 2))}
    <Drawer title="Nhắc việc" open={open} onClose={() => setOpen(false)} size={620}>{cards(rows)}</Drawer>
  </section>;
}
