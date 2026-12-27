import { Link } from 'react-router-dom';
import { day, PLACE, type Rule, type WardContent, type WardField } from './model';
import { useProcedureNames } from './shared';

function RuleValue({ rule }: { rule: Rule }) {
  return <>
    {rule.rows.map((row, i) => <p key={i}><b>{row.value}</b>{row.label && ' · ' + row.label}</p>)}
    {rule.note && <p>{rule.note}</p>}
    {rule.until && <p>Áp dụng đến hết ngày {day(rule.until)}</p>}
    {rule.basis.map((basis, i) => <p key={i} className="secondary">
      {basis.law === 'cong-bo' ? 'Bản công bố của thủ tục' : <Link to={'/thu-tuc?van-ban=' + encodeURIComponent(basis.law)} target="_blank">{basis.name || basis.code || basis.law}</Link>}
      , {basis.at}{basis.quote && <>: “{basis.quote}”</>}
    </p>)}
  </>;
}

function Confusions({ rows }: { rows: { code: string; why: string }[] }) {
  const names = useProcedureNames(rows.map(row => row.code));
  return <>{rows.map(row => <p key={row.code}><b>{names[row.code] ?? row.code}</b>: {row.why}</p>)}</>;
}

/** Nội dung của một mục, dạng chỉ đọc. */
export function ContentValue({ field, content }: { field: WardField; content: WardContent }) {
  const value = content[field];
  if (value === null) return <p className="secondary">Lấy theo bản công bố của thủ tục.</p>;
  if (value === undefined || Array.isArray(value) && !value.length) return <p className="muted">Chưa có nội dung</p>;
  if (field === 'short') return <p>{content.short}</p>;
  if (field === 'say') return <p className="pre-line rv-say">{content.say!.join('\n')}</p>;
  if (field === 'confuse') return <Confusions rows={content.confuse!}/>;
  if (field === 'place') return <><p><b>{PLACE[content.place!.value]}</b></p><p className="secondary">{content.place!.quote}</p></>;
  return <RuleValue rule={value as Rule}/>;
}
