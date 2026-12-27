import type { CardScope, CitizenIdentity } from '../identity/card';
import { checkMapped, FormError, getTemplate } from './declarations';
import { applyCard, changeValue, evaluate, fillWord, only, type Declaration } from './engine';
import { applyIdentity, errorFor, formId, formSource, groups, passportSource, residenceSource, updateField, type Person, type Values } from './model';
import { reviewIssues } from './readiness';
import type { Field } from './schema';
import { fillTemplate } from './word';

type Shown = Pick<Field, 'key' | 'label' | 'choices' | 'hint' | 'wide' | 'allowFuture' | 'partial'> & {
  kind?: Field['kind']; needed?: boolean;
  /** Giá trị duy nhất của thủ tục đang mở, hiện dạng chữ. */
  fixed?: string;
};
type Section = {
  id: string; title: string; note?: string; collapsed?: boolean; fields: Shown[];
  person?: { key: string; scope: CardScope; addresses?: { key: string; label: string }[] };
};
type View = {
  sections: Section[];
  /** Lỗi của giá trị đã nhập, hiện ngay cạnh ô. */
  error: (field: Shown) => string | undefined;
  /** Ô còn thiếu, chỉ nhắc sau khi bấm kiểm tra. */
  missing: (field: Shown) => string | undefined;
  issues: { key: string; label: string }[];
};
export type Editor = {
  name: string; file: string;
  source?: { url: string; label: string; note?: string };
  view: (v: Values) => View;
  change: (v: Values, key: string, value: string) => Values;
  scan: (v: Values, person: string, card: CitizenIdentity) => Values;
  word: (v: Values, signal: AbortSignal) => Promise<ArrayBuffer>;
};

/** Mười mẫu ánh xạ bằng mã và phiếu chuẩn bị. */
export function mappedEditor(code: string, title: string, groupName: string | undefined): Editor {
  const id = formId(code, title);
  const file = typeof id === 'string' ? id : 'ht-' + id;
  const scope = (person: Person): CardScope => person === 'owner' ? 'owner' : id === 'tk01' ? 'passport' : id === 'ct01' ? 'resident'
    : id === 14 && person === 'applicant' ? 'civilGender' : id ? 'civil' : 'all';
  return {
    file,
    name: id === 'tk01' ? 'Tờ khai cấp hộ chiếu cho người từ đủ 14 tuổi (TK01)' :
      id === 'ct01' ? 'Tờ khai thay đổi thông tin cư trú (CT01)' :
        id ? 'Tờ khai ' + title.replace(/^Thủ tục /i, '').toLocaleLowerCase('vi') : 'Phiếu chuẩn bị hồ sơ',
    source: id ? {
      url: id === 'tk01' ? passportSource : id === 'ct01' ? residenceSource : formSource,
      label: id === 'tk01' ? 'Mẫu TK01, Thông tư số 69/2026/TT-BCA' :
        id === 'ct01' ? 'Mẫu CT01, Thông tư số 116/2026/TT-BCA' : 'Tờ khai số ' + id + ', Phụ lục 5, Thông tư số 04/2024/TT-BTP',
      note: id === 'ct01' ? 'Nếu thuộc trường hợp dùng mẫu CT02, vui lòng dùng mẫu tương ứng trong thành phần hồ sơ.' : undefined,
    } : undefined,
    view: v => {
      const issues = reviewIssues(code, title, v, groupName);
      return {
        sections: groups(id, v).map(s => ({ ...s, id: s.title, person: s.person && { key: s.person, scope: scope(s.person) } })),
        error: field => errorFor(id, field as Parameters<typeof errorFor>[1], v),
        missing: field => !issues.some(i => i.key === field.key) ? undefined
          : field.key.endsWith('Other') ? 'Chưa có số định danh thì ghi giấy tờ khác.' : v[field.key]?.trim() ? 'Cần kiểm tra lại ô này.' : 'Cần điền ô này.',
        issues,
      };
    },
    change: (v, key, value) => updateField(id, v, key, value),
    scan: (v, person, card) => applyIdentity(id, v, person as Person, card),
    word: async (v, signal) => {
      await checkMapped(file, code, signal);
      const response = await fetch('/procedure-forms/' + file + '.docx', { credentials: 'omit', signal, referrerPolicy: 'no-referrer', cache: 'no-cache' });
      if (!response.ok) throw new FormError('Không tải được mẫu Word.');
      return fillTemplate(await response.arrayBuffer(), id, v);
    },
  };
}

const kinds: [RegExp, string][] = [[/\/TT-/, 'Thông tư số '], [/\/NĐ-CP$/, 'Nghị định số '], [/\/QH\d+$/, 'Luật số ']];

export function declaredEditor(d: Declaration, code: string): Editor {
  const { number, title, issuedBy } = d;
  const late = (f: Shown, values: Values) => !values[f.key] || f.kind === 'choice' && !!f.choices?.includes(values[f.key]);
  const prefix = kinds.find(([pattern]) => pattern.test(issuedBy.code))?.[1] ?? '';
  return {
    name: title, file: d.id,
    source: { url: issuedBy.url, label: [number, issuedBy.annex, prefix + issuedBy.code].join(', ') },
    view: v => {
      const { sections, errors, issues, values, needed } = evaluate(d, v);
      return {
        issues,
        sections: sections.map(({ person, ...s }) => ({
          ...s, fields: s.fields.map(f => ({
            ...f, needed: needed.has(f.key), fixed: only(f) === values[f.key] && only(f) || undefined,
          })),
          person: person && { key: person.key, scope: person.scope ?? 'resident',
            addresses: sections.flatMap(x => x.fields).filter(f => person.addresses?.includes(f.key)) },
        })),
        error: field => late(field, values) ? undefined : errors.get(field.key),
        missing: field => late(field, values) ? errors.get(field.key) : undefined,
      };
    },
    change: (v, key, value) => changeValue(d, v, key, value),
    scan: (v, person, card) => {
      const p = evaluate(d, v).sections.find(s => s.person?.key === person)?.person;
      return p ? applyCard(d, v, p, card) : v;
    },
    word: async (v, signal) => fillWord(d, await getTemplate(d, code, signal), v),
  };
}
