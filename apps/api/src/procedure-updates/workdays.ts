import { vietnamTime } from './shared';

const DAY = 24 * 3600_000;
// Ngày nghỉ có ngày dương lịch cố định theo Điều 112 Bộ luật Lao động và Điều 2 Nghị quyết 28/2026/QH16 (24/11). Tết Âm lịch, Giỗ Tổ, ngày liền kề Quốc khánh,
// nghỉ bù và hoán đổi thay đổi từng năm nên khai trong biến môi trường.
const fixed = new Set(['01-01', '04-30', '05-01', '09-02', '11-24']);
const dates = (value = '') => new Set(value.split(/[,;\s]+/).filter(item => /^\d{4}-\d\d-\d\d$/.test(item)));

/** Hết ngày làm việc thứ `count` sau ngày phát hiện, theo giờ Việt Nam. */
export function dueAfter(from: Date, count: number, env: Record<string, string | undefined> = process.env) {
  const holidays = dates(env.PROCEDURE_HOLIDAYS), workdays = dates(env.PROCEDURE_WORKDAYS);
  let day = Math.floor(vietnamTime(from).getTime() / DAY) * DAY;
  for (let left = count; left > 0;) {
    day += DAY;
    const date = new Date(day), iso = date.toISOString().slice(0, 10);
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    if (workdays.has(iso) || !weekend && !fixed.has(iso.slice(5)) && !holidays.has(iso)) left--;
  }
  return new Date(day + DAY - 1000 - 7 * 3600_000);
}
