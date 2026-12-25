import { useCallback, useEffect, useRef, useState } from 'react';
import type { Procedure } from '../types';
import { declarations, type Declarations } from './declarations';
import type { Dossier, Row } from './dossier';

type Result = Declarations & { item: Procedure };

/** Gắn mẫu đang dùng vào từng dòng giấy tờ. Dòng có mẫu đã ngừng thì mang lý do trong `locked`. */
export function attachForms(rows: Row[], result: Declarations | undefined, dossier: Dossier, picked: Record<string, string> = {}, outdated = false) {
  return rows.map((r): Row => {
    if (r.form) return result?.mapped ? { ...r, form: false, locked: result.mapped } : r;
    if (outdated || r.portal || r.blocked || r.alternatives) return r;
    const options = result?.options?.get(r.key);
    // Bản nháp đang có quyết định mẫu, chưa có thì theo loại việc vừa chọn.
    const id = dossier[r.key]?.declaration?.id ?? picked[r.key];
    const chosen = options?.find(o => o.id === id);
    const declaration = options ? chosen?.declaration : result?.forms.get(r.key);
    if (!declaration && !options) return { ...r, locked: result?.locked.get(r.key) };
    return { ...r, form: true, declaration, options, locked: chosen?.locked, canSkip: r.canSkip && /(?:nếu|khi|trường hợp|hoặc) /iu.test(r.label) };
  });
}

export function useDeclarations(item: Procedure, rows: Row[], outdated: boolean, dossier: Dossier) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [data, setData] = useState<Result>();
  const request = useRef<AbortController>(undefined);
  const load = useCallback(() => {
    if (!item.detail) return;
    request.current?.abort();
    const { signal } = request.current = new AbortController();
    declarations(item, signal)
      .catch((): Declarations => ({ forms: new Map(), locked: new Map(), reasons: ['Chưa tải được danh sách tờ khai.'], failed: true }))
      .then(result => {
        // Kiểm tra lại không được thì giữ danh sách đang có, lúc tải Word vẫn kiểm tra lần nữa.
        if (!signal.aborted) setData(old => result.failed && old?.item === item && !old.failed ? old : { item, ...result });
      });
  }, [item]);
  useEffect(() => { load(); return () => request.current?.abort(); }, [load]);
  const result = data?.item === item ? data : undefined;
  const pick = (row: Row, id: string) => setPicked(prev => ({ ...prev, [row.key]: id }));
  // Giữ riêng kế hoạch gốc để các bản .hoso trước khi bổ sung mẫu vẫn đối chiếu được.
  return { rows: attachForms(rows, result, dossier, picked, outdated), reasons: result?.reasons ?? [], failed: !!result?.failed, pick, reload: load };
}
