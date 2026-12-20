import { periodBounds } from '../periods';
import { clamp, extractFeatures, type ForecastInput, linearFit, type Observation, startOfTarget } from './features';

const MONTH = 30.4375 * 86_400_000;
/** k trong công thức nhịp độ r = (y_t − y_(t−k)) / k: số tháng gần nhất dùng để tính mức tăng bình quân. */
export const PACE_MONTHS = 3;

export type SeriesKind = 'CUMULATIVE' | 'LEVEL';
export interface ForecastPoint { date: string; actual: number | null; predicted: number | null; lower: number | null; upper: number | null }
interface Point { x: number; y: number; at: Date }

const LEVEL_UNIT = /%|tỷ lệ|ty le|phần trăm|phan tram|điểm|diem|bình quân|binh quan|\//i;
/**
 * Dạng chuỗi số liệu. Chỉ tiêu báo cáo lũy kế (tiền, số người, số vụ…) tính lại từ 0 mỗi kỳ giao nên ngoại suy theo
 * nhịp độ; tỷ lệ, điểm số, chỉ số bình quân là mức tại thời điểm báo cáo nên ước lượng theo xu hướng. Khi đã có từ hai kỳ,
 * kỳ đầu mới qua ít thời gian mà giá trị đã xấp xỉ kỳ gần nhất cho thấy chuỗi là mức, không phải lũy kế.
 */
export function seriesKind(input: Pick<ForecastInput, 'unit' | 'kind'>, points: { x: number; y: number }[] = []): SeriesKind {
  if (input.kind === 'SCORE' || LEVEL_UNIT.test(input.unit)) return 'LEVEL';
  const first = points[0], last = points.at(-1);
  if (first && last && points.length >= 2 && first.y > 0 && last.y > 0 && first.x <= 0.6 * last.x && first.y >= 0.8 * last.y) return 'LEVEL';
  return 'CUMULATIVE';
}

/** Số liệu lũy kế có hiệu lực đến cuối kỳ báo cáo, nhưng không muộn hơn lúc gửi. */
export function valueTime(row: Pick<Observation, 'at' | 'periodKey'>): Date {
  const end = row.periodKey ? periodBounds(row.periodKey)?.end : null;
  return end && end < row.at ? end : row.at;
}

/** Giá trị t tới hạn hai phía mức 95% theo bậc tự do. */
export function tCritical(df: number): number {
  const table = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131];
  if (df < 1) return Number.POSITIVE_INFINITY;
  return df <= table.length ? table[df - 1] : df < 30 ? 2.09 : df < 60 ? 2.03 : 1.96;
}

export function projectValue(input: ForecastInput, at: Date) {
  const f = extractFeatures(input, at), start = startOfTarget(input), duration = Math.max(86_400_000, input.dueDate.getTime() - start.getTime());
  const months = duration / MONTH, toX = (date: Date) => clamp((date.getTime() - start.getTime()) / duration, 0, 1);
  // Nhiều báo cáo cùng thời điểm hiệu lực (gửi lại một kỳ) chỉ lấy bản được gửi sau cùng.
  const byTime = new Map<number, Point>();
  for (const row of f.observations) { const time = valueTime(row); byTime.set(time.getTime(), { x: toX(time), y: row.value, at: time }); }
  const points = [...byTime.values()].sort((a, b) => a.x - b.x);
  const kind = seriesKind(input, points), last = points.at(-1);
  // Giá trị chỉ tiêu không âm; tỷ lệ so với kế hoạch có thể vượt 100% nên không cắt theo ký hiệu đơn vị.
  const bound = (value: number) => Math.max(0, value);
  let estimate: (x: number) => number, intervalAt: (x: number) => { lower: number; upper: number } | null = () => null;
  let method: string, intervalLabel = 'Chưa đủ kỳ để tính khoảng dự báo (cần từ 3 kỳ số liệu)', trend = false, pace: { perMonth: number; months: number } | null = null;

  if (!last) {
    estimate = () => 0; method = 'Chưa có số liệu được duyệt';
  } else if (kind === 'CUMULATIVE') {
    // Chuỗi lũy kế bắt đầu từ 0 ở đầu kỳ giao. Nhịp độ r là mức tăng bình quân mỗi tháng của khoảng k tháng gần nhất;
    // chỉ có một kỳ số liệu thì k là toàn bộ thời gian từ đầu kỳ. Dự báo cuối kỳ: y_t + r(T − t).
    const series = [{ x: 0, y: 0, at: start }, ...points.filter(row => row.x > 0)], latest = series.at(-1)!;
    const window = latest.x - PACE_MONTHS / months + 10 * 86_400_000 / duration;
    const base = [...series].reverse().find(row => row.x <= window && row.x < latest.x) ?? series[0];
    const span = latest.x - base.x, rate = span > 0 ? (latest.y - base.y) / span : 0;
    estimate = x => bound(latest.y + rate * Math.max(0, x - latest.x)); trend = series.length >= 2 && span > 0;
    pace = { perMonth: rate / months, months: Math.max(1, Math.round(span * months)) };
    method = base === series[0] && series.length === 2 ? 'Ngoại suy nhịp độ bình quân từ đầu kỳ (mới có một kỳ số liệu lũy kế)'
      : `Ngoại suy nhịp độ: mức tăng bình quân ${pace.months} tháng gần nhất của số liệu lũy kế`;
    // Khoảng dự báo theo phương pháp trôi: biến động của mức tăng các kỳ, cộng thêm sai số ước lượng nhịp độ.
    const steps = series.slice(1).map((row, i) => ({ dy: row.y - series[i].y, dm: (row.x - series[i].x) * months })).filter(step => step.dm > 0);
    if (steps.length >= 3) {
      const drift = steps.reduce((sum, step) => sum + step.dy, 0) / steps.reduce((sum, step) => sum + step.dm, 0);
      const sigma = Math.sqrt(steps.reduce((sum, step) => sum + (step.dy - drift * step.dm) ** 2 / step.dm, 0) / (steps.length - 1));
      const t = tCritical(steps.length - 1), windowMonths = Math.max(span * months, 1e-6);
      intervalAt = x => {
        const h = Math.max(0, x - latest.x) * months, spread = t * sigma * Math.sqrt(h * (1 + h / windowMonths));
        return { lower: bound(estimate(x) - spread), upper: bound(estimate(x) + spread) };
      };
      intervalLabel = 'Khoảng dự báo 95% theo biến động mức tăng các kỳ';
    }
  } else if (points.length >= 2) {
    const fit = linearFit(points);
    estimate = x => bound(fit.intercept + fit.slope * x); trend = true;
    method = 'Xu hướng tuyến tính theo thời gian (chỉ tiêu dạng tỷ lệ, mức)';
    if (fit.variance !== null && points.length > 2) {
      const t = tCritical(points.length - 2);
      intervalAt = x => {
        const spread = t * Math.sqrt(fit.variance! * (1 + 1 / points.length + (fit.sxx ? (x - fit.meanX) ** 2 / fit.sxx : 0)));
        return { lower: bound(estimate(x) - spread), upper: bound(estimate(x) + spread) };
      };
      intervalLabel = 'Khoảng dự báo 95% từ phần dư của đường xu hướng';
    }
  } else {
    estimate = () => last.y; method = 'Giữ mức hiện tại (chưa đủ kỳ để xác định xu hướng)';
  }

  const series: ForecastPoint[] = points.map(row => ({ date: row.at.toISOString(), actual: row.y, predicted: null, lower: null, upper: null }));
  // Đường dự báo nối tiếp từ kỳ số liệu gần nhất đến cuối kỳ giao.
  const from = last ? last.x : f.elapsed;
  for (let step = 0; step <= 6; step++) {
    const x = from + (1 - from) * step / 6, interval = intervalAt(x);
    series.push({ date: new Date(start.getTime() + duration * x).toISOString(), actual: null, predicted: estimate(x), lower: interval?.lower ?? null, upper: interval?.upper ?? null });
  }
  return { seriesKind: kind, projectedValue: estimate(1), interval: intervalAt(1), series, method, intervalLabel, trend, pace };
}
