import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFeedback } from './routing';

const unit = { id: 'kt', name: 'Phòng Kinh tế, Hạ tầng và Đô thị', isActive: true };
test('Chỉ chọn khi đúng một đơn vị hoạt động phù hợp', () => {
  const match = routeFeedback('Môi trường', [unit]);
  assert.equal(match.category, 'ENVIRONMENT');
  assert.equal(match.department?.id, 'kt');
  assert.equal(routeFeedback('Môi trường', [{ ...unit, isActive: false }]).department, undefined);
  assert.equal(routeFeedback('Giao thông', [unit, { ...unit, id: 'b' }]).department, undefined);
});
test('Giữ nhãn rộng cho cán bộ tự phân loại', () => {
  for (const label of ['Khác', 'Văn hóa, xã hội, an sinh', 'Y tế, an toàn thực phẩm', 'constructor']) {
    assert.equal(routeFeedback(label, [unit]).category, undefined);
  }
});
