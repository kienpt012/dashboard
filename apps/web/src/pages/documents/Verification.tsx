import { DownloadOutlined, FileSearchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Collapse, DatePicker, Empty, Flex, Input, Progress, Radio, Select, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMe } from '@/app/session';
import { LoadError } from '@/components/States';
import { useAction, useApi } from '@/hooks/useApi';
import { http, saveBlob } from '@/lib/api';
import { candidatePlan, date, dateTime } from '@/lib/format';
import { frequencyLabel } from '@/lib/periods';
import type { IndicatorCandidate } from '@/types/core';

const stages = {
  SUBMITTED: 'Chờ Lãnh đạo Văn phòng', DISPATCHED: 'Chờ tiếp nhận', RECEIVED: 'Chờ phân công',
  CHECKING: 'Đang đối chiếu', REVIEWED: 'Chờ Thủ trưởng xem xét', CORRECTION: 'Kiến nghị sửa',
  RETURNED: 'Đã trả Văn thư', FINALIZED: 'Đã chốt',
};
const commands = {
  dispatch: 'Duyệt chuyển', receive: 'Xác nhận tiếp nhận', assign: 'Phân công',
  review: 'Gửi kết quả', recheck: 'Yêu cầu kiểm tra lại', requestCorrection: 'Kiến nghị sửa bảng',
  return: 'Trả Văn thư sửa', finalize: 'Chốt danh sách',
};
type Action = keyof typeof commands;
type Stage = keyof typeof stages;
type Summary = {
  id: string; documentId: string; revision: number; stage: Stage; dueAt: string | null;
  department: { name: string; code: string }; document: { title: string; code: string };
};
type SourceRow = Pick<IndicatorCandidate, 'id' | 'name' | 'sourceQuote' | 'pageNumber'>;
type Row = SourceRow & Pick<IndicatorCandidate, 'ordinal' | 'targetText' | 'targetValue' | 'unit' | 'direction' | 'frequency' | 'deadline' | 'targetYear'>;
type Check = { id: string; matches: boolean; correction?: string };
type Review = { checks: Check[]; missing: string; sourceChecked: boolean };
type Sheet = Summary & {
  version: number; scope?: string; actions: Action[]; rows: Row[]; review?: Review;
  history: { stage: Stage; name: string; note?: string; at: string; result?: Review }[];
  candidates: { id: string; createdTargetId?: string }[];
};
type Staff = { id: string; fullName: string };
type Data = { sheets: Sheet[]; staff: Staff[] };
const refresh = ['/verification', '/candidates', '/documents', '/notifications', '/targets', '/ioc', '/my-work'];

function StageTag({ stage }: { stage: Stage }) {
  const color = stage === 'FINALIZED' ? 'green' : ['RETURNED', 'CORRECTION'].includes(stage) ? 'orange' : 'blue';
  return <Tag color={color}>{stages[stage]}</Tag>;
}

export function VerificationInbox() {
  const user = useMe();
  const inbox = useApi<Summary[]>(['CLERK', 'STAFF', 'MANAGER'].includes(user.role) ? '/verification' : null, { refetchInterval: 30000 });
  if (!inbox.data?.length) return null;
  return (
    <Card size="small" title="Bảng chỉ tiêu đang xử lý" style={{ marginBottom: 16 }}>
      <Flex vertical gap={10} style={{ maxHeight: 210, overflowY: 'auto' }}>
        {inbox.data.map(sheet => (
          <Flex key={sheet.id} align="center" wrap gap={8}>
            <StageTag stage={sheet.stage} />
            <Link to={`/admin/documents/${sheet.documentId}?sheet=${sheet.id}`}>{sheet.document.title}</Link>
            <Typography.Text type="secondary">{sheet.department.name} · Bản {sheet.revision}</Typography.Text>
            {sheet.dueAt && sheet.stage === 'CHECKING' && <Tag color={dayjs(sheet.dueAt).isBefore(dayjs()) ? 'red' : 'blue'}>Hạn {date(sheet.dueAt)}</Tag>}
          </Flex>
        ))}
      </Flex>
    </Card>
  );
}

function SubmitPanel({ documentId, candidates, onSelect, onAdd }: {
  documentId: string; candidates: IndicatorCandidate[];
  onSelect: (id: string) => void; onAdd: () => void;
}) {
  const { modal } = App.useApp();
  const groups = new Map<string, IndicatorCandidate[]>();
  const submit = useAction((rows: IndicatorCandidate[]) => http.post<{ id: string }>(`/verification/${documentId}/submit`, {
    departmentId: rows[0].responsibleDepartmentId,
    rows: rows.map(({ id, version }) => ({ id, version })),
  }), { refresh, success: 'Đã trình Lãnh đạo Văn phòng', onDone: result => onSelect(result.id) });
  for (const item of candidates) {
    if (item.status !== 'PROPOSED' || item.verificationSheetId) continue;
    const key = item.responsibleDepartmentId ?? '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  return (
    <Flex vertical gap={10}>
      <Flex align="center" justify="space-between" wrap gap={6}>
        <Typography.Text strong>Bảng theo đơn vị</Typography.Text>
        <Button onClick={onAdd} size="small">Bổ sung chỉ tiêu</Button>
      </Flex>
      {Array.from(groups, ([id, rows]) => (
        <Flex key={id} justify="space-between" align="center" wrap gap={6}>
          <span>{rows[0].responsibleDepartment?.name ?? 'Chưa phân đơn vị'} · {rows.length} dòng</span>
          {id && <Button size="small" loading={submit.isPending} onClick={() => modal.confirm({
            title: 'Trình Lãnh đạo Văn phòng · ' + rows[0].responsibleDepartment?.name,
            content: <ol style={{ maxHeight: 270, overflowY: 'auto' }}>{rows.map(row => (
              <li key={row.id}>{row.ordinal && `Mục ${row.ordinal} · `}{row.name} · {candidatePlan(row)}</li>
            ))}</ol>,
            okText: 'Trình bảng', onOk: () => submit.mutateAsync(rows),
          })}>Trình bảng</Button>}
        </Flex>
      ))}
    </Flex>
  );
}

function SheetDetail({ sheet, staff, onFocus }: { sheet: Sheet; staff: Staff[]; onFocus: (row: SourceRow) => void }) {
  const { modal } = App.useApp();
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [missing, setMissing] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const [assignee, setAssignee] = useState<string>();
  const [scope, setScope] = useState(sheet.scope ?? '');
  const [due, setDue] = useState<string>();
  const canReview = sheet.actions.includes('review');
  const canAssign = sheet.actions.includes('assign');
  const count = Object.keys(checks).length;
  const ready = confirmed && count === sheet.rows.length && Object.values(checks).every(item => item.matches || item.correction?.trim());
  const change = useAction((action: Action) => http.post(`/verification/${sheet.id}/decision`, {
    action, expectedVersion: sheet.version, note: note.trim() || undefined,
    ...(action === 'assign' ? { assigneeId: assignee, scope, dueAt: due } : {}),
    ...(action === 'review' ? { checks: Object.values(checks), missing, sourceChecked: confirmed } : {}),
  }), { refresh, success: 'Đã cập nhật bảng đối chiếu' });
  const download = useAction(async () => {
    const blob = await http.blob(`/verification/${sheet.id}/excel`);
    saveBlob(blob, `${sheet.document.code}_${sheet.department.code}_v${sheet.revision}.xlsx`);
  });
  const needsNote = (action: Action) => ['return', 'recheck', 'requestCorrection'].includes(action);
  const disabled = (action: Action) => {
    if (needsNote(action)) return !note.trim();
    if (action === 'review') return !ready;
    if (action === 'assign') return !assignee || !scope.trim() || !due;
    return false;
  };
  function decide(action: Action) {
    if (action === 'finalize' || action === 'dispatch') {
      modal.confirm({
        title: commands[action] + ' · Bản ' + sheet.revision,
        content: action === 'finalize'
          ? `Tạo ${sheet.rows.length} chỉ tiêu chính thức, giao chuyên viên đã đối chiếu phụ trách?`
          : `Chuyển văn bản gốc và bảng ${sheet.rows.length} dòng tới ${sheet.department.name}?`,
        okText: commands[action], onOk: () => change.mutateAsync(action),
      });
    } else change.mutate(action);
  }
  return (
    <Flex vertical gap={12}>
      <Flex justify="space-between" wrap align="center" gap={8}>
        <StageTag stage={sheet.stage} />
        <Button size="small" icon={<DownloadOutlined />} loading={download.isPending} onClick={() => download.mutate()}>Excel bản {sheet.revision}</Button>
      </Flex>
      {sheet.scope && <Typography.Text>{sheet.scope} · Hạn {date(sheet.dueAt)}</Typography.Text>}
      <Collapse size="small" items={[{
        key: 'history', label: 'Lịch sử xử lý · ' + sheet.history.length,
        children: sheet.history.map((item, index) => (
          <div key={index} style={{ marginBottom: 8 }}>
            <strong>{item.name}</strong> · {dateTime(item.at)} · {stages[item.stage]}
            {item.note && <div>{item.note}</div>}
            {item.result?.checks.filter(row => !row.matches).map(row => <div key={row.id}>{sheet.rows.find(r => r.id === row.id)?.name} · {row.correction}</div>)}
            {item.result?.missing && <div>Mục thiếu · {item.result.missing}</div>}
          </div>
        )),
      }]} />
      {sheet.history.at(-1)?.note && <Alert type="info" showIcon title={sheet.history.at(-1)?.note} />}
      {canReview && <Progress percent={Math.round(100 * count / sheet.rows.length)} format={() => `${count}/${sheet.rows.length}`} />}
      <Flex vertical gap={8} style={{ maxHeight: '52vh', overflowY: 'auto', paddingRight: 4 }}>
        {sheet.rows.map((row, index) => {
          const check = canReview ? checks[row.id] : sheet.review?.checks.find(item => item.id === row.id);
          const target = sheet.candidates.find(item => item.id === row.id)?.createdTargetId;
          return (
            <Card size="small" key={row.id}>
              <Flex vertical gap={7}>
                <Typography.Text strong>{row.ordinal ? `Mục ${row.ordinal} · ` : `${index + 1}. `}{row.name}</Typography.Text>
                <span>{candidatePlan(row)} · {row.direction === 'LOWER_IS_BETTER' ? 'Càng thấp càng tốt' : 'Càng cao càng tốt'} · {row.frequency && frequencyLabel[row.frequency]} · {row.targetYear} · Hạn {date(row.deadline)}</span>
                <Typography.Text type="secondary">{row.sourceQuote}</Typography.Text>
                <Flex gap={8} wrap align="center">
                  <Button size="small" icon={<FileSearchOutlined />} onClick={() => onFocus(row)}>
                    {row.pageNumber ? 'Trang ' + row.pageNumber : 'Tìm trong bản gốc'}
                  </Button>
                  {target && <Link to={'/admin/targets/' + target}>Mở chỉ tiêu</Link>}
                  {canReview ? (
                    <Radio.Group size="small" value={check?.matches} optionType="button"
                      options={[{ label: 'Khớp', value: true }, { label: 'Sai lệch', value: false }]}
                      onChange={e => setChecks(prev => ({ ...prev, [row.id]: { id: row.id, matches: e.target.value } }))} />
                  ) : check && <Tag color={check.matches ? 'green' : 'red'}>{check.matches ? 'Khớp' : 'Sai lệch'}</Tag>}
                </Flex>
                {check?.matches === false && (canReview
                  ? <Input.TextArea maxLength={1000} placeholder="Giá trị đúng và vị trí trong bản gốc" value={check.correction}
                      onChange={e => setChecks({ ...checks, [row.id]: { ...check, correction: e.target.value } })} />
                  : <Typography.Text type="danger">{check.correction}</Typography.Text>)}
              </Flex>
            </Card>
          );
        })}
      </Flex>
      {sheet.review?.missing && <Alert type="warning" title="Chỉ tiêu còn thiếu" description={sheet.review.missing} />}
      {canReview && (
        <>
          <Input.TextArea value={missing} onChange={e => setMissing(e.target.value)} maxLength={2000}
            placeholder="Chỉ tiêu còn thiếu và vị trí trong bản gốc (nếu có)" />
          <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>Tôi đã đối chiếu toàn bộ bảng với văn bản gốc.</Checkbox>
        </>
      )}
      {canAssign && (
        <>
          <Select value={assignee} onChange={setAssignee} placeholder="Chọn chuyên viên đối chiếu"
            options={staff.map(person => ({ value: person.id, label: person.fullName }))} />
          <Input placeholder="Phạm vi kiểm tra" maxLength={300} value={scope} onChange={e => setScope(e.target.value)} />
          <DatePicker placeholder="Hạn đối chiếu" format="DD/MM/YYYY" minDate={dayjs().startOf('day')}
            onChange={value => setDue(value?.endOf('day').toISOString())} />
        </>
      )}
      {sheet.actions.some(needsNote) && <Input.TextArea placeholder="Lý do khi trả bảng, kiến nghị sửa hoặc yêu cầu kiểm tra lại"
        maxLength={1000} value={note} onChange={e => setNote(e.target.value)} />}
      <Flex gap={8} wrap>
        {sheet.actions.map(action => (
          <Button key={action} type={needsNote(action) ? 'default' : 'primary'} loading={change.isPending}
            disabled={disabled(action)} onClick={() => decide(action)}>{commands[action]}</Button>
        ))}
      </Flex>
    </Flex>
  );
}

export function VerificationPanel({ documentId, candidates, onAdd, onFocus }: {
  documentId: string; candidates: IndicatorCandidate[]; onAdd: () => void; onFocus: (row: SourceRow) => void;
}) {
  const clerk = useMe().role === 'CLERK';
  const [params, setParams] = useSearchParams();
  const query = useApi<Data>('/verification?documentId=' + documentId, { refetchInterval: 30000 });
  const select = (id: string) => setParams(prev => { prev.set('sheet', id); return prev; }, { replace: true });
  const sheets = query.data?.sheets ?? [];
  const sheet = sheets.find(item => item.id === params.get('sheet')) ?? sheets[0];
  return (
    <Card size="small" title="Đối chiếu chỉ tiêu theo đơn vị" loading={query.isLoading} style={{ marginBottom: 16 }}>
      {query.error && <LoadError error={query.error} retry={() => void query.refetch()} />}
      {query.data && (
        <Flex vertical gap={14}>
          {clerk && <SubmitPanel documentId={documentId} candidates={candidates} onAdd={onAdd} onSelect={select} />}
          {sheet ? (
            <>
              <Select style={{ width: '100%' }} value={sheet.id} onChange={select}
                options={sheets.map(item => ({ value: item.id, label: item.department.name + ' · Bản ' + item.revision + ' · ' + stages[item.stage] }))} />
              <SheetDetail key={sheet.id + '-' + sheet.version} sheet={sheet} staff={query.data.staff} onFocus={onFocus} />
            </>
          ) : !clerk && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có bảng gửi đến bạn" />}
        </Flex>
      )}
    </Card>
  );
}
