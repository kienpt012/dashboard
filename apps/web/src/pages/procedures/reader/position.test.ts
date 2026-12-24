import assert from 'node:assert/strict';
import test from 'node:test';
import { clearLocation, headingKey, shareParams } from './position';

test('đánh dấu chương và điều, phân biệt cả tiêu đề lặp trong cùng một văn bản', () => {
  const seen = new Map<string, number>();
  const headers = ['', 'Chương IV', 'Điều 14. Khai sinh', 'Điều 14a. Bổ sung', 'ĐIỀU 14: Phụ lục'];
  assert.deepEqual(headers.map(label => headingKey(label, seen)), ['', 'chuong-iv', 'dieu-14', 'dieu-14a', 'dieu-14-2']);
});

test('chỉ chia sẻ tệp và vị trí hợp lệ, bỏ tọa độ cũ khi đổi văn bản', () => {
  const page = shareParams('cp-1', 1, 62, true);
  assert.equal(page.toString(), 'luat=1&van-ban=cp-1&tep=2&trang-pdf=62');
  assert.equal(shareParams('cp-1', -1, 'dieu-14', true).toString(), 'luat=1&van-ban=cp-1&tep=chu&muc=dieu-14');
  assert.equal(shareParams('cp-1', -1, 'ten&ho-so=abc', false).toString(), 'luat=1&van-ban=cp-1');
  page.set('can-cu', 'ABC');
  clearLocation(page);
  assert.equal(page.toString(), 'luat=1&van-ban=cp-1&can-cu=ABC');
});
