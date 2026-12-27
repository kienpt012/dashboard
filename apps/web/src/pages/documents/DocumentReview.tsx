import { CheckOutlined, CloseOutlined, DownloadOutlined, DownOutlined, EditOutlined, FileSyncOutlined, PauseCircleOutlined, RedoOutlined, RightOutlined, SafetyCertificateOutlined, SendOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, Card, Col, Descriptions, Empty, Flex, Pagination, Progress, Result, Row, Segmented, Space, Tag, Tooltip, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMe } from '@/app/session';
import { Page } from '@/components/Page';
import { ReasonModal } from '@/components/ReasonModal';
import { ScrollBox } from '@/components/Scroll';
import { LoadError, PageSkeleton } from '@/components/States';
import { invalidate, useAction, useApi } from '@/hooks/useApi';
import { ApiError, errorText, http, saveBlob } from '@/lib/api';
import { candidatePlan, date, fileSize, fromNow, msUntil, num, pct, until } from '@/lib/format';
import { frequencyLabel } from '@/lib/periods';
import { APPROVERS, can, WORKING } from '@/lib/roles';
import { documentTypeLabels, type DocumentTextResponse, type IndicatorCandidate, type SourceDocumentDetail } from '@/types/core';
import { ApproveModal, ProposalForm, type Proposal } from '../proposals/Proposals';
import { DOC_STATUS } from './Documents';
import { LegalBasis } from '@/components/LegalBasis';
import { DocText, findQuote, scrollIntoBox } from '@/components/DocText';
import { LazyDocxViewer } from '@/components/docx/LazyDocxViewer';
import { LazyPdfViewer } from '@/components/pdf/LazyPdfViewer';
import type { Box } from '@/components/pdf/PdfViewer';
import { VerificationPanel } from './Verification';
import { CandidateSheetActions } from './CandidateSheet';
import { SheetGrid, useSheetEdits, type SheetRow } from './SheetGrid';
import { CandidateSignals, flagCountTag, matchTag, methodTag } from './ReviewSignals';

type Location = { pageNumber: number; box: Box | null; matchBox: Box | null; quote: string; score: number };
type Original = 'pdf' | 'docx' | 'image' | null;

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
type SourceRow = Pick<IndicatorCandidate, 'id' | 'name' | 'sourceQuote' | 'pageNumber'>;

function quoteOf(item: SourceRow) {
  const quote = item.sourceQuote?.trim();
  return quote && quote.length >= 6 ? quote.slice(0, 1000) : item.name;
}

function originalKind(mimeType?: string): Original {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === DOCX) return 'docx';
  return mimeType?.startsWith('image/') ? 'image' : null;
}

/** Ảnh chụp văn bản hiển thị nguyên bản, vừa khung. */
function ImageOriginal({ bytes, type, title }: { bytes: ArrayBuffer; type: string; title: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([bytes], { type }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes, type]);
  return <div className="doc-image">{url && <img src={url} alt={title} />}</div>;
}

const STATUS: Record<string, { label: string; color: string }> = {
  PROPOSED: { label: 'Chưa trình', color: 'default' },
  SUBMITTED: { label: 'Chờ duyệt', color: 'gold' },
  APPROVED: { label: 'Đã duyệt', color: 'green' },
  REJECTED: { label: 'Từ chối', color: 'red' },
};

const JOB_LABEL: Record<string, string> = { DOCUMENT_PARSE: 'Đọc văn bản', INDICATOR_EXTRACT: 'Trích xuất chỉ tiêu' };

type GroupBy = 'section' | 'category' | 'none';

/**
 * Gom đề xuất theo đề mục của văn bản (như người soạn chia) hoặc theo lĩnh vực chuẩn. Danh sách đã theo thứ tự đọc
 * của văn bản, nên nhóm xếp theo lần xuất hiện đầu tiên và trong nhóm giữ nguyên thứ tự.
 */
function groupCandidates(list: IndicatorCandidate[], by: GroupBy) {
  const label = (item: IndicatorCandidate) => (by === 'section' ? item.groupName : item.category)?.trim() || null;
  if (by === 'none' || !list.some(label)) return [{ key: '', title: '', items: list }];
  const groups = new Map<string, { key: string; title: string; items: IndicatorCandidate[] }>();
  for (const item of list) {
    const title = label(item) ?? (by === 'section' ? 'Chưa rõ đề mục' : 'Chưa xếp lĩnh vực');
    const group = groups.get(title) ?? { key: title, title, items: [] };
    group.items.push(item);
    groups.set(title, group);
  }
  return [...groups.values()];
}

function confidenceColor(value: number) {
  return value >= 0.8 ? 'green' : value >= 0.6 ? 'gold' : 'red';
}

function CandidateCard({ item, active, screen, onSelect, onEdit, onApprove, onReject }: { item: IndicatorCandidate; active: boolean; screen: boolean; onSelect: () => void; onEdit: () => void; onApprove: () => void; onReject: () => void }) {
  const { modal } = App.useApp();
  const submit = useAction(() => http.post(`/candidates/${item.id}/submit`, { expectedVersion: item.version }), { success: 'Đã trình đề xuất', refresh: ['/candidates', '/my-work', '/documents'] });
  const merge = useAction((targetId: string) => http.post(`/candidates/${item.id}/merge`, { expectedVersion: item.version, targetId }), {
    success: 'Đã gộp vào chỉ tiêu có sẵn',
    refresh: ['/candidates', '/my-work', '/documents', '/targets'],
  });
  const applyCode = useAction((code: string) => http.patch(`/candidates/${item.id}`, { expectedVersion: item.version, standardCode: code }), {
    success: 'Đã gắn mã chỉ tiêu',
    refresh: ['/candidates'],
  });
  const confirmMerge = (targetId: string) => {
    const target = item.similarTargets?.items.find(entry => entry.id === targetId);
    modal.confirm({
      title: 'Gộp vào chỉ tiêu có sẵn?',
      content: `Đề xuất "${item.name}" không tạo chỉ tiêu mới; văn bản nguồn được ghi thêm vào hồ sơ chỉ tiêu ${target?.code ?? ''}. Giá trị của chỉ tiêu có sẵn giữ nguyên.`,
      okText: 'Gộp',
      onOk: () => merge.mutateAsync(targetId),
    });
  };
  const target = candidatePlan(item);
  const allowEdit = item.canEdit && (item.status !== 'SUBMITTED' || item.canDecide);
  return (
    <div className={`candidate${active ? ' active' : ''}`} onClick={onSelect} role="button" tabIndex={0} onKeyDown={event => event.key === 'Enter' && onSelect()}>
      <Flex justify="space-between" gap={8} align="flex-start">
        <Typography.Text strong>
          {item.ordinal ? <span className="candidate-ordinal">({item.ordinal})</span> : null}
          {item.name}
        </Typography.Text>
        <Space size={4}>
          <Tag color={STATUS[item.status]?.color}>{item.verificationSheetId && item.status === 'PROPOSED' ? 'Đã trình theo bảng' : item.autoApproved ? 'Tự thông qua' : STATUS[item.status]?.label}</Tag>
        </Space>
      </Flex>
      <Space size={[4, 4]} wrap style={{ margin: '6px 0' }}>
        <Tooltip title={item.extractionMethod === 'LLM' ? `Mô hình ${item.model ?? ''}` : item.extractionMethod === 'TABLE' ? 'Đọc từ bảng' : 'Theo quy tắc'}>
          <Tag icon={<SafetyCertificateOutlined />} color={confidenceColor(item.confidence)}>
            Tin cậy {pct(item.confidence * 100)}
          </Tag>
        </Tooltip>
        <Tag color={item.kind === 'PROGRESS_UPDATE' ? 'cyan' : 'geekblue'}>{item.kind === 'PROGRESS_UPDATE' ? 'Cập nhật số liệu' : 'Chỉ tiêu mới'}</Tag>
        {item.pageNumber && <Tag>Trang {item.pageNumber}</Tag>}
        {item.category && <Tag color="purple">{item.category}</Tag>}
        {item.humanEdited && <Tag color="blue">Đã hiệu chỉnh</Tag>}
        {methodTag(item)}
        {matchTag(item)}
        {flagCountTag(item)}
      </Space>
      <Descriptions
        size="small"
        column={2}
        colon={false}
        className="candidate-fields"
        items={[
          { label: 'Mục tiêu', children: target },
          { label: 'Năm', children: item.targetYear ?? '—' },
          ...(item.actualValue !== null && item.actualValue !== undefined ? [{ label: 'Thực hiện', children: `${num(item.actualValue)}${item.unit ? ` ${item.unit}` : ''}`, span: 2 }] : []),
          { label: 'Kỳ báo cáo', children: item.frequency ? frequencyLabel[item.frequency] : '—' },
          { label: 'Hạn', children: item.deadline ? date(item.deadline) : '—' },
          { label: 'Phòng chủ trì', children: item.responsibleDepartment?.name ?? item.responsibleDepartmentName ?? '—', span: 2 },
          ...(item.legalBasis ? [{ label: 'Căn cứ', children: <LegalBasis text={item.legalBasis} />, span: 2 }] : []),
        ]}
      />
      {item.warnings?.length ? <Alert type="warning" showIcon title={item.warnings.join('; ')} style={{ marginTop: 6 }} /> : null}
      {active || item.validationFlags?.length || item.ocrReadings?.length || item.similarTargets?.items.length || item.mergedTarget ? (
        <CandidateSignals item={item} onMerge={confirmMerge} onUseCode={allowEdit ? code => applyCode.mutate(code) : undefined} merging={merge.isPending} usingCode={applyCode.isPending} />
      ) : null}
      {item.matchedTarget && !item.similarTargets?.items.length && !item.mergedTarget && (
        <div className="entry-meta" style={{ marginTop: 6 }}>
          Gần giống: <Link to={`/admin/targets/${item.matchedTarget.id}`}>{item.matchedTarget.title}</Link>
        </div>
      )}
      {item.createdTarget && (
        <div className="entry-meta" style={{ marginTop: 6 }}>
          Đã tạo chỉ tiêu: <Link to={`/admin/targets/${item.createdTarget.id}`}>{item.createdTarget.title}</Link>
        </div>
      )}
      {item.status === 'SUBMITTED' && item.autoApproveAt && (
        <div className={`entry-meta${msUntil(item.autoApproveAt) <= 86_400_000 ? ' tone-bad' : ''}`} style={{ marginTop: 6 }}>
          Đã trình · tự thông qua {until(item.autoApproveAt)}
        </div>
      )}
      {(item.status === 'APPROVED' || item.status === 'REJECTED') && (item.reviewedBy || item.autoApproved) && (
        <div className="entry-meta" style={{ marginTop: 6 }}>
          {item.autoApproved ? 'Hệ thống tự thông qua' : `${item.status === 'APPROVED' ? 'Duyệt' : 'Từ chối'} bởi ${item.reviewedBy?.fullName}`}
          {item.reviewedAt ? ` · ${fromNow(item.reviewedAt)}` : ''}
        </div>
      )}
      {item.reviewNote && item.status === 'REJECTED' && <div className="entry-meta tone-bad" style={{ marginTop: 6 }}>{item.reviewNote}</div>}
      {(allowEdit || item.canDecide || screen) && (
        <Flex gap={6} wrap justify="flex-end" style={{ marginTop: 10 }} onClick={event => event.stopPropagation()}>
          {allowEdit && (
            <Button size="small" icon={<EditOutlined />} onClick={onEdit}>
              Sửa
            </Button>
          )}
          {item.canEdit && !item.document?.verificationRequired && item.status === 'PROPOSED' && (
            <Button size="small" icon={<SendOutlined />} loading={submit.isPending} onClick={() => submit.mutate()}>
              Trình
            </Button>
          )}
          {(item.canDecide || screen) && (
            <Button size="small" danger icon={<CloseOutlined />} onClick={onReject}>
              {item.canDecide ? 'Từ chối' : 'Loại'}
            </Button>
          )}
          {item.canDecide && (
            <Button size="small" type="primary" icon={<CheckOutlined />} onClick={onApprove}>
              Duyệt
            </Button>
          )}
        </Flex>
      )}
    </div>
  );
}

export default function DocumentReview() {
  const { id = '' } = useParams();
  return <ReviewContent key={id} id={id} />;
}

function ReviewContent({ id }: { id: string }) {
  const edits = useSheetEdits(id);
  const user = useMe();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const [watching, setWatching] = useState(false);
  const doc = useApi<SourceDocumentDetail>(`/documents/${id}`, { refetchInterval: watching ? 4000 : false });
  const detail = doc.data;
  const processing = detail ? detail.status === 'PROCESSING' || detail.status === 'UPLOADED' || detail.jobs.some(job => job.status === 'PENDING' || job.status === 'PROCESSING') : false;
  useEffect(() => {
    // Đang xử lý thì theo dõi; vừa xử lý xong thì tải lại nội dung và đề xuất.
    if (processing) setWatching(true);
    else if (watching) {
      setWatching(false);
      void invalidate(client, [`/documents/${id}/text`, '/candidates', '/documents']);
    }
  }, [processing, watching, client, id]);
  const text = useApi<DocumentTextResponse>(detail && detail.status === 'PROCESSED' ? `/documents/${id}/text` : null);
  const candidates = useApi<SheetRow[]>(`/candidates?documentId=${id}`, { refetchInterval: processing ? 5000 : false });
  const [mode, setMode] = useState<'grid' | 'cards'>('grid');
  const [chosenFilter, setFilter] = useState<string>();
  const submitted = useMemo(() => !detail?.verificationRequired && can(user, APPROVERS)
    ? (candidates.data ?? []).filter(item => item.status === 'SUBMITTED' && item.canDecide && !item.verificationSheetId)
    : [], [detail?.verificationRequired, candidates.data, user]);
  const filter = chosenFilter === 'SUBMITTED' && !submitted.length ? 'APPROVED' :
    chosenFilter ?? (submitted.length ? 'SUBMITTED' : 'OPEN');
  const [groupBy, setGroupBy] = useState<GroupBy>('section');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [snapshot, setSnapshot] = useState<SourceRow | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Proposal | null | undefined>(undefined);
  const [approving, setApproving] = useState<Proposal | null>(null);
  const [rejecting, setRejecting] = useState<IndicatorCandidate | null>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const originalRef = useRef<HTMLDivElement>(null);
  // PDF, Word, ảnh: xem bản gốc (PDF tô đúng dòng của đề xuất) hoặc chữ hệ thống đã đọc.
  const original = originalKind(detail?.mimeType);
  const isPdf = original === 'pdf';
  const [view, setView] = useState<'original' | 'text'>('original');
  // Tệp gốc gắn với mã văn bản: chuyển sang văn bản khác thì tải lại, không giữ bản của văn bản trước.
  const [file, setFile] = useState<{ id: string; buffer: ArrayBuffer } | null>(null);
  const bytes = file?.id === id ? file.buffer : null;
  useEffect(() => {
    if (!original || view !== 'original' || bytes) return;
    let active = true;
    http
      .blob(`/documents/${id}/download`)
      .then(blob => blob.arrayBuffer())
      .then(buffer => active && setFile({ id, buffer }))
      .catch(error => active && message.error(errorText(error, 'Không mở được tệp gốc')));
    return () => {
      active = false;
    };
  }, [original, view, bytes, id, message]);

  const reextract = useAction(() => http.post(`/documents/${id}/extract`), { success: 'Đã yêu cầu trích xuất lại', refresh: [`/documents/${id}`, '/candidates'] });
  const reparse = useAction(() => http.post(`/documents/${id}/reparse`), { success: 'Đã yêu cầu đọc lại văn bản', refresh: [`/documents/${id}`, '/documents'] });
  const cancel = useAction((jobId: string) => http.post(`/documents/${id}/extraction-jobs/${jobId}/cancel`), { success: 'Đã dừng trích xuất', refresh: [`/documents/${id}`, '/candidates'] });
  const reject = useAction(({ item, reason }: { item: IndicatorCandidate; reason: string }) => http.post(`/candidates/${item.id}/reject`, { expectedVersion: item.version, reason }), {
    success: 'Đã từ chối đề xuất',
    refresh: ['/candidates', '/my-work'],
    onDone: () => setRejecting(null),
  });

  const list = useMemo(
    () => filter === 'SUBMITTED' ? submitted : (candidates.data ?? []).filter(item =>
      filter === 'ALL' ? true : filter === 'OPEN' ? item.status === 'PROPOSED' || item.status === 'SUBMITTED' : item.status === filter,
    ),
    [candidates.data, submitted, filter],
  );
  const grouping = mode === 'grid' ? 'section' : groupBy;
  const groups = useMemo(() => groupCandidates(list, grouping), [list, grouping]);
  const toggleGroup = (key: string) => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const selected = snapshot ?? (candidates.data ?? []).find(item => item.id === selectedId) ?? null;
  const located = useQuery({
    queryKey: [`/documents/${id}/locate`, selected?.id, selected?.sourceQuote, selected?.name],
    enabled: Boolean(isPdf && selected && quoteOf(selected) && detail?.status === 'PROCESSED'),
    staleTime: Infinity,
    queryFn: () => http.post<{ location: Location | null }>(`/documents/${id}/locate`, { text: quoteOf(selected!), pageNumber: selected!.pageNumber ?? undefined }),
  });
  const location = located.data?.location ?? null;
  const pdfFocus = location
    ? { pageNumber: location.pageNumber, box: location.box, matchBox: location.matchBox, label: 'Đề xuất lấy từ đây' }
    : selected?.pageNumber
      ? { pageNumber: selected.pageNumber }
      : null;
  const pages = text.data?.pages ?? [];
  const current = pages.find(item => item.pageNumber === page) ?? pages[0];
  const textQuote = useMemo(() => {
    if (!selected || !current || (selected.pageNumber && selected.pageNumber !== current.pageNumber)) return null;
    const quote = quoteOf(selected);
    return findQuote(current.text, quote) ? quote : selected.name;
  }, [current, selected]);

  function focusSource(row: SourceRow) {
    if (selectedId === row.id) scrollIntoBox(originalRef.current?.querySelector('.pdf-mark, .pdf-mark-text, .docx-hit'));
    setSnapshot({ id: row.id, name: row.name, sourceQuote: row.sourceQuote, pageNumber: row.pageNumber });
    setSelectedId(row.id);
    if (original === 'image' && pages.length) setView('text');
  }

  useEffect(() => {
    if (!selected) return;
    const sourcePage = selected.pageNumber ?? location?.pageNumber;
    if (sourcePage) setPage(sourcePage);
    else if (!original || view === 'text') {
      const quote = quoteOf(selected);
      const match = text.data?.pages.find(item => findQuote(item.text, quote));
      if (match) setPage(match.pageNumber);
    }
  }, [selected, location?.pageNumber, original, view, text.data]);

  useEffect(() => {
    scrollIntoBox(textRef.current?.querySelector('.quote-mark'));
  }, [selectedId, current, snapshot, view, textQuote]);

  if (doc.error && !doc.data) {
    if (doc.error instanceof ApiError && doc.error.status === 404)
      return (
        <Result
          status="404"
          title="Không tìm thấy văn bản"
          extra={
            <Link to="/admin/documents">
              <Button>Về kho văn bản</Button>
            </Link>
          }
        />
      );
    return <LoadError error={doc.error} retry={() => void doc.refetch()} />;
  }
  if (!detail) return <PageSkeleton />;

  const activeJob = detail.jobs.find(job => job.status === 'PENDING' || job.status === 'PROCESSING');
  const extractJob = detail.jobs.find(job => job.kind === 'INDICATOR_EXTRACT' && (job.status === 'PENDING' || job.status === 'PROCESSING'));
  const counts = (candidates.data ?? []).reduce<Partial<Record<string, number>>>((acc, item) => ({ ...acc, [item.status]: (acc[item.status] ?? 0) + 1 }), {});
  const clerk = user.role === 'CLERK';
  const canProcess = can(user, WORKING) && (!detail.verificationRequired || (clerk && !detail.hasVerificationSheets));
  const showProposals = !detail.verificationRequired || clerk;
  const sheetEnabled = !processing && detail.status === 'PROCESSED' && (detail.verificationRequired ? clerk : can(user, WORKING));

  async function download() {
    try {
      saveBlob(await http.blob(`/documents/${id}/download`), detail!.originalName);
    } catch (error) {
      message.error(errorText(error, 'Không tải được tệp'));
    }
  }

  return (
    <Page
      breadcrumb={[{ label: 'Kho văn bản', to: '/admin/documents' }, { label: detail.code }]}
      title={detail.title}
      tags={
        <Space size={6}>
          <Tag>{documentTypeLabels[detail.docType]}</Tag>
          <Badge status={DOC_STATUS[detail.status].badge} text={DOC_STATUS[detail.status].label} />
        </Space>
      }
      meta={
        <>
          {detail.docNumber && <span>Số {detail.docNumber}</span>}
          {detail.issuedBy && <span>{detail.issuedBy}</span>}
          {detail.issuedDate && <span>Ngày {date(detail.issuedDate)}</span>}
          {detail.pageCount ? <span>{detail.pageCount} trang{detail.ocrUsed ? ' · có nhận dạng ảnh' : ''}</span> : null}
          <span>
            {detail.uploadedBy.fullName} tải lên {fromNow(detail.createdAt)} · {fileSize(detail.size)}
          </span>
        </>
      }
      extra={
        <>
          <Button icon={<DownloadOutlined />} onClick={() => void download()}>
            Tệp gốc
          </Button>

          {can(user, WORKING) && extractJob && (
            <Button
              icon={<PauseCircleOutlined />}
              loading={cancel.isPending}
              onClick={() =>
                modal.confirm({
                  title: 'Dừng trích xuất?',
                  content: 'Kết quả chưa hoàn tất sẽ không được áp dụng.',
                  okText: 'Dừng',
                  okButtonProps: { danger: true },
                  onOk: () => cancel.mutateAsync(extractJob.id),
                })
              }
            >
              Dừng trích xuất
            </Button>
          )}
          {canProcess && !activeJob && detail.status === 'PROCESSED' && (
            <Button
              icon={<RedoOutlined />}
              loading={reextract.isPending}
              onClick={() =>
                modal.confirm({
                  title: 'Trích xuất lại văn bản?',
                  content: 'Đề xuất chưa xử lý sẽ được thay bằng kết quả mới; đề xuất đã duyệt hoặc đã hiệu chỉnh được giữ nguyên.',
                  okText: 'Trích xuất lại',
                  onOk: () => reextract.mutateAsync(),
                })
              }
            >
              Trích xuất lại
            </Button>
          )}
          {canProcess && !activeJob && (detail.status === 'PROCESSED' || detail.status === 'FAILED') && (
            <Tooltip title={detail.parserVersion ? `Đang đọc bằng: ${detail.parserVersion}` : undefined}>
              <Button
                icon={<FileSyncOutlined />}
                loading={reparse.isPending}
                onClick={() =>
                  modal.confirm({
                    title: 'Đọc lại văn bản?',
                    content: 'Hệ thống đọc lại toàn bộ văn bản bằng bộ đọc hiện tại (OCR, bảng, cấu trúc mục) rồi trích xuất lại. Đề xuất đã duyệt hoặc đã hiệu chỉnh được giữ nguyên.',
                    okText: 'Đọc lại',
                    onOk: () => reparse.mutateAsync(),
                  })
                }
              >
                Đọc lại
              </Button>
            </Tooltip>
          )}
        </>
      }
      wide
    >
      {activeJob && (
        <Card size="small" style={{ marginBottom: 16 }}>
          <Flex align="center" gap={16} wrap>
            <Badge status="processing" text={`${JOB_LABEL[activeJob.kind] ?? activeJob.kind}${activeJob.status === 'PENDING' ? ' (đang chờ)' : ''}`} />
            {activeJob.kind === 'DOCUMENT_PARSE' && activeJob.pagesTotal ? (
              <Progress style={{ flex: 1, minWidth: 200, margin: 0 }} percent={Math.round(((activeJob.pagesDone ?? 0) / activeJob.pagesTotal) * 100)} format={() => `${activeJob.pagesDone ?? 0}/${activeJob.pagesTotal} trang`} />
            ) : activeJob.chunksTotal ? (
              <Progress style={{ flex: 1, minWidth: 200, margin: 0 }} percent={Math.round(((activeJob.chunksDone ?? 0) / activeJob.chunksTotal) * 100)} format={() => `${activeJob.chunksDone ?? 0}/${activeJob.chunksTotal} đoạn`} />
            ) : null}
            {activeJob.startedAt && <span className="muted">Bắt đầu {fromNow(activeJob.startedAt)}</span>}
          </Flex>
        </Card>
      )}
      {detail.status === 'FAILED' && <Alert type="error" showIcon title="Không xử lý được văn bản" description={detail.processingError} style={{ marginBottom: 16 }} />}

      {sheetEnabled && (
        <CandidateSheetActions verification={detail.verificationRequired} documentId={detail.id}
          documentCode={detail.code} candidates={filter === 'OPEN' || filter === 'ALL' ? candidates.data ?? [] : []}
          submitted={filter === 'SUBMITTED' ? submitted : []} busy={edits.busy}
          onApproved={() => setFilter('APPROVED')} onApplied={() => { setMode('grid'); setFilter('OPEN'); }} />
      )}
      <Row gutter={[16, 16]} className="sheet-review">
        <Col xs={24} lg={showProposals ? 9 : 12} xxl={showProposals ? 10 : 12}>
          <Card
            size="small"
            className="card-flush doc-viewer"
            title={
              <Flex gap={8} align="center" wrap>
                <span style={{ marginRight: 'auto' }}>Nội dung văn bản</span>
                {original && (
                  <Segmented
                    size="small"
                    value={view}
                    onChange={value => setView(value as 'original' | 'text')}
                    options={[
                      { value: 'original', label: 'Bản gốc' },
                      { value: 'text', label: 'Chữ đã đọc' },
                    ]}
                  />
                )}
                {(!original || view === 'text') && pages.length > 1 && <Pagination simple size="small" current={current?.pageNumber ?? 1} total={pages.length} pageSize={1} onChange={setPage} />}
              </Flex>
            }
          >
            {original && view === 'original' ? (
              <div ref={originalRef} className={`doc-preview is-pdf review-pdf${original === 'pdf' ? '' : ` is-${original}`}`}>
                {!bytes ? (
                  <PageSkeleton />
                ) : original === 'pdf' ? (
                  <LazyPdfViewer data={bytes} focus={pdfFocus} />
                ) : original === 'docx' ? (
                  <LazyDocxViewer data={bytes} quote={selected ? quoteOf(selected) : null} />
                ) : (
                  <ImageOriginal bytes={bytes} type={detail.mimeType} title={detail.title} />
                )}
              </div>
            ) : text.isLoading ? (
              <PageSkeleton />
            ) : current ? (
              <ScrollBox bodyClassName="doc-text is-structured" ref={textRef} label="Về đầu văn bản">
                {current.ocrUsed && (
                  <Tag style={{ marginBottom: 8 }}>
                    Nhận dạng ảnh{current.ocrConfidence ? ` · độ tin cậy ${pct(current.ocrConfidence)}` : ''}
                  </Tag>
                )}
                <DocText text={current.text} quote={textQuote} />
              </ScrollBox>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={processing ? 'Đang đọc văn bản' : 'Chưa có nội dung'} style={{ padding: 32 }} />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={showProposals ? 15 : 12} xxl={showProposals ? 14 : 12}>
          {showProposals && (
          <Card
            className="card-flush sheet-card"
            size="small"
            loading={candidates.isLoading}
            title={`Đề xuất trích xuất (${num(candidates.data?.length ?? detail.counts.candidates)})`}
            extra={<Segmented size="small" value={mode} disabled={edits.busy}
              onChange={value => setMode(value as 'grid' | 'cards')}
              options={[{ value: 'grid', label: 'Bảng' }, { value: 'cards', label: 'Thẻ' }]} />}
          >
            <Flex className="card-filter" gap={8} wrap>
              <Segmented
                size="small"
                value={filter}
                disabled={edits.busy}
                onChange={value => setFilter(String(value))}
                options={[
                  ...(submitted.length ? [{ value: 'SUBMITTED', label: `Chờ tôi duyệt ${submitted.length}` }] : []),
                  { value: 'OPEN', label: `Chờ xử lý ${(counts.PROPOSED ?? 0) + (counts.SUBMITTED ?? 0)}` },
                  { value: 'APPROVED', label: `Đã duyệt ${counts.APPROVED ?? 0}` },
                  { value: 'REJECTED', label: `Từ chối ${counts.REJECTED ?? 0}` },
                  { value: 'ALL', label: 'Tất cả' },
                ]}
              />
              {mode === 'cards' && <Segmented
                size="small"
                value={groupBy}
                onChange={value => setGroupBy(value as GroupBy)}
                options={[
                  { value: 'section', label: 'Theo đề mục' },
                  { value: 'category', label: 'Theo lĩnh vực' },
                  { value: 'none', label: 'Không nhóm' },
                ]}
              />}
            </Flex>
            {candidates.error && !candidates.data ? (
              <LoadError error={candidates.error} retry={() => void candidates.refetch()} />
            ) : list.length ? mode === 'grid' ? (
              <SheetGrid key={filter} groups={groups} selectedId={selectedId} onSelect={focusSource} edits={edits} readonly={!sheetEnabled || edits.state === 'stale'} />
            ) : (
              <ScrollBox bodyClassName="candidate-list">
                {groups.map(group => {
                  const open = !collapsed.has(group.key);
                  return (
                    <div key={group.key || 'all'} className="candidate-group">
                      {group.title && (
                        <button type="button" className="candidate-group-head" aria-expanded={open} onClick={() => toggleGroup(group.key)}>
                          {open ? <DownOutlined /> : <RightOutlined />}
                          <span className="candidate-group-title">{group.title}</span>
                          <span className="candidate-group-count">{group.items.length}</span>
                        </button>
                      )}
                      {open && group.items.map(item => (
                        <CandidateCard
                          key={item.id}
                          item={item}
                          active={item.id === selectedId}
                          screen={clerk && !item.verificationSheetId && (item.origin === 'AI' || !!detail.verificationRequired) && item.status === 'PROPOSED'}
                          onSelect={() => { setSnapshot(null); setSelectedId(item.id); }}
                          onEdit={() => setEditing(item as unknown as Proposal)}
                          onApprove={() => setApproving(item as unknown as Proposal)}
                          onReject={() => setRejecting(item)}
                        />
                      ))}
                    </div>
                  );
                })}
              </ScrollBox>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={processing ? 'Đang trích xuất' : 'Không có đề xuất'} style={{ padding: 32 }} />
            )}
          </Card>
          )}
          {detail.verificationRequired && <div className="sheet-verification" inert={edits.busy}>
            <VerificationPanel documentId={id} candidates={candidates.data ?? []} onAdd={() => setEditing(null)} onFocus={focusSource} />
          </div>}
        </Col>
      </Row>
      <ProposalForm sourceId={editing === null ? id : undefined} open={editing !== undefined} item={editing} onClose={() => setEditing(undefined)} />
      <ApproveModal item={approving} onClose={() => setApproving(null)} />
      <ReasonModal
        open={Boolean(rejecting)}
        title="Từ chối đề xuất"
        label="Lý do từ chối"
        okText="Từ chối"
        danger
        max={500}
        loading={reject.isPending}
        onCancel={() => setRejecting(null)}
        onSubmit={reason => rejecting && reject.mutate({ item: rejecting, reason })}
      />
    </Page>
  );
}
