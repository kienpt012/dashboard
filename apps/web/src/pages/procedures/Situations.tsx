import { Alert, Button, Skeleton } from 'antd';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApi } from '@/hooks/useApi';
import { errorText } from '@/lib/api';
import { BASE, placeNames, type EventLink, type Situation } from './types';

/** Danh sách việc trong đời sống, xếp theo nhóm. */
export function SituationIndex() {
  const { data } = useApi<EventLink[]>(BASE + '/events', { staleTime: 600000 });
  if (!data) return null;
  const groups = [...new Set(data.map(e => e.group))];
  return <nav className="pc-panel pv-index" aria-label="Theo tình huống">
    {groups.map(group => <div key={group}>
      <h3>{group}</h3>
      {data.filter(e => e.group === group).map(e => <Link key={e.id} to={'?viec=' + e.id}>{e.title}</Link>)}
    </div>)}
  </nav>;
}

function Items({ event }: { event: Situation }) {
  return <div className="pc-list">{event.items.map(row => <Link className="pc-row" key={row.id} to={'?' + new URLSearchParams({ viec: event.id, 'ho-so': row.code })}>
    <div>
      <div className="pc-meta"><span>{row.when}</span></div>
      <h3>{row.short ?? row.name}</h3>
      <div className="pc-sub"><span>{[row.receiver || row.place && placeNames[row.place], row.time, row.fee, row.reviewing && 'Đang cập nhật'].filter(Boolean).join(' · ')}</span></div>
    </div>
    <ChevronRight size={20} aria-hidden/>
  </Link>)}</div>;
}

function Outside({ event }: { event: Situation }) {
  return <>
    {event.note && <p className="pv-note">{event.note}</p>}
    {event.basis && <p className="pv-note">Căn cứ: <Link to={'?van-ban=' + event.basis.id}>{event.basis.name}</Link>, {event.basis.at}</p>}
    {event.link && (event.link.to.startsWith('/') ? <Link className="pv-go" to={event.link.to}>{event.link.text} <ArrowRight size={15}/></Link>
      : <a className="pv-go" href={event.link.to} target="_blank" rel="noopener noreferrer">{event.link.text} <ArrowRight size={15}/></a>)}
  </>;
}

/** Trang của một việc: các thủ tục có thể cần và khi nào cần. */
export function SituationView({ id }: { id: string }) {
  const { data, error, refetch } = useApi<Situation>(BASE + '/events/' + encodeURIComponent(id), { staleTime: 600000 });
  if (error) return <Alert type="warning" showIcon title={errorText(error)} action={<Button onClick={() => void refetch()}>Thử lại</Button>}/>;
  if (!data) return <Skeleton active paragraph={{ rows: 8 }}/>;
  return <article className="pv">
    <h1>{data.title}</h1>
    {data.items.length > 1 && <p className="pv-note">Chọn thủ tục đúng với trường hợp của bạn. Không phải làm tất cả.</p>}
    <Outside event={data}/>
    {!!data.items.length && <Items event={data}/>}
  </article>;
}

/** Dòng gợi ý trên kết quả tìm: mở sẵn khi câu hỏi nói về cả một việc. */
export function SituationHint({ event }: { event: Situation & { whole: boolean } }) {
  const outside = !event.items.length;
  return <details className="pc-panel pv-hint" open={event.whole || outside} key={event.id}>
    <summary>{event.title}{!outside && <span>{event.items.length} thủ tục có thể cần</span>}</summary>
    <Outside event={event}/>
    {!outside && <ul>{event.items.slice(0, 5).map(row => <li key={row.id}>
      <span>{row.when}</span><Link to={'?' + new URLSearchParams({ viec: event.id, 'ho-so': row.code })}>{row.short ?? row.name}</Link></li>)}</ul>}
    {event.items.length > 5 && <Link className="pv-go" to={'?viec=' + event.id}>Xem đủ {event.items.length} thủ tục <ArrowRight size={15}/></Link>}
  </details>;
}
