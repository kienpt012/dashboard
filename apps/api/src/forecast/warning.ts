export type WarningLevel = 'MISS' | 'WATCH' | 'ON_TRACK';
export const WARNING_LABEL: Record<WarningLevel, string> = { MISS: 'Dự báo không đạt', WATCH: 'Cần theo dõi', ON_TRACK: 'Dự báo đạt' };
/** Thứ tự hiển thị: chỉ tiêu dự báo không đạt trước, rồi cần theo dõi. */
export const WARNING_ORDER: Record<WarningLevel, number> = { MISS: 0, WATCH: 1, ON_TRACK: 2 };
export interface EarlyWarning { level: WarningLevel; label: string; text: string; gap: number }

const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

/**
 * Cảnh báo sớm: so giá trị dự báo cuối kỳ với mức giao theo chiều đánh giá. Đây là thông tin tham khảo, không thay đổi
 * tình trạng chính thức của chỉ tiêu. `gap` là phần thiếu so với mức giao (tỷ lệ của mức giao, dương là chưa đạt) để xếp thứ tự.
 */
export function earlyWarning(
  target: { targetValue: number; direction: string; unit: string },
  projection: { projectedValue: number; currentValue: number; interval: { lower: number; upper: number } | null; trend: boolean },
): EarlyWarning {
  const lower = target.direction === 'LOWER_IS_BETTER';
  const meets = (value: number) => lower ? value <= target.targetValue : value >= target.targetValue;
  const show = (value: number) => `${number.format(value)}${target.unit === '%' ? '%' : target.unit ? ` ${target.unit}` : ''}`;
  const value = projection.trend ? projection.projectedValue : projection.currentValue;
  const gap = (lower ? value - target.targetValue : target.targetValue - value) / Math.max(Math.abs(target.targetValue), 1e-9);
  const make = (level: WarningLevel, text: string): EarlyWarning => ({ level, label: WARNING_LABEL[level], text, gap });
  if (!projection.trend) {
    return meets(value)
      ? make('ON_TRACK', `Đã đạt mức giao ${show(target.targetValue)}; chưa đủ kỳ để xác định xu hướng`)
      : make('WATCH', `Hiện ${show(value)}, mức giao ${show(target.targetValue)}; chưa đủ kỳ để xác định xu hướng`);
  }
  const forecast = `Dự báo cuối kỳ ${show(value)}`;
  if (!meets(value)) {
    const certain = projection.interval && !meets(lower ? projection.interval.lower : projection.interval.upper);
    return make('MISS', `${forecast}, ${lower ? 'vượt' : 'thấp hơn'} mức giao ${show(target.targetValue)}${certain ? '; cả khoảng dự báo đều không đạt' : ''}`);
  }
  if (projection.interval && !meets(lower ? projection.interval.upper : projection.interval.lower)) {
    return make('WATCH', `${forecast}, đạt mức giao ${show(target.targetValue)} nhưng khoảng dự báo còn khả năng không đạt`);
  }
  return make('ON_TRACK', `${forecast}, đạt mức giao ${show(target.targetValue)}`);
}

/** Sắp theo mức cảnh báo, rồi phần thiếu so với mức giao, rồi xác suất của mô hình phân loại. */
export function compareWarning(a: { warning: EarlyWarning; probability: number }, b: { warning: EarlyWarning; probability: number }) {
  return WARNING_ORDER[a.warning.level] - WARNING_ORDER[b.warning.level] || b.warning.gap - a.warning.gap || b.probability - a.probability;
}
