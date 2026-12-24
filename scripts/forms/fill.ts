import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate, fillWord, parseForm } from '../../apps/web/src/pages/procedures/forms/engine';

/** Điền các bộ dữ liệu giả của từng mẫu ra tệp Word để in thử và đối chiếu bằng mắt. */
async function main(target?: string, only?: string) {
  if (!target) throw new Error('Cách dùng: npm run forms:fill -- <thư mục kết quả> [mã mẫu]');
  const root = join(__dirname, '../../apps/api/data/forms');
  mkdirSync(target, { recursive: true });
  for (const id of readdirSync(root)) for (const version of readdirSync(join(root, id))) {
    if (only && id !== only) continue;
    const dir = join(root, id, version);
    const form = parseForm(JSON.parse(readFileSync(join(dir, 'form.json'), 'utf8')));
    const samples: Record<string, string>[] = JSON.parse(readFileSync(join(dir, 'samples.json'), 'utf8'));
    const template = Uint8Array.from(readFileSync(join(dir, 'template.docx'))).buffer;
    for (const [i, values] of [{}, ...samples].entries()) {
      const name = [id, version, i || 'trong'].join('-') + '.docx';
      writeFileSync(join(target, name), Buffer.from(await fillWord(form, template, values)));
      console.log(name, 'còn', evaluate(form, values).issues.length, 'mục');
    }
  }
}

main(...process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
