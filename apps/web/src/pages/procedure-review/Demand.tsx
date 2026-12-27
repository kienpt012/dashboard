import { Grid, Segmented, Table, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useThemeMode } from '@/app/theme';
import { Chart, chartColors, type ChartOption } from '@/components/Chart';
import { Metric, TitleCell } from '@/components/Data';
import { LoadError, Loading, NoData } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { num } from '@/lib/format';
import { ADMIN, day, type DemandDays, type DemandReport, publicLink } from './model';

const PERIODS: { value: DemandDays; label: string }[] = [{ value: 7, label: '7 ngày' }, { value: 30, label: '30 ngày' }, { value: 90, label: '90 ngày' }];

export function Demand() {
  const mobile = !Grid.useBreakpoint().md;
  const { dark } = useThemeMode();
  const [days, setDays] = useState<DemandDays>(30);
  const report = useApi<DemandReport>(ADMIN + '/demand?days=' + days, { keepPrevious: true });
  const data = report.data;
  const count = (value: number | null) => value === null ? 'Dưới ' + data!.floor : num(value);
  const option = useMemo<ChartOption | undefined>(() => {
    if (!data?.byDay.some(row => row.search || row.view)) return undefined;
    const colors = chartColors(dark);
    const line = (name: string, key: 'search' | 'view', color: string) => ({ name, type: 'line', symbolSize: 5, showSymbol: data.days < 90, lineStyle: { width: 2 },
      itemStyle: { color }, data: data.byDay.map(row => row[key]) });
    return {
      grid: { left: 4, right: 12, top: 36, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, textStyle: { color: colors.text } },
      tooltip: { trigger: 'axis', valueFormatter: (value: unknown) => typeof value === 'number' ? num(value) : 'Dưới ' + data.floor },
      xAxis: { type: 'category', data: data.byDay.map(row => day(row.day).slice(0, 5)), axisLabel: { color: colors.sub, hideOverlap: true },
        axisLine: { lineStyle: { color: colors.line } }, axisTick: { show: false } },
      yAxis: { type: 'value', minInterval: 1, splitNumber: 4, axisLabel: { color: colors.sub }, splitLine: { lineStyle: { color: colors.line } } },
      series: [line('Lượt tra cứu', 'search', dark ? '#8fa3bf' : '#7a8aa3'), line('Lượt mở thủ tục', 'view', '#1677ff')],
    };
  }, [data, dark]);
  if (report.error && !data) return <LoadError error={report.error} retry={() => void report.refetch()}/>;
  if (!data) return <Loading/>;
  const { search, near, none, view, form } = data.totals;
  return <>
    <div className="rv-filter rv-period">
      <Typography.Title level={5}>Từ {day(data.from)} đến {day(data.to)}</Typography.Title>
      <Segmented aria-label="Khoảng thời gian" value={days} onChange={setDays} options={PERIODS}/>
    </div>
    <div className="metric-grid">
      <Metric label="Lượt tra cứu" value={count(search)} foot={near === 0 ? undefined : count(near) + ' lượt chỉ ra thủ tục gần đúng'}/>
      <Metric label="Không tìm thấy" value={count(none)} tone={none === 0 ? undefined : 'warn'}
        foot={search && none ? num(Math.round(none / search * 100)) + '% số lượt tra cứu' : undefined}/>
      <Metric label="Lượt mở thủ tục" value={count(view)}/>
      <Metric label="Lượt tạo tờ khai" value={count(form)}/>
    </div>
    {option && <div className="rv-chart"><Chart option={option} height={mobile ? 220 : 260}/></div>}
    <div className="rv-filter"><Typography.Title level={5}>Thủ tục được mở nhiều</Typography.Title></div>
    <Table rowKey="code" size="middle" loading={report.isPlaceholderData} dataSource={data.procedures} pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
      locale={{ emptyText: <NoData text="Chưa có lượt mở thủ tục nào trong khoảng này"/> }}
      columns={[
        { title: 'Thủ tục', key: 'name', render: (_, row) => <><TitleCell title={<a href={publicLink(row.code)} target="_blank" rel="noreferrer">{row.short ?? row.name}</a>}
          sub={row.short ? row.code + ' · ' + row.name : row.code}/>
          {mobile && <div className="rv-mobile">{count(row.views)} lượt mở {!row.fillable && <Tag color="orange">Chưa có mẫu điền</Tag>}</div>}</> },
        { title: 'Lượt mở', key: 'views', width: 110, align: 'right', hidden: mobile, render: (_, row) => count(row.views) },
        { title: 'Lượt tạo tờ khai', key: 'forms', width: 150, align: 'right', hidden: mobile, render: (_, row) => row.fillable ? count(row.forms) : <Tag color="orange">Chưa có mẫu điền</Tag> },
      ]}
    />
    <p className="rv-foot secondary">Chỉ đếm số lượt theo ngày, không lưu câu hỏi và thông tin của người tra cứu.</p>
  </>;
}
