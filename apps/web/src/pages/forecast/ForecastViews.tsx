import { Card, Flex, Skeleton, Tag, Tooltip, Typography, type TableColumnsType } from 'antd';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useThemeMode } from '@/app/theme';
import { Chart, chartColors, type ChartOption } from '@/components/Chart';
import { LoadError, NoData } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { query } from '@/lib/api';
import { date, num } from '@/lib/format';
import type { ReadScope } from '@/components/ReadScope';
import type { Forecast, ForecastList, WarningLevel } from './types';
import './forecast.css';

export const RISK = { LOW: { label: 'Thấp', color: 'green' }, MEDIUM: { label: 'Trung bình', color: 'gold' }, HIGH: { label: 'Cao', color: 'red' } };
export const WARNING: Record<WarningLevel, { label: string; color: string; order: number }> = {
  MISS: { label: 'Dự báo không đạt', color: 'red', order: 0 },
  WATCH: { label: 'Cần theo dõi', color: 'gold', order: 1 },
  ON_TRACK: { label: 'Dự báo đạt', color: 'green', order: 2 },
};
/** Xác suất hiện tròn số; hai đầu ghi "trên 95%", "dưới 5%" vì mô hình không đủ chắc để nói tới phần trăm lẻ. */
export function probabilityText(probability: number) {
  if (probability >= 0.95) return 'trên 95%';
  if (probability <= 0.05) return 'dưới 5%';
  return `${Math.round(probability * 100)}%`;
}
/** Cùng thứ tự với máy chủ: dự báo không đạt trước, rồi cần theo dõi; cùng mức thì thiếu nhiều hơn đứng trước. */
export function byWarning(a: Pick<Forecast, 'warning' | 'probability'>, b: Pick<Forecast, 'warning' | 'probability'>) {
  return WARNING[a.warning.level].order - WARNING[b.warning.level].order || b.warning.gap - a.warning.gap || b.probability - a.probability;
}
const flagged = (items: Forecast[]) => items.filter(item => item.warning.level !== 'ON_TRACK').sort(byWarning);

export function ForecastRiskTag({ item }: { item?: Pick<Forecast, 'risk' | 'probability'> }) {
  if (!item) return <span className="muted">—</span>;
  return <Tag color={RISK[item.risk].color}>{RISK[item.risk].label} · {probabilityText(item.probability)}</Tag>;
}
export function ForecastWarningTag({ item }: { item?: Pick<Forecast, 'warning'> }) {
  if (!item) return <span className="muted">—</span>;
  return <Tooltip title={item.warning.text}><Tag color={WARNING[item.warning.level].color}>{WARNING[item.warning.level].label}</Tag></Tooltip>;
}

function ForecastChart({ data }: { data: Forecast }) {
  const { dark } = useThemeMode();
  const option = useMemo<ChartOption>(() => {
    const colors = chartColors(dark);
    return {
      grid: { left: 12, right: 16, top: 56, bottom: 12, containLabel: true },
      legend: { data: ['Thực hiện', 'Dự báo', 'Khoảng dự báo', 'Mức giao'], textStyle: { color: colors.sub }, top: 0 },
      tooltip: { trigger: 'axis', valueFormatter: (value: number | null) => value == null ? '—' : num(value) },
      xAxis: { type: 'time', axisLabel: { color: colors.sub, hideOverlap: true, formatter: (value: number) => date(new Date(value).toISOString()) }, axisLine: { lineStyle: { color: colors.line } } },
      yAxis: { type: 'value', scale: true, axisLabel: { color: colors.sub }, splitLine: { lineStyle: { color: colors.line } } },
      series: [
        { name: 'Cận dưới', type: 'line', stack: 'confidence', symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { opacity: 0 }, tooltip: { show: false }, data: data.series.map(point => [point.date, point.lower]) },
        { name: 'Khoảng dự báo', type: 'line', stack: 'confidence', symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color: '#5b8ff9', opacity: 0.16 }, itemStyle: { color: '#5b8ff9', opacity: 0.4 }, tooltip: { show: false }, data: data.series.map(point => [point.date, point.lower == null || point.upper == null ? null : point.upper - point.lower]) },
        { name: 'Thực hiện', type: 'line', symbolSize: 5, lineStyle: { width: 3 }, itemStyle: { color: '#1677ff' }, data: data.series.map(point => [point.date, point.actual]) },
        { name: 'Dự báo', type: 'line', symbolSize: 5, lineStyle: { type: 'dashed', width: 2 }, itemStyle: { color: '#d89614' }, data: data.series.map(point => [point.date, point.predicted]) },
        // Vẽ thành một đường riêng để trục luôn chứa mức giao, kể cả khi số thực hiện còn cách xa.
        { name: 'Mức giao', type: 'line', symbol: 'none', lineStyle: { color: '#8c8c8c', type: 'dotted', width: 2 }, itemStyle: { color: '#8c8c8c' }, data: data.series.map(point => [point.date, data.targetValue]) },
      ],
    };
  }, [data, dark]);
  return <div role="img" aria-label={`Biểu đồ thực hiện và dự báo cuối kỳ ${num(data.projectedValue)} ${data.unit}`}><Chart option={option} height={280} /></div>;
}

export function ForecastCard({ targetId }: { targetId: string }) {
  const forecast = useApi<Forecast>(`/forecast/targets/${targetId}`);
  const data = forecast.data;
  return <Card title="Dự báo cuối kỳ" className="forecast-card" extra={data && data.applicable !== false && <ForecastWarningTag item={data} />}>
    {forecast.error ? <LoadError error={forecast.error} retry={() => void forecast.refetch()} /> : !data ? <Skeleton active paragraph={{ rows: 3 }} /> : data.applicable === false ? <NoData text={data.reason || 'Chỉ tiêu không thuộc kỳ dự báo'} /> : <>
      <div className="forecast-figures">
        <div><span className="muted">Giá trị dự báo</span><strong>{num(data.projectedValue)} <small>{data.unit}</small></strong></div>
        <div><span className="muted">Khoảng dự báo 95%</span><strong>{data.interval ? `${num(data.interval.lower)} – ${num(data.interval.upper)}` : 'Chưa đủ kỳ'}</strong></div>
        <div><span className="muted">Xác suất không đạt đúng hạn</span>
          <Flex align="center" gap={8} wrap><strong>{probabilityText(data.probability)}</strong><Tag color={RISK[data.risk].color}>{RISK[data.risk].label}</Tag></Flex>
        </div>
      </div>
      <ForecastChart data={data} />
      <details className="forecast-method">
        <summary>Cơ sở dự báo</summary>
        <p>{data.warning.text}</p>
        {data.factors.length > 0 && <ul className="forecast-factors">{data.factors.map(factor => <li key={factor}>{factor}</li>)}</ul>}
        <Typography.Paragraph type="secondary" className="forecast-source">{data.method}. {data.intervalLabel}. {data.sourceLabel}.</Typography.Paragraph>
      </details>
      <Typography.Paragraph type="secondary" className="forecast-source">Kết quả dự báo chỉ dùng để tham khảo.</Typography.Paragraph>
    </>}
  </Card>;
}

export function ForecastTop({ year, scope }: { year: number; scope: ReadScope }) {
  const forecast = useApi<ForecastList>(`/forecast${query({ year, scope })}`, { staleTime: 60_000 });
  const items = forecast.data?.items ?? [], rows = flagged(items).slice(0, 5);
  const count = (level: WarningLevel) => items.filter(item => item.warning.level === level).length;
  return <Card title="Cảnh báo sớm" className="forecast-card" extra={items.length ? <Link to={`/admin/targets?year=${year}&warning=MISS`}>Xem danh sách</Link> : null}>
    {forecast.error ? <LoadError error={forecast.error} retry={() => void forecast.refetch()} /> : forecast.isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : !items.length ? <NoData text="Không có chỉ tiêu còn hạn trong phạm vi này" /> : !rows.length ? <NoData text="Chưa có chỉ tiêu nào bị cảnh báo theo dự báo cuối kỳ" /> : <div className="forecast-top">{rows.map(item => <div key={item.targetId} className="forecast-top-row"><div><Link to={`/admin/targets/${item.targetId}`}>{item.title}</Link><span className="muted">{item.departmentName}</span><span>{item.warning.text}</span></div><Flex vertical gap={6} align="flex-end"><ForecastWarningTag item={item} /><ForecastRiskTag item={item} /></Flex></div>)}</div>}
    {forecast.data && <Typography.Paragraph type="secondary" className="forecast-source">{items.length ? `${count('MISS')} dự báo không đạt · ${count('WATCH')} cần theo dõi · ${count('ON_TRACK')} dự báo đạt. ` : ''}Dự báo theo nhịp độ, xu hướng các kỳ; xác suất: {forecast.data.model.sourceLabel}{forecast.data.withoutData ? ` · ${forecast.data.withoutData} chỉ tiêu chưa có số liệu được duyệt nên chưa dự báo` : ''}</Typography.Paragraph>}
  </Card>;
}

export function forecastColumns(): TableColumnsType<Forecast> {
  return [
    { title: 'Chỉ tiêu', key: 'title', render: (_, item) => <div className="cell-title"><Link to={`/admin/targets/${item.targetId}`}>{item.title}</Link><span>{item.departmentName}</span></div> },
    { title: 'Cảnh báo sớm', key: 'warning', width: 160, sorter: (a, b) => byWarning(b, a), defaultSortOrder: 'descend', render: (_, item) => <ForecastWarningTag item={item} /> },
    { title: 'Mức giao', dataIndex: 'targetValue', width: 130, align: 'right', render: (value, item) => `${num(value)} ${item.unit}` },
    { title: 'Dự báo cuối kỳ', dataIndex: 'projectedValue', width: 145, align: 'right', render: (value, item) => <Tooltip title={item.interval ? `Khoảng dự báo 95%: ${num(item.interval.lower)} – ${num(item.interval.upper)}` : 'Chưa đủ kỳ để tính khoảng dự báo'}>{num(value)} {item.unit}</Tooltip> },
    { title: 'Nguy cơ (xác suất)', key: 'risk', width: 180, sorter: (a, b) => a.probability - b.probability, render: (_, item) => <ForecastRiskTag item={item} /> },
    { title: 'Hạn', dataIndex: 'dueDate', width: 112, render: value => date(value) },
  ];
}

export function ForecastWall({ items, sourceLabel }: { items: Forecast[]; sourceLabel?: string }) {
  const rows = flagged(items).slice(0, 5);
  return (
    <section className="wb-main wb-forecast">
      <h2>Chỉ tiêu cần can thiệp</h2>
      {!rows.length ? <p>{!items.length ? 'Không có chỉ tiêu còn hạn trong phạm vi này' : 'Chưa có chỉ tiêu nào bị cảnh báo theo dự báo cuối kỳ'}</p> :
        <div className="wb-table">
          <div className="wb-thead">
            <span>Chỉ tiêu</span><span className="right">Mức giao</span><span className="right">Dự báo cuối kỳ</span><span>Cảnh báo</span>
          </div>
          {rows.map(item => (
            <div className="wb-row wb-forecast-row" key={item.targetId}>
              <div className="wb-row-main">
                <strong className="wb-row-title">{item.title}</strong>
                <span className="wb-row-sub">{item.departmentName}</span>
              </div>
              <div className="wb-row-plan-value">{num(item.targetValue)} <small>{item.unit}</small></div>
              <div className="wb-row-value">{num(item.projectedValue)} <small>{item.unit}</small></div>
              <div className="wb-row-main">
                <b className={`wb-warning-${item.warning.level.toLowerCase()}`}>{WARNING[item.warning.level].label}</b>
                <span className="wb-row-sub">Xác suất không đạt {probabilityText(item.probability)}</span>
              </div>
            </div>
          ))}
        </div>
      }
      <p className="wb-forecast-source">Dự báo chỉ dùng để tham khảo.{sourceLabel && ` ${sourceLabel}`}</p>
    </section>
  );
}
