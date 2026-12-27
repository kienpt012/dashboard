import assert from 'node:assert/strict';
import test from 'node:test';
import { consistencyIssues } from './consistency';
import { errorFor, groups, type Template, type Values } from './model';
import { mergeValues } from './word';

const field = (id: Template, v: Values, key: string) => groups(id, v).flatMap(g => g.fields).find(f => f.key === key);
const fault = (id: Template, v: Values, key: string) => {
  const found = field(id, v, key);
  assert(found, key);
  return errorFor(id, found, v) ?? consistencyIssues(id, v, groups(id, v)).get(key);
};

test('tờ khai hộ tịch nhận ngày sinh, ngày mất và ngày đăng ký chỉ có năm hoặc tháng', () => {
  const death = { subjectDate: '1930', deathDate: '1998-05', regDate: '1998' };
  for (const id of [3, 16] as const) {
    for (const key of Object.keys(death)) assert.equal(fault(id, death, key), undefined, key);
    const out = mergeValues(id, death);
    assert.equal(out.subjectDate, '1930');
    assert.equal(out.deathDate, 'ngày …… tháng 05 năm 1998');
    assert.equal(out.regDate, 'ngày …… tháng …… năm 1998');
  }
  const child = mergeValues(14, { role: 'Bản thân', applicantDate: '1962' });
  assert.equal(child.childDate, '1962');
  assert.equal(child.childWords, 'Năm một nghìn chín trăm sáu mươi hai');
});

test('ngày không đủ vẫn bị báo khi sai hoặc chắc chắn trái thứ tự', () => {
  for (const value of ['195', '1950-13', '1799', '2999', '1950-02-30']) assert(fault(3, { subjectDate: value }, 'subjectDate'), value);
  assert(fault(3, { subjectDate: '1960', deathDate: '1959' }, 'deathDate'));
  assert(fault(16, { deathDate: '1985-06', regDate: '1985-05' }, 'regDate'));
  assert.equal(fault(16, { deathDate: '1985-06-10', regDate: '1985' }, 'regDate'), undefined);
  assert(fault(1, { childDate: '2026-12-02', motherDate: '2026' }, 'motherDate'));
  assert.equal(fault(1, { childDate: '2026-12-02', motherDate: '1995' }, 'motherDate'), undefined);
  assert(fault(15, { wifeDate: '1960', regDate: '1959-12' }, 'regDate'));
});

test('chỉ có năm sinh thì vẫn khai nơi cư trú theo chú thích (2) dù có số định danh', () => {
  const number = '000000000001';
  assert(field(3, { subjectId: number, subjectDate: '1930' }, 'subjectAddress'));
  assert(!field(3, { subjectId: number, subjectDate: '1930-01-01' }, 'subjectAddress'));
});

test('mẫu cư trú và hộ chiếu vẫn cần đủ ngày, tháng, năm', () => {
  assert(fault('ct01', { applicantDate: '1950' }, 'applicantDate'));
  assert(fault('tk01', { fatherDate: '1950' }, 'fatherDate'));
});
