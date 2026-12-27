import { Alert, Input, Skeleton } from 'antd';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkUpload } from '../forms/localFiles';

const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();

// Read only the body paragraphs, never render styles, embedded objects or external links.
async function readParagraphs(file: File) {
  await checkUpload(file, []);
  const { default: JSZip } = await import('jszip');
  const doc = await JSZip.loadAsync(await file.arrayBuffer());
  const xml = await doc.file('word/document.xml')?.async('string');
  if (!xml || xml.length > 12_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error();
  const tree = new DOMParser().parseFromString(xml, 'application/xml');
  if (tree.getElementsByTagName('parsererror').length) throw new Error();
  const result = Array.from(tree.getElementsByTagNameNS(w, 'p'), p =>
    Array.from(p.getElementsByTagNameNS(w, 't'), t => t.textContent).join('').trim()).filter(Boolean);
  if (!result.length) throw new Error();
  return result;
}

export function WordText({ source }: { source: string | File }) {
  const [text, setText] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function open() {
      let file: File;
      if (typeof source === 'string') {
        const response = await fetch(source, { signal: controller.signal, credentials: 'omit', redirect: 'error' });
        if (!response.ok || Number(response.headers.get('Content-Length')) > 15 * 1024 ** 2) throw new Error();
        file = new File([await response.blob()], 'phu-luc.docx');
      } else file = source;
      const paragraphs = await readParagraphs(file);
      if (!controller.signal.aborted) setText(paragraphs);
    }
    void open().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [source]);
  if (failed) return <Alert type="warning" title="Không thể đọc nội dung tệp Word. Hãy mở tệp gốc bằng ứng dụng tương thích." showIcon/>;
  if (!text) return <Skeleton active paragraph={{ rows: 6 }}/>;
  const keyword = fold(query.trim());
  const filtered = keyword ? text.filter(p => fold(p).includes(keyword)) : text;
  return <div className="lr-text">
    <div className="lr-controls">
      <Input prefix={<Search size={15}/>} allowClear aria-label="Tìm đoạn trong tệp Word" placeholder="Tìm đoạn trong tệp Word"
        maxLength={120} autoComplete="off" value={query} onChange={e => setQuery(e.target.value)}/>
      <span>{filtered.length} đoạn</span>
    </div>
    <div className="lr-scroll" tabIndex={0}>
      <div className="pc-law">
        <p className="lr-disclaimer">Bản đọc nhanh chỉ hiển thị phần chữ. Hãy mở tệp Word để kiểm tra bảng, ảnh và vị trí từng ô.</p>
        {filtered.map((p, i) => <p key={i}>{p}</p>)}
        {!filtered.length && <p>Không tìm thấy đoạn phù hợp.</p>}
      </div>
    </div>
  </div>;
}
