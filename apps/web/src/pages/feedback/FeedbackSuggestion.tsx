import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Flex, Spin, Tag, Typography } from 'antd';
import { useEffect } from 'react';
import { useMe } from '@/app/session';
import { useDepartments } from '@/hooks/useRefs';
import { http } from '@/lib/api';
import { isGlobal } from '@/lib/roles';
import type { FeedbackCategory } from '@/types/core';
import { FEEDBACK_CATEGORY } from './labels';
import { routeFeedback } from './routing';

type Result = { state: 'pending' | 'unavailable' }
  | { state: 'ready'; label: string; reason: string; confidence: number; review: boolean; fallback: boolean };

export function FeedbackSuggestion({ id, action, onSuggestedCategory, onSuggestedDepartment }: {
  id: string; action?: 'assign' | 'triage';
  onSuggestedCategory?: (category: FeedbackCategory) => void;
  onSuggestedDepartment?: (departmentId: string) => void;
}) {
  const user = useMe();
  const units = useDepartments();
  const path = '/feedbacks/' + id + '/suggestion';
  const query = useQuery({
    queryKey: [path, user.id],
    queryFn: ({ signal }) => http.get<Result>(path + '?retry=true', signal),
    refetchInterval: q => q.state.data?.state === 'pending' ? 3000 : false,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = query.data;
  const allowed = (units.data ?? []).filter(d => isGlobal(user) || d.id === user.departmentId);
  const { category, department } = data?.state === 'ready' ? routeFeedback(data.label, allowed) : {};
  const suggestedCategory = action === 'triage' && !query.isError ? category : undefined;
  const suggestedId = action === 'assign' && !query.isError ? department?.id : undefined;
  useEffect(() => {
    if (suggestedCategory) onSuggestedCategory?.(suggestedCategory);
  }, [suggestedCategory, onSuggestedCategory]);
  useEffect(() => {
    if (suggestedId) onSuggestedDepartment?.(suggestedId);
  }, [suggestedId, onSuggestedDepartment]);

  if (query.isError || data?.state === 'unavailable') {
    return <Flex align="center" wrap gap={8} style={{ marginBottom: 12 }}>
      <Typography.Text type="secondary">Chưa có gợi ý AI. Bạn vẫn có thể xử lý thủ công.</Typography.Text>
      <Button size="small" loading={query.isFetching} onClick={() => void query.refetch()}>Thử lại</Button>
    </Flex>;
  }
  if (data?.state !== 'ready') return <Flex gap={8} style={{ marginBottom: 12 }}>
    <Spin size="small" /> AI đang phân tích. Bạn có thể tiếp tục xử lý.
  </Flex>;

  return <Alert showIcon type={data.review ? 'warning' : 'info'} style={{ marginBottom: action ? 16 : 0 }}
    title={<Flex align="center" wrap gap={6}>
      <strong>AI đề xuất · {data.label}</strong>
      <Tag>Độ tin cậy {Math.round(data.confidence * 100)}%</Tag>
      {data.review && <Tag color="orange">Cần rà soát</Tag>}
    </Flex>}
    description={<Flex vertical gap={6} align="start">
      {data.fallback && <span>Dựa trên các phản ánh tương tự.</span>}
      {data.reason && <span>{data.reason}</span>}
      {action !== 'assign' && <span>Nhóm vấn đề · <strong>{category ? FEEDBACK_CATEGORY[category] : 'Cán bộ chọn nhóm phù hợp'}</strong></span>}
      {action !== 'triage' && <span>Đơn vị · <strong>{department?.name ?? 'Cán bộ chọn đơn vị phù hợp'}</strong></span>}
      <Typography.Text type="secondary">{action ? 'Kiểm tra lựa chọn trước khi xác nhận.' : 'Mở Phân loại hoặc Phân công để sử dụng gợi ý.'}</Typography.Text>
    </Flex>}
  />;
}
