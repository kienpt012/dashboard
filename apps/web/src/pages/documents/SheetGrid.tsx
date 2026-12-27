import { CheckCircleOutlined, EditOutlined, LoadingOutlined, WarningOutlined } from '@ant-design/icons';
import { App, Button, Flex } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { Fragment, memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useMe } from '@/app/session';
import { useDepartments } from '@/hooks/useRefs';
import { errorText, http } from '@/lib/api';
import { STANDARD_CATEGORIES } from '@/lib/categories';
import { date } from '@/lib/format';
import { can, isGlobal, WORKING } from '@/lib/roles';
import type { CurrentUser } from '@/types/auth';
import type { IndicatorCandidate } from '@/types/core';
import type { FrameworkKind } from '@/types/domain';
import './sheet-grid.css';

export type SheetRow = IndicatorCandidate & { targetKind?: FrameworkKind; proposedById?: string | null };
const frequency = { MONTHLY: 'Tháng', QUARTERLY: 'Quý', SEMIANNUAL: '6 tháng', YEARLY: 'Năm' };
const direction = { HIGHER_IS_BETTER: 'Càng cao càng tốt', LOWER_IS_BETTER: 'Càng thấp càng tốt' };
const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 15 });
const status = { PROPOSED: 'Chưa trình', SUBMITTED: 'Đã gửi', APPROVED: 'Đã duyệt', REJECTED: 'Từ chối' };
// Khuôn Phụ lục 1 và Phụ lục 2 (thêm Kỳ báo cáo) của quyết định giao chỉ tiêu.
const APPENDIX_COLUMNS = [
  { field: 'ordinal', title: 'STT', width: 46 },
  { field: 'name', title: 'Chỉ tiêu', width: 250 },
  { field: 'unit', title: 'Đơn vị tính', width: 92 },
  { field: 'plan', title: 'Kế hoạch', width: 118 },
  { field: 'frequency', title: 'Kỳ báo cáo', width: 92 },
  { field: 'department', title: 'Đơn vị chủ trì báo cáo', width: 148 },
  { field: 'note', title: 'Ghi chú', width: 96 },
] as const;
// Thông tin hệ thống cần để theo dõi, không có trong phụ lục: chỉ hiện khi mở đủ cột.
const EXTRA_COLUMNS = [
  { field: 'deadline', title: 'Hạn hoàn thành', width: 145 },
  { field: 'direction', title: 'Chiều đánh giá', width: 174 },
  { field: 'category', title: 'Lĩnh vực', width: 200 },
  { field: 'page', title: 'Trang gốc', width: 98 },
  { field: 'status', title: 'Trạng thái', width: 142 },
] as const;
type Column = (typeof APPENDIX_COLUMNS | typeof EXTRA_COLUMNS)[number]['field'];
type SheetColumn = { field: Column; title: string; width: number };
const isExtra = (field: Column) => EXTRA_COLUMNS.some(column => column.field === field);
type Field = Exclude<Column, 'page' | 'status'>;
type Position = { row: number; col: number };
type Edit = { id: string; field: Field; value: string; initial: string; typed: boolean };
type Cell = { draft?: string; saved?: string; error?: string; pending: number };
type Changes = Partial<Record<Field, Cell>>;
type Saved = { id: string; version: number; missing: string[] };

export function canEditSheetRow(row: SheetRow, user: CurrentUser) {
  if (!can(user, WORKING) || row.verificationSheetId || (row.document?.verificationRequired && user.role !== 'CLERK')) return false;
  if (row.status === 'SUBMITTED') return !!row.canDecide;
  return row.status === 'PROPOSED' && (row.canEdit || (user.role === 'STAFF' && !!user.departmentId &&
    row.origin === 'AI' && row.responsibleDepartmentId === user.departmentId));
}

function editable(row: SheetRow, field: Column, user: CurrentUser): field is Field {
  return field !== 'page' && field !== 'status' && canEditSheetRow(row, user) &&
    !(field === 'department' && user.role === 'STAFF' && row.origin === 'AI');
}

// Như missingApprovalFields. Năm kế hoạch được sửa riêng trong Thẻ.
export function missingCells(row: SheetRow) {
  const missing: Field[] = [];
  const task = row.targetKind === 'TASK';
  if (row.name.trim().length < 3) missing.push('name');
  if (!task && !row.unit?.trim()) missing.push('unit');
  if (!task && (row.targetValue == null || row.targetValue < 0)) missing.push('plan');
  if (!row.responsibleDepartmentId) missing.push('department');
  if (!row.deadline) missing.push('deadline');
  if (!task && !row.frequency) missing.push('frequency');
  return missing;
}

function cellText(row: SheetRow, field: Column) {
  switch (field) {
    case 'plan': return row.targetText?.trim() || row.planText || (row.targetValue == null ? '' : numberFormat.format(row.targetValue));
    case 'department': return row.responsibleDepartment?.name ?? row.responsibleDepartmentName ?? '';
    case 'deadline': return row.deadline ? date(row.deadline) : '';
    case 'frequency': return row.frequency ? frequency[row.frequency] : '';
    case 'direction': return row.direction ? direction[row.direction] : '';
    case 'note': return row.description ?? '';
    case 'page': return row.pageNumber?.toString() ?? '';
    case 'status': return row.verificationSheetId && row.status === 'PROPOSED' ? 'Đã trình theo bảng' : status[row.status];
    default: return row[field] ?? '';
  }
}

function roman(value: number) {
  let text = '';
  for (const [n, symbol] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const) {
    while (value >= n) { value -= n; text += symbol; }
  }
  return text;
}

/** Giữ giá trị đang gõ tách khỏi dữ liệu đã lưu, kể cả khi sửa liên tiếp cùng một ô. */
export function useSheetEdits(documentId: string) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const queues = useRef(new Map<string, Promise<number>>());
  const pending = useRef(0);
  const revision = useRef(0);
  const [changes, setChanges] = useState<Record<string, Changes>>({});
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'stale'>('idle');

  function update(id: string, field: Field, change: (cell: Cell) => Cell) {
    setChanges(previous => ({
      ...previous, [id]: { ...previous[id], [field]: change(previous[id]?.[field] ?? { pending: 0 }) },
    }));
  }

  // Đọc lại giá trị chuẩn, quyền và cờ sau đợt sửa.
  async function refresh() {
    const current = revision.current;
    setState('saving');
    const key = [`/candidates?documentId=${documentId}`];
    await client.invalidateQueries({ queryKey: key, exact: true });
    if (current !== revision.current) return;
    const query = client.getQueryState(key);
    if (query?.status !== 'success' || query.isInvalidated) {
      setState('stale');
      return;
    }
    queues.current.clear();
    setChanges(previous => {
      const errors: Record<string, Changes> = {};
      for (const [id, cells] of Object.entries(previous)) {
        for (const field of Object.keys(cells) as Field[]) {
          const error = cells[field]?.error;
          if (error) (errors[id] ??= {})[field] = { error, pending: 0 };
        }
      }
      return errors;
    });
    setState('saved');
    void client.invalidateQueries({ predicate: query => {
      const path = query.queryKey[0];
      return typeof path === 'string' && path !== key[0] && ['/candidates', '/my-work', '/workspace'].some(p => path.startsWith(p));
    } });
  }

  function save(row: SheetRow, field: Field, value: string) {
    const { id } = row;
    revision.current++;
    pending.current++;
    setState('saving');
    update(id, field, cell => ({ ...cell, draft: value, pending: cell.pending + 1, error: undefined }));
    // Mỗi dòng có hàng đợi riêng. Lần lưu lỗi giữ phiên bản và giá trị đã lưu gần nhất.
    const previous = queues.current.get(id) ?? Promise.resolve(row.version);
    const next = previous.then(async version => {
      try {
        const result = await http.patch<Saved>(`/documents/${documentId}/candidate-sheet/rows/${id}`, { version, field, value });
        update(id, field, cell => ({ ...cell, saved: value, pending: cell.pending - 1 }));
        return result.version;
      } catch (error) {
        const reason = errorText(error, 'Không lưu được ô');
        update(id, field, cell => ({ ...cell, pending: cell.pending - 1, error: cell.pending === 1 ? reason : undefined }));
        message.error(reason);
        return version;
      } finally {
        if (--pending.current === 0) void refresh();
      }
    });
    queues.current.set(id, next);
  }

  return { changes, state, save, refresh, busy: state === 'saving' || state === 'stale' };
}

function displayed(row: SheetRow, field: Column, changes?: Changes) {
  const cell = field === 'page' || field === 'status' ? undefined : changes?.[field];
  return (cell?.pending ? cell.draft : cell?.saved) ?? cellText(row, field);
}

function address({ row, col }: Position) {
  return String.fromCharCode(65 + col) + (row + 1);
}

/** Tên dòng thành phần dưới hàng dẫn: bỏ phần "Chỉ tiêu cha — " đã có ở hàng trên. */
function shortName(name: string, parent: string) {
  const prefix = `${parent} — `;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

type Placement = { sub: boolean; parent?: string; lead?: { ordinal: string; title: string } };

/** Xếp dòng như phụ lục: dòng thứ hai của một mục ghi "-", chỉ tiêu cha không có dòng riêng thì thêm hàng dẫn. */
function placements(groups: { items: SheetRow[] }[]) {
  const result = new Map<string, Placement>();
  for (const { items } of groups) {
    const names = new Set(items.map(item => item.name.trim()));
    const ordinals = new Map<string, Set<string>>();
    for (const item of items) {
      const parent = item.parentName?.trim();
      if (parent) ordinals.set(parent, (ordinals.get(parent) ?? new Set()).add(item.ordinal ?? ''));
    }
    items.forEach((item, i) => {
      const previous = items[i - 1];
      const parent = item.parentName?.trim() || undefined;
      const led = !!parent && !names.has(parent);
      const shared = led && ordinals.get(parent)!.size === 1;
      result.set(item.id, {
        parent,
        sub: shared || (item.ordinal ? previous?.ordinal === item.ordinal : !!parent),
        lead: led && previous?.parentName?.trim() !== parent ? { ordinal: shared ? item.ordinal ?? '' : '', title: parent } : undefined,
      });
    });
  }
  return result;
}

// Chỉ vẽ lại dòng có thay đổi khi di chuyển hoặc gõ trong bảng dài.
const SheetLine = memo(function SheetLine({ user, columns, item, index, active, changes, readonly, editor, sub, parent }: {
  user: CurrentUser; columns: readonly SheetColumn[]; item: SheetRow; index: number; active?: number; changes?: Changes;
  readonly: boolean; editor?: ReactNode; sub: boolean; parent?: string;
}) {
  const missing = missingCells(item);
  return (
    <tr role="row" data-row={index} className={active != null ? 'is-current' : undefined}>
      <th role="rowheader" scope="row">{index + 1}</th>
      {columns.map(({ field, title }, col) => {
        const selected = col === active;
        const writable = !readonly && editable(item, field, user);
        const cell = field !== 'page' && field !== 'status' ? changes?.[field] : undefined;
        const warning = missing.some(key => key === field);
        const value = displayed(item, field, changes);
        const label = `${title} ${address({ row: index, col })}`;
        // Trình bày như phụ lục; ô nhập và thanh nội dung vẫn giữ giá trị đầy đủ.
        const shown = field === 'ordinal' && sub ? '-' : field === 'name' && parent ? shortName(value, parent) : value;
        return (
          <td key={field} role="gridcell" aria-selected={selected} aria-readonly={!writable} aria-invalid={warning || !!cell?.error}
            aria-label={`${label}, ${value || 'trống'}${warning ? ', cần bổ sung' : ''}${cell?.error ? ', ' + cell.error : ''}`}
            data-col={col} data-field={field} tabIndex={selected ? 0 : -1}
            title={cell?.error || (warning ? `Cần bổ sung ${title.toLowerCase()}` : value)}
            className={cell?.error ? 'has-error' : warning ? 'is-missing' : undefined}>
            {selected && editor ? editor : (
              <>
                <span className="sheet-value">{shown}</span>
                {writable && <button type="button" tabIndex={-1} className="sheet-pencil" aria-label={`Sửa ${label}`}>
                  <EditOutlined />
                </button>}
                {!!cell?.pending && <LoadingOutlined className="sheet-pending" aria-label="Đang lưu" />}
              </>
            )}
          </td>
        );
      })}
    </tr>
  );
});

export function SheetGrid({ groups, selectedId, onSelect, edits, readonly }: {
  groups: { key: string; title: string; items: SheetRow[] }[];
  selectedId: string | null;
  onSelect: (row: SheetRow) => void;
  edits: ReturnType<typeof useSheetEdits>;
  readonly: boolean;
}) {
  const user = useMe();
  const { message } = App.useApp();
  const departments = useDepartments();
  const table = useRef<HTMLTableElement>(null);
  const closing = useRef(false);
  const [cursor, setCursor] = useState<{ id: string; col: number }>();
  const [edit, setEdit] = useState<Edit>();
  const [full, setFull] = useState(false);
  const rows = useMemo(() => groups.flatMap(group => group.items), [groups]);
  const placement = useMemo(() => placements(groups), [groups]);
  // Cột phụ còn thiếu dữ liệu bắt buộc hoặc lưu lỗi thì phải mở để sửa; sửa xong bảng không tự thu lại giữa chừng.
  const needsFull = useMemo(() => rows.some(item => missingCells(item).some(isExtra) ||
    Object.entries(edits.changes[item.id] ?? {}).some(([key, cell]) => cell.error && isExtra(key as Field))), [rows, edits.changes]);
  useEffect(() => { if (needsFull) setFull(true); }, [needsFull]);
  const expanded = full || needsFull;
  const columns = useMemo<readonly SheetColumn[]>(() => {
    const years = new Set(rows.map(item => item.targetYear));
    const [year] = years;
    const mixed = new Set(rows.map(item => cellText(item, 'status'))).size > 1;
    return [
      ...APPENDIX_COLUMNS.map(column => column.field === 'plan' && years.size === 1 && year ? { ...column, title: `Kế hoạch năm ${year}` } : column),
      ...EXTRA_COLUMNS.filter(column => expanded || (column.field === 'status' && mixed)),
    ];
  }, [rows, expanded]);
  const sheetWidth = columns.reduce((width, column) => width + column.width, 44);
  const missing = useMemo(() => rows.flatMap((item, row) =>
    missingCells(item).map(field => ({ row, col: columns.findIndex(column => column.field === field) }))), [rows, columns]);
  const failures = useMemo(() => rows.flatMap((item, row) => {
    const cells = edits.changes[item.id];
    return cells ? (Object.keys(cells) as Field[]).filter(key => cells[key]?.error)
      .map(key => ({ row, col: columns.findIndex(column => column.field === key) })) : [];
  }), [rows, columns, edits.changes]);
  const row = Math.max(0, rows.findIndex(item => item.id === (cursor?.id ?? selectedId)));
  const col = Math.min(cursor?.col ?? 1, columns.length - 1);
  const current = rows[row];
  const { field, title } = columns[col];
  const writable = !readonly && editable(current, field, user);
  const value = displayed(current, field, edits.changes[current.id]);
  const editorOpen = edit?.id === current.id && edit.field === field && writable;
  const error = field !== 'page' && field !== 'status' ? edits.changes[current.id]?.[field]?.error : undefined;

  function focusCell(position: Position) {
    const cell = table.current?.querySelector<HTMLTableCellElement>(`tr[data-row="${position.row}"] td[data-col="${position.col}"]`);
    if (!cell) return;
    cell.focus({ preventScroll: true });
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function focusNext(cells: Position[]) {
    focusCell(cells.find(cell => !cursor || cell.row > row || (cell.row === row && cell.col > col)) ?? cells[0]);
  }

  function selectCell(cell: HTMLTableCellElement) {
    const item = rows[Number(cell.parentElement?.dataset.row)];
    setCursor({ id: item.id, col: Number(cell.dataset.col) });
    onSelect(item);
  }

  function choices(item: SheetRow, key: Field): readonly string[] | undefined {
    if (key === 'frequency') return Object.values(frequency);
    if (key === 'direction') return Object.values(direction);
    if (key === 'category') return STANDARD_CATEGORIES;
    if (key === 'department') return (departments.data ?? []).filter(dept => dept.isActive &&
      (isGlobal(user) || item.proposedById === user.id || dept.id === user.departmentId || dept.id === item.responsibleDepartmentId)
    ).map(dept => dept.name);
  }

  function start(item: SheetRow, key: Column, typed?: string) {
    if (readonly || !editable(item, key, user)) return;
    closing.current = false;
    // Tên trích xuất chưa khớp danh mục chỉ là gợi ý, phải chọn lại đơn vị.
    const changes = edits.changes[item.id];
    const initial = key === 'department' && !item.responsibleDepartmentId && !changes?.department?.pending &&
      changes?.department?.saved == null ? '' : displayed(item, key, changes);
    const options = choices(item, key);
    const match = typed && options?.find(option => option.toLocaleLowerCase('vi').startsWith(typed.toLocaleLowerCase('vi')));
    setEdit({ id: item.id, field: key, initial, value: options ? match || initial : typed ?? initial, typed: typed != null });
  }

  function finish(commit: boolean) {
    // Chuyển tiêu điểm bằng phím cũng phát sự kiện blur.
    if (closing.current) return;
    closing.current = true;
    if (editorOpen && commit && edit.value !== edit.initial) {
      edits.save(current, edit.field, edit.value);
    }
    setEdit(undefined);
  }

  function onKey(event: KeyboardEvent<HTMLTableElement>) {
    if (event.nativeEvent.isComposing || event.altKey) return;
    const key = event.key;
    if (event.ctrlKey || event.metaKey) {
      if (!editorOpen && (key === 'Home' || key === 'End')) {
        event.preventDefault();
        focusCell(key === 'Home' ? { row: 0, col: 0 } : { row: rows.length - 1, col: columns.length - 1 });
      }
      return;
    }
    if (editorOpen && key === 'Escape') {
      event.preventDefault();
      finish(false);
      focusCell({ row, col });
      return;
    }
    if (key === 'Tab' || (editorOpen && key === 'Enter')) {
      if (editorOpen) finish(true);
      const step = event.shiftKey ? -1 : 1;
      if (key === 'Tab') {
        const next = row * columns.length + col + step;
        if (next < 0 || next >= rows.length * columns.length) return;
        event.preventDefault();
        focusCell({ row: Math.floor(next / columns.length), col: next % columns.length });
      } else {
        event.preventDefault();
        focusCell({ row: Math.min(rows.length - 1, Math.max(0, row + step)), col });
      }
      return;
    }
    if (editorOpen) return;
    const arrows: Record<string, Position> = {
      ArrowDown: { row: row + 1, col }, ArrowUp: { row: row - 1, col },
      ArrowLeft: { row, col: col - 1 }, ArrowRight: { row, col: col + 1 },
    };
    if (arrows[key]) {
      event.preventDefault();
      focusCell(arrows[key]);
    } else if (writable && (key === 'Enter' || key === 'F2' || key.length === 1)) {
      event.preventDefault();
      start(current, field, key.length === 1 ? key : undefined);
    } else if (writable && key === 'Delete' && value) {
      event.preventDefault();
      edits.save(current, field, '');
    }
  }

  function editor() {
    if (!editorOpen) return null;
    const options = choices(current, edit.field);
    const props = {
      className: 'sheet-editor', autoFocus: true, value: edit.value,
      'aria-label': `Sửa ${title} ${address({ row, col })}`,
      onBlur: () => finish(true),
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
        setEdit({ ...edit, value: event.target.value }),
    };
    if (options) return (
      <select {...props}>
        <option value="">Chưa chọn</option>
        {edit.initial && !options.includes(edit.initial) && <option>{edit.initial}</option>}
        {options.map(option => <option key={option}>{option}</option>)}
      </select>
    );
    const selectText = (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (edit.typed) event.target.setSelectionRange(edit.value.length, edit.value.length);
      else event.target.select();
    };
    return field === 'name' || field === 'note'
      ? <textarea {...props} rows={3} onFocus={selectText} />
      : <input {...props} placeholder={field === 'deadline' ? 'dd/mm/yyyy' : undefined} onFocus={selectText} />;
  }

  let index = 0;
  return (
    <div className="sheet-grid">
      <Flex className="sheet-bar" align="center" gap={8}>
        <strong className="sheet-address" title={title}>{address({ row, col })}</strong>
        <span className="sheet-content" title={error || value}>
          {editorOpen ? edit.value : value || (writable ? 'Ô trống' : 'Chỉ đọc')}
        </span>
        <span role="status" className="sheet-state">
          {edits.state === 'saving' ? <><LoadingOutlined /> Đang lưu</> :
            edits.state === 'stale' ? <Button size="small" danger onClick={() => void edits.refresh()}>Tải lại bảng</Button> :
            failures.length ? <Button size="small" danger onClick={() => focusNext(failures)}>Lỗi lưu ({failures.length})</Button> :
            edits.state === 'saved' ? <><CheckCircleOutlined /> Đã lưu</> : !writable ? <span className="muted">Chỉ đọc</span> : null}
        </span>
        {missing.length > 0 && <Button size="small" className="sheet-warning" icon={<WarningOutlined />}
          title="Đến ô còn thiếu tiếp theo" onClick={() => focusNext(missing)}>
          Thiếu {missing.length} ô
        </Button>}
        <Button size="small" aria-pressed={expanded} disabled={needsFull || editorOpen}
          title={needsFull ? 'Cột phụ còn ô cần bổ sung' : 'Hạn hoàn thành, chiều đánh giá, lĩnh vực, trang gốc, trạng thái'}
          onClick={() => { setCursor({ id: current.id, col: 1 }); setFull(!full); }}>
          {expanded ? 'Theo mẫu phụ lục' : 'Hiện đủ cột'}
        </Button>
      </Flex>
      {error && <div className="sheet-error" role="alert">{error}</div>}
      <div className="sheet-scroll">
        <table ref={table} role="grid" aria-label="Bảng chỉ tiêu" style={{ minWidth: sheetWidth }} onKeyDown={onKey}
          onFocus={event => {
            if (event.target instanceof HTMLTableCellElement) selectCell(event.target);
          }}
          onClick={event => {
            const target = event.target as HTMLElement;
            const cell = target.closest<HTMLTableCellElement>('td[data-col]');
            if (!cell || target.closest('.sheet-editor')) return;
            if (document.activeElement !== cell) cell.focus({ preventScroll: true });
            if (target.closest('.sheet-pencil')) {
              start(rows[Number(cell.parentElement?.dataset.row)], columns[Number(cell.dataset.col)].field);
            }
          }}
          onDoubleClick={event => {
            if (!editorOpen && (event.target as HTMLElement).closest('td[data-col]')) start(current, field);
          }}
          onCopy={event => {
            if (editorOpen) return;
            event.preventDefault();
            event.clipboardData.setData('text/plain', value);
          }}
          onPaste={event => {
            if (editorOpen || !writable) return;
            event.preventDefault();
            if (!event.clipboardData.types.includes('text/plain')) return;
            const text = event.clipboardData.getData('text/plain').replace(/\r?\n$/, '');
            if (/[\r\n\t]/.test(text)) return void message.warning('Chỉ dán được một ô mỗi lần.');
            if (text !== value || (field === 'department' && !current.responsibleDepartmentId)) edits.save(current, field, text);
          }}>
          <colgroup>
            <col style={{ width: 44 }} />
            {columns.map(column => <col key={column.field} style={{ width: column.width }} />)}
          </colgroup>
          <thead>
            <tr role="row" className="sheet-letters">
              <th role="columnheader" aria-label="Số hàng" />
              {columns.map((column, i) => <th role="columnheader" key={column.field} className={i === col ? 'is-current' : undefined}>
                {String.fromCharCode(65 + i)}
              </th>)}
            </tr>
            <tr role="row">
              <th role="columnheader">#</th>
              {columns.map(column => <th key={column.field} scope="col" role="columnheader">{column.title}</th>)}
            </tr>
          </thead>
          {groups.map((group, i) => (
            <tbody key={group.key}>
              {group.title && <tr role="row" className="sheet-group">
                <th role="rowheader">{roman(i + 1)}</th>
                <th role="rowheader" colSpan={columns.length}><span>{group.title.replace(/^(?:\d+(?:\.\d+)*[.)]|[a-zđ]\))\s+/iu, '')}</span></th>
              </tr>}
              {group.items.map(item => {
                const active = index === row;
                const { sub, parent, lead } = placement.get(item.id)!;
                return <Fragment key={item.id}>
                  {lead && <tr role="row" className="sheet-parent">
                    <th role="rowheader" />
                    <td role="gridcell" data-field="ordinal">{lead.ordinal}</td>
                    <td role="gridcell" colSpan={columns.length - 1}>{lead.title}</td>
                  </tr>}
                  <SheetLine item={item} user={user} columns={columns} index={index++} active={active ? col : undefined}
                    sub={sub} parent={parent}
                    readonly={readonly} changes={edits.changes[item.id]} editor={active && editorOpen ? editor() : undefined} />
                </Fragment>;
              })}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
