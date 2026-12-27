import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidatePlan } from './format';

test('ô kế hoạch giữ ngưỡng và không lặp phần trăm', () => {
  assert.equal(candidatePlan({ targetText: '> 80%', unit: '%', targetValue: 80 }), '> 80%');
  assert.equal(candidatePlan({ targetText: '≥50', unit: '%', targetValue: 50 }), '≥50 %');
  assert.equal(candidatePlan({ targetText: '96,88', unit: '%' }), '96,88 %');
  assert.equal(candidatePlan({ targetText: '100% (1.133 tỷ đồng)', unit: '%' }), '100% (1.133 tỷ đồng)');
});

test('ô kế hoạch bằng chữ và số 0 không mất khi hiển thị', () => {
  const text = 'Chuẩn bị đầu tư để đến năm 2030 phát triển 02 ha';
  assert.equal(candidatePlan({ targetText: text, unit: 'Ha', targetValue: null }), text);
  assert.equal(candidatePlan({ targetValue: 0, unit: 'Vụ' }), '0 Vụ');
  assert.equal(candidatePlan({ targetValue: null }), '—');
});
