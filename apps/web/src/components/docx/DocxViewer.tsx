import { Alert, Flex, Spin } from 'antd';
import { renderAsync } from 'docx-preview';
import { useEffect, useRef, useState } from 'react';
import { scrollIntoBox } from '../DocText';

const SAFE_LINK = /^(https?:|mailto:|#)/i;

function normalize(text: string) {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('vi');
}

/** Bản gốc tệp Word: dựng trang như khi mở bằng Word; tô đoạn chứa câu trích của đề xuất đang chọn. */
export function DocxViewer({ data, quote }: { data: ArrayBuffer; quote?: string | null }) {
  const body = useRef<HTMLDivElement>(null);
  const styles = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    const container = body.current;
    const styleContainer = styles.current;
    if (!container || !styleContainer) return;
    let active = true;
    setState('loading');
    container.replaceChildren();
    styleContainer.replaceChildren();
    renderAsync(data.slice(0), container, styleContainer, {
      className: 'docx',
      inWrapper: true,
      ignoreHeight: true,
      ignoreLastRenderedPageBreak: true,
      useBase64URL: true,
      renderComments: false,
      renderChanges: false,
      // Khối HTML nhúng trong tệp Word là nội dung không đáng tin: không dựng.
      renderAltChunks: false,
      experimental: false,
    })
      .then(() => {
        if (!active) return;
        // Liên kết trong tệp do người ngoài soạn: chỉ giữ http(s), mailto và liên kết nội bộ.
        for (const link of Array.from(container.querySelectorAll('a'))) {
          const href = link.getAttribute('href') ?? '';
          if (!SAFE_LINK.test(href)) link.removeAttribute('href');
          else if (!href.startsWith('#')) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
        }
        setState('ready');
      })
      .catch(() => {
        if (active) setState('error');
      });
    return () => {
      active = false;
    };
  }, [data]);

  useEffect(() => {
    const container = body.current;
    if (!container || state !== 'ready') return;
    container.querySelectorAll('.docx-hit').forEach(element => element.classList.remove('docx-hit'));
    const text = normalize(quote ?? '');
    if (text.length < 8) return;
    const blocks = Array.from(container.querySelectorAll<HTMLElement>('p, li, td'));
    for (const size of [60, 28]) {
      const needle = text.slice(0, size);
      const hit = blocks.find(element => normalize(element.textContent ?? '').includes(needle));
      if (hit) {
        hit.classList.add('docx-hit');
        scrollIntoBox(hit);
        return;
      }
    }
  }, [quote, state]);

  return (
    <div className="docx-view">
      {state === 'loading' && (
        <Flex justify="center" align="center" style={{ minHeight: 240 }}>
          <Spin description="Đang mở bản gốc…" />
        </Flex>
      )}
      {state === 'error' && <Alert type="warning" showIcon title="Không hiển thị được bản gốc" description="Xem ở chế độ Chữ đã đọc hoặc tải tệp gốc." style={{ margin: 16 }} />}
      <div ref={styles} />
      <div ref={body} hidden={state === 'error'} />
    </div>
  );
}
