import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronRight, Columns3, Ellipsis, FileSpreadsheet } from 'lucide-react';
import {
  CloudUploadOutlined,
  EditOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  FolderOpenOutlined,
  InboxOutlined,
  PlusOutlined,
  SearchOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { App, Badge, Button, Card, Dropdown, Flex, Grid, Input, Select, Table, Tooltip, type MenuProps, type TableColumnsType } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMe } from '@/app/session';
import { TitleCell, YearSelect } from '@/components/Data';
import { FilterBar, Page } from '@/components/Page';
import { ReasonModal } from '@/components/ReasonModal';
import { LoadError } from '@/components/States';
import { DeptTag, StatusTag, STATUS, STATUS_ORDER } from '@/components/Tags';
import { ReadScopeSwitch, useReadScope } from '@/components/ReadScope';
import { byWarning, ForecastRiskTag, ForecastWarningTag, RISK, WARNING } from '../forecast/ForecastViews';
import type { ForecastList } from '../forecast/types';
import { LinkedIcon, TargetLinkSuggestions } from './TargetLinks';
import { useAction, useApi } from '@/hooks/useApi';
import { departmentOptions, frameworkOptions, useDepartments, useFrameworks } from '@/hooks/useRefs';
import { errorText, http, query, saveBlob } from '@/lib/api';
import { currentYear, date, dateTime, num, pct, planWithUnit } from '@/lib/format';
import { frequencyLabel, periodLabel } from '@/lib/periods';
import { can, IMPORTERS, LEADERSHIP, REPORTERS } from '@/lib/roles';
import type { Target } from '@/types/core';
import { docRefText } from '@/components/DocRef';
import type { TargetStatusKey } from '@/types/domain';
import { KIND_OPTIONS, TargetForm } from './TargetForm';
import './targets.css';

const ISSUING: Record<string, string> = { CENTRAL: 'Trung ương giao', PROVINCE: 'Tỉnh/Thành phố giao', LOCAL: 'Địa phương tự đặt' };
const STATUS_SORT: TargetStatusKey[] = ['OVERDUE', 'AT_RISK', 'NOT_STARTED', 'ON_TRACK', 'COMPLETED'];

function unitText(value: number, unit: string) {
  return num(value) + (unit === '%' ? '%' : unit ? ' ' + unit : '');
}

function ResultStatus({ target, mobile }: { target: Target; mobile?: boolean }) {
  const status = STATUS[target.status as TargetStatusKey] ?? STATUS.NOT_STARTED;
  const measured = target.kind !== 'STAT' && !!target.lastReportedAt && target.progress != null;
  return <span className="catalog-result">
    <span className="catalog-result-label">
      {target.kind === 'STAT'
        ? <span className="status-label"><i style={{ background: status.hex }} />{target.lastReportedAt ? 'Có số liệu' : 'Chưa có số liệu'}</span>
        : <StatusTag status={target.status} />}
      {Boolean(target.pendingUpdates) && <Tooltip title="Báo cáo chờ duyệt"><Badge count={target.pendingUpdates} size="small" color="gold" /></Tooltip>}
      {measured && !mobile && <strong className="num">{pct(target.progress)}</strong>}
    </span>
    {measured && !mobile && <span className="catalog-track" aria-hidden="true">
      <i style={{ width: `${Math.min(100, Math.max(0, target.progress!))}%`, background: status.hex }} />
    </span>}
  </span>;
}

function planText(target: Target) {
  return target.targetText ? planWithUnit(target.targetText, target.unit) : unitText(target.targetValue, target.unit);
}

function inSync(target: Target) {
  if (!target.isPublic || !target.publishedAt) return false;
  return (
    target.publishedValue === target.currentValue &&
    target.publishedTargetValue === target.targetValue &&
    target.publishedDirection === target.direction &&
    target.publishedStatus === target.status &&
    target.publishedCode === target.code &&
    target.publishedTitle === target.title &&
    (target.publishedDescription ?? '') === (target.description ?? '') &&
    target.publishedUnit === target.unit &&
    target.publishedWeight === target.weight &&
    target.publishedYear === target.year &&
    target.publishedFrequency === target.frequency &&
    Boolean(target.publishedDueDate) &&
    new Date(target.publishedDueDate!).getTime() === new Date(target.dueDate).getTime() &&
    target.publishedDepartmentName === target.department.name &&
    target.publishedDepartmentColor === target.department.color &&
    target.publishedHighlighted === target.isHighlighted &&
    (target.publishedOrder ?? null) === (target.publicOrder ?? null)
  );
}

export default function Targets() {
  const screens = Grid.useBreakpoint();
  const user = useMe();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const readScope = useReadScope();
  const global = readScope.scope === 'all';
  const leader = can(user, LEADERSHIP);

  const year = Number(params.get('year')) || currentYear();
  const search = params.get('q') ?? '';
  const frameworkId = params.get('frameworkId') ?? '';
  const departmentId = params.get('departmentId') ?? '';
  const kind = params.get('kind') ?? '';
  const performance = params.get('group') === 'performance';
  const documentRef = params.get('docRef') ?? '';
  const status = params.get('status') ?? '';
  const risk = params.get('risk') ?? '';
  const warning = params.get('warning') ?? '';
  const linked = params.get('linked') === '1';
  const forecasts = useApi<ForecastList>(`/forecast${query({ year, scope: readScope.scope })}`, { staleTime: 60_000 });
  const forecastMap = useMemo(() => new Map((forecasts.data?.items ?? []).map(item => [item.targetId, item])), [forecasts.data]);
  const assignee = params.get('assignee') ?? '';
  const archived = params.get('archived') === '1';
  const formDefaults = useMemo(() => ({
    year,
    departmentId: departmentId || undefined,
    frameworkId: frameworkId && frameworkId !== 'none' ? frameworkId : undefined,
  }), [year, departmentId, frameworkId]);

  const [text, setText] = useState(search);
  const [showDetails, setShowDetails] = useState(false);
  useEffect(() => setText(search), [search]);
  const [editing, setEditing] = useState<Target | null>(null);
  const [creating, setCreating] = useState(params.get('new') === '1');
  const [archiving, setArchiving] = useState<Target | null>(null);
  const [exporting, setExporting] = useState(false);

  const departments = useDepartments();
  const frameworks = useFrameworks();
  const list = useApi<Target[]>(
    `/targets${query({ year, archived, scope: readScope.scope, frameworkId: frameworkId || undefined, departmentId: global ? departmentId || undefined : undefined, kind: kind || undefined, mine: assignee === 'me' ? true : undefined })}`,
    { keepPrevious: true },
  );

  function update(next: Record<string, string | null>) {
    const copy = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value) copy.set(key, value);
      else copy.delete(key);
    }
    copy.delete('new');
    setParams(copy, { replace: true });
  }

  // Biểu đồ tiến độ chỉ tính các chỉ tiêu kế hoạch và chấm điểm không có cấp con.
  const source = useMemo(() => {
    const items = list.data ?? [];
    return performance ? items.filter(item => !item.childCount && (item.kind === 'PLAN' || item.kind === 'SCORE')) : items;
  }, [list.data, performance]);

  const rows = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('vi');
    return source.filter(target => {
      if (documentRef && target.docRef !== documentRef) return false;
      if (status && target.status !== status) return false;
      if (linked && !target.linkGroupId) return false;
      if (risk && forecastMap.get(target.id)?.risk !== risk) return false;
      if (warning && forecastMap.get(target.id)?.warning.level !== warning) return false;
      if (assignee === 'none' && (target.assigneeId || target.valueSource === 'COMPUTED' || target.valueSource === 'CHILDREN')) return false;
      if (!needle) return true;
      return `${target.code} ${docRefText(target)} ${target.title} ${target.groupName ?? ''} ${target.assignee?.fullName ?? ''}`.toLocaleLowerCase('vi').includes(needle);
    }).sort((a, b) => Number(a.kind === 'STAT') - Number(b.kind === 'STAT') || ({ CENTRAL: 0, PROVINCE: 1, LOCAL: 2 }[a.issuingLevel ?? 'LOCAL'] - { CENTRAL: 0, PROVINCE: 1, LOCAL: 2 }[b.issuingLevel ?? 'LOCAL']) || (a.docRef ?? '').localeCompare(b.docRef ?? '', 'vi') || (a.ordinal ?? '').localeCompare(b.ordinal ?? '', 'vi', { numeric: true }));
  }, [source, search, status, assignee, linked, risk, warning, forecastMap, documentRef]);

  const counts = useMemo(() => {
    const result: Partial<Record<TargetStatusKey, number>> = {};
    for (const target of source) result[target.status as TargetStatusKey] = (result[target.status as TargetStatusKey] ?? 0) + 1;
    return result;
  }, [source]);

  const visibility = useAction(
    ({ target, isPublic, publish }: { target: Target; isPublic: boolean; publish?: boolean }) =>
      publish
        ? http.post(`/targets/${target.id}/publish`, { expectedVersion: target.version, expectedPublicationVersion: target.publicationVersion })
        : http.patch(`/targets/${target.id}/visibility`, { isPublic, expectedVersion: target.version, expectedPublicationVersion: target.publicationVersion }),
    { success: 'Đã cập nhật trang công khai', refresh: ['/targets'] },
  );

  const archive = useAction(
    ({ target, reason }: { target: Target; reason: string }) =>
      http.post(`/targets/${target.id}/${target.isArchived ? 'unarchive' : 'archive'}`, { reason, expectedVersion: target.version, expectedPublicationVersion: target.publicationVersion }),
    {
      success: () => (archiving?.isArchived ? 'Đã khôi phục chỉ tiêu' : 'Đã lưu trữ chỉ tiêu'),
      refresh: ['/targets', '/ioc', '/frameworks'],
      onDone: () => setArchiving(null),
    },
  );

  async function exportExcel() {
    setExporting(true);
    try {
      const blob = await http.blob(`/exports/targets.xlsx${query({ year, scope: readScope.scope, departmentId: global ? departmentId || undefined : undefined })}`);
      saveBlob(blob, `chi-tieu-${year}.xlsx`);
    } catch (error) {
      message.error(errorText(error, 'Không xuất được tệp Excel'));
    } finally {
      setExporting(false);
    }
  }

  function rowMenu(target: Target): MenuProps['items'] {
    const items: MenuProps['items'] = [{ key: 'open', icon: <FolderOpenOutlined />, label: 'Mở hồ sơ', onClick: () => navigate(`/admin/targets/${target.id}`) }];
    if (can(user, REPORTERS) && user.departmentId === target.department.id && (user.role === 'MANAGER' || target.assigneeId === user.id) && target.valueSource === 'MANUAL' && !target.isArchived) {
      items.push({ key: 'report', icon: <EditOutlined />, label: 'Báo cáo số liệu', onClick: () => navigate(`/admin/targets/${target.id}?bao-cao=1`) });
    }
    if (!leader) return items;
    if (!target.isArchived) {
      items.push({ key: 'edit', icon: <EditOutlined />, label: 'Sửa', onClick: () => setEditing(target) });
      items.push({ type: 'divider' });
      items.push(
        target.isPublic
          ? { key: 'hide', icon: <EyeInvisibleOutlined />, label: 'Ẩn khỏi trang công khai', onClick: () => visibility.mutate({ target, isPublic: false }) }
          : { key: 'show', icon: <EyeOutlined />, label: target.lastReportedAt ? 'Hiển thị trên trang công khai' : 'Chưa có số liệu chính thức', disabled: !target.lastReportedAt, onClick: () => visibility.mutate({ target, isPublic: true }) },
      );
      if (target.isPublic && !inSync(target)) {
        items.push({ key: 'publish', icon: <CloudUploadOutlined />, label: 'Cập nhật bản công khai', onClick: () => visibility.mutate({ target, isPublic: true, publish: true }) });
      }
      items.push({ type: 'divider' });
    }
    items.push({
      key: 'archive',
      icon: target.isArchived ? <UndoOutlined /> : <InboxOutlined />,
      label: target.isArchived ? 'Khôi phục' : 'Lưu trữ',
      danger: !target.isArchived,
      onClick: () => setArchiving(target),
    });
    return items;
  }

  const statOnly = rows.length > 0 && rows.every(row => row.kind === 'STAT');
  const detailed = showDetails || Boolean(risk || warning);
  const mobile = !screens.md;
  const compact = !screens.xl && !mobile;
  const now = currentYear();
  const mobileYears = [...new Set([now + 1, now, now - 1, now - 2, year])].sort((a, b) => b - a);
  const count = list.data && <span className="page-count">{num(rows.length)}{rows.length !== source.length ? ' / ' + num(source.length) : ''}</span>;
  const yearPicker = mobile
    ? <Select aria-label="Năm" value={year} onChange={value => update({ year: String(value) })} options={mobileYears.map(value => ({ value, label: String(value) }))} />
    : <YearSelect value={year} onChange={value => update({ year: String(value) })} />;
  const columns: TableColumnsType<Target> = [
    {
      title: 'Chỉ tiêu',
      key: 'title',
      className: 'catalog-title',
      sorter: (a, b) => a.title.localeCompare(b.title, 'vi'),
      render: (_, target) => (
        <TitleCell
          title={<>{target.title}<LinkedIcon linked={target.linkGroupId} /></>}
          to={`/admin/targets/${target.id}`}
          sub={mobile && (
            <span className="target-mobile-summary">
              <ResultStatus target={target} mobile />
              {target.lastReportedAt && <span className="num">{unitText(target.currentValue, target.kind === 'SCORE' ? '' : target.unit)}</span>}
            </span>
          )}
        />
      ),
    },
    {
      title: 'Phụ trách',
      key: 'owner',
      hidden: mobile,
      width: compact ? 116 : 160,
      className: 'catalog-owner',
      sorter: (a, b) => (a.assignee?.fullName ?? a.department.name).localeCompare(b.assignee?.fullName ?? b.department.name, 'vi'),
      render: (_, target) => (
        <Tooltip title={target.department.name}>
          {target.assignee ? <span>{target.assignee.fullName}</span> :
            target.valueSource === 'COMPUTED' ? <span className="secondary">Tự tính</span> :
            target.valueSource === 'CHILDREN' ? <span className="secondary">Tổng hợp</span> :
            <DeptTag name={target.department.name} color={target.department.color} />}
        </Tooltip>
      ),
    },
    {
      title: 'Kế hoạch',
      key: 'plan',
      hidden: mobile || statOnly,
      width: compact ? 90 : 132,
      className: 'catalog-plan',
      align: 'right',
      sorter: (a, b) => a.targetValue - b.targetValue,
      sortDirections: ['descend', 'ascend'],
      render: (_, target) => target.kind === 'STAT' ? null : (
        <Tooltip title={target.targetText || undefined}><span className="num">{planText(target)}</span></Tooltip>
      ),
    },
    {
      title: 'Thực hiện',
      key: 'current',
      hidden: mobile,
      width: compact ? 94 : 124,
      className: 'catalog-current',
      align: 'right',
      sorter: (a, b) => (a.lastReportedAt ? a.currentValue : -Infinity) - (b.lastReportedAt ? b.currentValue : -Infinity),
      sortDirections: ['descend', 'ascend'],
      render: (_, target) =>
        target.lastReportedAt ? (
          <Tooltip title={`Cập nhật ${dateTime(target.lastReportedAt)}`}>
            <span className="num">{unitText(target.currentValue, target.kind === 'SCORE' ? '' : target.unit)}</span>
          </Tooltip>
        ) : (
          <span className="muted" aria-label="Chưa có số liệu">—</span>
        ),
    },
    // Hai tiêu đề vẫn sắp xếp độc lập, mỗi dòng ghép trạng thái và tiến độ thành một nhóm.
    {
      title: 'Tình trạng',
      key: 'status',
      hidden: mobile,
      width: statOnly ? 154 : compact ? 94 : 116,
      className: 'catalog-status',
      sorter: (a, b) => STATUS_SORT.indexOf(a.status as TargetStatusKey) - STATUS_SORT.indexOf(b.status as TargetStatusKey),
      onCell: () => ({ colSpan: statOnly ? 1 : 2 }),
      render: (_, target) => <ResultStatus target={target} />,
    },
    {
      title: 'Tiến độ',
      key: 'progress',
      className: 'catalog-progress',
      hidden: mobile || statOnly,
      width: compact ? 76 : 94,
      align: 'right',
      sorter: (a, b) => (a.progress ?? 0) - (b.progress ?? 0),
      sortDirections: ['descend', 'ascend'],
      onCell: () => ({ colSpan: 0 }),
    },
    {
      title: 'Dự báo', key: 'forecast', width: 180, hidden: !detailed,
      sorter: (a, b) => { const x = forecastMap.get(a.id), y = forecastMap.get(b.id); return x && y ? byWarning(y, x) : Number(Boolean(x)) - Number(Boolean(y)); },
      render: (_, target) => { const item = forecastMap.get(target.id); return item ? <Flex vertical gap={4} align="flex-start"><ForecastWarningTag item={item} /><ForecastRiskTag item={item} /></Flex> : <span className="muted">—</span>; },
    },
    {
      title: 'Hạn',
      dataIndex: 'dueDate',
      hidden: !showDetails,
      width: 120,
      sorter: (a, b) => a.dueDate.localeCompare(b.dueDate),
      render: value => date(value),
    },
    {
      key: 'actions',
      width: compact ? 42 : 50,
      className: 'catalog-actions',
      fixed: 'right',
      render: (_, target) => (
        <Dropdown menu={{ items: rowMenu(target) }} trigger={['click']} placement="bottomRight">
          <Button type="text" icon={<Ellipsis size={18} />} aria-label="Thao tác" onClick={event => event.stopPropagation()} />
        </Dropdown>
      ),
    },
  ];

  const scoped = !global;

  return (
    <Page
      title={kind === 'TASK' ? 'Danh mục nhiệm vụ' : scoped ? 'Chỉ tiêu của phòng' : 'Danh mục chỉ tiêu'}
      tags={!global && count}
      extra={
        <>
          <ReadScopeSwitch value={readScope} />
          {!mobile && <span className="catalog-suggestions"><TargetLinkSuggestions year={year} /></span>}
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'export', icon: <ArrowDownToLine size={16} />, label: 'Xuất Excel', onClick: () => void exportExcel() },
            ...(can(user, IMPORTERS) ? [{ key: 'import', icon: <ArrowUpFromLine size={16} />, label: 'Nhập Excel', onClick: () => navigate('/admin/imports') }] : []),
          ] }}>
            <Button loading={exporting} aria-label="Excel" icon={mobile && <FileSpreadsheet size={17} />}>{!mobile && <>Excel <ChevronDown size={14} /></>}</Button>
          </Dropdown>
          {leader && (
            <Button aria-label="Thêm chỉ tiêu" type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
              {mobile ? 'Thêm' : 'Thêm chỉ tiêu'}
            </Button>
          )}
        </>
      }
      wide
    >
      <Card className="card-flush targets-card">
        <div className="table-filters catalog-toolbar">
          <div className="catalog-nav">
            {global && <div role="group" aria-label="Trạng thái lưu trữ" className="catalog-tabs">
              <button type="button" aria-pressed={!archived} onClick={() => update({ archived: null })}>Đang theo dõi {!archived && count}</button>
              <button type="button" aria-pressed={archived} onClick={() => update({ archived: '1' })}>Lưu trữ {archived && count}</button>
            </div>}
            {!screens.lg && yearPicker}
          </div>
          <FilterBar
            compact
            quick={screens.lg ? yearPicker : undefined}
            active={[frameworkId, documentRef, departmentId, performance, kind, status, assignee, risk, warning, linked].filter(Boolean).length}
            onClear={() => update({ group: null, frameworkId: null, docRef: null, departmentId: null, kind: null, status: null, assignee: null, risk: null, warning: null, linked: null })}

            search={
              <Input
                allowClear
                prefix={<SearchOutlined />}
                aria-label="Tìm mã, tên chỉ tiêu hoặc người phụ trách"
                placeholder={screens.xl ? "Tìm chỉ tiêu, người phụ trách…" : "Tìm chỉ tiêu…"}
                value={text}
                onChange={event => {
                  setText(event.target.value);
                  if (!event.target.value) update({ q: null });
                }}
                onPressEnter={() => update({ q: text.trim() || null })}
                onBlur={() => update({ q: text.trim() || null })}
                style={{ width: '100%', maxWidth: 300 }}
              />
            }
            filters={
              <>
                <Select allowClear showSearch={{ optionFilterProp: 'label' }} aria-label="Văn bản giao" placeholder="Văn bản giao" value={documentRef || undefined} onChange={value => update({ docRef: value ?? null })} options={[...new Set((list.data ?? []).map(item => item.docRef).filter((item): item is string => Boolean(item)))].map(value => ({ value, label: value }))} style={{ width: 250 }} />
                <Select allowClear aria-label="Cảnh báo sớm" placeholder="Cảnh báo sớm" value={warning || undefined} onChange={value => update({ warning: value ?? null })} options={Object.entries(WARNING).map(([value, item]) => ({ value, label: item.label }))} style={{ width: 185 }} />
                <Select allowClear aria-label="Nguy cơ dự báo" placeholder="Nguy cơ (dự báo)" value={risk || undefined} onChange={value => update({ risk: value ?? null })} options={Object.entries(RISK).map(([value, item]) => ({ value, label: item.label }))} style={{ width: 185 }} />
                <Select allowClear aria-label="Liên kết văn bản" placeholder="Liên kết văn bản" value={linked ? '1' : undefined} onChange={value => update({ linked: value ?? null })} options={[{ value: '1', label: 'Có ở nhiều văn bản' }]} style={{ width: 190 }} />
                <Select
                  allowClear
                  placeholder="Bộ chỉ tiêu"
                  value={frameworkId || undefined}
                  onChange={value => update({ frameworkId: value ?? null })}
                  options={[...frameworkOptions(frameworks.data), { value: 'none', label: 'Không thuộc bộ nào' }]}
                  style={{ width: 240 }}
                  popupMatchSelectWidth={false}
                />
                {global && (
                  <Select
                    allowClear
                    placeholder="Phòng ban"
                    value={departmentId || undefined}
                    onChange={value => update({ departmentId: value ?? null })}
                    options={departmentOptions(departments.data, false)}
                    style={{ width: 200 }}
                    popupMatchSelectWidth={false}
                  />
                )}
                <Select allowClear placeholder="Loại" value={performance ? 'performance' : kind || undefined} onChange={value => update({ kind: value === 'performance' ? null : value ?? null, group: value === 'performance' ? value : null })} options={[{ value: 'performance', label: 'Tính tiến độ' }, ...KIND_OPTIONS]} style={{ width: 150 }} popupMatchSelectWidth={false} />
                <Select
                  allowClear
                  placeholder="Tình trạng"
                  value={status || undefined}
                  onChange={value => update({ status: value ?? null })}
                  options={STATUS_ORDER.map(key => ({ value: key, label: `${STATUS[key].label} (${counts[key] ?? 0})` }))}
                  style={{ width: 170 }}
                  popupMatchSelectWidth={false}
                />
                <Select
                  allowClear
                  placeholder="Người phụ trách"
                  value={assignee || undefined}
                  onChange={value => update({ assignee: value ?? null })}
                  options={[
                    { value: 'me', label: 'Tôi phụ trách' },
                    { value: 'none', label: 'Chưa giao người' },
                  ]}
                  style={{ width: 160 }}
                />
                {mobile && <TargetLinkSuggestions year={year} />}
              </>
            }
            extra={
              <>
                <Tooltip title={showDetails ? 'Thu gọn bảng' : 'Hiện cột dự báo và thời hạn'}>
                  <Button
                    icon={<Columns3 size={16} />}
                    aria-label="Cột dự báo và thời hạn"
                    aria-pressed={showDetails}
                    type={showDetails ? 'primary' : 'default'}
                    onClick={() => setShowDetails(value => !value)}
                  >{mobile ? 'Dự báo và thời hạn' : null}</Button>
                </Tooltip>
              </>
            }
          />
        </div>
        {list.error && !list.data ? (
          <LoadError error={list.error} retry={() => void list.refetch()} />
        ) : (
          <Table
            rowKey="id"
            columns={columns}
            dataSource={rows}
            loading={list.isLoading || (list.isFetching && !list.data)}
            scroll={mobile && !detailed ? undefined : { x: (mobile ? 340 : compact ? 690 : statOnly ? 760 : 880) + (detailed ? 180 : 0) + (showDetails ? 120 : 0) }}
            onRow={target => ({ onDoubleClick: () => navigate(`/admin/targets/${target.id}`) })}
            pagination={{ defaultPageSize: 20, showSizeChanger: true, pageSizeOptions: [20, 50, 100], showTotal: total => `${num(total)} chỉ tiêu`, hideOnSinglePage: false }}
            expandable={{
              columnWidth: compact ? 32 : 40,
              expandIcon: ({ expanded, onExpand, record }) => (
                <button type="button" className="catalog-expand" aria-expanded={expanded} aria-label={expanded ? 'Thu gọn' : 'Xem nhanh'}
                  onClick={event => { event.stopPropagation(); onExpand(record, event); }}>
                  <ChevronRight size={16} />
                </button>
              ),
              expandedRowRender: target => <TargetDetail target={target} />,
            }}
            locale={{ emptyText: archived ? 'Không có chỉ tiêu lưu trữ' : 'Không có chỉ tiêu phù hợp' }}
          />
        )}
      </Card>

      <TargetForm
        open={creating || Boolean(editing)}
        target={editing}
        defaults={formDefaults}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />

      <ReasonModal
        open={Boolean(archiving)}
        title={archiving?.isArchived ? `Khôi phục ${archiving.title}` : `Lưu trữ ${archiving?.title ?? ''}`}
        okText={archiving?.isArchived ? 'Khôi phục' : 'Lưu trữ'}
        danger={!archiving?.isArchived}
        initial={archiving?.isArchived ? 'Khôi phục để tiếp tục kỳ kế hoạch' : 'Kết thúc kỳ kế hoạch'}
        loading={archive.isPending}
        onCancel={() => setArchiving(null)}
        onSubmit={reason => archiving && archive.mutate({ target: archiving, reason })}
      />
    </Page>
  );
}

function TargetDetail({ target }: { target: Target }) {
  const mobile = !Grid.useBreakpoint().md;
  const details = [
    { label: 'Phòng phụ trách', value: target.department.name },
    { label: 'Người phụ trách', value: mobile ? target.assignee?.fullName || (target.valueSource === 'MANUAL' ? 'Chưa phân công' : 'Tự tính') : null },
    { label: 'Phối hợp', value: target.coordinators?.map(item => item.department.name).join(', ') },
    { label: 'Bộ chỉ tiêu', value: target.framework?.name },
    { label: 'Nhóm', value: target.groupName },
    { label: 'Văn bản giao', value: target.docRef },
    { label: 'Cấp giao', value: target.issuingLevel && ISSUING[target.issuingLevel] },
    { label: 'Loại', value: KIND_OPTIONS.find(option => option.value === target.kind)?.label },
    { label: 'Kế hoạch', value: target.kind !== 'STAT' && (mobile || target.targetText) ? planText(target) : null },
    { label: 'Tiến độ', value: target.kind !== 'STAT' && mobile && target.lastReportedAt ? pct(target.progress) : null },
    { label: 'Chiều đánh giá', value: target.kind === 'STAT' ? null : target.direction === 'LOWER_IS_BETTER' ? 'Càng thấp càng tốt' : 'Càng cao càng tốt' },
    { label: 'Kỳ báo cáo', value: frequencyLabel[target.frequency] },
    { label: 'Hạn hoàn thành', value: date(target.dueDate) },
    { label: 'Văn bản chỉ đạo', value: target.directiveCount },
    { label: 'Đánh giá', value: target.evaluationCount },
    { label: 'Chỉ tiêu con', value: target.childCount },
    { label: 'Trang công khai', value: target.isPublic ? (inSync(target) ? 'Đang hiển thị' : 'Có thay đổi chưa công bố') : 'Không hiển thị' },
    { label: 'Lý do lưu trữ', value: target.isArchived && target.archiveReason },
  ].filter(item => item.value);

  return (
    <div className="catalog-preview">
      <dl className="catalog-attributes">
        {details.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
      </dl>
      {Boolean(target.updates?.length) && <div className="catalog-reports">
        <h3>Số liệu gần nhất</h3>
        {target.updates?.map(update => (
          <div key={update.id}>
            <span>{update.periodKey ? periodLabel(update.periodKey) : date(update.createdAt)}</span>
            <strong className="num">{update.valueText || unitText(update.value, target.unit)}</strong>
            <span>{update.user?.fullName} · {dateTime(update.createdAt)}</span>
          </div>
        ))}
      </div>}
      <Link to={`/admin/targets/${target.id}`}><FolderOpenOutlined /> Mở hồ sơ</Link>
    </div>
  );
}
