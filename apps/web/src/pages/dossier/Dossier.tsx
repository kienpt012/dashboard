import { BellOutlined, DownOutlined, FileSearchOutlined, ReloadOutlined, SendOutlined, SolutionOutlined, SwapOutlined, UndoOutlined, UserAddOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Dropdown, Grid, Progress, Result, Select, Tabs, Tag, Tooltip, type MenuProps } from 'antd';
import { Building2, CalendarDays, Ellipsis } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMe } from '@/app/session';
import { Page } from '@/components/Page';
import { TargetSource } from '@/components/TargetSource';
import { LoadError, PageSkeleton } from '@/components/States';
import { StatusTag, STATUS } from '@/components/Tags';
import { useApi } from '@/hooks/useApi';
import { ApiError, http } from '@/lib/api';
import { can, LEADERSHIP, REPORTERS } from '@/lib/roles';
import { date, dateTime, num, until, planWithUnit } from '@/lib/format';
import { frequencyLabel, periodLabel } from '@/lib/periods';
import type { TargetStatusKey } from '@/types/domain';
import { DossierContext, useDossier, useDossierRun, type DossierData } from './context';
import { DirectivesTab } from './Directives';
import { EvaluationModal, EvaluationsTab } from './Evaluations';
import { ExecutionTab, ReportModal, valueText } from './Execution';
import { RelatedTasks } from './RelatedTasks';
import { BasisCard, ExplanationRequestModal, ExplanationsCard, PeopleModal, ResponsibilityCard, SourceCard, TimelineTab, type PeopleAction } from './Side';
import { ForecastCard } from '../forecast/ForecastViews';
import { TargetLinksCard } from '../targets/TargetLinks';
import { ResponsiveDetails } from '@/components/ResponsiveDetails';
import './dossier.css';
import { PinToWorkspace } from '@/pages/workspace/PinToWorkspace';
import { useDeskNoteAction } from '@/pages/workspace/DeskNotes';

const TABS = ['thuc-hien', 'chi-dao', 'danh-gia', 'lich-su'] as const;
type TabKey = (typeof TABS)[number];

function Figures() {
  const { d } = useDossier();
  if (d.kind === 'TASK') return null;
  const stat = d.kind === 'STAT';
  const reported = Boolean(d.lastReportedAt);
  const manual = d.valueSource === 'MANUAL';
  const color = STATUS[d.status as TargetStatusKey]?.hex;
  return (
    <Card className="figures">
      <div className="figure-row">
        {!stat && <div className="figure">
          <span className="figure-label">{d.direction === 'LOWER_IS_BETTER' ? 'Mức tối đa' : 'Chỉ tiêu giao'}</span>
          <span className="figure-value">{d.targetText ? planWithUnit(d.targetText, d.unit) : valueText(d.targetValue, d.unit)}</span>
          {d.targetText && <span className="figure-foot">Quy đổi {valueText(d.targetValue, d.unit)}</span>}
        </div>}
        <div className="figure">
          <span className="figure-label">Thực hiện</span>
          <span className="figure-value">{!reported ? <span className="muted">Chưa có số liệu</span> : d.kind === 'SCORE' ? <>{num(d.currentValue)}<small> / {num(d.maxScore ?? d.targetValue)} điểm</small></> : valueText(d.currentValue, d.unit)}</span>
          <span className="figure-foot">{reported ? `${manual ? 'Cập nhật' : 'Tự tính'} ${dateTime(!manual && d.computedAt ? d.computedAt : d.lastReportedAt)}` : null}</span>
        </div>
        {!stat && reported && (
          <div className="figure">
            <span className="figure-label">Tiến độ</span>
            <span className="figure-value">{num(d.progress)}%</span>
            <Progress percent={Math.max(0, Math.min(100, d.progress))} showInfo={false} size="small" strokeColor={color} />
          </div>
        )}
        <div className="figure">
          <span className="figure-label">Hạn hoàn thành</span>
          <span className="figure-value">{date(d.dueDate)}</span>
          {d.status !== 'COMPLETED' && <span className="figure-foot">{until(d.dueDate)}</span>}
        </div>
        <div className="figure">
          <span className="figure-label">Kỳ báo cáo</span>
          <span className="figure-value">{frequencyLabel[d.frequency]}</span>
          <span className="figure-foot">{manual ? periodLabel(d.currentPeriodKey) : 'Hệ thống tự cập nhật'}</span>
        </div>
      </div>
    </Card>
  );
}

function DossierView({ d }: { d: DossierData }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const run = useDossierRun();
  const hash = location.hash.replace('#', '') as TabKey;
  const tab: TabKey = TABS.includes(hash) ? hash : 'thuc-hien';
  const [reporting, setReporting] = useState<{ period?: string } | null>(null);
  const [evaluating, setEvaluating] = useState<{ period?: string } | null>(null);
  const [people, setPeople] = useState<PeopleAction | null>(null);
  const [explaining, setExplaining] = useState(false);
  const p = d.permissions;
  const mobile = !Grid.useBreakpoint().md;
  const task = d.kind === 'TASK';
  const deskNote = useDeskNoteAction(d.id, d.title);
  const { me } = useDossier();
  const myPending = !can(me, LEADERSHIP) && d.reports.some(report => report.user.id === me.id && report.reviewStatus === 'PENDING');
  const canReport = d.valueSource === 'MANUAL' && p.canReport && can(me, REPORTERS) && !d.isArchived;
  const [params, setParams] = useSearchParams();

  // Mở sẵn biểu mẫu báo cáo khi đi từ "Việc của tôi" (?bao-cao=kỳ).
  useEffect(() => {
    const preset = params.get('bao-cao');
    if (!preset) return;
    if (canReport) setReporting({ period: preset === '1' ? undefined : preset });
    const next = new URLSearchParams(params);
    next.delete('bao-cao');
    setParams(next, { replace: true });
  }, [params, setParams, canReport]);

  async function remind() {
    const result = await run(() => http.post<{ sent: number; message: string }>(`/targets/${d.id}/remind`));
    if (result) {
      if (result.sent) message.success(d.assignee ? `Đã nhắc ${d.assignee.fullName}` : 'Đã nhắc thủ trưởng đơn vị chủ trì');
      else message.info(result.message);
    }
  }

  const more: MenuProps['items'] = [
    deskNote.item,
    ...(p.canAssign ? [{ key: 'assign', icon: <UserAddOutlined />, label: d.assignee ? 'Giao lại' : 'Giao chuyên viên', onClick: () => setPeople('assign') }] : []),
    ...(p.canTransfer ? [{ key: 'transfer', icon: <SwapOutlined />, label: 'Chuyển đồng nghiệp', onClick: () => setPeople('transfer') }] : []),
    ...(p.canReturn ? [{ key: 'return', icon: <UndoOutlined />, label: 'Trả về thủ trưởng', onClick: () => setPeople('return') }] : []),
    ...(p.canAssign ? [{ key: 'remind', icon: <BellOutlined />, label: 'Nhắc việc', onClick: () => void remind() }] : []),
    ...(p.canRequestExplanation && !d.explanationRequests.some(item => item.status === 'OPEN') ? [{ key: 'explain', icon: <FileSearchOutlined />, label: 'Yêu cầu giải trình', onClick: () => setExplaining(true) }] : []),
  ];

  const crumbs = [
    { label: d.kind === 'TASK' ? 'Văn bản chỉ đạo' : 'Danh mục chỉ tiêu', to: d.kind === 'TASK' ? '/admin/van-ban-chi-dao' : '/admin/targets' },
    ...(d.framework ? [{ label: d.framework.name, to: d.kind === 'TASK' ? `/admin/van-ban-chi-dao/${d.framework.id}` : `/admin/targets?frameworkId=${d.framework.id}&year=${d.year}` }] : []),
    ...(d.groupName ? [{ label: d.groupName }] : []),
    ...(d.parent ? [{ label: d.parent.title, to: `/admin/targets/${d.parent.id}` }] : []),
  ];

  const items = [
    { key: 'thuc-hien', label: 'Thực hiện', children: <ExecutionTab canReport={canReport && !myPending} onReport={period => setReporting({ period })} /> },
    { key: 'chi-dao', label: 'Chỉ đạo', children: <DirectivesTab /> },
    { key: 'danh-gia', label: 'Đánh giá', children: <EvaluationsTab onEvaluate={period => setEvaluating({ period })} /> },
    { key: 'lich-su', label: 'Lịch sử', children: <TimelineTab /> },
  ];
  const changeTab = (key: string) => navigate({ search: location.search, hash: key }, { replace: true });

  return (
    <div className="dossier-page">
    <Page
      breadcrumb={crumbs.map(item => ({ ...item, label: <span title={item.label}>{item.label}</span> }))}
      title={d.title}
      meta={
        <>
          <StatusTag status={d.status} />
          {task && d.lastReportedAt && (
            <Tooltip title={`Cập nhật ${dateTime(d.lastReportedAt)}`}>
              <span className="dossier-task-progress">
                <Progress size="small" percent={Math.max(0, Math.min(100, d.progress))} showInfo={false} strokeColor={STATUS[d.status]?.hex} />
                {num(d.progress)}%
              </span>
            </Tooltip>
          )}
          {task && <span className="dossier-deadline"><CalendarDays size={15} />Hạn {date(d.dueDate)}{d.status !== 'COMPLETED' && ` · ${until(d.dueDate)}`}</span>}
          <span className="dossier-department"><Building2 size={15} />{d.department.name}</span>
          <TargetSource variant="chip" targetId={d.id} targetTitle={d.title} canEdit={p.canEditSourceCard && !d.isArchived} />
          {p.readOnly && <Tag>Chỉ xem</Tag>}
          {d.valueSource === 'COMPUTED' && <Tag color="cyan">Tự tính</Tag>}
          {d.valueSource === 'CHILDREN' && <Tag color="blue">Tổng hợp từ chỉ tiêu con</Tag>}
        </>
      }
      extra={
        <>
          <PinToWorkspace targetId={d.id} title={d.title} />
          {deskNote.modal}
          {more.length > 0 && !d.isArchived && (
            <Dropdown menu={{ items: more }} trigger={['click']} placement="bottomRight">
              <Button aria-label="Thao tác">{mobile ? <Ellipsis size={18} /> : <>Thao tác <DownOutlined /></>}</Button>
            </Dropdown>
          )}
          {p.canEvaluate && !d.isArchived && (
            <Button icon={mobile ? undefined : <SolutionOutlined />} onClick={() => setEvaluating({})}>
              Đánh giá
            </Button>
          )}
          {canReport &&
            (myPending ? (
              <Tooltip title="Báo cáo trước của bạn đang chờ duyệt">
                <Button type="primary" icon={<SendOutlined />} disabled>
                  Đang chờ duyệt
                </Button>
              </Tooltip>
            ) : (
              <Button type="primary" icon={<SendOutlined />} onClick={() => setReporting({})}>
                {mobile ? 'Báo cáo' : task ? 'Báo cáo kết quả' : 'Báo cáo số liệu'}
              </Button>
            ))}
        </>
      }
    >
      {d.isArchived && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          title={`Đã lưu trữ${d.archivedAt ? ` ngày ${date(d.archivedAt)}` : ''}${d.archiveReason ? `: ${d.archiveReason}` : ''}`}
        />
      )}
      <div className="dossier-content">
        {!task && <>
          <Figures />
          <RelatedTasks />
          <ResponsiveDetails title="Mức giao theo văn bản"><TargetLinksCard targetId={d.id} /></ResponsiveDetails>
          {d.kind !== 'STAT' && <ResponsiveDetails title="Dự báo"><ForecastCard targetId={d.id} /></ResponsiveDetails>}
        </>}
        <div className="dossier-columns">
          <Card className="card-tabs dossier-tabs">
            {mobile ? <>
              <Select aria-label="Nội dung hồ sơ" className="dossier-tab-picker" options={items.map(({ key, label }) => ({ value: key, label }))} value={tab} onChange={changeTab} />
              {items.find(item => item.key === tab)?.children}
            </> : <Tabs activeKey={tab} onChange={changeTab} items={items} />}
          </Card>
          <aside className="dossier-aside" aria-label="Thông tin hồ sơ">
            <ResponsibilityCard onAction={setPeople} />
            <ExplanationsCard onRequest={() => setExplaining(true)} />
            <SourceCard />
            <BasisCard />
            {d.kind !== 'TASK' && <ResponsiveDetails title="Mức giao theo văn bản"><TargetLinksCard targetId={d.id} /></ResponsiveDetails>}
            {d.kind !== 'STAT' && d.kind !== 'TASK' && <ResponsiveDetails title="Dự báo"><ForecastCard targetId={d.id} /></ResponsiveDetails>}
          </aside>
        </div>
      </div>

      <ReportModal open={Boolean(reporting)} presetPeriod={reporting?.period} onClose={() => setReporting(null)} />
      <EvaluationModal open={Boolean(evaluating)} presetPeriod={evaluating?.period} onClose={() => setEvaluating(null)} />
      <PeopleModal action={people} onClose={() => setPeople(null)} />
      <ExplanationRequestModal open={explaining} onClose={() => setExplaining(false)} />
    </Page>
    </div>
  );
}

export default function Dossier() {
  const { id = '' } = useParams();
  const me = useMe();
  const query = useApi<DossierData>(`/targets/${id}/dossier`);

  if (query.data) {
    return (
      <DossierContext.Provider value={{ d: query.data, me, refresh: async () => void (await query.refetch()) }}>
        <DossierView d={query.data} />
        {query.isFetching && (
          <Tooltip title="Đang tải lại">
            <ReloadOutlined spin className="dossier-refreshing" />
          </Tooltip>
        )}
      </DossierContext.Provider>
    );
  }
  if (query.error) {
    const missing = query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 403);
    return missing ? (
      <Result
        status="404"
        title="Không tìm thấy chỉ tiêu"
        subTitle="Chỉ tiêu không tồn tại hoặc thuộc phòng ngoài phạm vi của bạn."
        extra={
          <Link to="/admin/targets">
            <Button>Về danh mục chỉ tiêu</Button>
          </Link>
        }
      />
    ) : (
      <LoadError error={query.error} retry={() => void query.refetch()} />
    );
  }
  return <PageSkeleton />;
}
