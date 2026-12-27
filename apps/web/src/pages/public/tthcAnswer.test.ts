import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMarkdown } from '../../lib/markdown';
import { formatAnswer } from './tthcAnswer';

test('Tách giấy tờ, trình tự và lưu ý thành từng dòng', () => {
  for (const [source, count] of [
    ['Hồ sơ:\r\n1. Tờ khai (1 bản chính)\r\n2. Giấy chứng sinh\nLưu ý: mang bản gốc.', 4],
    ['Hồ sơ: 1) Tờ khai 2) Giấy chứng sinh', 3],
    ['Trình tự: Bước 1: Nộp hồ sơ. Bước 2: Nhận kết quả.', 3],
    ['**Bước 1:** Nộp hồ sơ.\n**Bước 2:** Nhận kết quả.', 2],
  ] as const) {
    assert.equal(parseMarkdown(formatAnswer(source)).length, count, source);
  }
});

test('Giữ danh sách gạch đầu dòng, số tiền và tham chiếu', () => {
  const [list] = parseMarkdown(formatAnswer('- Tờ khai\n- Hộ chiếu'));
  assert.ok(list.type === 'list' && list.items.length === 2);
  const text = 'Lệ phí 10.000 đồng theo Điều 2. Nộp tại quầy 1.';
  assert.equal(formatAnswer(text), text);
});
