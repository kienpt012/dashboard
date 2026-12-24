import { Button, DatePicker, Flex, Form, Input, Radio, Select, type FormInstance } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Plus, Trash2 } from 'lucide-react';
import { options, PLACE, WARD_FIELDS, WARD_LABEL, type Basis, type Rule, type Ward, type WardContent, type WardField } from './model';
import { LawPicker, ProcedurePicker, useProcedureNames } from './shared';
import { ContentValue } from './WardContentView';

type Mode = 'base' | 'edit' | 'none';
type RuleValues = { rows: Rule['rows']; note?: string; until?: Dayjs | null; basis: Basis[] };
export type WardValues = {
  mode: Record<WardField, Mode>;
  short?: string; say?: string; confuse?: { code: string; why: string }[]; place?: { value?: string; quote?: string };
  due?: RuleValues; time?: RuleValues; fee?: RuleValues;
};
const RULES = ['due', 'time', 'fee'] as const;
type RuleField = (typeof RULES)[number];
const isRule = (field: WardField): field is RuleField => field === 'due' || field === 'time' || field === 'fee';

const EMPTY: RuleValues = { rows: [{ value: '' }], basis: [{ law: '', at: '' }] };
const ruleValues = (rule?: Rule | null): RuleValues => rule ? { ...rule, until: rule.until ? dayjs(rule.until) : undefined } : EMPTY;

/** Ô nhập điền sẵn phần đang sửa; mục chưa sửa thì điền sẵn dữ liệu gốc để sửa tiếp. */
export function toValues(content: WardContent, base: WardContent): WardValues {
  const start = { ...base, ...Object.fromEntries(Object.entries(content).filter(([, value]) => value !== null)) } as WardContent;
  return {
    mode: Object.fromEntries(WARD_FIELDS.map(field => [field, content[field] === null ? 'none' : content[field] === undefined ? 'base' : 'edit'])) as Record<WardField, Mode>,
    short: start.short, say: start.say?.join('\n'), confuse: start.confuse ?? [], place: start.place ?? {},
    due: ruleValues(start.due), time: ruleValues(start.time), fee: ruleValues(start.fee),
  };
}

const text = (value?: string) => value?.trim() || undefined;
function toRule({ rows, note, until, basis }: RuleValues): Rule {
  return {
    rows: (rows ?? []).map(({ value, label }) => ({ value: value ?? '', ...(text(label) && { label: text(label) }) })),
    ...(text(note) && { note: text(note) }), ...(until && { until: until.format('YYYY-MM-DD') }),
    basis: (basis ?? []).map(({ law, at, quote }) => ({ law: law ?? '', at: at ?? '', ...(text(quote) && { quote: text(quote) }) })),
  };
}
export function toContent({ mode, short, say, confuse, place, ...rules }: WardValues): WardContent {
  const content: WardContent = {};
  if (mode.short === 'edit') content.short = short ?? '';
  if (mode.say === 'edit') content.say = (say ?? '').split('\n').map(line => line.trim()).filter(Boolean);
  if (mode.confuse === 'edit') content.confuse = (confuse ?? []).map(({ code, why }) => ({ code: code ?? '', why: why ?? '' }));
  if (mode.place === 'edit') content.place = { value: place?.value as NonNullable<WardContent['place']>['value'], quote: place?.quote ?? '' };
  for (const field of RULES) {
    if (mode[field] === 'none') content[field] = null;
    else if (mode[field] === 'edit') content[field] = toRule(rules[field] ?? EMPTY);
  }
  return content;
}

const required = (message: string) => [{ required: true, whitespace: true, message }];

function Remove({ onClick, label }: { onClick: () => void; label: string }) {
  return <Button type="text" aria-label={label} title={label} icon={<Trash2 size={16}/>} onClick={onClick}/>;
}

function RuleFields({ field, ward }: { field: RuleField; ward: Ward }) {
  const sources = [ward.draft?.content, ward.live?.content, ward.base].flatMap(content => WARD_FIELDS.filter(isRule).flatMap(name => content?.[name]?.basis ?? []));
  const known = sources.map(({ law, code, name }) => ({ value: law, label: law === 'cong-bo' ? 'Bản công bố của thủ tục' : [code, name].filter(Boolean).join(' · ') || law }));
  const example = { due: 'Trong 60 ngày từ ngày sinh', time: '3 ngày làm việc', fee: '50.000 đồng' }[field];
  return <>
    <Form.List name={[field, 'rows']}>{(rows, { add, remove }) => <>
      {rows.map(({ key, name }) => <Flex key={key} gap={8} align="flex-start" className="rv-row">
        <Form.Item name={[name, 'value']} label="Mức" rules={required('Nhập mức')} style={{ flex: '1 1 160px' }}><Input placeholder={example} maxLength={120}/></Form.Item>
        <Form.Item name={[name, 'label']} label="Áp dụng cho" style={{ flex: '2 1 220px' }}><Input placeholder="Bỏ trống nếu chỉ có một mức" maxLength={200}/></Form.Item>
        {rows.length > 1 && <Remove label="Bỏ mức này" onClick={() => remove(name)}/>}
      </Flex>)}
      {rows.length < 6 && <Button size="small" icon={<Plus size={14}/>} onClick={() => add({ value: '' })}>Thêm mức</Button>}
    </>}</Form.List>
    <div className="rv-basis"><b>Căn cứ</b>
      <Form.List name={[field, 'basis']}>{(rows, { add, remove }) => <>
        {rows.map(({ key, name }) => <div key={key} className="rv-law">
          <Flex gap={8} align="flex-start" className="rv-row">
            <Form.Item name={[name, 'law']} label="Văn bản" rules={required('Chọn văn bản')} style={{ flex: '2 1 240px' }}><LawPicker label="Văn bản căn cứ" known={known}/></Form.Item>
            <Form.Item name={[name, 'at']} label="Điều khoản" rules={required('Nhập điều khoản')} style={{ flex: '1 1 150px' }}><Input placeholder="Điều 5 khoản 3" maxLength={160}/></Form.Item>
            {rows.length > 1 && <Remove label="Bỏ căn cứ này" onClick={() => remove(name)}/>}
          </Flex>
          <Form.Item name={[name, 'quote']} label="Câu trích nguyên văn"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} maxLength={600}/></Form.Item>
        </div>)}
        {rows.length < 6 && <Button size="small" icon={<Plus size={14}/>} onClick={() => add({ law: '', at: '' })}>Thêm căn cứ</Button>}
      </>}</Form.List>
    </div>
    <Flex gap={8} wrap>
      <Form.Item name={[field, 'note']} label="Ghi chú cho người dân" style={{ flex: '2 1 260px' }}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={400}/></Form.Item>
      <Form.Item name={[field, 'until']} label="Áp dụng đến hết ngày" style={{ flex: '1 1 170px' }}>
        <DatePicker format="DD/MM/YYYY" placeholder="Không giới hạn" disabledDate={value => value.isBefore(dayjs(), 'day')} style={{ width: '100%' }}/></Form.Item>
    </Flex>
  </>;
}

function ConfuseFields() {
  const rows = Form.useWatch<WardValues['confuse']>('confuse') ?? [];
  const names = useProcedureNames(rows.flatMap(row => row?.code || []));
  const known = Object.entries(names).map(([value, name]) => ({ value, label: value + ' · ' + name }));
  return <Form.List name="confuse">{(rows, { add, remove }) => <>
    {rows.map(({ key, name }) => <Flex key={key} gap={8} align="flex-start" className="rv-row">
      <Form.Item name={[name, 'code']} label="Thủ tục" rules={required('Chọn thủ tục')} style={{ flex: '1 1 220px' }}><ProcedurePicker label="Thủ tục dễ nhầm" known={known}/></Form.Item>
      <Form.Item name={[name, 'why']} label="Điểm khác nhau" rules={required('Nhập điểm khác nhau')} style={{ flex: '1 1 220px' }}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={200}/></Form.Item>
      <Remove label="Bỏ thủ tục này" onClick={() => remove(name)}/>
    </Flex>)}
    {!rows.length && <p className="secondary">Chưa có thủ tục dễ nhầm.</p>}
    {rows.length < 6 && <Button size="small" icon={<Plus size={14}/>} onClick={() => add({ why: '' })}>Thêm thủ tục</Button>}
  </>}</Form.List>;
}

function Fields({ field, ward }: { field: WardField; ward: Ward }) {
  if (isRule(field)) return <RuleFields field={field} ward={ward}/>;
  if (field === 'short') return <Form.Item name="short" label="Tên người dân thấy" rules={required('Nhập tên gọi ngắn')}><Input maxLength={90} showCount/></Form.Item>;
  if (field === 'say') return <Form.Item name="say" label="Mỗi dòng một cách gọi, tối đa 40 dòng" rules={required('Nhập ít nhất một cách gọi')}><Input.TextArea autoSize={{ minRows: 4, maxRows: 14 }}/></Form.Item>;
  if (field === 'place') return <>
    <Form.Item name={['place', 'value']} label="Nơi tiếp nhận" rules={required('Chọn nơi tiếp nhận')}><Select options={options(PLACE)}/></Form.Item>
    <Form.Item name={['place', 'quote']} label="Căn cứ" rules={required('Nhập căn cứ')}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={400}/></Form.Item>
  </>;
  return <ConfuseFields/>;
}

export function WardForm({ form, ward, content, onDirty, onSubmit }: {
  form: FormInstance<WardValues>; ward: Ward; content: WardContent; onDirty: () => void; onSubmit: (content: WardContent) => void;
}) {
  return (
    <Form form={form} layout="vertical" requiredMark={false} initialValues={toValues(content, ward.base)} onValuesChange={onDirty}
      onFinish={() => onSubmit(toContent(form.getFieldsValue(true)))} scrollToFirstError={{ block: 'center' }}>
      {WARD_FIELDS.map(field => <section key={field} className="rv-diff">
        <Flex justify="space-between" align="center" gap={8} wrap>
          <strong>{WARD_LABEL[field]}</strong>
          <Form.Item name={['mode', field]} noStyle>
            <Radio.Group size="small" optionType="button" buttonStyle="solid" aria-label={WARD_LABEL[field]} options={[{ value: 'base', label: 'Dữ liệu gốc' },
              ...(isRule(field) ? [{ value: 'none', label: 'Bản công bố' }] : []), { value: 'edit', label: 'Phường sửa' }]}/>
          </Form.Item>
        </Flex>
        <Form.Item noStyle shouldUpdate={(before: WardValues, after: WardValues) => before.mode?.[field] !== after.mode?.[field]}>
          {() => {
            const mode = form.getFieldValue(['mode', field]) as Mode;
            return <div className="rv-body">{mode === 'edit' ? <Fields field={field} ward={ward}/> : mode === 'none' ?
              <p className="secondary">Lấy theo bản công bố của thủ tục.</p> : <ContentValue field={field} content={ward.base}/>}</div>;
          }}
        </Form.Item>
      </section>)}
    </Form>
  );
}
