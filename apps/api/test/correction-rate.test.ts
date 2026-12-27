import assert from 'node:assert/strict';
import test from 'node:test';
import { correctionRates } from '../src/correction-rate';

test('Tỷ lệ phải sửa: chỉ tính đề xuất đã duyệt, bị loại tính riêng, chia theo nguồn', () => {
  const rates = correctionRates([
    { status: 'APPROVED', extractionMethod: 'LLM', editedFields: ['targetValue', 'unit'] },
    { status: 'APPROVED', extractionMethod: 'LLM', editedFields: [] },
    { status: 'APPROVED', extractionMethod: 'LLM', editedFields: ['frameworkId'] },
    { status: 'REJECTED', extractionMethod: 'LLM', editedFields: ['name'] },
    { status: 'PROPOSED', extractionMethod: 'LLM', editedFields: ['name'] },
    { status: 'APPROVED', extractionMethod: 'TABLE', editedFields: ['unit'] },
  ]);
  assert.equal(rates.all.approved, 4);
  assert.equal(rates.all.rejected, 1);
  assert.equal(rates.all.rejectedRate, 0.2);
  // Sửa khung chỉ tiêu (frameworkId) là phân loại, không phải lỗi trích xuất.
  assert.equal(rates.all.edited, 2);
  assert.equal(rates.all.fields.find(item => item.field === 'unit')?.count, 2);
  assert.equal(rates.all.fields.find(item => item.field === 'name')?.count, 0);
  const llm = rates.byMethod.find(item => item.method === 'LLM')!;
  assert.equal(llm.approved, 3);
  assert.equal(llm.editedRate, 0.333);
  assert.equal(llm.fields.find(item => item.field === 'targetValue')?.rate, 0.333);
  assert.ok(!rates.byMethod.some(item => item.method === 'RULE_BASED'));
});
