import { Card, Tabs } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { Page } from '@/components/Page';
import { useApi } from '@/hooks/useApi';
import { num } from '@/lib/format';
import { Changes } from './Changes';
import { Demand } from './Demand';
import { Forms } from './Forms';
import { ADMIN, type ChangeList, type FormState, type ReportList } from './model';
import { Reports } from './Reports';
import { Sources } from './Sources';
import { Wards } from './Wards';
import './review.css';

// Rà soát thủ tục (ND-03): việc cần rà, khoá mở tờ khai, nội dung của phường, nguồn cập nhật, báo từ người dân, nhu cầu tra cứu.

const TABS = ['viec', 'to-khai', 'phuong', 'nguon', 'bao-sai', 'nhu-cau'] as const;
type Tab = (typeof TABS)[number];
const EVERY = 60_000;

export default function ProcedureReview() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find(name => name === params.get('muc')) ?? 'viec';
  const open = (muc: Tab, more: Record<string, string> = {}) => setParams({ ...(muc !== 'viec' && { muc }), ...more });
  const changes = useApi<ChangeList>(ADMIN + '/changes?status=OPEN&pageSize=1', { refetchInterval: EVERY });
  const reports = useApi<ReportList>(ADMIN + '/reports?status=OPEN&pageSize=1', { refetchInterval: EVERY });
  const forms = useApi<FormState[]>(ADMIN + '/forms', { refetchInterval: EVERY });
  const stopped = forms.data?.filter(form => form.blocked || form.status !== 'ACTIVE').length ?? 0;
  const openWard = (code: string) => open('phuong', { ma: code });
  const label = (text: string, count = 0) => count ? text + ' (' + num(count) + ')' : text;
  return (
    <Page title="Rà soát thủ tục" wide>
      <Card className="card-flush">
        <Tabs className="rv-tabs" activeKey={tab} onChange={key => open(key as Tab)} destroyOnHidden items={[
          { key: 'viec', label: label('Việc cần rà', changes.data?.total), children: <Changes id={params.get('id')} select={id => open('viec', id ? { id } : {})} openWard={openWard}/> },
          { key: 'to-khai', label: label('Tờ khai', stopped), children: <Forms/> },
          { key: 'phuong', label: 'Nội dung của phường', children: <Wards code={params.get('ma')} select={code => open('phuong', code ? { ma: code } : {})}/> },
          { key: 'nguon', label: 'Nguồn cập nhật', children: <Sources/> },
          { key: 'bao-sai', label: label('Báo từ người dân', reports.data?.open), children: <Reports openWard={openWard}/> },
          { key: 'nhu-cau', label: 'Nhu cầu tra cứu', children: <Demand/> },
        ]}/>
      </Card>
    </Page>
  );
}
