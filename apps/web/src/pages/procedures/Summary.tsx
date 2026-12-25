import { ArrowUpRight } from 'lucide-react';
import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { external, placeNames, type Answer, type Basis, type Procedure, type Updating } from './types';

const ways: Record<string, string> = { 'Trực tiếp': 'trực tiếp', 'Trực tuyến': 'trực tuyến', 'Qua bưu chính': 'qua bưu chính' };
const join = (list: string[], word = 'hoặc') => list.length > 1 ? list.slice(0, -1).join(', ') + ' ' + word + ' ' + list.at(-1) : list[0] ?? '';
const partNames: Record<Updating, string> = { place: 'nơi nộp', due: 'hạn phải làm', time: 'thời hạn trả kết quả', fee: 'lệ phí' };

/** Nghị định 118/2025/NĐ-CP về cơ chế một cửa; Điều 17 đã đối chiếu bản sửa đổi của Nghị định 309/2026/NĐ-CP. */
const rights = [
  ['Hồ sơ còn thiếu', 'Người tiếp nhận hướng dẫn đủ trong một lần và đưa Phiếu yêu cầu bổ sung, hoàn thiện hồ sơ có ghi lý do.', 'Điều 11 khoản 2, Điều 17 khoản 1'],
  ['Không nhận hồ sơ', 'Bạn được nhận Phiếu từ chối ghi rõ lý do.', 'Điều 17 khoản 1'],
  ['Nộp trực tuyến', 'Cơ quan báo đã tiếp nhận hoặc yêu cầu bổ sung trong 8 giờ làm việc, trừ khi luật chuyên ngành quy định khác.', 'Điều 17 khoản 2'],
  ['Đã nhận nhưng chưa đủ điều kiện', 'Cơ quan báo trong 3 ngày làm việc. Thời hạn tính lại từ khi nhận đủ hồ sơ. Quá 15 ngày không bổ sung thì hồ sơ bị đóng.', 'Điều 19 khoản 5'],
  ['Trễ hẹn', 'Cơ quan gửi văn bản xin lỗi, ghi lý do và ngày trả mới. Chỉ được hẹn lại một lần.', 'Điều 19 khoản 6'],
  ['Không muốn làm tiếp', 'Bạn được yêu cầu dừng khi chưa có kết quả giải quyết.', 'Điều 21'],
];

function Part({ title, updating, children }: { title: string; updating?: boolean; children: ReactNode }) {
  return <div><dt>{title}{updating && <em>Đang cập nhật</em>}</dt><dd>{children}</dd></div>;
}

function Values({ answer, missing }: { answer: Answer; missing: string }) {
  if (!answer.rows.length) return <p>{missing}</p>;
  return <>
    {answer.rows.map((row, i) => <p key={i}><b>{row.value}</b>{row.label && <span>{row.label}</span>}</p>)}
    {answer.rows.some(r => /\d+ ngày/.test(r.value)) && <p className="ps-note">Tính từ khi nhận đủ hồ sơ.</p>}
    {answer.note && <p className="ps-note">{answer.note}</p>}
    {answer.old && <p className="ps-note">Theo nghị quyết của tỉnh Bình Dương trước sáp nhập, áp dụng đến khi Thành phố ban hành mức mới.</p>}
  </>;
}

/** Bốn câu người dân hỏi trước tiên: nộp ở đâu, giấy tờ gì, bao lâu, bao nhiêu tiền. */
export function Summary({ item, papers }: { item: Procedure; papers: ReactNode }) {
  const { summary, place, placeNote, replacedBy, confuse = [], events = [], updating = [] } = item;
  if (!summary) return null;
  const { due, time, fee, channels } = summary;
  const bases = new Map<string, { law: Basis; at: string[] }>();
  for (const law of [...due?.basis ?? [], ...time.basis ?? [], ...fee.basis ?? []]) {
    const known = bases.get(law.code) ?? { law, at: [] };
    if (law.at && !known.at.includes(law.at)) known.at.push(law.at);
    bases.set(law.code, known);
  }
  return <section className="ps" aria-label="Tóm tắt thủ tục">
    {replacedBy && <p className="ps-replaced">Thành phố Hồ Chí Minh đã công bố thủ tục riêng thay cho bản này: <Link to={'?ho-so=' + replacedBy.id}>{replacedBy.name}</Link></p>}
    {!!updating.length && <p className="ps-updating" role="note"><b>Đang cập nhật {join(updating.map(part => partNames[part]), 'và')}.</b> Bản công bố của thủ tục vừa đổi, phường chưa rà xong.
      Phần bên dưới lấy theo bản công bố mới. Hãy hỏi nơi tiếp nhận trước khi đi nộp.</p>}
    <div className="pc-panel ps-card">
    {due && <div className="ps-due"><h2>Khi nào làm</h2><div>
      {due.rows.map(row => <p key={row.value}><b>{row.value}</b>{row.label && <span>{row.label}</span>}</p>)}
      {due.note && <p className="ps-note">{due.note}</p>}</div></div>}
    <dl className="ps-grid">
      <Part title="Nộp ở đâu" updating={updating.includes('place')}>
        <p><b>{(place && placeNames[place]) || item.departments.slice(0, 2).join(', ') || item.issuer}</b></p>
        {placeNote && <p className="ps-note">{placeNote}</p>}
        {!!channels.length && place !== 'truc-tuyen' && <p className="ps-note">Nộp {join(channels.map(c => ways[c] ?? c))}.</p>}
        {(channels.includes('Trực tuyến') || place === 'truc-tuyen') && <a href={item.url} {...external}>Nộp trực tuyến <ArrowUpRight size={14}/></a>}
      </Part>
      <Part title="Giấy tờ">{papers}</Part>
      <Part title="Thời hạn trả kết quả" updating={updating.includes('time')}><Values answer={time} missing="Bản công bố không ghi thời hạn. Hỏi khi nộp hồ sơ."/></Part>
      <Part title="Lệ phí" updating={updating.includes('fee')}><Values answer={fee} missing="Bản công bố không ghi khoản thu. Hỏi khi nộp hồ sơ."/></Part>
    </dl>
    </div>
    <div className="ps-more">
      {!!confuse.length && <details><summary>Dễ nhầm với thủ tục khác ({confuse.length})</summary>
        <ul>{confuse.map(c => <li key={c.code}><Link to={'?ho-so=' + c.id}>{c.name}</Link><span>{c.why}</span></li>)}</ul></details>}
      {!!bases.size && <details><summary>Căn cứ của các mốc thời gian và lệ phí</summary>
        <ul>{[...bases.values()].map(({ law, at }) => {
          const name = law.name.includes(law.code) ? law.name : law.name + ' ' + law.code;
          return <li key={law.code}>
            {law.id ? <Link to={'?' + new URLSearchParams({ 'ho-so': item.id, 'van-ban': law.id })}>{name}</Link>
              : law.url ? <a href={law.url} {...external}>{name}</a> : <b>{name}</b>}
            {!!at.length && <span>{at.join('; ')}</span>}</li>;
        })}</ul></details>}
      {place !== 'cong-chung' && place !== 'nuoc-ngoai' && <details><summary>Khi bị yêu cầu bổ sung, từ chối hoặc trễ hẹn</summary>
        <ul>{rights.map(([when, text, at]) => <li key={when}><b>{when}</b><span>{text} <em>{at}</em></span></li>)}</ul>
        <p>Căn cứ: <Link to={'?' + new URLSearchParams({ 'ho-so': item.id, 'van-ban': '178283' })}>Nghị định 118/2025/NĐ-CP</Link></p></details>}
      {!!events.length && <p>Thường làm khi: {events.map((e, i) => <span key={e.id}>{i > 0 && ', '}<Link to={'?viec=' + e.id}>{e.title}</Link></span>)}</p>}
    </div>
  </section>;
}
