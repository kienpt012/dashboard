/**
 * Chạy thử dự báo và cảnh báo sớm trên số liệu thực hiện từ tệp CSV, không cần cơ sở dữ liệu; dùng đúng các hàm mà API
 * dùng. Khi đã có kết quả cuối kỳ, cột "Thực tế cuối kỳ" cho phép đối chiếu dự báo đã chốt với kết quả thật.
 *
 *   npx tsx src/forecast/trial-cli.ts <tệp.csv> [--at YYYY-MM-DD]
 *
 * Mỗi dòng một kỳ số liệu; các dòng cùng mã tạo thành chuỗi của một chỉ tiêu. Cột theo thứ tự: Mã, Tên chỉ tiêu, Đơn vị,
 * Chiều đánh giá (HIGHER_IS_BETTER | LOWER_IS_BETTER), Loại (PLAN | SCORE), Mức giao, Kỳ (YYYY-Mnn, YYYY-Qn…),
 * Giá trị đến hết kỳ, Thực tế cuối kỳ (có thể để trống). Số thập phân dùng dấu chấm. Kết quả in dạng bảng phân tách bằng tab.
 */
import { readFileSync } from 'node:fs';
import { FrameworkKind, TargetDirection, TargetFrequency } from '@prisma/client';
import { evaluateTarget } from '../metrics';
import { parsePeriodKey, periodBounds } from '../periods';
import type { ForecastInput } from './features';
import { parseCsv } from './history';
import { projectValue } from './projection';
import { earlyWarning, WARNING_ORDER } from './warning';

const STATUS: Record<string, string> = { NOT_STARTED: 'Chưa bắt đầu', ON_TRACK: 'Đúng tiến độ', AT_RISK: 'Có nguy cơ', OVERDUE: 'Quá hạn', COMPLETED: 'Hoàn thành' };
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

function fail(message: string): never { console.error(message); process.exit(1); }
const [file, ...rest] = process.argv.slice(2);
if (!file) fail('Cách dùng: npx tsx src/forecast/trial-cli.ts <tệp.csv> [--at YYYY-MM-DD]');
const atIndex = rest.indexOf('--at'), atText = atIndex >= 0 ? rest[atIndex + 1] : undefined;

const rows = parseCsv(readFileSync(file, 'utf8').replace(/^﻿/, '')).filter(row => row.some(cell => cell.trim()));
if (/^mã/i.test(rows[0]?.[0] ?? '')) rows.shift();
const groups = new Map<string, string[][]>();
for (const row of rows) groups.set(row[0].trim(), [...groups.get(row[0].trim()) ?? [], row]);

const toNumber = (text: string, what: string, code: string) => {
  const value = Number(text.trim());
  if (!text.trim() || !Number.isFinite(value)) fail(`${code}: ${what} "${text}" không phải số`);
  return value;
};
const inputs = [...groups].map(([code, series]) => {
  const [, title, unit, direction, kind, target] = series[0];
  if (!['HIGHER_IS_BETTER', 'LOWER_IS_BETTER'].includes(direction)) fail(`${code}: chiều đánh giá không hợp lệ`);
  if (!['PLAN', 'SCORE'].includes(kind)) fail(`${code}: loại chỉ tiêu phải là PLAN hoặc SCORE`);
  const observations = series.map(row => {
    const bounds = periodBounds(row[6].trim());
    if (!bounds) fail(`${code}: kỳ "${row[6]}" không hợp lệ`);
    return { value: toNumber(row[7], 'giá trị', code), at: bounds.end, periodKey: row[6].trim(), status: 'APPROVED' };
  });
  const year = parsePeriodKey(series[0][6].trim())!.year, actualText = series.at(-1)![8]?.trim();
  const input: ForecastInput = {
    id: code, title, unit, direction, kind, targetValue: toNumber(target, 'mức giao', code), year, frequency: TargetFrequency.MONTHLY,
    createdAt: new Date(Date.UTC(year, 0, 1, -7)), assignedAt: new Date(Date.UTC(year, 0, 1, -7)), dueDate: new Date(Date.UTC(year, 11, 31, 16, 59, 59, 999)), observations,
  };
  return { input, actual: actualText ? toNumber(actualText, 'thực tế cuối kỳ', code) : null };
});
// Mặc định dự báo tại thời điểm của kỳ số liệu muộn nhất trong tệp.
const at = atText ? new Date(`${atText}T23:59:59.999+07:00`) : new Date(Math.max(...inputs.flatMap(row => row.input.observations.map(item => item.at.getTime()))));
if (!Number.isFinite(at.getTime())) fail('Ngày --at không hợp lệ');

const results = inputs.map(({ input, actual }) => {
  const projection = projectValue(input, at), latest = input.observations.filter(row => row.at <= at).sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1);
  const currentValue = latest?.value ?? 0, warning = earlyWarning(input, { ...projection, currentValue });
  const fixed = evaluateTarget({ targetValue: input.targetValue, currentValue, direction: input.direction as TargetDirection, kind: input.kind as FrameworkKind, dueDate: input.dueDate, now: at, hasReport: Boolean(latest) });
  const meets = (value: number) => input.direction === 'LOWER_IS_BETTER' ? value <= input.targetValue : value >= input.targetValue;
  return { input, projection, currentValue, warning, fixed: fixed.status as string, actual, actualMet: actual === null ? null : meets(actual) };
}).sort((a, b) => WARNING_ORDER[a.warning.level] - WARNING_ORDER[b.warning.level] || a.input.id.localeCompare(b.input.id, 'vi', { numeric: true }));

const show = (value: number | null | undefined) => value === null || value === undefined ? '' : number.format(value);
console.log(`Dự báo tại ${at.toISOString()} cho ${results.length} chỉ tiêu`);
console.log(['Mã', 'Tên chỉ tiêu', 'Đơn vị', 'Dạng chuỗi', 'Phương pháp', 'Thực hiện', 'Dự báo cuối kỳ', 'Khoảng dự báo 95%', 'Mức giao', 'Cảnh báo sớm', 'Căn cứ', 'Tình trạng theo ngưỡng 70%', 'Thực tế cuối kỳ', 'Sai số dự báo'].join('\t'));
for (const row of results) {
  const interval = row.projection.interval ? `${show(row.projection.interval.lower)} – ${show(row.projection.interval.upper)}` : '';
  console.log([row.input.id, row.input.title, row.input.unit, row.projection.seriesKind === 'CUMULATIVE' ? 'Lũy kế' : 'Mức', row.projection.method, show(row.currentValue),
    row.projection.trend ? show(row.projection.projectedValue) : '', interval, show(row.input.targetValue), row.warning.label, row.warning.text, STATUS[row.fixed] ?? row.fixed,
    show(row.actual), row.actual === null || !row.projection.trend ? '' : show(row.projection.projectedValue - row.actual)].join('\t'));
}
const count = (level: string) => results.filter(row => row.warning.level === level).length;
const flaggedByWarning = (row: typeof results[number]) => row.warning.level !== 'ON_TRACK', flaggedByThreshold = (row: typeof results[number]) => row.fixed === 'AT_RISK' || row.fixed === 'OVERDUE';
console.log(`\nCảnh báo sớm: ${count('MISS')} dự báo không đạt, ${count('WATCH')} cần theo dõi, ${count('ON_TRACK')} dự báo đạt.`);
console.log(`Ngưỡng 70%: ${results.filter(flaggedByThreshold).length} có nguy cơ hoặc quá hạn. Hai cách đánh giá khác nhau ở ${results.filter(row => flaggedByWarning(row) !== flaggedByThreshold(row)).map(row => row.input.id).join(', ') || 'không chỉ tiêu nào'}.`);
const judged = results.filter(row => row.actualMet !== null);
if (judged.length) {
  const withTrend = judged.filter(row => row.projection.trend), mae = withTrend.reduce((sum, row) => sum + Math.abs(row.projection.projectedValue - row.actual!), 0) / Math.max(withTrend.length, 1);
  const missed = judged.filter(row => !row.actualMet), caught = (flag: (row: typeof results[number]) => boolean) => `${missed.filter(flag).length}/${missed.length} chỉ tiêu không đạt được báo trước, ${judged.filter(row => row.actualMet && flag(row)).length} cảnh báo nhầm`;
  console.log(`Đối chiếu ${judged.length} chỉ tiêu đã có kết quả: cảnh báo sớm ${caught(flaggedByWarning)}; ngưỡng 70% ${caught(flaggedByThreshold)}.`);
  if (withTrend.length) console.log(`Sai số tuyệt đối trung bình của giá trị dự báo (MAE, ${withTrend.length} chỉ tiêu có xu hướng): ${show(mae)} (các chỉ tiêu khác đơn vị, chỉ nên so trong cùng chỉ tiêu).`);
}
