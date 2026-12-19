import { docRefText } from '@/components/DocRef';
import { FundProjectionScreenOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, Descriptions, Flex, Row, Select, Table, Tabs, Tag, Tooltip } from 'antd';
import { activityColor } from '@/lib/activity';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useLocality } from '@/app/locality';
import { useMe } from '@/app/session';
import { Chart, type ChartOption } from '@/components/Chart';
import { DistBar, Metric, ProgressCell, serialColumn, TitleCell, YearSelect } from '@/components/Data';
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

function splitAlert(alert: AlertItem) {
  if (alert.subject) {
    const raw = alert.statusText ?? '';
    return {
      subject: alert.subject,
      status: raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : '',
    };
  }
  const sep = alert.title.indexOf(' — ');
  if (sep > 0) {
    const raw = alert.title.slice(sep + 3);
    return {
      subject: alert.title.slice(0, sep),
      status: raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : '',
    };
  }
  return { subject: alert.title, status: '' };
}

function StatusDonut({ data }: { data: Overview }) {
  const navigate = useNavigate();
  const t = data.totals;
  const counts: Record<TargetStatusKey, number> = { COMPLETED: t.completed, ON_TRACK: t.onTrack, AT_RISK: t.atRisk, OVERDUE: t.overdue, NOT_STARTED: t.notStarted };
  const option = useMemo<ChartOption>(
    () => ({
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      series: [
        {
          type: 'pie',
          radius: ['62%', '86%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: false,
          padAngle: 1,
          itemStyle: { borderRadius: 3 },
          label: { show: false },
          emphasis: { scale: true, scaleSize: 4 },
          data: STATUS_ORDER.map(key => ({ name: STATUS[key].label, value: counts[key], itemStyle: { color: STATUS[key].hex }, key })),
        },
      ],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t.completed, t.onTrack, t.atRisk, t.overdue, t.notStarted],
  );
  return (
    <Flex gap={20} align="center" wrap className="donut-wrap">
      <div className="donut">
        <Chart
          option={option}
          height={188}
          onClick={params => {
            const key = STATUS_ORDER.find(item => STATUS[item].label === params.name);
            if (key) navigate(`/admin/targets?status=${key}&year=${data.year}`);
          }}
        />
        <div className="donut-center">
          <strong>{pct(t.progress)}</strong>
          <span>tiến độ chung</span>
        </div>
      </div>
      <div className="donut-legend">
        {STATUS_ORDER.map(key => (
          <Link key={key} to={`/admin/targets?status=${key}&year=${data.year}`} className="donut-row">
            <span>
              <i style={{ background: STATUS[key].hex }} />
              {STATUS[key].label}
            </span>
            <b>{num(counts[key])}</b>
          </Link>
        ))}
        <div className="donut-row total">
          <span>Tổng số chỉ tiêu</span>
          <b>{num(t.targets)}</b>
        </div>
      </div>
    </Flex>
  );
}

function Frameworks({ data }: { data: Overview }) {
  const user = useMe();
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
      scroll={{ x: 1060 }}
      expandable={{
        expandedRowRender: framework => (
          <Descriptions
            size="small"
            column={{ xs: 1, md: 2, xl: 3 }}
            items={[
              { label: 'Căn cứ', children: framework.legalBasis ? <LegalBasis text={framework.legalBasis} /> : '—', span: { xs: 1, md: 2, xl: 3 } },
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
        serialColumn<Overview['frameworks'][number]>(),
        {
          title: 'Bộ chỉ tiêu',
          key: 'name',
          render: (_, framework) => <TitleCell title={framework.name} sub={framework.issuingLevelLabel} to={`/admin/targets?frameworkId=${framework.id}&year=${data.year}`} />,
        },
        { title: 'Loại', key: 'kind', width: 120, render: (_, framework) => <KindTag kind={framework.kind} /> },
        { title: 'Chỉ tiêu', key: 'total', width: 96, align: 'center', render: (_, framework) => <span className="num">{num(framework.summary.total)}</span> },
        {
          title: 'Kết quả',
          key: 'result',
          width: 200,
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
            if (framework.kind === 'STAT') return <ProgressCell value={(s.reported / Math.max(1, s.total)) * 100} />;
            return <ProgressCell value={s.progress ?? 0} />;
          },
        },
        { title: 'Tình trạng', key: 'dist', width: 180, render: (_, framework) => <DistBar counts={framework.summary.counts} total={framework.summary.total} /> },
        {
          title: 'Thiếu báo cáo',
          key: 'missing',
          width: 144,
          align: 'center',
          render: (_, framework) => <span className={`num${framework.missingReports ? ' tone-warn' : ' muted'}`}>{num(framework.missingReports)}</span>,
        },
      ]}
    />
  );
}

function Departments({ data }: { data: Overview }) {
  const user = useMe();
  const supervise = can(user, SUPERVISORS);
  return (
    <Table
      rowKey="id"
      size="middle"
      pagination={false}
      dataSource={data.departments}
      scroll={{ x: 1200 }}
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
              { label: 'Chờ duyệt lâu nhất', children: department.pendingReports ? `${num(department.oldestPendingDays)} ngày` : '—' },
              { label: 'Giải trình đang mở', children: num(department.openExplanations) },
              { label: 'Thống kê có số liệu', children: department.statTotal ? `${num(department.statReported)}/${num(department.statTotal)}` : '—' },
              { label: 'Có văn bản chỉ đạo', children: num(department.withDirective) },
              { label: 'Đã đánh giá', children: num(department.withEvaluation) },
              { label: 'Chưa bắt đầu', children: num(department.notStarted) },
            ]}
          />
        ),
      }}
      columns={[
        serialColumn<OverviewDepartment>(),
        {
          title: 'Phòng ban',
          key: 'name',
          render: (_, department) => {
            const manager = department.managers[0];
            return (
              <TitleCell
                title={
                  <span className="dept-tag">
                    <i style={{ background: department.color }} />
                    {department.name}
                  </span>
                }
                sub={manager ? manager.fullName : 'Chưa có thủ trưởng'}
                to={`/admin/targets?departmentId=${department.id}&year=${data.year}`}
              />
            );
          },
        },
        { title: 'Chỉ tiêu', dataIndex: 'total', width: 96, align: 'center', render: value => <span className="num">{num(value)}</span> },
        { title: 'Nhiệm vụ', key: 'tasks', width: 145, render: (_, department) => <Link to={`/admin/van-ban-chi-dao?departmentId=${department.id}&year=${data.year}`}><span>{num(department.tasks.completed)}/{num(department.tasks.total)} xong</span>{department.tasks.overdue > 0 && <div className="tone-bad">{num(department.tasks.overdue)} quá hạn</div>}</Link> },
        {
          title: 'Tình trạng',
          key: 'dist',
          width: 160,
          render: (_, department) => (
            <DistBar
              counts={{ COMPLETED: department.completed, ON_TRACK: department.onTrack, AT_RISK: department.atRisk, OVERDUE: department.overdue, NOT_STARTED: department.notStarted }}
              total={department.total}
            />
          ),
        },
        { title: 'Tiến độ', dataIndex: 'progress', width: 170, render: value => <ProgressCell value={value} /> },
        {
          title: 'Thiếu báo cáo',
          dataIndex: 'missingReports',
          width: 136,
          align: 'center',
          render: value => <span className={`num${value ? ' tone-warn' : ' muted'}`}>{num(value)}</span>,
        },
        {
          title: 'Chưa giao',
          dataIndex: 'unassigned',
          width: 116,
          align: 'center',
          render: (value, department) =>
            value ? (
              <Link to={`/admin/targets?assignee=none&departmentId=${department.id}&year=${data.year}`} className="num tone-warn">
                {num(value)}
              </Link>
            ) : (
              <span className="num muted">0</span>
            ),
        },
        {
          title: 'Chờ duyệt',
          dataIndex: 'pendingReports',
          width: 112,
          align: 'center',
          render: (value, department) => (
            <Tooltip title={value ? `Lâu nhất ${department.oldestPendingDays} ngày` : undefined}>
              <span className={`num${department.oldestPendingDays >= 3 ? ' tone-bad' : value ? ' tone-warn' : ' muted'}`}>{num(value)}</span>
            </Tooltip>
          ),
        },
        ...(supervise
          ? [
              {
                title: 'Giải trình',
                dataIndex: 'openExplanations',
                width: 108,
                align: 'center' as const,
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
  const list = kind === 'ALL' ? data.alerts : data.alerts.filter(alert => alert.kind === kind);
  return (
    <>
      {kinds.length > 1 && (
        <div className="card-filter">
          <Flex gap={6} wrap>
            {['ALL', ...kinds].map(item => {
              const count = item === 'ALL' ? data.alerts.length : data.alerts.filter(alert => alert.kind === item).length;
              return (
                <Tag.CheckableTag key={item} checked={kind === item} onChange={() => setKind(item)} className="filter-chip">
                  {item === 'ALL' ? 'Tất cả' : ALERT_KINDS[item] ?? item} <b>{count}</b>
                </Tag.CheckableTag>
              );
            })}
          </Flex>
        </div>
      )}
      {list.length ? (
        <ScrollBox className="fill" bodyClassName="feed">
          {list.map((alert, index) => {
            const to = alertLink(alert, data.departments);
            const { subject, status } = splitAlert(alert);
            const dueText =
              alert.kind === 'EXPLANATION_OVERDUE' && alert.at
                ? `Hạn giải trình ${date(alert.at)}${alert.dueDate ? ` · Hạn chỉ tiêu ${date(alert.dueDate)}` : ''}`
                : alert.dueDate
                  ? `Hạn ${date(alert.dueDate)}`
                  : alertWhen(alert);
            return (
              <div className="feed-item" key={`${alert.kind}-${alert.targetId ?? alert.candidateId ?? index}`}>
                <i className={`sev ${alert.severity}`} />
                <div className="feed-body">
                  {to ? <Link to={to} className="feed-title">{subject}</Link> : <strong className="feed-title">{subject}</strong>}
                  {status && <span className="feed-status">{status}</span>}
                  <span className="feed-meta">{[dueText, alert.departmentName].filter(Boolean).join(' · ')}</span>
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
    <ScrollBox className="fill" bodyClassName="feed">
      {data.stalled.map(item => (
        <div className="feed-item" key={item.id}>
          <i className="sev critical" />
          <div className="feed-body">
            <Link to={`/admin/targets/${item.id}`}>{item.title}</Link>
            <span className="feed-meta">
              {[docRefText(item), item.departmentName, item.reason].filter(Boolean).join(' · ')}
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
  const filtered = data.recent.filter(item => !action || item.action === action).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const list = all ? filtered : filtered.slice(0, 8);
  return (
    <>
      <Select allowClear aria-label="Loại hoạt động" placeholder="Loại hoạt động" value={action} onChange={setAction} options={[...new Map(data.recent.map(item => [item.action, { value: item.action, label: item.label }])).values()]} style={{ margin: 16, width: 250, maxWidth: 'calc(100% - 32px)' }} />
      <div className="feed free">
        {list.map(event => {
          const to = event.target ? `/admin/targets/${event.target.id}` : event.candidate ? `/admin/proposals?id=${event.candidate.id}` : undefined;
          const subject = event.target ? event.target.title : event.candidate?.name;
          const heading = subject || event.label;
          const extraInfo = event.target
            ? [
                event.target.lastReportedAt ? `Đã báo cáo vào lúc ${dateTime(event.target.lastReportedAt)}` : 'Chưa báo cáo',
                event.target.dueDate ? `Thời gian hết hạn: ${date(event.target.dueDate)}` : null,
              ].filter(Boolean).join(' · ')
            : event.candidate?.autoApproveAt
              ? `Thời gian hết hạn: ${dateTime(event.candidate.autoApproveAt)}`
              : null;
          return (
            <div className="feed-item" key={event.id}>
              <div className="feed-body">
                {to ? (
                  <Link to={to} className="feed-title clamp-2" title={heading}>
                    {heading}
                  </Link>
                ) : (
                  <strong className="feed-title clamp-2" title={heading}>
                    {heading}
                  </strong>
                )}
                {extraInfo && <span className="feed-status">{extraInfo}</span>}
                <Tooltip title={dateTime(event.createdAt)}>
                  <span className="feed-meta feed-tags">
                    <Tag color={activityColor(event.action)}>{event.label}</Tag>
                    <span>{[event.actorName, dateTime(event.createdAt), event.note].filter(Boolean).join(' · ')}</span>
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

function Workload({ data }: { data: Overview }) {
  const user = useMe();
  const t = data.totals;
  return (
    <div className="metric-grid">
      <Metric label="Việc bị treo" value={num(t.stalled)} tone={t.stalled ? 'bad' : undefined} to="/admin/trach-nhiem" />
      <Metric label="Phản ánh quá hạn" value={num(t.feedbackOverdue)} foot={`${num(t.feedbackOpen)} đang xử lý`} tone={t.feedbackOverdue ? 'bad' : undefined} to="/admin/feedback" />
      <Metric label={<Tag color="purple">Cần duyệt báo cáo</Tag>} value={num(t.pendingReports)} tone={t.pendingReports ? 'info' : undefined} to={can(user, APPROVERS) ? '/admin/approvals' : undefined} />
      <Metric label={<Tag color="purple">Cần duyệt đề xuất</Tag>} value={num(t.pendingProposals)} tone={t.pendingProposals ? 'info' : undefined} to="/admin/proposals?status=SUBMITTED" />
      <Metric label={<Tag color="orange">Cần gửi báo cáo</Tag>} value={num(t.missingReports)} tone={t.missingReports ? 'warn' : undefined} to="/admin/viec-cua-toi" />
      <Metric label="Giải trình đang mở" value={num(t.openExplanations)} tone={t.openExplanations ? 'warn' : undefined} to={can(user, SUPERVISORS) ? '/admin/trach-nhiem' : undefined} />
      <Metric label="Chưa giao người" value={num(t.unassigned)} tone={t.unassigned ? 'warn' : undefined} to={`/admin/viec-cua-toi?year=${data.year}`} />
      <Metric
        label="Thống kê có số liệu"
        value={
          <>
            {num(t.statReported)}
            <small> / {num(t.statTotal)}</small>
          </>
        }
        to={`/admin/targets?kind=STAT&year=${data.year}`}
      />
    </div>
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
  const departmentScope = data?.scope === 'department';
  const title = departmentScope && data?.departments[0] ? data.departments[0].name : 'Trung tâm điều hành';

  return (
    <Page
      title={title}
      meta={data && <span>Số liệu lúc {dateTime(data.dataAsOf ?? data.generatedAt)}</span>}
      extra={
        <>
          <ReadScopeSwitch value={readScope} />
          <YearSelect value={year} onChange={value => setParams({ year: String(value) }, { replace: true })} />
          <Button icon={<FundProjectionScreenOutlined />} href="/trinh-chieu" target="_blank">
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
          <Flex vertical gap={16}>
            <Row gutter={[16, 16]}>
              <Col xs={24} xl={10}>
                <Card title="Tình trạng chỉ tiêu" className="card-fill" style={{ height: '100%' }}>
                  <StatusDonut data={data} />
                </Card>
              </Col>
              <Col xs={24} xl={14}>
                <Card title="Việc cần xử lý" className="card-flush card-fill" style={{ height: '100%' }}>
                  <Workload data={data} />
                </Card>
              </Col>
            </Row>

            <Row gutter={[16, 16]}>
              <Col xs={24} xl={14} className="col-fill">
                <Card className="card-flush card-tabs card-stretch">
                  <Tabs
                    items={[
                      { key: 'alerts', label: `Cảnh báo (${data.alerts.length})`, children: <Alerts data={data} /> },
                      { key: 'stalled', label: `Việc bị treo (${data.stalled.length})`, children: <Stalled data={data} /> },
                    ]}
                  />
                </Card>
              </Col>
              <Col xs={24} xl={10}>
                <Card title="Hoạt động gần đây" className="card-flush" style={{ height: '100%' }}>
                  <Recent data={data} />
                </Card>
              </Col>
            </Row>

            <Card className="card-flush card-tabs">
              <Tabs
                items={[
                  ...(!departmentScope
                    ? [{ key: 'phong-ban', label: `Theo phòng ban (${data.departments.length})`, children: <Departments data={data} /> }]
                    : []),
                  { key: 'bo-chi-tieu', label: `Bộ chỉ tiêu (${data.frameworks.length})`, children: <Frameworks data={data} /> },
                  {
                    key: 'chi-dao-du-bao',
                    label: 'Văn bản chỉ đạo & Dự báo',
                    children: (
                      <div style={{ padding: 16 }}>
                        <Flex vertical gap={16}>
                          <DirectiveOpsCard year={year} />
                          <ForecastTop year={year} scope={readScope.scope} />
                        </Flex>
                      </div>
                    ),
                  },
                ]}
              />
            </Card>
          </Flex>
        )}
      </Query>
    </Page>
  );
}
