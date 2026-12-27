import { Input } from 'antd';
import { useRef, useState, type ReactNode } from 'react';
import { today } from './model';
import { isoDate, type Field } from './schema';

type Props = {
  field: Pick<Field, 'key' | 'label' | 'hint' | 'wide' | 'allowFuture'> & { needed?: boolean };
  value: string; issue?: string; onChange: (value: string) => void;
};
const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

const attributes = ({ field, issue }: Props) => ({
  'data-field': field.key, 'aria-invalid': !!issue, 'aria-required': field.needed, autoComplete: 'off',
  'aria-describedby': issue || field.hint ? 'pf-note-' + field.key : undefined,
});

/** Lỗi đứng trên gợi ý, không thay gợi ý, vì lúc bị nhắc là lúc cần xem ví dụ nhất. */
export function Note({ id, issue, hint }: { id: string; issue?: string; hint?: string }) {
  return issue || hint ? <small id={'pf-note-' + id} className={issue ? 'pf-error' : undefined}>{issue}{issue && hint ? <span> {hint}</span> : hint}</small> : null;
}

function Frame({ field: { key, label, hint, wide }, issue, children }: Pick<Props, 'field' | 'issue'> & { children: ReactNode }) {
  return <div className={'pf-partial' + (wide ? ' pf-wide' : '')} role="group" aria-label={label}>
    <span aria-hidden="true">{label}</span>
    {children}
    <Note id={key} issue={issue} hint={hint}/>
  </div>;
}

function Parts(props: Props & { optional?: boolean }) {
  const { field, value, optional, onChange } = props;
  const [year = '', month = ''] = value.split('-');
  // Năm đang gõ dở chưa đưa vào tờ khai để các mục phụ thuộc vào tuổi không bị ẩn giữa chừng.
  const [typing, setTyping] = useState<string>();
  const send = (y: string, m: string) => onChange(m ? y + '-' + m : y);
  const yearBox = <label key="year"><span>Năm</span>
    <Input {...attributes(props)} aria-label={'Năm, ' + field.label} value={typing ?? year} inputMode="numeric" maxLength={4}
      onChange={e => {
        const next = e.target.value.replace(/\D/g, '');
        setTyping(next.length === 4 ? undefined : next);
        if (next.length === 4) send(next, month);
      }}
      onBlur={() => {
        if (typing !== undefined) send(typing, month);
        setTyping(undefined);
      }} />
  </label>;
  const monthBox = <label key="month"><span>{optional ? 'Tháng (nếu có)' : 'Tháng'}</span>
    <select aria-label={'Tháng, ' + field.label} value={month} autoComplete="off" onChange={e => send(year, e.target.value)}>
      <option value="">{optional ? 'Không ghi' : 'Chọn'}</option>
      {months.map(m => <option key={m} value={m}>{Number(m)}</option>)}
    </select>
  </label>;
  return <div className="pf-parts">{optional ? [yearBox, monthBox] : [monthBox, yearBox]}</div>;
}

export function MonthYear(props: Props) {
  return <Frame {...props}><Parts {...props} /></Frame>;
}

/** Ô ngày nhận cả tháng, năm hoặc chỉ năm vì nhiều giấy tờ cũ không ghi đủ ngày sinh. */
export function PartialDate(props: Props) {
  const { field, value, onChange } = props;
  const [short, setShort] = useState(false);
  const full = useRef('');
  const open = value ? !isoDate(value) : short;

  function toggle(on: boolean, box: Element | null) {
    const year = value.split('-')[0];
    setShort(on);
    if (on) full.current = value;
    // Bỏ chọn nhầm thì trả lại ngày đã khai.
    onChange(on ? year : year && full.current.startsWith(year) ? full.current : '');
    if (on) window.setTimeout(() => box?.querySelector<HTMLElement>('[data-field]')?.focus());
  }

  return <Frame {...props}>
    {open ? <Parts {...props} optional onChange={next => { setShort(true); onChange(next); }} />
      : <Input {...attributes(props)} aria-label={field.label} value={value} type="date" max={field.allowFuture ? undefined : today()}
        onChange={e => onChange(e.target.value)} />}
    <label className="pf-switch">
      <input type="checkbox" checked={open} onChange={e => toggle(e.target.checked, e.target.closest('.pf-partial'))} />
      {/(?<!h[yi] )sinh/i.test(field.label) ? 'Chỉ có năm sinh' : 'Chỉ có năm'}
    </label>
  </Frame>;
}
