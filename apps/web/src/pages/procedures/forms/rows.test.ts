import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { fillWord, parseForm } from './engine';
import type { Values } from './model';

const root = fileURLToPath(new URL('../../../../../api/data/forms', import.meta.url));

/** Các dòng của tệp Word đã điền: chữ, dấu tab viết là → và số mốc chấm. */
async function lines(id: string, values: Values) {
  const dir = join(root, id, readdirSync(join(root, id))[0]);
  const form = parseForm(JSON.parse(readFileSync(join(dir, 'form.json'), 'utf8')));
  const filled = await fillWord(form, Uint8Array.from(readFileSync(join(dir, 'template.docx'))).buffer, values);
  const xml = await (await JSZip.loadAsync(filled)).file('word/document.xml')!.async('string');
  return Array.from(xml.matchAll(/<w:p[ >](?:(?!<w:p[ >])[\s\S])*?<\/w:p>/g), ([p]) => ({
    text: p.replace(/<w:tab\/>/g, '→').replace(/<[^>]+>/g, ''), stops: p.match(/<w:tab w:val="left" w:leader="dot"/g)?.length ?? 0,
  }));
}
const starting = async (id: string, values: Values, label: string) => (await lines(id, values)).find(line => line.text.startsWith(label))!;
const study = { selfName: 'Kpă Mẫu Thử', className: 'Quản lý công nghiệp chất lượng cao 02', course: '2023 - 2027', faculty: 'Kinh tế' };

test('dòng nhiều ô viết nối tiếp khi nội dung dài quá chỗ của ô, chỉ còn hàng chấm cuối', async () => {
  const { text, stops } = await starting('hp-3', study, 'Lớp:');
  assert.equal(text.trimEnd(), 'Lớp: Quản lý công nghiệp chất lượng cao 02   Khóa: 2023 - 2027   Khoa: Kinh tế→');
  assert.equal(stops, 1);
});

test('ô bỏ trống nằm giữa dòng vẫn có hàng chấm để ghi tay', async () => {
  const { text } = await starting('hp-3', { ...study, course: '' }, 'Lớp:');
  assert.match(text, /cao 02 {3}Khóa: ………/);
  assert.match(text, /Khoa: Kinh tế→/);
});

test('dòng vừa chỗ và dòng để trống giữ nguyên hàng chấm từng ô như mẫu in', async () => {
  for (const values of [{}, { ...study, className: 'K17', course: '2023', faculty: 'Luật' }] as Values[]) {
    const { text, stops } = await starting('hp-3', values, 'Lớp:');
    assert.equal(text.split('→').length, 4);
    assert.equal(stops, 3);
  }
});

test('thư điện tử dài của hộ kinh doanh không đẩy ô trang tin ra ngoài giấy', async () => {
  const dir = join(root, 'hkd-1', readdirSync(join(root, 'hkd-1'))[0]);
  const [sample] = JSON.parse(readFileSync(join(dir, 'samples.json'), 'utf8')) as Values[];
  const { text, stops } = await starting('hkd-1', { ...sample, officeEmail: 'hokinhdoanhthunghiem.laithieu@example.vn' }, 'Thư điện tử');
  assert.match(text, /hokinhdoanhthunghiem\.laithieu@example\.vn {2}Website/);
  assert.equal(stops, 1);
});
