import { useReadScope } from '@/components/ReadScope';
import { useApi } from '@/hooks/useApi';
import { currentYear } from '@/lib/format';
import type { Overview } from '@/types/domain';

// Dùng chung dữ liệu với Trung tâm điều hành khi cùng năm và phạm vi xem.
export function useDeskOverview(year = currentYear(), enabled = true) {
  const { scope } = useReadScope();
  return useApi<Overview>(`/ioc/overview?year=${year}&scope=${scope}`, { enabled, refetchInterval: 120_000 });
}
