import { docRefText } from '@/components/DocRef';
import { ReloadOutlined } from '@ant-design/icons';
import { Badge, Button, Card, Flex, Grid, Result, Segmented, Space, Table, Tabs, Tag, Tooltip } from 'antd';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMe } from '@/app/session';
import { ProgressCell, serialColumn, TitleCell, useTablePagination } from '@/components/Data';
import { Page } from '@/components/Page';
import { PageSkeleton, Query } from '@/components/States';
import { DeptTag, ReviewTag, StatusTag } from '@/components/Tags';
import { useApi } from '@/hooks/useApi';
import { date, dateTime, fromNow, msUntil, num, until } from '@/lib/format';
import { periodLabel } from '@/lib/periods';
import { byDate, byDateNullsLast, byRank, TARGET_STATUS_RANK } from '@/lib/sort';
import { APPROVERS, can, FRAMEWORK_EDITORS, isGlobal, SUPERVISORS } from '@/lib/roles';
import type { MyWork as MyWorkData, TargetBrief } from '@/types/domain';
import { RevisionWork } from './RevisionWork';
import { PendingReviews, type PendingUpdate } from '../approvals/PendingReviews';

type Submission = {
  id: string;
  value: number;
  valueText?: string | null;
  periodKey?: string | null;
  reviewStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNote?: string | null;
  reviewedAt?: string | null;
  autoApproved?: boolean;
  createdAt: string;
  target: { id: string; code: string; title: string; unit: string };
  reviewer?: { fullName: string } | null;
};

const DAY = 86_400_000;
const PROPOSAL_RANK = ['SUBMITTED', 'PROPOSED', 'REJECTED', 'APPROVED'];

const PROPOSAL_STATUS: Record<string, { label: string; color: string }> = {
  PROPOSED: { label: 'Chưa trình', color: 'default' },
  SUBMITTED: { label: 'Chờ duyệt', color: 'gold' },
  APPROVED: { label: 'Đã duyệt', color: 'green' },
  REJECTED: { label: 'Bị từ chối', color: 'red' },
};

function plan(target: TargetBrief) {
  if (target.kind === 'STAT') return `${num(target.currentValue)} ${target.unit}`;
  return `${num(target.currentValue)} / ${target.targetText || `${num(target.targetValue)} ${target.unit}`}`;
}

function targetTitle(target: { id: string; code: string; title: string; kind?: string }, extra?: string) {
  return <TitleCell title={<>{target.kind && <Tag color={target.kind === 'TASK' ? 'purple' : 'blue'}>{target.kind === 'TASK' ? 'Nhiệm vụ' : 'Chỉ tiêu'}</Tag>}{target.title}</>} sub={[docRefText(target), extra].filter(Boolean).join(' · ')} to={`/admin/targets/${target.id}`} />;
}

function Countdown({ at, soon = 2 * DAY }: { at?: string | null; soon?: number }) {
  if (!at) return <span className="muted">—</span>;
  const left = msUntil(at);
  return (
    <Tooltip title={dateTime(at)}>
      <Tag color={left <= DAY ? 'red' : left <= soon ? 'orange' : 'default'}>{until(at)}</Tag>
    </Tooltip>
  );
}

function Content({ data }: { data: MyWorkData }) {
  const user = useMe();
  const screens = Grid.useBreakpoint();
  const [params, setParams] = useSearchParams();
  const role = user.role;
  const reporter = role === 'STAFF' || role === 'MANAGER';
  const reviewer = can(user, APPROVERS);
  const pending = useApi<PendingUpdate[]>(reviewer ? '/targets/pending-updates' : null);
  const submissions = useApi<Submission[]>(reporter ? `/targets/my-submissions?year=${data.year}` : null);
  const reportPg = useTablePagination(20);
  const unassignedPg = useTablePagination(20);
  const myTargetsPg = useTablePagination(20);
  const submissionsPg = useTablePagination(20);

  const known = useMemo(() => new Map([...data.myTargets, ...data.needReport].map(target => [target.id, target as TargetBrief & { pendingReport?: boolean }])), [data]);
  const openRejected = useMemo(
    () =>
      data.rejectedReports
        .filter(report => {
          const target = known.get(report.target.id);
          if (!target) return true;
          if (target.pendingReport) return false;
          return !(target.lastReportedAt && report.reviewedAt && new Date(target.lastReportedAt) > new Date(report.reviewedAt));
        })
        .sort((a, b) => byDate<typeof a>(item => item.reviewedAt)(b, a)),
    [data.rejectedReports, known],
  );
  const needReportRows = useMemo(
    () => [...data.needReport].sort((a, b) => b.missingPeriods.length - a.missingPeriods.length),
    [data.needReport],
  );
  const proposalRows = useMemo(
    () => [...data.proposals].sort(byDateNullsLast(item => item.autoApproveAt)),
    [data.proposals],
  );
  const explanationRows = useMemo(
    () => [...data.explanations].sort(byDate(item => item.request.dueAt)),
    [data.explanations],
  );
  const unassignedRows = useMemo(
    () => [...data.unassigned].sort(byDate(item => item.dueDate)),
    [data.unassigned],
  );
  const myTargetRows = useMemo(
    () => [...data.myTargets].sort(byRank(TARGET_STATUS_RANK, item => item.status)),
    [data.myTargets],
  );
  const submissionRows = useMemo(
    () => [...(submissions.data ?? [])].sort((a, b) => byDate<Submission>(item => item.createdAt)(b, a)),
    [submissions.data],
  );
  const myProposalRows = useMemo(
    () => [...data.myProposals].sort(byRank(PROPOSAL_RANK, item => item.status)),
    [data.myProposals],
  );

  const tabs = [
    { key: 'cap-nhat-lai', label: 'Cần cập nhật lại', count: data.revisionRequests?.length ?? 0, hot: Boolean(data.revisionRequests?.length), show: reporter || Boolean(data.revisionRequests?.length), work: true, children: <RevisionWork items={data.revisionRequests ?? []} /> },
    {
      key: 'bao-cao',
      label: 'Cần báo cáo',
      count: needReportRows.length,
      hot: needReportRows.some(target => target.missingPeriods.length > 0 && !target.pendingReport),
      show: reporter || needReportRows.length > 0,
      work: true,
      children: (
        <Table
          rowKey="id"
          dataSource={needReportRows}
          pagination={needReportRows.length > 20 ? { current: reportPg.page, pageSize: reportPg.pageSize, onChange: reportPg.onChange } : false}
          scroll={{ x: 900 }}
          locale={{ emptyText: 'Không có chỉ tiêu cần báo cáo' }}
          columns={[
            serialColumn<MyWorkData['needReport'][number]>(reportPg.page, reportPg.pageSize),
            { title: 'Chỉ tiêu', key: 'title', render: (_, target) => targetTitle(target) },
            {
              title: 'Kỳ cần báo cáo',
              key: 'periods',
              width: 280,
              render: (_, target) => (
                <Space size={4} wrap>
                  {target.pendingReport && <Tag color="gold">Có báo cáo chờ duyệt</Tag>}
                  {target.missingPeriods.map(label => (
                    <Tag key={label} color="red">
                      {label}
                    </Tag>
                  ))}
                  {!target.missingPeriods.length && !target.pendingReport && <Tag>{target.currentPeriod}</Tag>}
                </Space>
              ),
            },
            { title: 'Hiện tại', key: 'value', width: 170, align: 'right', render: (_, target) => <span className="num">{plan(target)}</span> },
            { title: 'Tình trạng', key: 'status', width: 130, render: (_, target) => <StatusTag status={target.status} /> },
            {
              key: 'action',
              width: 110,
              fixed: 'right',
              render: (_, target) =>
                target.pendingReport ? (
                  <Link to={`/admin/targets/${target.id}`}>
                    <Button size="small">Xem hồ sơ</Button>
                  </Link>
                ) : (
                  <Link to={`/admin/targets/${target.id}?bao-cao=${target.missingPeriodKeys?.[0] ?? target.currentPeriodKey ?? 1}`}>
                    <Button size="small" type="primary">
                      Báo cáo
                    </Button>
                  </Link>
                ),
            },
          ]}
        />
      ),
    },
    {
      key: 'tra-lai',
      label: 'Bị trả lại',
      count: openRejected.length,
      hot: openRejected.length > 0,
      show: reporter || data.rejectedReports.length > 0,
      work: true,
      children: (
        <Table
          rowKey="id"
          dataSource={openRejected}
          pagination={false}
          scroll={{ x: 760 }}
          locale={{ emptyText: 'Không có báo cáo bị trả lại' }}
          columns={[
            serialColumn<MyWorkData['rejectedReports'][number]>(),
            { title: 'Chỉ tiêu', key: 'title', render: (_, report) => targetTitle(report.target) },
            { title: 'Giá trị đã gửi', dataIndex: 'value', width: 130, align: 'right', render: value => <span className="num">{num(value)}</span> },
            { title: 'Lý do trả lại', dataIndex: 'reviewNote', render: value => <span className="tone-bad">{value || '—'}</span> },
            { title: 'Lúc', dataIndex: 'reviewedAt', width: 130, render: value => <Tooltip title={dateTime(value)}>{fromNow(value)}</Tooltip> },
            {
              key: 'action',
              width: 120,
              fixed: 'right',
              render: (_, report) => (
                <Link to={`/admin/targets/${report.target.id}?bao-cao=1`}>
                  <Button size="small" type="primary">
                    Báo cáo lại
                  </Button>
                </Link>
              ),
            },
          ]}
        />
      ),
    },
    {
      key: 'cho-duyet',
      label: 'Chờ tôi duyệt',
      count: pending.data ? pending.data.filter(row => row.canReview).length : data.toReview.length,
      hot: (pending.data ?? []).some(row => row.canReview && row.autoApproveAt && msUntil(row.autoApproveAt) <= 2 * DAY),
      show: reviewer,
      work: true,
      children: <PendingReviews rows={(pending.data ?? []).filter(row => row.canReview)} loading={pending.isLoading} />,
    },
    {
      key: 'de-xuat',
      label: 'Đề xuất chờ xử lý',
      count: proposalRows.length,
      hot: proposalRows.some(item => item.autoApproveAt && msUntil(item.autoApproveAt) <= 2 * DAY),
      show: can(user, FRAMEWORK_EDITORS) || role === 'MANAGER',
      work: true,
      children: (
        <Table
          rowKey="id"
          dataSource={proposalRows}
          pagination={false}
          scroll={{ x: 820 }}
          locale={{ emptyText: 'Không có đề xuất chờ xử lý' }}
          columns={[
            serialColumn<MyWorkData['proposals'][number]>(),
            {
              title: 'Đề xuất',
              key: 'name',
              render: (_, item) => (
                <TitleCell
                  title={item.name}
                  sub={[item.origin === 'AI' ? 'AI trích xuất' : 'Cán bộ đề xuất', item.document?.docNumber, item.responsibleDepartment?.name].filter(Boolean).join(' · ')}
                  to={`/admin/proposals?id=${item.id}`}
                />
              ),
            },
            { title: 'Trạng thái', dataIndex: 'status', width: 130, render: value => <Tag color={PROPOSAL_STATUS[value]?.color}>{PROPOSAL_STATUS[value]?.label ?? value}</Tag> },
            { title: 'Duyệt chỉ tiêu', key: 'auto', width: 140, render: (_, item) => <Countdown at={item.autoApproveAt} /> },
            { title: 'Thời gian', dataIndex: 'createdAt', width: 140, render: value => <Tooltip title={dateTime(value)}>{fromNow(value)}</Tooltip> },
          ]}
        />
      ),
    },
    {
      key: 'giai-trinh',
      label: 'Giải trình',
      count: explanationRows.length,
      hot: explanationRows.length > 0,
      show: reporter || explanationRows.length > 0,
      work: true,
      children: (
        <Table
          rowKey={target => target.request.id}
          dataSource={explanationRows}
          pagination={false}
          scroll={{ x: 760 }}
          locale={{ emptyText: 'Không có yêu cầu giải trình' }}
          columns={[
            serialColumn<MyWorkData['explanations'][number]>(),
            { title: 'Chỉ tiêu', key: 'title', width: 320, render: (_, target) => targetTitle(target) },
            { title: 'Nội dung yêu cầu', key: 'message', render: (_, target) => target.request.message },
            { title: 'Hạn trả lời', key: 'due', width: 140, render: (_, target) => <Countdown at={target.request.dueAt} soon={DAY} /> },
            {
              key: 'action',
              width: 110,
              fixed: 'right',
              render: (_, target) => (
                <Link to={`/admin/targets/${target.id}`}>
                  <Button size="small" type="primary">
                    Trả lời
                  </Button>
                </Link>
              ),
            },
          ]}
        />
      ),
    },
    {
      key: 'chua-giao',
      label: 'Chưa giao người',
      count: unassignedRows.length,
      hot: false,
      show: can(user, SUPERVISORS),
      work: true,
      children: (
        <Table
          rowKey="id"
          dataSource={unassignedRows}
          pagination={unassignedRows.length > 20 ? { current: unassignedPg.page, pageSize: unassignedPg.pageSize, onChange: unassignedPg.onChange } : false}
          scroll={{ x: 760 }}
          locale={{ emptyText: 'Mọi chỉ tiêu đã có người phụ trách' }}
          columns={[
            serialColumn<TargetBrief>(unassignedPg.page, unassignedPg.pageSize),
            { title: 'Chỉ tiêu', key: 'title', render: (_, target) => targetTitle(target) },
            ...(isGlobal(user) ? [{ title: 'Phòng', key: 'dept', width: 220, render: (_: unknown, target: TargetBrief) => <DeptTag name={target.departmentName} color={target.departmentColor} /> }] : []),
            { title: 'Hạn', dataIndex: 'dueDate', width: 120, render: value => date(value) },
            {
              key: 'action',
              width: 100,
              fixed: 'right',
              render: (_, target) => (
                <Link to={`/admin/targets/${target.id}`}>
                  <Button size="small">Giao việc</Button>
                </Link>
              ),
            },
          ]}
        />
      ),
    },
    {
      key: 'chi-tieu',
      label: 'Chỉ tiêu của tôi',
      count: myTargetRows.length,
      hot: false,
      show: reporter,
      work: false,
      children: (
        <Table
          rowKey="id"
          dataSource={myTargetRows}
          pagination={myTargetRows.length > 20 ? { current: myTargetsPg.page, pageSize: myTargetsPg.pageSize, onChange: myTargetsPg.onChange } : false}
          scroll={{ x: 860 }}
          locale={{ emptyText: 'Chưa được giao chỉ tiêu nào' }}
          columns={[
            serialColumn<TargetBrief>(myTargetsPg.page, myTargetsPg.pageSize),
            { title: 'Chỉ tiêu', key: 'title', render: (_, target) => targetTitle(target) },
            { title: 'Hiện tại', key: 'value', width: 170, align: 'right', render: (_, target) => <span className="num">{plan(target)}</span> },
            { title: 'Tiến độ', key: 'progress', width: 150, render: (_, target) => (target.kind === 'STAT' ? <span className="muted">—</span> : <ProgressCell value={target.progress} status={target.status} />) },
            { title: 'Tình trạng', key: 'status', width: 130, render: (_, target) => <StatusTag status={target.status} /> },
            { title: 'Báo cáo gần nhất', dataIndex: 'lastReportedAt', width: 150, render: value => (value ? <Tooltip title={dateTime(value)}>{fromNow(value)}</Tooltip> : <span className="muted">Chưa có</span>) },
          ]}
        />
      ),
    },
    {
      key: 'da-gui',
      label: 'Báo cáo đã gửi',
      count: submissionRows.length,
      hot: false,
      show: reporter,
      work: false,
      children: (
        <Table
          rowKey="id"
          loading={submissions.isLoading}
          dataSource={submissionRows}
          pagination={submissionRows.length > 20 ? { current: submissionsPg.page, pageSize: submissionsPg.pageSize, onChange: submissionsPg.onChange } : false}
          scroll={{ x: 860 }}
          locale={{ emptyText: 'Chưa gửi báo cáo nào' }}
          columns={[
            serialColumn<Submission>(submissionsPg.page, submissionsPg.pageSize),
            { title: 'Chỉ tiêu', key: 'title', render: (_, row) => targetTitle(row.target, row.periodKey ? periodLabel(row.periodKey) : undefined) },
            { title: 'Giá trị', key: 'value', width: 140, align: 'right', render: (_, row) => <span className="num">{row.valueText || `${num(row.value)} ${row.target.unit}`}</span> },
            { title: 'Kết quả', key: 'status', width: 130, render: (_, row) => <ReviewTag status={row.reviewStatus} auto={row.autoApproved} /> },
            { title: 'Ghi chú duyệt', dataIndex: 'reviewNote', render: (value, row) => value || (row.reviewer ? row.reviewer.fullName : <span className="muted">—</span>) },
            { title: 'Gửi lúc', dataIndex: 'createdAt', width: 150, render: value => dateTime(value) },
          ]}
        />
      ),
    },
    {
      key: 'de-xuat-cua-toi',
      label: 'Đề xuất của tôi',
      count: myProposalRows.length,
      hot: false,
      show: reporter || role === 'CLERK' || myProposalRows.length > 0,
      work: false,
      children: (
        <Table
          rowKey="id"
          dataSource={myProposalRows}
          pagination={false}
          scroll={{ x: 760 }}
          locale={{ emptyText: 'Chưa có đề xuất' }}
          columns={[
            serialColumn<MyWorkData['myProposals'][number]>(),
            { title: 'Đề xuất', key: 'name', render: (_, item) => <TitleCell title={item.name} sub={fromNow(item.createdAt)} to={`/admin/proposals?id=${item.id}`} /> },
            { title: 'Trạng thái', dataIndex: 'status', width: 130, render: value => <Tag color={PROPOSAL_STATUS[value]?.color}>{PROPOSAL_STATUS[value]?.label ?? value}</Tag> },
            {
              title: 'Kết quả',
              key: 'result',
              render: (_, item) =>
                item.createdTarget ? (
                  <Link to={`/admin/targets/${item.createdTarget.id}`}>Đã tạo chỉ tiêu</Link>
                ) : item.reviewNote ? (
                  <span className="tone-bad">{item.reviewNote}</span>
                ) : item.autoApproveAt ? (
                  <Countdown at={item.autoApproveAt} />
                ) : (
                  <span className="muted">—</span>
                ),
            },
          ]}
        />
      ),
    },
  ].filter(tab => tab.show);

  const workTabs = tabs.filter(tab => tab.work);
  const trackTabs = tabs.filter(tab => !tab.work);
  const workTotal = workTabs.reduce((sum, tab) => sum + tab.count, 0);
  const requested = params.get('tab');
  const requestedInTrack = Boolean(requested && trackTabs.some(tab => tab.key === requested));
  const requestedInWork = Boolean(requested && workTabs.some(tab => tab.key === requested));
  const mode: 'work' | 'track' =
    requestedInTrack || (!requestedInWork && workTabs.length === 0) ? 'track' : 'work';
  const modeTabs =
    mode === 'work'
      ? workTabs.filter(tab => tab.count > 0 || tab.key === requested)
      : trackTabs;
  const active =
    modeTabs.find(tab => tab.key === requested) ??
    modeTabs.find(tab => tab.count > 0) ??
    modeTabs[0];

  if (!tabs.length) return <Result status="success" title="Không có việc cần xử lý" />;

  function switchMode(next: 'work' | 'track') {
    const list = next === 'work' ? workTabs : trackTabs;
    const target = list.find(tab => tab.count > 0) ?? list[0];
    if (target) setParams({ tab: target.key }, { replace: true });
  }

  return (
    <Flex vertical gap={16}>
      {workTabs.length > 0 && trackTabs.length > 0 && (
        <div>
          <Segmented
            value={mode}
            onChange={value => switchMode(value as 'work' | 'track')}
            options={[
              { value: 'work', label: `Cần xử lý (${workTotal})` },
              { value: 'track', label: 'Theo dõi & Đã gửi' },
            ]}
          />
        </div>
      )}
      {mode === 'work' && workTotal === 0 && !requestedInWork ? (
        <Card>
          <Result
            status="success"
            title="Đã xử lý hết việc cần làm"
            subTitle="Bạn không còn báo cáo, đề xuất hay giải trình nào đang tồn đọng."
            extra={
              trackTabs.length > 0 ? (
                <Button onClick={() => switchMode('track')}>Xem chỉ tiêu & báo cáo đã gửi</Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        active && (
          <Card className={`card-flush ${screens.lg ? 'work-tabs' : 'card-tabs'}`}>
            <Tabs
              activeKey={active.key}
              tabPlacement={screens.lg ? 'start' : 'top'}
              onChange={key => setParams({ tab: key }, { replace: true })}
              items={modeTabs.map(tab => ({
                key: tab.key,
                label: (
                  <span className="work-tab">
                    <span>{tab.label}</span>
                    {tab.count > 0 && (
                      <Badge count={tab.count} color={tab.hot ? undefined : '#8a93a2'} size="small" overflowCount={999} />
                    )}
                  </span>
                ),
                children: tab.children,
              }))}
            />
          </Card>
        )
      )}
    </Flex>
  );
}

export default function MyWork() {
  const work = useApi<MyWorkData>('/my-work', { refetchInterval: 120_000 });
  return (
    <Page
      title="Việc của tôi"
      meta={work.data && <span>Cập nhật {dateTime(work.data.generatedAt)}</span>}
      extra={
        <Tooltip title="Tải lại">
          <Button icon={<ReloadOutlined spin={work.isFetching} />} onClick={() => void work.refetch()} aria-label="Tải lại" />
        </Tooltip>
      }
    >
      <Query query={work} skeleton={<PageSkeleton />}>
        {data => <Content data={data} />}
      </Query>
    </Page>
  );
}
