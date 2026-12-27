import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import type { Procedure } from '../types';
import { planFor, progress, situational } from './dossier';
import { houseChoice, houseReason, reviewGroups, validGroups } from './groupReview';
import { openBackup, saveBackup } from './backup';
import versions from './groupVersions.json';
import data from './paperEvidence.json';

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const baseline: { possibleCases: string[]; noPaper: string[] } = json('scripts/procedures/review-baseline.json');
const { items }: { items: Procedure[] } = JSON.parse(gunzipSync(readFileSync('apps/api/data/procedures/catalog.json.gz')).toString());
const lookup = (code: string) => items.find(i => i.code === code)!;

test('826 mã gốc giữ đúng thứ tự, giấy tờ chung, các bước và các nhóm được kết hợp', () => {
  assert.deepEqual(Object.keys(versions).sort(), baseline.possibleCases);
  const totals = { one: 0, combine: 0, steps: 0, proxies: 0 };
  for (const code of baseline.possibleCases) {
    const item = lookup(code);
    const base = planFor(item, null, 'paper');
    const review = base.review!;
    assert(review && !base.outdated, code);
    totals[review.mode]++;
    const sections = review.sections;
    assert.deepEqual(sections.map(s => s.index), item.detail!.dossiers.flatMap((g, i) => g.documents.length ? [i] : []));
    const changed = structuredClone(item);
    changed.detail!.dossiers[sections.at(-1)!.index].documents[0].name += ' sửa đổi';
    assert(!reviewGroups(changed));
    assert(planFor(changed, null, 'paper').outdated);
    if (review.mode === 'one') {
      assert.equal(base.rows.length, 0);
      assert.equal(base.groupOptions.length, 2);
      for (const option of base.groupOptions) {
        const rows = planFor(item, option.index, 'paper').rows;
        const expected = sections.filter(s => s.role === 'fixed' || s.index === option.index);
        assert.deepEqual([...new Set(rows.map(r => r.group))], expected.map(s => s.index), code);
        assert(rows.length > 0);
      }
    } else if (review.mode === 'steps') {
      assert.equal(new Set(base.rows.map(r => r.group)).size, sections.length);
      assert(sections.every(s => s.role === 'fixed'));
    } else {
      if (review.proxies) totals.proxies++;
      const selected = sections.map(s => s.index).filter(n => !review.proxies?.includes(n));
      const variation = (included: number[]) => ({
        version: review.version, included, reason: included.length === sections.length ? '' : 'Kiểm tra điều kiện',
      });
      const variants = [selected, ...sections.map(s => review.proxies?.includes(s.index)
        ? [...selected, s.index].sort((a, b) => a - b) : selected.filter(i => i !== s.index))];
      for (const [idx, indices] of variants.entries()) {
        const choice = variation(indices);
        const valid = validGroups(review, choice);
        if (!idx || idx && review.proxies?.includes(sections[idx - 1].index)) assert(valid, code);
        if (idx && sections[idx - 1].role === 'fixed') assert(!valid);
        const projected = planFor(item, null, 'paper', choice);
        assert.equal(!!projected.scope, valid);
        const expected = base.rows.filter(r => !valid || indices.includes(r.group));
        assert.deepEqual(projected.rows.map(r => r.key), expected.map(r => r.key), code);
        assert(projected.rows.length > 0, code);
      }
    }
  }
  assert.deepEqual(totals, { one: 116, combine: 708, steps: 2, proxies: 30 });
});

test('không chấp nhận hai người được ủy quyền, bỏ hồ sơ chính, thiếu lý do hay chỉ có hồ sơ tài chính', () => {
  const r = reviewGroups(lookup('2.000575'))!;
  const v = { version: r.version, included: [0, 16], reason: 'Mất bản giấy, nộp qua bưu chính' };
  assert(validGroups(r, v));
  for (const included of [[], [15], [0, 14, 15], [0, 0], [0, 20], [0, 0.5], [-1], [16, 0]]) {
    assert(!validGroups(r, { ...v, included }));
  }
  assert(!validGroups(r, { ...v, reason: '  ' }));
  assert(!validGroups(r, { ...v, version: r.version + 1 }));
  const other = reviewGroups(lookup('1.117340'))!;
  assert(!validGroups(other, { ...v, version: other.version, included: [3] }));
  assert(validGroups(other, { ...v, version: other.version, included: [0, 3] }));
  const plan = planFor(lookup('2.000575'), null, 'paper', v);
  assert(plan.rows.some(r => r.group === 16 && !r.canSkip));
  assert(plan.scope?.detail.at(-1)?.includes(v.reason));
  assert(!progress(plan.rows, { '0-0': { status: 'skipped', reason: 'bỏ qua', files: [] },
    '16-0': { status: 'paper', files: [] } }).ready);
});

test('mở lại đúng phạm vi và yêu cầu kiểm tra lại nếu nhóm đã loại thay đổi', async () => {
  const item = lookup('2.000575');
  const groups = { version: reviewGroups(item)!.version, included: [0, 16], reason: 'Nộp qua đơn vị bưu chính' };
  const password = 'mật khẩu thử nghiệm 01';
  const file = await saveBackup({ item, caseId: null, groups, channel: 'paper',
    dossier: { '0-0': { status: 'paper', files: [] } } }, password);
  assert(!Buffer.from(await file.arrayBuffer()).includes(groups.reason));
  const next = await openBackup(file, password, async () => item);
  assert.deepEqual(next.groups, groups);
  assert.equal(next.dossier['0-0'].status, 'recheck');
  const revised = structuredClone(item);
  revised.detail!.dossiers[1].name += ' mới';
  await assert.rejects(openBackup(file, password, async () => revised), /thay đổi/);
});

test('111 mục có ghi vết, chỉ dùng đúng phiên bản và chặn kết luận khi thiếu căn cứ', () => {
  assert.deepEqual(Object.keys(data).sort(), baseline.noPaper);
  const counts: Record<string, number> = {};
  for (const code of baseline.noPaper) {
    const item = lookup(code);
    const base = planFor(item, null, 'paper');
    const entry = base.evidence!;
    assert(entry && entry.note.trim() && entry.location.trim(), code);
    assert.match(entry.source, /^https:\/\/(?:(?:[a-z0-9-]+\.)+gov\.vn|(?:www\.)?evn\.com\.vn|luatvietnam\.vn)\//i);
    counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    const updated = structuredClone(item);
    updated.detail!.legalBases.reverse();
    updated.detail!.results.reverse();
    assert(planFor(updated, null, 'paper').evidence);
    updated.detail!.steps.push('Có thay đổi');
    assert(!planFor(updated, null, 'paper').evidence);
    const newList = structuredClone(item);
    newList.detail!.dossiers = [{ name: 'Mới', documents: [{ name: 'Giấy tờ cập nhật', original: 1, copy: 0 }] }];
    const current = planFor(newList, null, 'paper');
    assert(!current.evidence && current.outdated);
    assert.equal(current.rows[0].label, 'Giấy tờ cập nhật');
    const cases = entry.cases ?? [];
    assert.equal(base.groupOptions.length, cases.length);
    for (const choice of cases.length ? cases.map((_, i) => i + 1) : [null]) {
      const plan = planFor(item, choice, 'paper');
      const expected = [...entry.papers, ...(choice ? cases[choice - 1].papers : [])];
      assert.equal(plan.rows.length, expected.length, code);
      assert(plan.rows.every(r => r.group === 0 || r.group === choice));
      const prepared = Object.fromEntries(plan.rows.map(r => [r.key, { status: 'paper' as const, files: [], choice: r.alternatives ? 0 : undefined }]));
      assert.equal(progress(plan.rows, prepared).ready, entry.status === 'listed' && !!expected.length);
      if (entry.status === 'listed' && !expected.length) assert(code === '3.000670' && choice === 2);
    }
  }
  assert.deepEqual(counts, { listed: 57, partial: 19, unspecified: 28, transfer: 2, replaced: 2, unresolved: 3 });
});
test('Hà Tĩnh tách năm giấy tờ thay thế khỏi hai mục chung. Sơn La giữ điều kiện hộ chiếu', () => {
  for (const id of [1, 5, 6]) {
    const rows = planFor(lookup('1.116228'), id, 'paper').rows;
    assert.deepEqual(rows.filter(r => !r.group).map(r => r.canSkip), [false, false]);
    const pick = rows.find(r => r.alternatives)!;
    assert.equal(pick.alternatives?.length, 5);
    assert(pick.alternatives?.every(option => option.label.startsWith('Bản sao')));
    assert(!pick.blocked);
  }
  const loan = planFor(lookup('1.117128'), null, 'paper');
  assert.deepEqual(loan.rows.map(row => row.canSkip), [false, true, false, false, true]);
});

test('chủ nhà xin sửa hoặc xây nhà có danh sách riêng, không lẫn giấy tờ của dự án', async () => {
  for (const [code, count] of [['1.013229', 4], ['1.013225', 3]] as const) {
    const item = lookup(code);
    const groups = houseChoice(reviewGroups(item)!)!;
    const plan = planFor(item, null, 'paper', groups);
    assert.equal(plan.scope?.title, houseReason);
    assert.equal(plan.rows.length, count);
    assert.match(plan.rows[0].label, /^Đơn đề nghị cấp giấy phép xây dựng/);
    assert(!plan.rows.some(r => /phê duyệt dự án|BIM/.test(r.label)));
    assert(plan.rows.some(r => /an toàn cho công trình liền kề/.test(r.label)));
    assert(!plan.rows.some(situational));
    const reopened = await openBackup(await saveBackup({ item, caseId: null, channel: 'paper', groups,
      dossier: { '0-1': { status: 'skipped', files: [], reason: 'Đã có dữ liệu đất đai' } } }, 'Mật khẩu kiểm thử 9!'), 'Mật khẩu kiểm thử 9!', async () => item);
    assert.deepEqual(reopened.groups, groups);
  }
  assert(!houseChoice(reviewGroups(lookup('2.000575'))!));
});
