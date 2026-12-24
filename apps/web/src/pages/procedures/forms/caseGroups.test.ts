import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { Procedure } from '../types';
import { authorizationGroups, caseGroups, caseLabels, catalogueVersion, reviewedCase } from './caseGroups';
import { scenario } from './scenarios';

const { items }: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString());
const lookup = (code: string) => items.find(i => i.code === code)!;

test('nhóm trường hợp khớp thứ tự nguồn và chỉ chọn các nhóm thực sự có giấy tờ', () => {
  let total = 0;
  const mapped = items.filter(item => caseGroups(item).size);
  assert.equal(mapped.length, 33);
  for (const item of mapped) {
    const groups = item.detail!.dossiers;
    const choices = [...caseGroups(item)];
    const labels = caseLabels(item);
    assert(choices.length >= 2, item.code);
    assert.deepEqual(choices, groups.flatMap((g, i) => g.documents.length ? [i] : []), item.code);
    assert.deepEqual(choices, [...labels.keys()]);
    assert.equal(new Set(labels.values()).size, choices.length);
    assert.equal(authorizationGroups(item).size, 0);
    total += choices.length;
  }
  assert.equal(total, 75);
  const vehicle = lookup('1.115971');
  assert.deepEqual([...caseGroups(vehicle)], [0, 1]);
  assert.match(vehicle.detail!.dossiers[2].name, /ngoại giao/);
  assert.match(caseLabels(lookup('1.012786')).get(1)!, /Trang bổ sung/);
  assert.match(caseLabels(lookup('1.012787')).get(1)!, /nhận chuyển nhượng/);
});

test('ủy quyền chỉ lọc bốn hình thức nộp bổ sung, giữ giấy tờ chung ở nhóm 0', () => {
  const mapped = items.filter(item => authorizationGroups(item).size);
  assert.equal(mapped.length, 10);
  for (const item of mapped) {
    const groups = item.detail!.dossiers;
    const auth = authorizationGroups(item);
    assert.deepEqual([...auth.keys()], [1, 2, 3, 4]);
    assert.equal(groups.length, 5);
    assert(groups[0].documents.length && !auth.has(0));
    assert.match(groups[1].name, /ủy quyền cho cá nhân/i);
    assert.match(groups[2].name, /ủy quyền cho tổ chức/i);
    assert.match(groups[3].name, /dịch vụ bưu chính công ích/i);
    assert.match(groups[4].name, /dịch vụ bưu chính không phải là bưu chính công ích/i);
    assert.deepEqual(groups.slice(1).map(g => g.documents.length), [1, 2, 1, 2]);
  }
  assert.equal(lookup('1.001612').detail!.dossiers[0].documents.length, 2);
});

test('từng lựa chọn chỉ giữ nhóm đã chọn và mọi nhóm dùng chung, kể cả khi tự nộp', () => {
  for (const item of items.filter(i => reviewedCase(i.code))) {
    const source = item.detail!.dossiers;
    const exclusive = caseGroups(item);
    const authorized = authorizationGroups(item);
    const options = exclusive.size ? [...exclusive] : [-1, ...authorized.keys()];
    const initial = scenario(item, null);
    assert.deepEqual(initial.choices.map(choice => choice.index), options, item.code);
    assert(!source.some((_, i) => initial.applies(i)), item.code);
    for (const option of options) {
      const selected = scenario(item, option);
      for (const i of source.keys()) {
        const shared = !exclusive.has(i) && !authorized.has(i);
        assert.equal(selected.applies(i), shared || i === option, item.code + ' / ' + option + ' / ' + i);
      }
    }
  }
});

test('không tách các hồ sơ có nhóm chồng lấn, giấy tờ xuất trình hay nhiều loại thay đổi cùng lúc', () => {
  for (const code of ['3.000346', '1.001765', '1.000894', '2.000575', '2.000720', '1.001308', '1.014632']) {
    const item = lookup(code);
    assert(!caseGroups(item).size && !authorizationGroups(item).size, code);
  }
});

test('không áp dụng cấu hình cũ sau khi nội dung, thứ tự hoặc số lượng trong nguồn thay đổi', () => {
  assert(!reviewedCase('constructor'));
  assert(!reviewedCase('2.000575'));
  for (const code of ['1.012786', '1.001612']) {
    const item = lookup(code);
    assert(reviewedCase(item.code));
    assert.equal(catalogueVersion({ ...item, detail: undefined }), -1);
    assert(catalogueVersion(item) >= 0);
    const select = code === '1.012786' ? caseGroups : authorizationGroups;
    assert(select(item).size);
    assert(!select({ ...item, detail: undefined }).size);
    assert(!select({ ...item, name: item.name + ' thay đổi' }).size);
    assert(!select({ ...item, id: lookup('1.115971').id }).size);
    assert(!select({ ...item, code: 'constructor' }).size);
    const latest = structuredClone(item);
    const detail = latest.detail!;
    detail.fetchedAt = '2030-01-01';
    assert.equal(catalogueVersion(latest), catalogueVersion(item));
    assert(select(latest).size);
    detail.dossiers.reverse();
    assert(!select(latest).size);
    detail.dossiers.reverse();
    const first = detail.dossiers[0].documents[0];
    first.original = 99;
    assert(!select(latest).size);
    first.original = item.detail!.dossiers[0].documents[0].original;
    first.name += ' mới';
    assert(!select(latest).size);
  }
});
