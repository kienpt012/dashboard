import { ArrowRightOutlined, CalendarOutlined } from '@ant-design/icons';
import { Skeleton } from 'antd';
import { Link } from 'react-router-dom';
import { Query } from '@/components/States';
import { useReadScope } from '@/components/ReadScope';
import { STATUS } from '@/components/Tags';
import { useApi } from '@/hooks/useApi';
import { num, pct } from '@/lib/format';
import type { DirectiveList } from './types';

export function DirectiveOpsCard({ year }: { year: number }) {
  const { scope } = useReadScope();
  const data = useApi<DirectiveList>(`/directives?year=${year}&scope=${scope}`, { refetchInterval: 120_000 });
  const path = `/admin/van-ban-chi-dao?year=${year}`;

  return (
    <section className="ops-panel">
      <header>
        <h2>Nhiệm vụ chỉ đạo</h2>
        <Link to={path}>Văn bản <ArrowRightOutlined /></Link>
      </header>
      <Query query={data} skeleton={<Skeleton active title={false} paragraph={{ rows: 4 }} />}>
        {({ summary: s }) => {
          const parts = [
            { status: 'COMPLETED', label: 'Hoàn thành', count: s.completed, color: STATUS.COMPLETED.hex },
            { status: 'IN_PROGRESS', label: 'Đang thực hiện', count: s.inProgress, color: STATUS.ON_TRACK.hex },
            { status: 'NOT_STARTED', label: 'Chưa bắt đầu', count: s.notStarted, color: STATUS.NOT_STARTED.hex },
            { status: 'OVERDUE', label: 'Quá hạn', count: s.overdue, color: STATUS.OVERDUE.hex },
          ];
          return (
            <div className="ops-directives">
              <Link to={path} className="ops-total">
                <span><b>{num(s.total)}</b> nhiệm vụ</span>
                {s.total > 0 && <span><b>{pct(Math.round(s.completed * 100 / s.total))}</b> hoàn thành</span>}
              </Link>
              <div className="ops-distribution" aria-hidden>
                {parts.filter(item => item.count > 0).map(item => (
                  <i key={item.status} style={{ flex: item.count, background: item.color }} />
                ))}
              </div>
              <div className="ops-counts">
                {parts.map(item => (
                  <Link key={item.status} to={`${path}&status=${item.status}`}>
                    <i style={{ background: item.color }} />{item.label} <b>{num(item.count)}</b>
                  </Link>
                ))}
              </div>
              <div className="ops-deadlines">
                <Link to={`${path}&status=DUE_SOON`}><b>{num(s.dueSoon)}</b> đến hạn trong 7 ngày</Link>
                <Link to="/admin/viec-theo-thang"><CalendarOutlined /> Việc theo tháng</Link>
              </div>
            </div>
          );
        }}
      </Query>
    </section>
  );
}
