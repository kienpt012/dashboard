import type { Prisma, ProcedureLevel } from '@prisma/client';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { audit, SYSTEM_ACTOR } from '../access';
import type { MappedForm } from '../procedure-forms';
import type { ProcedureCatalog } from '../procedures-source';
import { identity } from './parse';
import type { Relation } from './relations';
import { alertRoles, type Tx, vietnamTime } from './shared';
import { dueAfter } from './workdays';

const data = join(__dirname, '../../data');
const DAYS: Record<'LOCK' | 'VERIFY' | 'URGENT', number> = { LOCK: 1, VERIFY: 2, URGENT: 2 };
const order: ProcedureLevel[] = ['LOCK', 'URGENT', 'VERIFY', 'NORMAL', 'AUTO'];

type Basis = { code: string; name: string };
type Essential = { code: string; name: string; bases: Basis[] };
type FormSource = { id: string; version: string; title: string; code: string; known: string; procedures: string[] };
export type Watch = { procedures: Essential[]; forms: FormSource[] };
export type ChangeField = {
  field: 'legalBases' | 'forms'; action: Relation['action']; level: keyof typeof DAYS; code: string; form?: string; evidence: string;
  by: { source: string; sourceId: string; code: string; title: string; issued: string; effective: string | null; url: string };
};

let loaded: Promise<Watch> | undefined;
/** Căn cứ pháp lý của thủ tục trong nhóm phường và văn bản ban hành các mẫu đang dùng. Tệp đi kèm bản cài nên chỉ đọc một lần. */
export function loadWatch() {
  return loaded ??= readWatch().catch(error => { loaded = undefined; throw error; });
}

async function readWatch(): Promise<Watch> {
  const everyday = JSON.parse(await readFile(join(data, 'ward/everyday.json'), 'utf8')) as Record<string, unknown>;
  const catalog = JSON.parse((await promisify(gunzip)(await readFile(join(data, 'procedures/catalog.json.gz')))).toString('utf8')) as ProcedureCatalog;
  const procedures = catalog.items.filter(item => item.code in everyday)
    .map(item => ({ code: item.code, name: item.name, bases: item.detail?.legalBases ?? [] }));
  const mapped = JSON.parse(await readFile(join(data, 'mapped-forms.json'), 'utf8')) as MappedForm[];
  const forms: FormSource[] = mapped.map(({ id, version, title, issuedBy, procedures }) =>
    ({ id, version, title, code: issuedBy.code, known: JSON.stringify(issuedBy), procedures }));
  const root = join(data, 'forms');
  for (const id of existsSync(root) ? await readdir(root) : []) {
    for (const version of await readdir(join(root, id)).catch(() => [])) {
      const file = join(root, id, version, 'form.json');
      if (!existsSync(file)) continue;
      const form = JSON.parse(await readFile(file, 'utf8'));
      if (form.validTo || !form.issuedBy?.code) continue;
      forms.push({ id: form.id, version: form.version, title: form.title, code: form.issuedBy.code, known: JSON.stringify(form.issuedBy),
        procedures: (form.uses ?? []).map((use: { procedure: string }) => use.procedure) });
    }
  }
  return { procedures, forms };
}

const reference = /\d{1,5}\s*\/\s*(?:\d{4}\s*\/\s*)?[\p{L}][\p{L}\d.-]*(?:\/[\p{L}\d.-]+)*/gu;
const first = (value: string) => value.match(reference)?.[0].replace(/[.,-]+$/, '');
const dated = (key: string | undefined) => key && !key.includes('|') ? key : undefined;
const keyOf = (code: string | undefined) => code ? dated(identity(code, '')) : undefined;
/** Căn cứ của thủ tục ứng với số hiệu đã cho. */
export const citedBasis = (bases: Basis[], code: string) => bases.find(basis => keyOf(first(basis.code) ?? first(basis.name)) === keyOf(code));
/** Văn bản ban hành mẫu bị thay thế, bãi bỏ: mẫu phải ngừng tới khi có người rà. */
export const holdsForm = (item: ChangeField) => !!item.form && (item.level === 'LOCK' || item.level === 'URGENT');
const local = /-(?:qd-ubnd|nq-hdnd|ct-ubnd)$/;

type Notice = Prisma.LegalNoticeGetPayload<{ select: typeof noticeFields }>;
const noticeFields = { source: true, sourceId: true, code: true, title: true, issued: true, effective: true, url: true, relations: true } as const;

/** Các mục phải rà do văn bản mới, theo mã thủ tục. */
export function impacts(watch: Watch, notices: Notice[], now: Date) {
  const today = vietnamTime(now).toISOString().slice(0, 10);
  const bases = new Map<string, { procedure: Essential; name: string }[]>();
  const cited = new Map<string, Set<string>>();
  for (const procedure of watch.procedures) {
    const own = new Set<string>();
    for (const basis of procedure.bases) {
      const key = keyOf(first(basis.code) ?? first(basis.name));
      if (!key || own.has(key)) continue;
      own.add(key);
      bases.set(key, [...bases.get(key) ?? [], { procedure, name: basis.name }]);
    }
    cited.set(procedure.code, own);
  }
  const forms = new Map<string, FormSource[]>();
  for (const form of watch.forms) {
    const key = keyOf(form.code);
    if (key) forms.set(key, [...forms.get(key) ?? [], form]);
  }

  const result = new Map<string, ChangeField[]>();
  function put(code: string, item: ChangeField) {
    const rows = result.get(code) ?? [];
    const prior = rows.findIndex(row => identityOf(row) === identityOf(item));
    // Công báo và Cổng văn bản cùng đăng một văn bản: giữ bản xác định rõ hơn.
    if (prior < 0) rows.push(item);
    else if (order.indexOf(item.level) < order.indexOf(rows[prior].level)) rows[prior] = item;
    result.set(code, rows);
  }
  for (const { relations, ...by } of notices) {
    const own = keyOf(by.code);
    if (!own) continue;
    for (const link of (relations as { links?: Relation[] }).links ?? []) {
      const key = keyOf(link.code);
      // Số quyết định của địa phương trùng nhau giữa các tỉnh, chỉ nhận từ nguồn của Thành phố.
      if (!key || local.test(key) && by.source !== 'CITY') continue;
      for (const { procedure, name } of bases.get(key) ?? []) {
        if (cited.get(procedure.code)!.has(own)) continue;
        const level = link.action === 'CHECK' || local.test(key) && !/Hồ Chí Minh/iu.test(name) ? 'VERIFY' : 'URGENT';
        put(procedure.code, { field: 'legalBases', action: link.action, level, code: link.code, evidence: link.evidence, by });
      }
      for (const form of forms.get(key) ?? []) {
        if ([...form.known.matchAll(reference)].some(match => keyOf(match[0]) === own)) continue;
        const effective = by.effective?.split('/').reverse().join('-');
        const ends = link.action === 'REPLACE' || link.action === 'REPEAL';
        const level = !ends || !effective ? 'VERIFY' : effective <= today ? 'LOCK' : 'URGENT';
        // Giao việc rà cho các thủ tục của phường; cùng mẫu đó ở thủ tục nơi khác không sinh thêm việc trùng.
        const ward = form.procedures.filter(code => cited.has(code));
        for (const code of ward.length ? ward : form.procedures) {
          put(code, { field: 'forms', action: link.action, level, code: link.code, form: form.id + '@' + form.version, evidence: link.evidence, by });
        }
      }
    }
  }
  return result;
}

/** Khoá mẫu là việc mới dù trước đó đã rà khi văn bản chưa có hiệu lực. */
const identityOf = (row: ChangeField) => [row.field, keyOf(row.code), row.form ?? '', keyOf(row.by.code), row.level === 'LOCK' ? 'LOCK' : ''].join('|');

/** Mẫu chưa có trạng thái thì ngừng ngay; mẫu đã được rà và mở lại chỉ ngừng khi có tác động mới. */
async function holdForms(tx: Tx, items: ChangeField[], recorded: Set<string>) {
  const held = new Map<string, ChangeField[]>();
  for (const item of items) if (holdsForm(item)) held.set(item.form!, [...held.get(item.form!) ?? [], item]);
  for (const [form, causes] of held) {
    const [formId, formVersion] = form.split('@');
    const row = await tx.procedureFormState.findUnique({ where: { formId_formVersion: { formId, formVersion } } });
    const cause = row ? causes.find(item => !recorded.has(identityOf(item))) : causes[0];
    if (!cause || row && row.status !== 'ACTIVE') continue;
    const reason = 'Mẫu đang chờ rà soát theo văn bản ' + cause.by.code.slice(0, 60) + '.';
    await tx.procedureFormState.upsert({ where: { formId_formVersion: { formId, formVersion } }, create: { formId, formVersion, status: 'PENDING', reason },
      update: { status: 'PENDING', reason, version: { increment: 1 } } });
    await audit(tx, SYSTEM_ACTOR, { action: 'PROCEDURE_FORM_HELD', entityType: 'ProcedureFormState', entityId: form,
      metadata: { formId, formVersion, level: cause.level, fromStatus: 'ACTIVE', toStatus: 'PENDING', reason } });
  }
}

/** Mỗi thủ tục có tối đa một việc đang mở do văn bản; chạy lại không sinh thêm. */
export async function openChanges(tx: Tx, watch: Watch, now: Date) {
  const current = await tx.procedureVersion.findMany({ where: { active: true, code: { in: watch.procedures.map(row => row.code) } }, select: { code: true, detail: true } });
  const updated = new Map(current.map(row => [row.code, (row.detail as { legalBases?: Basis[] }).legalBases]));
  const procedures = watch.procedures.map(row => ({ ...row, bases: updated.get(row.code) ?? row.bases }));
  const notices = await tx.legalNotice.findMany({ where: { NOT: { relations: { path: ['links'], equals: [] } } }, select: noticeFields, orderBy: { id: 'asc' } });
  const found = impacts({ ...watch, procedures }, notices, now);
  if (!found.size) return 0;
  const names = new Map(procedures.map(row => [row.code, row.name]));
  const rows = await tx.procedureChange.findMany({ where: { code: { in: [...found.keys()] } } });
  const legal = rows.filter(row => Array.isArray(row.fields) && row.fields.length && row.fields.every(item => !!item && typeof item === 'object' && 'by' in item))
    .map(row => ({ ...row, fields: row.fields as unknown as ChangeField[] }));
  await holdForms(tx, [...found.values()].flat(), new Set(legal.flatMap(row => row.fields.map(identityOf))));
  const counts = { created: 0, added: 0 };
  let urgent = false;
  for (const [code, items] of found) {
    const known = legal.filter(row => row.code === code);
    const recorded = new Set(known.flatMap(row => row.fields.map(identityOf)));
    const fresh = items.filter(item => !recorded.has(identityOf(item)));
    if (!fresh.length) continue;
    const level = order.find(name => fresh.some(item => item.level === name)) as keyof typeof DAYS;
    urgent ||= level === 'LOCK';
    const dueAt = dueAfter(now, DAYS[level]);
    const open = known.find(row => row.status === 'OPEN');
    if (open) {
      await tx.procedureChange.update({ where: { id: open.id }, data: {
        fields: [...open.fields, ...fresh] as unknown as Prisma.InputJsonValue, version: { increment: 1 },
        level: order.indexOf(level) < order.indexOf(open.level) ? level : open.level, dueAt: open.dueAt && open.dueAt < dueAt ? open.dueAt : dueAt,
      } });
      counts.added++;
    } else {
      await tx.procedureChange.create({ data: { code, name: names.get(code) ?? code, level, dueAt, fields: fresh as unknown as Prisma.InputJsonValue } });
      counts.created++;
    }
  }
  const total = counts.created + counts.added;
  if (!total) return 0;
  const key = 'legal:' + now.toISOString();
  await alertRoles(tx, ['CLERK', 'MANAGER', 'ADMIN'], urgent ? 'Có mẫu tờ khai phải dừng dùng' : 'Có thủ tục cần rà vì văn bản mới', total + ' thủ tục cần đối chiếu căn cứ hoặc mẫu.', key);
  await audit(tx, SYSTEM_ACTOR, { action: 'PROCEDURE_CHANGES_OPENED', entityType: 'ProcedureChange', entityId: key, metadata: { createdRows: counts.created, changedRows: counts.added } });
  return total;
}
