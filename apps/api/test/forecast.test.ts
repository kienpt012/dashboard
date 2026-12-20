import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { FEATURES, evaluatePredictions, fallbackModel, predict, splitByTarget, trainLogistic, type Sample } from '../src/forecast/model';
import { extractFeatures, historicalSamples, type ForecastInput } from '../src/forecast/features';
import { projectValue, seriesKind, tCritical, valueTime } from '../src/forecast/projection';
import { compareWarning, earlyWarning, type EarlyWarning } from '../src/forecast/warning';
import { assertForecastAdmin } from '../src/forecast/service';
import { parseCsv, validateHistoryRows, HISTORY_HEADERS } from '../src/forecast/history';

function separable(): Sample[] {
  return Array.from({ length: 60 }, (_, group) => Array.from({ length: 4 }, (_, point): Sample => {
    const y = (group % 2) as 0 | 1, x = FEATURES.map(() => 0);
    x[0] = y ? 0.1 + point * 0.03 : 0.8 + point * 0.02; x[1] = 0.7; x[2] = x[0] - x[1]; x[4] = y ? 0.5 : 0; x[5] = y ? 0.3 : 0;
    return { group: `target-${group}`, x, y };
  })).flat();
}
function target(overrides: Partial<ForecastInput> = {}): ForecastInput {
  return { id: 'a', title: 'Thu ngân sách', year: 2025, unit: 'Triệu đồng', targetValue: 100, direction: 'HIGHER_IS_BETTER', kind: 'PLAN', frequency: 'MONTHLY', dueDate: new Date('2025-12-31T16:59:59.999Z'), createdAt: new Date('2024-12-31T17:00:00Z'), assignedAt: new Date('2024-12-31T17:00:00Z'),
    observations: [3, 6, 9, 12].map(month => ({ value: month * 10, at: new Date(`2025-${String(month).padStart(2, '0')}-15T08:00:00Z`), periodKey: `2025-M${String(month).padStart(2, '0')}`, status: 'APPROVED' })), ...overrides };
}
test('logistic học dữ liệu tách được, AUC > 0,9 và seed tái lập', () => {
  const model = trainLogistic(separable());
  assert.equal(model.trained, true); assert.ok(model.metrics!.auc! > 0.9); assert.ok(model.metrics!.brier < 0.1);
  assert.deepEqual(trainLogistic(separable()), model);
});
test('chia tập theo chỉ tiêu: không rò các mốc của cùng chỉ tiêu', () => {
  const split = splitByTarget(separable()), train = new Set(split.train.map(row => row.group));
  assert.ok(split.test.every(row => !train.has(row.group))); assert.ok(split.test.length > 0);
});
test('ít mẫu hoặc một lớp dùng tiên nghiệm và không bịa chỉ số', () => {
  for (const data of [separable().slice(0, 10), separable().map(row => ({ ...row, y: 1 as const }))]) {
    const model = trainLogistic(data); assert.equal(model.trained, false); assert.equal(model.metrics, null); assert.match(model.fallbackReason!, /Chưa đủ dữ liệu/);
  }
});
test('AUC xử lý đồng hạng và thiếu lớp', () => {
  assert.equal(evaluatePredictions([0, 1], [0.5, 0.5]).auc, 0.5);
  assert.equal(evaluatePredictions([1, 1], [0.2, 0.8]).auc, null);
});
test('xác suất đơn điệu: đạt cao hơn giảm nguy cơ, thiếu kỳ làm tăng nguy cơ', () => {
  for (const model of [fallbackModel(), trainLogistic(separable())]) {
    const low = FEATURES.map(() => 0); low[0] = 0.3; low[1] = 0.8; low[2] = -0.5;
    const high = [...low]; high[0] = 0.7; high[2] = -0.1;
    assert.ok(predict(model, low) > predict(model, high));
    const missing = [...low]; missing[5] = 0.8; assert.ok(predict(model, missing) >= predict(model, low));
  }
});
test('đặc trưng tại t không đọc báo cáo, trả lại hoặc chuyển việc tương lai', () => {
  const base = target(), cutoff = new Date('2025-07-01T00:00:00Z');
  const before = extractFeatures(base, cutoff);
  const after = extractFeatures({ ...base, observations: [...base.observations, { value: 999, at: new Date('2025-10-01'), status: 'APPROVED', periodKey: '2025-M10' }], events: [{ action: 'TRANSFERRED', createdAt: new Date('2025-10-01') }], explanations: [{ status: 'OPEN', createdAt: new Date('2025-10-01'), respondedAt: null }] }, cutoff);
  assert.deepEqual(before.x, after.x); assert.equal(before.currentValue, 60);
});
test('báo cáo được duyệt sau mốc t chưa được tính vào số thực hiện', () => {
  const input = target({ observations: [{ value: 99, at: new Date('2025-03-01'), approvedAt: new Date('2025-09-01'), status: 'APPROVED', periodKey: '2025-M03' }] });
  assert.equal(extractFeatures(input, new Date('2025-07-01')).currentValue, 0);
});
test('nhãn cuối kỳ không đạt hoặc đạt sau hạn đều là 1', () => {
  assert.ok(historicalSamples([target()], new Date('2026-01-10')).every(row => row.y === 0));
  const late = target(); late.observations[3].at = new Date('2026-01-02');
  assert.ok(historicalSamples([late], new Date('2026-01-10')).every(row => row.y === 1));
  assert.equal(historicalSamples([target()], new Date('2025-07-01')).length, 0);
});
test('càng thấp càng tốt: số thấp giảm nguy cơ và hồi quy đúng hướng', () => {
  const lower = target({ targetValue: 5, unit: '%', direction: 'LOWER_IS_BETTER', observations: [3, 6, 9].map((month, i) => ({ value: 10 - i * 2, at: new Date(`2025-${String(month).padStart(2, '0')}-15`), periodKey: `2025-M${String(month).padStart(2, '0')}` })) });
  const at = new Date('2025-10-01'), f = extractFeatures(lower, at), projection = projectValue(lower, at);
  const worse = target({ ...lower, observations: lower.observations.map(row => ({ ...row, value: row.value + 3 })) });
  assert.ok(predict(fallbackModel(), f.x) < predict(fallbackModel(), extractFeatures(worse, at).x));
  assert.ok(projection.projectedValue < 5); assert.ok(projection.interval); assert.ok(projection.interval!.lower <= projection.projectedValue && projection.interval!.upper >= projection.projectedValue);
  assert.equal(extractFeatures({ ...lower, observations: [] }, at).achieved, 0);
});
test('ngoại suy nhịp độ ba tháng gần nhất và không tạo khoảng giả khi ít kỳ', () => {
  // 30, 60, 90 vào ngày 15 các tháng 3, 6, 9: mức tăng 30 sau 92 ngày, còn 107,4 ngày đến hết năm.
  const result = projectValue(target(), new Date('2025-09-30T08:00:00Z'));
  assert.ok(Math.abs(result.projectedValue - 125) < 0.5); assert.ok(result.interval); assert.match(result.method, /3 tháng gần nhất/);
  assert.equal(projectValue(target({ observations: [] }), new Date('2025-09-30')).interval, null);
});

test('tỷ lệ so với kế hoạch có thể dự báo vượt 100 phần trăm', () => {
  const input = target({ unit: '%', targetValue: 105 });
  assert.ok(projectValue(input, new Date('2025-09-30')).projectedValue > 100);
});
test('quyền quản lý mô hình chỉ ADMIN/LEADER, kể cả gọi service trực tiếp', () => {
  for (const role of ['ADMIN', 'LEADER'] as const) assert.doesNotThrow(() => assertForecastAdmin({ role }));
  for (const role of ['MANAGER', 'STAFF', 'VIEWER', 'CLERK'] as const) assert.throws(() => assertForecastAdmin({ role }), ForbiddenException);
});
test('CSV có ô trích dẫn, tiếng Việt và dòng mới được đọc đúng', () => {
  assert.deepEqual(parseCsv('Tên,Kỳ\r\n"Thu, chi",2025-M01\r\n"Hai\ndòng",2025-M02'), [['Tên', 'Kỳ'], ['Thu, chi', '2025-M01'], ['Hai\ndòng', '2025-M02']]);
  assert.throws(() => parseCsv('a,b\n"abc,def'));
});
test('lịch sử kiểm tra năm/kỳ, ngày thực, công thức, trùng và tính nhất quán', () => {
  const row = [2025, 'CT01', 'Thu ngân sách', '2025-M01', 10, 100, '2025-01-15', '2025-12-31', 'Triệu đồng', 'HIGHER_IS_BETTER', 'PLAN'];
  assert.equal(validateHistoryRows([HISTORY_HEADERS, row], new Date('2026-01-10')).length, 1);
  for (const bad of [row.map((v, i) => i === 6 ? '2025-02-30' : v), row.map((v, i) => i === 4 ? { formula: '1+1' } : v), row.map((v, i) => i === 3 ? '2024-M01' : v)]) assert.throws(() => validateHistoryRows([HISTORY_HEADERS, bad], new Date('2026-01-10')));
  assert.throws(() => validateHistoryRows([HISTORY_HEADERS, row, row], new Date('2026-01-10')));
  assert.throws(() => validateHistoryRows([HISTORY_HEADERS, row, row.map((v, i) => i === 3 ? '2025-M02' : i === 5 ? 200 : v)], new Date('2026-01-10')));
});

function monthly(values: number[], overrides: Partial<ForecastInput> = {}): ForecastInput {
  // Báo cáo lũy kế tháng m gửi ngày 5 tháng sau: số liệu có hiệu lực đến hết tháng m.
  return target({ year: 2026, dueDate: new Date('2026-12-31T16:59:59.999Z'), createdAt: new Date('2025-12-31T17:00:00Z'), assignedAt: new Date('2025-12-31T17:00:00Z'),
    observations: values.map((value, i) => ({ value, at: new Date(Date.UTC(2026, i + 1, 5, 2)), periodKey: `2026-M${String(i + 1).padStart(2, '0')}`, status: 'APPROVED' })), ...overrides });
}
test('công thức nhịp độ: y_t + r(T − t), r là mức tăng bình quân k tháng gần nhất', () => {
  // Sáu tháng đầu tăng 10 mỗi tháng, quý III tăng 20 mỗi tháng: nhịp độ 3 tháng gần nhất là 20, còn 3 tháng nên cuối năm 180.
  const result = projectValue(monthly([10, 20, 30, 40, 50, 60, 80, 100, 120]), new Date('2026-10-10T03:00:00Z'));
  assert.equal(result.seriesKind, 'CUMULATIVE'); assert.ok(Math.abs(result.projectedValue - 180) < 0.01);
  assert.ok(Math.abs(result.pace!.perMonth - 20) < 0.5); assert.equal(result.pace!.months, 3);
  const series = result.series.filter(row => row.predicted !== null);
  assert.equal(series[0].predicted, 120); assert.equal(series.at(-1)!.predicted, result.projectedValue);
});
test('một kỳ lũy kế: nhịp độ bình quân từ đầu kỳ; chỉ tiêu càng thấp càng tốt bị cảnh báo khi dự báo vượt mức giao', () => {
  const input = monthly([30], { unit: 'vụ', targetValue: 36, direction: 'LOWER_IS_BETTER', observations: [{ value: 30, at: new Date('2026-10-05T02:00:00Z'), periodKey: '2026-M09', status: 'APPROVED' }] });
  const result = projectValue(input, new Date('2026-10-10T03:00:00Z'));
  assert.equal(result.seriesKind, 'CUMULATIVE'); assert.equal(result.interval, null); assert.match(result.method, /từ đầu kỳ/);
  assert.ok(Math.abs(result.projectedValue - 30 * 365 / 273) < 0.01);
  const warning = earlyWarning(input, { ...result, currentValue: 30 });
  assert.equal(warning.level, 'MISS'); assert.match(warning.text, /vượt mức giao 36 vụ/);
});
test('chỉ tiêu dạng tỷ lệ mới có một kỳ: giữ mức hiện tại, chỉ cảnh báo cần theo dõi', () => {
  const input = monthly([64], { unit: '%', targetValue: 90 });
  const result = projectValue(input, new Date('2026-02-10T03:00:00Z'));
  assert.equal(result.seriesKind, 'LEVEL'); assert.equal(result.trend, false); assert.equal(result.projectedValue, 64);
  const warning = earlyWarning(input, { ...result, currentValue: 64 });
  assert.equal(warning.level, 'WATCH'); assert.match(warning.text, /Hiện 64%, mức giao 90%; chưa đủ kỳ/);
  assert.equal(earlyWarning({ ...input, targetValue: 60 }, { ...result, currentValue: 64 }).level, 'ON_TRACK');
});
test('nhận diện dạng chuỗi theo đơn vị và theo số liệu', () => {
  for (const unit of ['%', 'Tỷ lệ', 'điểm', 'DN/1.000 dân', 'triệu đồng/người']) assert.equal(seriesKind({ unit, kind: 'PLAN' }), 'LEVEL');
  for (const unit of ['tỷ đồng', 'vụ', 'lao động', 'cây']) assert.equal(seriesKind({ unit, kind: 'PLAN' }), 'CUMULATIVE');
  assert.equal(seriesKind({ unit: 'tỷ đồng', kind: 'SCORE' }), 'LEVEL');
  // Số hộ nghèo: kỳ đầu đã gần bằng kỳ gần nhất là chỉ số mức; số vụ tăng dần từ 0 là lũy kế.
  assert.equal(seriesKind({ unit: 'hộ', kind: 'PLAN' }, [{ x: 0.25, y: 60 }, { x: 0.75, y: 50 }]), 'LEVEL');
  assert.equal(seriesKind({ unit: 'vụ', kind: 'PLAN' }, [{ x: 0.25, y: 10 }, { x: 0.75, y: 32 }]), 'CUMULATIVE');
});
test('thời điểm hiệu lực của số liệu: hết kỳ báo cáo nhưng không muộn hơn lúc gửi', () => {
  assert.equal(valueTime({ at: new Date('2026-10-05T02:00:00Z'), periodKey: '2026-M09' }).toISOString(), '2026-09-30T16:59:59.999Z');
  assert.equal(valueTime({ at: new Date('2026-09-15T02:00:00Z'), periodKey: '2026-M09' }).toISOString(), '2026-09-15T02:00:00.000Z');
  assert.equal(valueTime({ at: new Date('2026-09-15T02:00:00Z'), periodKey: null }).toISOString(), '2026-09-15T02:00:00.000Z');
});
test('khoảng dự báo theo phương pháp trôi chứa giá trị dự báo và rộng dần về cuối kỳ', () => {
  const increments = [10, 12, 8, 11, 9, 13, 10, 9, 12], values = increments.map((_, i) => increments.slice(0, i + 1).reduce((a, b) => a + b, 0));
  const result = projectValue(monthly(values), new Date('2026-10-10T03:00:00Z'));
  assert.ok(result.interval); assert.ok(result.interval!.lower < result.projectedValue && result.projectedValue < result.interval!.upper);
  const future = result.series.filter(row => row.predicted !== null);
  assert.equal(future[0].upper! - future[0].lower!, 0); assert.ok(future.at(-1)!.upper! - future.at(-1)!.lower! > future[3].upper! - future[3].lower!);
  assert.equal(tCritical(1), 12.706); assert.equal(tCritical(2), 4.303); assert.equal(tCritical(200), 1.96);
});
test('mức cảnh báo theo giá trị dự báo và khoảng dự báo', () => {
  const plan = { targetValue: 100, direction: 'HIGHER_IS_BETTER', unit: 'tỷ đồng' }, at = (projectedValue: number, lower: number, upper: number) => ({ projectedValue, currentValue: 50, interval: { lower, upper }, trend: true });
  assert.equal(earlyWarning(plan, at(110, 101, 120)).level, 'ON_TRACK');
  assert.equal(earlyWarning(plan, at(105, 90, 120)).level, 'WATCH');
  const miss = earlyWarning(plan, at(95, 80, 110)), certain = earlyWarning(plan, at(95, 80, 99));
  assert.equal(miss.level, 'MISS'); assert.doesNotMatch(miss.text, /cả khoảng/); assert.match(certain.text, /cả khoảng dự báo đều không đạt/);
  assert.match(miss.text, /Dự báo cuối kỳ 95 tỷ đồng, thấp hơn mức giao 100 tỷ đồng/); assert.ok(Math.abs(miss.gap - 0.05) < 1e-9);
});
test('xếp cảnh báo: không đạt trước, cần theo dõi sau; cùng mức thì thiếu nhiều hơn đứng trước', () => {
  const row = (level: EarlyWarning['level'], gap: number, probability = 0.5) => ({ warning: { level, label: '', text: '', gap }, probability });
  const sorted = [row('ON_TRACK', -0.5), row('WATCH', 0.1), row('MISS', 0.05), row('MISS', 0.3)].sort(compareWarning);
  assert.deepEqual(sorted.map(item => `${item.warning.level}:${item.warning.gap}`), ['MISS:0.3', 'MISS:0.05', 'WATCH:0.1', 'ON_TRACK:-0.5']);
});
