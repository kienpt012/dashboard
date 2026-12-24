import { useEffect, useState } from 'react';
import type { Procedure } from '../types';
import { declarations, type Declarations } from './declarations';
import type { Dossier, Row } from './dossier';

type Result = Declarations & { item: Procedure };

export function useDeclarations(item: Procedure, rows: Row[], outdated: boolean, dossier: Dossier) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [data, setData] = useState<Result>();
  useEffect(() => {
    if (!item.detail) return;
    const request = new AbortController();
    declarations(item, request.signal).then(result => {
      if (!request.signal.aborted) setData({ item, ...result });
    }).catch(() => {
      if (!request.signal.aborted) setData({ item, forms: new Map(), locked: new Map(), reasons: ['Chưa tải được danh sách tờ khai.'] });
    });
    return () => request.abort();
  }, [item]);
  const result = data?.item === item ? data : undefined;
  // Giữ riêng kế hoạch gốc để các bản .hoso trước khi bổ sung mẫu vẫn đối chiếu được.
  const current = rows.map((r): Row => {
    if (outdated || r.form || r.portal || r.blocked || r.alternatives) return r;
    const options = result?.options?.get(r.key);
    // Bản nháp đang có quyết định mẫu, chưa có thì theo loại việc vừa chọn.
    const id = dossier[r.key]?.declaration?.id ?? picked[r.key];
    const declaration = options ? options.find(o => o.id === id)?.declaration : result?.forms.get(r.key);
    if (!declaration && !options) return { ...r, locked: result?.locked.get(r.key) };
    return { ...r, form: true, declaration, options, canSkip: r.canSkip && /(?:nếu|khi|trường hợp|hoặc) /iu.test(r.label) };
  });
  const pick = (row: Row, id: string) => setPicked(prev => ({ ...prev, [row.key]: id }));
  return { rows: current, reasons: result?.reasons ?? [], pick };
}
