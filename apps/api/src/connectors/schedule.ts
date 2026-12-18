// Lịch chạy của nguồn kết nối suy từ "Chu kỳ cập nhật" của bảng dữ liệu (chữ tự do: "Hằng tháng, trước ngày 20"…).
// Mỗi kỳ lấy một lần. Kỳ mở từ đầu kỳ, hoặc từ ngày N của tháng cuối kỳ khi chu kỳ có ghi ngày — cùng cách tính hạn
// báo cáo (ngày 20 của tháng cuối kỳ), vì tới lúc đó số liệu của kỳ mới đủ. Chu kỳ không có lịch cố định
// ("Sau mỗi cuộc họp", "Khi ban hành văn bản") thì không chạy tự động, chỉ chạy tay. Mọi mốc tính theo giờ Việt Nam.

const VN_OFFSET = 7 * 3_600_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export type CycleUnit = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'half' | 'year';

export interface UpdateCycle {
  unit: CycleUnit;
  every: number;
  /** Ngày trong tháng cuối kỳ mà từ đó kỳ được lấy (1–31). */
  day?: number;
}

function foldText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function parseUpdateCycle(text?: string | null): UpdateCycle | null {
  if (!text) return null;
  const value = foldText(text);
  const interval = /\bmoi\s+(\d{1,3})\s*(phut|gio)\b/.exec(value);
  if (interval) {
    const every = Number(interval[1]);
    if (interval[2] === 'phut') return every >= 15 && every <= 720 ? { unit: 'minute', every } : null;
    return every >= 1 && every <= 168 ? { unit: 'hour', every } : null;
  }
  if (/\b(hang|moi)\s+gio\b/.test(value)) return { unit: 'hour', every: 1 };
  const dayMatch = /\bngay\s+(\d{1,2})\b/.exec(value);
  const dayValue = dayMatch ? Number(dayMatch[1]) : 0;
  const day = dayValue >= 1 && dayValue <= 31 ? dayValue : undefined;
  const calendar = (unit: CycleUnit): UpdateCycle => (day ? { unit, every: 1, day } : { unit, every: 1 });
  if (/\b(6|sau)\s+thang\b|\bnua\s+nam\b/.test(value)) return calendar('half');
  if (/\b(hang|moi)\s+quy\b/.test(value)) return calendar('quarter');
  if (/\b(hang|moi)\s+thang\b/.test(value)) return calendar('month');
  if (/\b(hang|moi)\s+nam\b/.test(value)) return calendar('year');
  if (/\b(hang|moi)\s+tuan\b/.test(value)) return { unit: 'week', every: 1 };
  if (/\b(hang|moi)\s+ngay\b/.test(value)) return { unit: 'day', every: 1 };
  return null;
}

export function describeCycle(cycle: UpdateCycle): string {
  switch (cycle.unit) {
    case 'minute': return `Mỗi ${cycle.every} phút`;
    case 'hour': return cycle.every === 1 ? 'Mỗi giờ' : `Mỗi ${cycle.every} giờ`;
    case 'day': return 'Mỗi ngày';
    case 'week': return 'Mỗi tuần, từ thứ Hai';
    case 'month': return cycle.day ? `Mỗi tháng, từ ngày ${cycle.day}` : 'Mỗi tháng, từ ngày đầu tháng';
    case 'quarter': return cycle.day ? `Mỗi quý, từ ngày ${cycle.day} tháng cuối quý` : 'Mỗi quý, từ ngày đầu quý';
    case 'half': return cycle.day ? `Mỗi 6 tháng, từ ngày ${cycle.day} tháng cuối kỳ` : 'Mỗi 6 tháng, từ ngày đầu kỳ';
    case 'year': return cycle.day ? `Mỗi năm, từ ngày ${cycle.day} tháng 12` : 'Mỗi năm, từ ngày đầu năm';
  }
}

function vnParts(date: Date) {
  const shifted = new Date(date.getTime() + VN_OFFSET);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), day: shifted.getUTCDate(), weekday: shifted.getUTCDay() };
}

/** 0 giờ ngày (năm, tháng 0–11, ngày) theo giờ Việt Nam; tháng, ngày tràn được Date.UTC tự chuyển. */
function vnMidnight(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day) - VN_OFFSET);
}

const PERIOD_MONTHS: Partial<Record<CycleUnit, number>> = { month: 1, quarter: 3, half: 6, year: 12 };

/** Kỳ chứa `at` (dời `shift` kỳ): mốc mở kỳ để lấy dữ liệu. */
function periodOpen(cycle: UpdateCycle, at: Date, shift = 0): Date {
  const { year, month, day, weekday } = vnParts(at);
  if (cycle.unit === 'day') return vnMidnight(year, month, day + shift);
  if (cycle.unit === 'week') return vnMidnight(year, month, day - ((weekday + 6) % 7) + 7 * shift);
  const months = PERIOD_MONTHS[cycle.unit] ?? 1;
  const first = Math.floor(month / months) * months + shift * months;
  if (!cycle.day) return vnMidnight(year, first, 1);
  const lastMonth = first + months - 1;
  const length = new Date(Date.UTC(year, lastMonth + 1, 0)).getUTCDate();
  return vnMidnight(year, lastMonth, Math.min(cycle.day, length));
}

/**
 * Lần chạy kế tiếp. Chưa lấy thành công lần nào thì chạy ngay. Chu kỳ theo phút, giờ: cách lần thành công gần nhất đúng
 * một khoảng. Chu kỳ theo lịch: kỳ hiện tại đã mở mà chưa lấy được thì chạy ngay; đã lấy (sau mốc mở) thì chờ kỳ sau.
 */
export function nextRunAt(cycle: UpdateCycle, now: Date, lastSuccessAt?: Date | null): Date {
  if (!lastSuccessAt) return now;
  if (cycle.unit === 'minute' || cycle.unit === 'hour') {
    return new Date(lastSuccessAt.getTime() + cycle.every * (cycle.unit === 'minute' ? MINUTE : HOUR));
  }
  const open = periodOpen(cycle, now);
  if (lastSuccessAt.getTime() >= open.getTime()) return periodOpen(cycle, now, 1);
  return now.getTime() >= open.getTime() ? now : open;
}

/** Lịch chạy theo chu kỳ của bảng; `null` khi tắt chạy theo lịch hoặc chu kỳ không có lịch cố định. */
export function plannedRunAt(updateCycle: string | null | undefined, enabled: boolean, now: Date, lastSuccessAt?: Date | null): Date | null {
  if (!enabled) return null;
  const cycle = parseUpdateCycle(updateCycle);
  return cycle ? nextRunAt(cycle, now, lastSuccessAt) : null;
}

/** Thử lại sau lỗi: 15 phút, 30 phút, 1 giờ… tối đa 6 giờ; máy chủ nguồn báo Retry-After thì chờ ít nhất chừng đó. */
export function retryAt(now: Date, failures: number, retryAfterSeconds?: number): Date {
  const backoff = Math.min(15 * MINUTE * 2 ** Math.max(0, failures - 1), 6 * HOUR);
  const requested = retryAfterSeconds ? Math.min(retryAfterSeconds * 1000, 24 * HOUR) : 0;
  return new Date(now.getTime() + Math.max(backoff, requested));
}
