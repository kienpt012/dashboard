import { Button, Checkbox, Input, Radio } from 'antd';
import { ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { normalizeCase } from './forms/scenarios';
import { hasPrincipal, houseChoice, houseReason, validGroups, type GroupReview, type GroupSelection } from './forms/groupReview';
import type { Detail } from './types';
import './groupPicker.css';

export function GroupPicker({ review, groups, initial, apply, cancel, activate }: {
  review: GroupReview; groups: Detail['dossiers']; initial?: GroupSelection;
  apply: (value: GroupSelection) => void; cancel: () => void; activate: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const { sections, version } = review;
  const fixed = sections.filter(s => s.role === 'fixed').map(s => s.index);
  const [chosen, setChosen] = useState(() => new Set(initial?.included ?? fixed));
  const proxyIds = review.proxies ?? [];
  const [actor, setActor] = useState<number | undefined>(initial ? proxyIds.find(i => chosen.has(i)) ?? -1 : undefined);
  const [reason, setReason] = useState(initial?.reason ?? '');
  const [filter, setFilter] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const terms = normalizeCase(filter).split(' ').filter(Boolean);
  const visible = sections.filter(s => {
    if (proxyIds.includes(s.index)) return false;
    if (!terms.length) return true;
    const text = normalizeCase([s.title, s.label, ...groups[s.index].documents.map(d => d.name)].join(' '));
    return terms.every(term => text.includes(term));
  });
  const included = sections.filter(s => chosen.has(s.index)).map(s => s.index);
  const omitted = sections.filter(s => !chosen.has(s.index));
  const hasBase = hasPrincipal(review, chosen);
  const current = { version, included, reason: omitted.length ? reason.trim() : '' };
  const house = houseChoice(review);
  const count = included.reduce((n, i) => n + groups[i].documents.length, 0);
  function update(set: Set<number>) {
    activate(); setConfirmed(false); setChosen(set);
  }
  return <div className="ds-choice gs-picker" ref={top}>
    {house && <>
      <h2>Bạn xin phép cho nhà ở?</h2>
      <div className="ds-option is-suggested"><button type="button" onClick={() => { activate(); apply(house); }}>
        <b>{houseReason}<span>Xem ngay giấy tờ cho nhà ở theo {review.house!.at}</span></b><ChevronRight size={18}/>
      </button></div>
    </>}
    <h2>{house ? 'Công trình khác' : 'Nhóm nào áp dụng cho bạn?'}</h2>
    <p>Có thể chọn nhiều nhóm. Mở từng nhóm để xem giấy tờ và điều kiện gốc. Nếu chưa chắc, hãy giữ các nhóm cần đối chiếu.</p>
    <div className="gs-tools">
      {sections.length > 4 && <Input allowClear value={filter} placeholder="Tìm theo tình huống hoặc tên giấy tờ"
        aria-label="Tìm nhóm hồ sơ" autoComplete="off" onChange={e => setFilter(e.target.value)}/>}
      <span aria-live="polite">Đã chọn {included.length}/{sections.length} nhóm</span>
      <Button onClick={() => { update(new Set(sections.map(s => s.index).filter(i => !proxyIds.includes(i) || i === actor))); setFilter(''); }}>{proxyIds.length ? 'Giữ các nhóm chính' : 'Giữ tất cả nhóm'}</Button>
      {sections.length > 6 && <Button type="link" onClick={() => end.current?.scrollIntoView({ block: 'center' })}>
        {proxyIds.length ? 'Chọn người nộp' : 'Xem lựa chọn'}
      </Button>}
      {included.length > fixed.length &&
        <Button type="text" onClick={() => { update(new Set(fixed)); setActor(undefined); }}>Chọn lại</Button>}
    </div>
    {!!terms.length && <p className="pc-muted">Hiện {visible.length}/{sections.length - proxyIds.length} nhóm theo từ khóa. Tìm kiếm không thay đổi lựa chọn.</p>}
    {(['fixed', 'main', 'extra'] as const).map(role => {
      const list = visible.filter(s => s.role === role);
      return !!list.length && <section key={role}>
        <h3>{role === 'fixed' ? 'Luôn giữ để đối chiếu' : role === 'main' ? 'Trường hợp của bạn' : 'Giấy tờ kèm theo và ủy quyền'}</h3>
        {list.map(s => <div className="gs-option" key={s.index} data-group={s.index}>
          <Checkbox disabled={role === 'fixed'} checked={chosen.has(s.index)} onChange={e => {
            const next = new Set(chosen);
            if (e.target.checked) next.add(s.index); else next.delete(s.index);
            update(next);
          }}><strong>{s.index + 1}. {s.title}</strong></Checkbox>
          <details>
            <summary>Xem {groups[s.index].documents.length} mục từ nguồn</summary>
            {s.label !== s.title && <p>{s.label}</p>}
            <ul>{groups[s.index].documents.map((d, i) => <li key={i}>{d.name}</li>)}</ul>
          </details>
        </div>)}
      </section>;
    })}
    <div ref={end}>
    {!!proxyIds.length && <section>
      <h3>Ai thực hiện thủ tục?</h3>
      <Radio.Group value={actor} onChange={e => {
        const pick: number = e.target.value;
        setActor(pick);
        const next = new Set(included.filter(i => !proxyIds.includes(i)));
        if (pick !== -1) next.add(pick);
        update(next);
      }}>
        <Radio value={-1}>Tự thực hiện</Radio>
        {sections.filter(s => proxyIds.includes(s.index)).map(s => <div className="gs-option" key={s.index}>
          <Radio value={s.index}>{s.title}</Radio>
          <details><summary>Xem {groups[s.index].documents.length} mục từ nguồn</summary>
            <p>{s.label}</p><ul>{groups[s.index].documents.map((d, i) => <li key={i}>{d.name}</li>)}</ul>
          </details>
        </div>)}
      </Radio.Group>
    </section>}
    <div className="gs-submit">
      {!hasBase ? <p role="status">Chọn ít nhất một nhóm hồ sơ chính. Giấy tờ kèm theo không thể thay cho hồ sơ chính.</p> :
        !!omitted.length && <>
          <details key={included.join(',')} open={omitted.length <= 4}>
            <summary>{omitted.length} nhóm sẽ không tính vào tiến độ</summary>
            <ul>{omitted.map(s => <li key={s.index}>{s.index + 1}. {s.title}</li>)}</ul>
          </details>
          <label>Lý do không áp dụng các nhóm trên
            <Input autoComplete="off" value={reason} maxLength={180} onChange={e => {
              activate(); setReason(e.target.value); setConfirmed(false);
            }} placeholder="Chỉ ghi tình huống, không nhập thông tin cá nhân"/>
          </label>
          <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>
            Tôi đã kiểm tra các nhóm loại ra và giữ đủ giấy tờ dùng chung, giấy tờ kèm theo.
          </Checkbox>
        </>}
      <div className="ds-actions">
        <Button type="primary" disabled={!!proxyIds.length && actor === undefined || !validGroups(review, current) || !!omitted.length && !confirmed}
          onClick={() => apply(current)}>Lập danh sách{count ? ' từ ' + count + ' mục' : ''}</Button>
        {sections.length > 6 && <Button type="text" onClick={() => top.current?.scrollIntoView({ block: 'start' })}>Về đầu danh sách</Button>}
        {initial && <Button onClick={cancel}>Giữ lựa chọn cũ</Button>}
      </div>
    </div>
    </div>
  </div>;
}
