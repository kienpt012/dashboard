import {
  ArrowRightOutlined, AuditOutlined, BarChartOutlined, ClockCircleOutlined, FileDoneOutlined,
  FileTextOutlined, FundProjectionScreenOutlined, MessageOutlined, PauseCircleOutlined,
  ReloadOutlined, SolutionOutlined, UserAddOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Grid, Select, Table, Tabs, Tag, Tooltip } from 'antd';
import { activityColor } from '@/lib/activity';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useLocality } from '@/app/locality';
import { useMe } from '@/app/session';
import { Chart, type ChartOption } from '@/components/Chart';
import { DistBar, ProgressCell, TitleCell, YearSelect } from '@/components/Data';
import { Page } from '@/components/Page';
import { ScrollBox } from '@/components/Scroll';
import { NoData, PageSkeleton, Query } from '@/components/States';
import { LegalBasis } from '@/components/LegalBasis';
import { KindTag, STATUS, STATUS_ORDER } from '@/components/Tags';
import { ReadScopeSwitch, useReadScope } from '@/components/ReadScope';
import { ForecastTop } from '../forecast/ForecastViews';
import { useApi } from '@/hooks/useApi';
import { currentYear, date, dateTime, fromNow, num, pct } from '@/lib/format';
import { APPROVERS, can, FRAMEWORK_EDITORS, SUPERVISORS } from '@/lib/roles';
import type { AlertItem, Overview, OverviewDepartment, TargetStatusKey } from '@/types/domain';
import { DirectiveOpsCard } from '@/pages/directives/DirectiveOpsCard';
import './ops.css';

const ALERT_KINDS: Record<string, string> = {
  STALLED: 'Bị treo',
  MISSING_REPORT: 'Thiếu báo cáo',
  AT_RISK: 'Nguy cơ không đạt',
  OVERDUE: 'Quá hạn',
  UNASSIGNED: 'Chưa giao',
  PROPOSAL_PENDING: 'Đề xuất chờ duyệt',
  REPORT_PENDING: 'Báo cáo chờ duyệt',
  EXPLANATION_OVERDUE: 'Giải trình quá hạn',
};


function alertLink(alert: AlertItem, departments: OverviewDepartment[]) {
  if (alert.targetId) return `/admin/targets/${alert.targetId}`;
  if (alert.candidateId) return `/admin/proposals?id=${encodeURIComponent(alert.candidateId)}`;
  if (alert.kind === 'UNASSIGNED') {
    const id = departments.find(item => item.name === alert.departmentName)?.id;
    return `/admin/targets?assignee=none${id ? `&departmentId=${id}` : ''}`;
  }
  return undefined;
}

function alertWhen(alert: AlertItem) {
  if (!alert.at) return '';
  return alert.kind === 'OVERDUE' || alert.kind === 'EXPLANATION_OVERDUE' ? `Hạn ${date(alert.at)}` : fromNow(alert.at);
}

function StatusDonut({ data, onDetails }: { data: Overview; onDetails: () => void }) {
  const navigate = useNavigate();
  const t = data.totals;
  const counts = useMemo<Record<TargetStatusKey, number>>(
    () => ({ COMPLETED: t.completed, ON_TRACK: t.onTrack, AT_RISK: t.atRisk, OVERDUE: t.overdue, NOT_STARTED: t.notStarted }),
    [t.completed, t.onTrack, t.atRisk, t.overdue, t.notStarted],
  );
  const option = useMemo<ChartOption>(
    () => ({
      tooltip: { trigger: 'item', formatter: '{b} · {c} ({d}%)', confine: true },
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDuration: 520,
      animationEasing: 'cubicOut',
      series: [
        {
          type: 'pie',
          radius: ['73%', '92%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: false,
          padAngle: 2,
          itemStyle: { borderRadius: 3 },
          label: { show: false },
          emphasis: { scale: true, scaleSize: 4 },
          data: STATUS_ORDER.filter(key => counts[key]).map(key => ({ name: STATUS[key].label, value: counts[key], itemStyle: { color: STATUS[key].hex }, key })),
        },
      ],
    }),
    [counts],
  );
  return (
    <section className="ops-panel">
      <header>
        <h2>Tình hình chỉ tiêu</h2>
        <button type="button" onClick={onDetails}>Bộ chỉ tiêu <ArrowRightOutlined /></button>
      </header>
      {t.targets ? (
        <div className="ops-status">
          <div className="ops-ring">
            <Chart
              option={option}
              height={204}
              onClick={params => {
                const key = STATUS_ORDER.find(item => STATUS[item].label === params.name);
                if (key) navigate(`/admin/targets?group=performance&status=${key}&year=${data.year}`);
              }}
            />
            <div className="ops-center">
              <strong>{pct(t.progress)}</strong>
              <span>Tiến độ chung</span>
            </div>
          </div>
          <div className="ops-legend">
            {STATUS_ORDER.map(key => (
              <Link key={key} to={`/admin/targets?group=performance&status=${key}&year=${data.year}`}>
                <i style={{ background: STATUS[key].hex }} />
                {STATUS[key].label}
                <b>{num(counts[key])}</b>
              </Link>
            ))}
            <div>Tổng chỉ tiêu <b>{num(t.targets)}</b></div>
          </div>
        </div>
      ) : <NoData text={`Chưa có chỉ tiêu đánh giá năm ${data.year}`} />}
    </section>
  );
}

/** Chỉ so sánh những đơn vị có chỉ tiêu. Khi xem một phòng, chuyển sang so sánh các bộ của phòng đó. */
function ProgressRanking({ data, onDetails }: { data: Overview; onDetails: () => void }) {
  const scoped = data.scope === 'department';
  const rows = scoped
    ? data.frameworks.map(({ id, name, kind, summary: s }) => {
        const value = kind === 'STAT' ? s.reported / Math.max(1, s.total) * 100
          : kind === 'SCORE' && s.score != null ? s.score / (s.maxScore || 100) * 100 : s.progress ?? 0;
        const hint = kind === 'STAT' ? `${num(s.reported)}/${num(s.total)} có số liệu`
          : kind === 'SCORE' && s.score != null ? `${num(s.score)}/${num(s.maxScore ?? 100)} điểm` : `${num(s.total)} chỉ tiêu`;
        return { id, name, value, hint, to: `/admin/targets?frameworkId=${id}&year=${data.year}` };
      })
    : data.departments.filter(item => item.total > 0).map(item => ({
        id: item.id, name: item.name, value: item.progress, hint: `${num(item.completed)}/${num(item.total)} chỉ tiêu hoàn thành`,
        to: `/admin/targets?group=performance&departmentId=${item.id}&year=${data.year}`,
      }));
  rows.sort((a, b) => b.value - a.value);
  return (
    <section className="ops-panel">
      <header>
        <h2>{scoped ? 'Kết quả theo bộ chỉ tiêu' : 'Tiến độ theo phòng'}</h2>
        <button type="button" onClick={onDetails}>Chi tiết <ArrowRightOutlined /></button>
      </header>
      {rows.length ? (
        <div className="ops-ranking">
          {rows.map(row => (
            <Tooltip key={row.id} title={`${row.name} · ${row.hint}`} placement="topLeft">
              <Link to={row.to} className="ops-rank">
                <span className="ellipsis">{row.name}</span>
                <div className="ops-track" aria-hidden><i style={{ width: `${Math.min(100, Math.max(0, row.value))}%` }} /></div>
                <b>{pct(row.value)}</b>
              </Link>
            </Tooltip>
          ))}
        </div>
      ) : <NoData text="Chưa có số liệu" />}
    </section>
  );
}

function Frameworks({ data }: { data: Overview }) {
  const user = useMe();
  const compact = !Grid.useBreakpoint().md;
  if (!data.frameworks.length) {
    return (
      <NoData text={`Chưa có bộ chỉ tiêu năm ${data.year}`}>
        {can(user, FRAMEWORK_EDITORS) && (
          <Link to="/admin/bo-chi-tieu">
            <Button>Mở Bộ chỉ tiêu</Button>
          </Link>
        )}
      </NoData>
    );
  }
  return (
    <Table
      rowKey="id"
      size="middle"
      pagination={false}
      dataSource={data.frameworks}
      scroll={compact ? undefined : { x: 930 }}
      expandable={{
        expandedRowRender: framework => (
          <Descriptions
            size="small"
            column={{ xs: 1, md: 2, xl: 3 }}
            items={[
              { label: 'Căn cứ', children: framework.legalBasis ? <LegalBasis text={framework.legalBasis} /> : '—', span: { xs: 1, md: 2, xl: 3 } },
              ...(compact ? [
                { label: 'Loại', children: framework.kindLabel },
                { label: 'Thiếu báo cáo', children: num(framework.missingReports) },
              ] : []),
              { label: 'Cấp giao', children: framework.issuingLevelLabel },
              { label: 'Đã có số liệu', children: `${num(framework.summary.reported)}/${num(framework.summary.total)}` },
              { label: 'Có văn bản chỉ đạo', children: `${num(framework.summary.withDirective)}/${num(framework.summary.total)}` },
              { label: 'Đã đánh giá', children: `${num(framework.summary.withEvaluation)}/${num(framework.summary.total)}` },
              ...STATUS_ORDER.map(key => ({ label: STATUS[key].label, children: num(framework.summary.counts[key] ?? 0) })),
            ]}
          />
        ),
      }}
      columns={[
        {
          title: 'Bộ chỉ tiêu',
          key: 'name',
          sorter: (a, b) => a.name.localeCompare(b.name, 'vi'),
          render: (_, framework) => <TitleCell title={framework.name} to={`/admin/targets?frameworkId=${framework.id}&year=${data.year}`} />,
        },
        { title: 'Loại', key: 'kind', responsive: ['md'], width: 120, sorter: (a, b) => a.kind.localeCompare(b.kind), render: (_, framework) => <KindTag kind={framework.kind} /> },
        { title: 'Chỉ tiêu', key: 'total', responsive: ['md'], width: 96, align: 'center', sorter: (a, b) => a.summary.total - b.summary.total, render: (_, framework) => <span className="num">{num(framework.summary.total)}</span> },
        {
          title: 'Kết quả',
          key: 'result',
          width: compact ? 106 : 164,
          render: (_, framework) => {
            const s = framework.summary;
            if (framework.kind === 'SCORE' && s.score !== null) {
              return (
                <Tooltip title={`${num(s.score)} / ${num(s.maxScore ?? 100)} điểm`}>
                  <span className="num">
                    <b>{num(s.score)}</b> <span className="muted">/ {num(s.maxScore ?? 100)} điểm</span>
                  </span>
                </Tooltip>
              );
            }
            const progress = framework.kind === 'STAT' ? s.reported / Math.max(1, s.total) * 100 : s.progress ?? 0;
            return compact ? pct(progress) : <ProgressCell value={progress} />;
          },
        },
        { title: 'Tình trạng', key: 'dist', responsive: ['md'], width: 142, render: (_, framework) => <DistBar counts={framework.summary.counts} total={framework.summary.total} /> },
        {
          title: 'Thiếu báo cáo',
          key: 'missing',
          responsive: ['md'],
          width: 144,
          align: 'center',
          sorter: (a, b) => a.missingReports - b.missingReports,
          render: (_, framework) => <span className={`num${framework.missingReports ? ' tone-warn' : ' muted'}`}>{num(framework.missingReports)}</span>,
        },
      ]}
    />
  );
}

function Departments({ data }: { data: Overview }) {
  const user = useMe();
  const supervise = can(user, SUPERVISORS);
  const compact = !Grid.useBreakpoint().md;
  const tasks = (department: OverviewDepartment) => (
    <Link to={`/admin/van-ban-chi-dao?departmentId=${department.id}&year=${data.year}`}>
      {num(department.tasks.completed)}/{num(department.tasks.total)} xong
      {department.tasks.overdue > 0 && <div className="tone-bad">{num(department.tasks.overdue)} quá hạn</div>}
    </Link>
  );
  const unassigned = (department: OverviewDepartment) => department.unassigned ? (
    <Link to={`/admin/targets?assignee=none&departmentId=${department.id}&year=${data.year}`} className="num tone-warn">
      {num(department.unassigned)}
    </Link>
  ) : <span className="num muted">0</span>;
  return (
    <Table
      rowKey="id"
      size="middle"
      pagination={false}
      dataSource={data.departments}
      scroll={compact ? undefined : { x: 1080 }}
      expandable={{
        expandedRowRender: department => (
          <Descriptions
            size="small"
            column={{ xs: 1, md: 2, xl: 4 }}
            items={[
              {
                label: 'Thủ trưởng đơn vị',
                children: department.managers.length
                  ? department.managers.map(manager => `${manager.fullName} (${manager.lastLoginAt ? `đăng nhập ${fromNow(manager.lastLoginAt)}` : 'chưa đăng nhập'})`).join('; ')
                  : 'Chưa có',
                span: { xs: 1, md: 2, xl: 2 },
              },
              ...(compact ? [
                { label: 'Chỉ tiêu', children: num(department.total) },
                { label: 'Nhiệm vụ', children: tasks(department) },
                { label: 'Thiếu báo cáo', children: num(department.missingReports) },
                { label: 'Chưa giao', children: unassigned(department) },
                { label: 'Chờ duyệt', children: num(department.pendingReports) },
              ] : []),
              { label: 'Chờ duyệt lâu nhất', children: department.pendingReports ? `${num(department.oldestPendingDays)} ngày` : '—' },
              { label: 'Giải trình đang mở', children: num(department.openExplanations) },
              { label: 'Thống kê có số liệu', children: department.statTotal ? `${num(department.statReported)}/${num(department.statTotal)}` : '—' },
              { label: 'Có văn bản chỉ đạo', children: num(department.withDirective) },
              { label: 'Đã đánh giá', children: num(department.withEvaluation) },
              { label: 'Hoàn thành', children: num(department.completed) },
              { label: 'Đúng tiến độ', children: num(department.onTrack) },
              { label: 'Có nguy cơ', children: num(department.atRisk) },
              { label: 'Quá hạn', children: num(department.overdue) },
              { label: 'Chưa bắt đầu', children: num(department.notStarted) },
            ]}
          />
        ),
      }}
      columns={[
        {
          title: 'Phòng ban',
          key: 'name',
          sorter: (a, b) => a.name.localeCompare(b.name, 'vi'),
          render: (_, department) => (
            <TitleCell title={department.name} to={`/admin/targets?departmentId=${department.id}&year=${data.year}`} />
          ),
        },
        { title: 'Chỉ tiêu', dataIndex: 'total', responsive: ['md'], width: 90, align: 'center', sorter: (a, b) => a.total - b.total, render: value => <span className="num">{num(value)}</span> },
        { title: 'Nhiệm vụ', key: 'tasks', responsive: ['md'], width: 115, render: (_, department) => tasks(department) },
        { title: 'Tiến độ', dataIndex: 'progress', width: compact ? 100 : 145, render: value => compact ? pct(value) : <ProgressCell value={value} />, sorter: (a, b) => a.progress - b.progress },
        {
          title: 'Thiếu báo cáo',
          dataIndex: 'missingReports',
          responsive: ['md'],
          width: 136,
          align: 'center',
          sorter: (a, b) => a.missingReports - b.missingReports,
          render: value => <span className={`num${value ? ' tone-warn' : ' muted'}`}>{num(value)}</span>,
        },
        {
          title: 'Chưa giao',
          dataIndex: 'unassigned',
          responsive: ['md'],
          width: 112,
          align: 'center',
          sorter: (a, b) => a.unassigned - b.unassigned,
          render: (_, department) => unassigned(department),
        },
        {
          title: 'Chờ duyệt',
          dataIndex: 'pendingReports',
          responsive: ['md'],
          width: 112,
          align: 'center',
          sorter: (a, b) => a.pendingReports - b.pendingReports || a.oldestPendingDays - b.oldestPendingDays,
          render: (value, department) => (
            <Tooltip title={value ? `Lâu nhất ${department.oldestPendingDays} ngày` : undefined}>
              <span className={`num${department.oldestPendingDays >= 3 ? ' tone-bad' : value ? ' tone-warn' : ' muted'}`}>{num(value)}</span>
            </Tooltip>
          ),
        },
        ...(supervise && !compact
          ? [
              {
                title: 'Giải trình',
                dataIndex: 'openExplanations',
                width: 108,
                align: 'center' as const,
                sorter: (a: OverviewDepartment, b: OverviewDepartment) => a.openExplanations - b.openExplanations,
                render: (value: number) => <span className={`num${value ? ' tone-warn' : ' muted'}`}>{num(value)}</span>,
              },
            ]
          : []),
      ]}
    />
  );
}

function Alerts({ data }: { data: Overview }) {
  const [kind, setKind] = useState('ALL');
  const kinds = [...new Set(data.alerts.map(alert => alert.kind))];
  const active = kinds.includes(kind) ? kind : 'ALL';
  const list = active === 'ALL' ? data.alerts : data.alerts.filter(alert => alert.kind === active);
  return (
    <>
      {kinds.length > 1 && (
        <div className="card-filter">
          <Select
            aria-label="Loại cảnh báo"
            value={active}
            onChange={setKind}
            style={{ width: 235, maxWidth: '100%' }}
            options={['ALL', ...kinds].map(item => ({
              value: item,
              label: item === 'ALL' ? 'Tất cả cảnh báo' : `${ALERT_KINDS[item] ?? item} (${data.alerts.filter(alert => alert.kind === item).length})`,
            }))}
          />
        </div>
      )}
      {list.length ? (
        <ScrollBox key={active} maxHeight={500} bodyClassName="feed">
          {list.map((alert, index) => {
            const to = alertLink(alert, data.departments);
            return (
              <div className="feed-item" key={`${alert.kind}-${alert.targetId ?? alert.candidateId}-${index}`}>
                <i className={`sev ${alert.severity}`} />
                <div className="feed-body">
                  {to ? <Link to={to}>{alert.title}</Link> : <span>{alert.title}</span>}
                  <span className="feed-meta">
                    {[
                      alert.targetKind && (alert.targetKind === 'TASK' ? 'Nhiệm vụ' : 'Chỉ tiêu'),
                      data.scope !== 'department' && alert.departmentName,
                      alertWhen(alert),
                    ].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </div>
            );
          })}
        </ScrollBox>
      ) : (
        <NoData text="Không có cảnh báo" />
      )}
    </>
  );
}

function Stalled({ data }: { data: Overview }) {
  if (!data.stalled.length) return <NoData text="Không có việc bị treo" />;
  return (
    <ScrollBox maxHeight={500} bodyClassName="feed">
      {data.stalled.map(item => (
        <div className="feed-item" key={item.id}>
          <i className="sev critical" />
          <div className="feed-body">
            <Link to={`/admin/targets/${item.id}`}>{item.title}</Link>
            <span className="feed-meta">
              {[item.reason, data.scope !== 'department' && item.departmentName].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>
      ))}
    </ScrollBox>
  );
}

function Recent({ data }: { data: Overview }) {
  const [all, setAll] = useState(false);
  const [action, setAction] = useState<string>();
  if (!data.recent.length) return <NoData text="Chưa có hoạt động" />;
  const active = data.recent.some(item => item.action === action) ? action : undefined;
  const filtered = data.recent.filter(item => !active || item.action === active).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const list = all ? filtered : filtered.slice(0, 8);
  return (
    <>
      <Select allowClear aria-label="Loại hoạt động" placeholder="Loại hoạt động" value={active} onChange={setAction} options={[...new Map(data.recent.map(item => [item.action, { value: item.action, label: item.label }])).values()]} style={{ margin: 16, width: 250, maxWidth: 'calc(100% - 32px)' }} />
      <div className="feed free">
        {list.map(event => {
          const to = event.target ? `/admin/targets/${event.target.id}` : event.candidate ? `/admin/proposals?id=${event.candidate.id}` : undefined;
          const subject = event.target ? event.target.title : event.candidate?.name;
          return (
            <div className="feed-item" key={event.id}>
              <div className="feed-body">
                <span>
                  <Tag color={activityColor(event.action)}>{event.label}</Tag><b>{event.actorName}</b>
                </span>
                {subject &&
                  (to ? (
                    <Link to={to} className="clamp-2" title={subject}>
                      {subject}
                    </Link>
                  ) : (
                    <span className="clamp-2" title={subject}>
                      {subject}
                    </span>
                  ))}
                <Tooltip title={dateTime(event.createdAt)}>
                  <span className="feed-meta">
                    {fromNow(event.createdAt)}
                    {event.note ? ` · ${event.note}` : ''}
                  </span>
                </Tooltip>
              </div>
            </div>
          );
        })}
      </div>
      {filtered.length > 8 && (
        <div className="card-more">
          <Button type="link" size="small" onClick={() => setAll(value => !value)}>
            {all ? 'Thu gọn' : `Xem thêm ${filtered.length - 8}`}
          </Button>
        </div>
      )}
    </>
  );
}

function Workload({ data, onDetails }: { data: Overview; onDetails: (tab: string) => void }) {
  const user = useMe();
  const t = data.totals;
  const canSupervise = can(user, SUPERVISORS);
  const links: { label: string; value: ReactNode; icon: ReactNode; to?: string; tab?: string; urgent?: boolean; title?: string }[] = [
    { label: 'Việc bị treo', value: num(t.stalled), icon: <PauseCircleOutlined />, urgent: t.stalled > 0, tab: 'stalled' },
    { label: 'Thiếu báo cáo', value: num(t.missingReports), icon: <FileTextOutlined />, tab: data.scope === 'department' ? 'frameworks' : user.departmentId ? undefined : 'departments' },
    { label: 'Phản ánh trễ xử lý', value: num(t.feedbackOverdue), icon: <MessageOutlined />, urgent: t.feedbackOverdue > 0, title: `${num(t.feedbackOpen)} phản ánh đang mở · Chỉ tính quá hạn xử lý`, to: '/admin/feedback' },
    { label: 'Chưa phân công', value: num(t.unassigned), icon: <UserAddOutlined />, to: canSupervise && data.year === currentYear() ? '/admin/viec-cua-toi?tab=chua-giao' : undefined },
    { label: 'Báo cáo chờ duyệt', value: num(t.pendingReports), icon: <FileDoneOutlined />, to: can(user, APPROVERS) ? '/admin/approvals' : undefined },
    { label: 'Đề xuất chờ duyệt', value: num(t.pendingProposals), icon: <AuditOutlined />, to: '/admin/proposals?status=SUBMITTED' },
    { label: 'Đang giải trình', value: num(t.openExplanations), icon: <SolutionOutlined />, to: canSupervise ? '/admin/trach-nhiem' : undefined },
    { label: 'Thống kê có số liệu', value: <>{num(t.statReported)}<small> / {num(t.statTotal)}</small></>, icon: <BarChartOutlined />, to: `/admin/targets?kind=STAT&year=${data.year}` },
  ];
  return (
    <section className="ops-panel">
      <header>
        <h2>Việc cần xử lý</h2>
        <Link to="/admin/viec-cua-toi">Việc của tôi <ArrowRightOutlined /></Link>
      </header>
      <div className="ops-queue">
        {links.map(item => {
          const content = <>{item.icon}<span>{item.label}</span><b>{item.value}</b></>;
          return (
            <Tooltip key={item.label} title={item.title}>
              {item.tab ? <button type="button" className={item.urgent ? 'urgent' : undefined} onClick={() => onDetails(item.tab!)}>{content}</button>
                : item.to ? <Link to={item.to} className={item.urgent ? 'urgent' : undefined}>{content}</Link>
                : <div className={item.urgent ? 'urgent' : undefined}>{content}</div>}
            </Tooltip>
          );
        })}
      </div>
    </section>
  );
}

export default function OpsCenter() {
  const user = useMe();
  const locality = useLocality();
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get('year'));
  const year = Number.isInteger(requested) && requested >= 2000 && requested <= 2100 ? requested : currentYear();
  const readScope = useReadScope();
  const overview = useApi<Overview>(`/ioc/overview?year=${year}&scope=${readScope.scope}`, { refetchInterval: 120_000, keepPrevious: true });
  const data = overview.data;
  const details = useRef<HTMLDivElement>(null);
  const requestedTab = params.get('tab');
  const [tab, setTab] = useState('alerts');
  const openDetails = (key: string) => {
    setTab(key);
    details.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  const ready = Boolean(data);
  useEffect(() => {
    if (ready && (requestedTab === 'stalled' || requestedTab === 'departments' || requestedTab === 'frameworks')) {
      openDetails(requestedTab);
    }
  }, [requestedTab, ready]);
  const departmentScope = data?.scope === 'department';
  const title = departmentScope && data?.departments[0] ? data.departments[0].name : 'Trung tâm điều hành';

  return (
    <Page
      title={title}
      meta={data && <span className="ops-updated"><ClockCircleOutlined /> Số liệu lúc {dateTime(data.dataAsOf ?? data.generatedAt)}</span>}
      extra={
        <>
          <ReadScopeSwitch value={readScope} />
          <YearSelect value={year} onChange={value => setParams({ year: String(value) }, { replace: true })} />
          <Button type="primary" icon={<FundProjectionScreenOutlined />} href={`/trinh-chieu?year=${year}`} target="_blank" rel="noopener">
            Trình chiếu
          </Button>
          <Tooltip title="Tải lại">
            <Button icon={<ReloadOutlined spin={overview.isFetching} />} onClick={() => void overview.refetch()} aria-label="Tải lại" />
          </Tooltip>
        </>
      }
    >
      {!locality.configured && user.role === 'ADMIN' && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Chưa thiết lập thông tin địa phương" action={<Link to="/admin/thiet-lap">Thiết lập</Link>} />
      )}
      <Query query={overview} skeleton={<PageSkeleton />}>
        {data => (
          <div className="ops-board">
            <div className="ops-grid">
              <StatusDonut data={data} onDetails={() => openDetails('frameworks')} />
              <ProgressRanking data={data} onDetails={() => openDetails(departmentScope ? 'frameworks' : 'departments')} />
              <Workload data={data} onDetails={openDetails} />
              <DirectiveOpsCard year={year} />
            </div>
            <div className="ops-details" ref={details}>
              <Card className="card-flush card-tabs">
                <Tabs
                  activeKey={departmentScope && tab === 'departments' ? 'frameworks' : tab}
                  onChange={setTab}
                  items={[
                    { key: 'alerts', label: `Cảnh báo (${data.alerts.length})`, children: <Alerts data={data} /> },
                    { key: 'forecast', label: 'Dự báo cuối kỳ', children: <ForecastTop year={year} scope={readScope.scope} /> },
                    { key: 'stalled', label: `Việc bị treo (${data.stalled.length})`, children: <Stalled data={data} /> },
                    { key: 'frameworks', label: 'Bộ chỉ tiêu', children: <Frameworks data={data} /> },
                    ...(!departmentScope ? [{ key: 'departments', label: 'Phòng ban', children: <Departments data={data} /> }] : []),
                    { key: 'recent', label: 'Hoạt động gần đây', children: <Recent data={data} /> },
                  ]}
                />
              </Card>
            </div>
          </div>
        )}
      </Query>
    </Page>
  );
}
