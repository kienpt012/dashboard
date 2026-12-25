import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Select, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { invalidate, useApi } from '@/hooks/useApi';
import { ApiError, errorText, http, query } from '@/lib/api';
import { num } from '@/lib/format';
import { ADMIN, type Paged } from './model';

export function Badge({ of }: { of: { label: string; color?: string } }) {
  return <Tag color={of.color}>{of.label}</Tag>;
}

/** Lượt báo của cùng một nơi gửi, không tính vào số lượt độc lập để mở việc rà gấp. */
export const Repeated = () => <Tag>Gửi lặp</Tag>;

/** Bộ lọc của một thẻ; đổi lọc thì về trang đầu. */
export function useFilters<F extends object>(initial: F) {
  const [state, setState] = useState({ ...initial, page: 1 });
  return [state, (next: Partial<F & { page: number }>) => setState(old => ({ ...old, page: 1, ...next }))] as const;
}

export const pager = (list: Paged<unknown> | undefined, page: number, unit: string, set: (next: { page: number }) => void) => ({
  current: page, pageSize: 20, total: list?.total ?? 0, showSizeChanger: false, hideOnSinglePage: true,
  showTotal: (total: number) => num(total) + ' ' + unit, onChange: (next: number) => set({ page: next }),
});

type Problem = { text: string; conflict: boolean };
/** Thao tác ghi. Lỗi giữ lại trên màn hình; 409 kèm nút tải lại vì dữ liệu đang xem đã cũ. */
export function useWrite<TInput, TResult>(run: (input: TInput) => Promise<TResult>, { success, done, failed }: {
  success: string; done?: (result: TResult) => void; failed?: () => void;
}) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [problem, setProblem] = useState<Problem>();
  const reload = () => invalidate(client, [ADMIN]);
  const mutation = useMutation({
    mutationFn: run,
    onMutate: () => setProblem(undefined),
    onSuccess: async result => {
      await reload();
      message.success(success);
      done?.(result);
    },
    onError: error => {
      setProblem({ text: errorText(error), conflict: error instanceof ApiError && error.status === 409 });
      failed?.();
    },
  });
  return { run: mutation.mutate, busy: mutation.isPending, problem, clear: () => setProblem(undefined), reload };
}

export function Problem({ of, onReload }: { of: { problem?: Problem; clear: () => void; reload: () => Promise<unknown> }; onReload?: () => void }) {
  if (!of.problem) return null;
  return (
    <Alert
      showIcon role="alert" style={{ marginBottom: 12, textAlign: 'start' }} title={of.problem.text}
      type={of.problem.conflict ? 'warning' : 'error'} closable={{ onClose: of.clear }}
      action={of.problem.conflict && <Button size="small" onClick={() => void of.reload().then(() => { of.clear(); onReload?.(); })}>Tải lại</Button>}
    />
  );
}

/** Giá trị gõ dừng lại một lúc mới gửi đi tìm. */
function useSettled(value: string, wait = 350) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), wait);
    return () => window.clearTimeout(timer);
  }, [value, wait]);
  return settled;
}

type Found = { value: string; label: string };
/** Ô chọn có tìm trên máy chủ. `known` là các mục đã chọn sẵn, để hiện tên thay vì mã. */
function Picker({ value, onChange, placeholder, known = [], fixed = [], search, label }: {
  value?: string; onChange?: (value: string) => void; placeholder: string; known?: Found[]; fixed?: Found[]; label: string;
  search: (q: string) => Promise<Found[]>;
}) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const q = useSettled(text.trim());
  useEffect(() => {
    if (q.length < 2) { setFound([]); setState('idle'); return; }
    let current = true;
    setState('loading');
    search(q).then(rows => { if (current) { setFound(rows); setState('idle'); } }, () => { if (current) { setFound([]); setState('error'); } });
    return () => { current = false; };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = q.length < 2 ? [...fixed, ...known] : found;
  const unique = rows.filter((row, i) => rows.findIndex(other => other.value === row.value) === i);
  if (value && !unique.some(row => row.value === value)) unique.unshift(known.find(row => row.value === value) ?? { value, label: value });
  return (
    <Select
      showSearch={{ filterOption: false, onSearch: setText }} aria-label={label} placeholder={placeholder} value={value || null}
      onChange={next => { setText(''); onChange?.(next); }} options={unique} loading={state === 'loading'} style={{ width: '100%' }}
      notFoundContent={state === 'loading' ? 'Đang tìm' : state === 'error' ? 'Không tìm được. Vui lòng thử lại.' : q.length < 2 ? 'Nhập ít nhất 2 ký tự' : 'Không có kết quả'}
    />
  );
}

type PickerProps = { value?: string; onChange?: (value: string) => void; label: string; known?: Found[]; placeholder?: string };
type SearchResult = { items: { id: string; code: string; name: string }[] };
export function ProcedurePicker(props: PickerProps) {
  return <Picker placeholder="Tên hoặc mã thủ tục" {...props} search={async q =>
    (await http.post<SearchResult>('/public/procedures/search', { q })).items.map(item => ({ value: item.code, label: item.code + ' · ' + item.name }))}/>;
}

type LawResult = { items: { id: string; code: string; title: string; kind: string; status: string }[] };
/** Văn bản trong kho luật, hoặc chính bản công bố của thủ tục. */
export function LawPicker(props: PickerProps) {
  return <Picker placeholder="Số hiệu hoặc tên văn bản" fixed={[{ value: 'cong-bo', label: 'Bản công bố của thủ tục' }]} {...props} search={async q =>
    (await http.post<LawResult>('/public/procedures/laws', { q })).items.filter(item => item.kind !== 'Bản dịch văn bản')
      .map(item => ({ value: item.id, label: [item.code, item.title, item.status].filter(Boolean).join(' · ') }))}/>;
}

/** Tên thủ tục theo mã, chỉ để hiển thị. */
export function useProcedureNames(codes: string[]) {
  const wanted = [...new Set(codes)].sort();
  const [names, setNames] = useState<Record<string, string>>({});
  const missing = wanted.filter(code => !names[code]).join(',');
  useEffect(() => {
    if (!missing) return;
    let current = true;
    void Promise.all(missing.split(',').map(async code => {
      const { items } = await http.post<SearchResult>('/public/procedures/search', { q: code });
      return [code, items.find(item => item.code === code)?.name ?? code] as const;
    })).then(rows => { if (current) setNames(old => ({ ...old, ...Object.fromEntries(rows) })); }, () => undefined);
    return () => { current = false; };
  }, [missing]);
  return names;
}

export const useList = <T,>(path: string, params: Parameters<typeof query>[0]) => useApi<T>(ADMIN + path + query({ ...params }), { keepPrevious: true });
