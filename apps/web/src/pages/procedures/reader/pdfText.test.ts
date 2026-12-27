import assert from 'node:assert/strict';
import test from 'node:test';
import { findMatches } from './pdfText';

const text = (str: string, hasEOL = false) => ({ str, hasEOL });

test('Tìm cụm từ Unicode qua dòng và nhiều đoạn chữ PDF, giữ vị trí gốc', () => {
  const first = 'Điều '.normalize('NFD');
  const parts = [text('🇻🇳 '), text(first), text('m'), text('ột', true), text('Thủ'), text(' tục  ')];
  const { matches } = findMatches(4, parts, 'dieu  mot   THU TUC', 10);
  assert.equal(matches.length, 1);
  const raw = parts.map(t => t.str).join('');
  assert.equal(matches[0].page, 4);
  assert.equal(raw.slice(matches[0].start, matches[0].end), first + 'mộtThủ tục');
});

test('Tìm ở đúng ranh giới từ và không đưa ngoặc hoặc dấu chấm thành phép so khớp', () => {
  const parts = [text(' 123. (Điều 1)    Điều 2')];
  assert.equal(findMatches(1, parts, '123X', 10).matches.length, 0);
  assert.equal(findMatches(1, parts, '(dieu 1)', 10).matches.length, 1);
  assert.equal(findMatches(1, parts, 'dieu', 1).matches.length, 1);
  assert.equal(findMatches(1, parts, 'dieu', 10).matches.length, 2);
});

test('Tệp quét thiếu chữ và từ khóa rỗng không tạo kết quả giả', () => {
  assert.deepEqual(findMatches(1, [{ type: 'beginMarkedContent' }, text(' ')], 'a', 4), { matches: [], hasText: false });
  assert.deepEqual(findMatches(2, [text('Tài liệu')], '  ', 4), { matches: [], hasText: true });
});
