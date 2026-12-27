import { CheckCircleOutlined, FileSearchOutlined, FormOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Result, Skeleton } from 'antd';
import { Link } from 'react-router-dom';
import { useThemeMode } from '@/app/theme';
import { useApi } from '@/hooks/useApi';
import { errorText } from '@/lib/api';
import { PublicRenderer, themeStyle } from '../public-site/Renderer';
import type { PublicDashboardResponse } from '../public-site/types';
import { PublicShell } from './PublicShell';

function HomeSkeleton() {
  return (
    <div className="pub-container pd-page-body">
      <div className="pd-skeleton">
        {[12, 8, 4, 6, 6].map((span, index) => (
          <div key={index} style={{ gridColumn: `span ${span}` }}>
            <Skeleton active paragraph={{ rows: span === 12 ? 2 : 5 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Trang chủ dành cho người dân: dựng theo bản trang công khai đã công bố (hoặc bố cục mặc định). */
export default function PublicHome() {
  const { dark } = useThemeMode();
  const page = useApi<PublicDashboardResponse>('/public/dashboard', { staleTime: 60_000 });
  const config = page.data?.config;
  const overview = page.data?.data.overview;
  const hasHeader = config?.settings.showHeader ?? true;
  const services = (
    <nav className="pub-services" aria-label="Dịch vụ dành cho người dân">
      <Link reloadDocument to="/thu-tuc"><FileSearchOutlined /> Tra cứu thủ tục</Link>
      <Link to="/phan-anh"><FormOutlined /> Gửi phản ánh</Link>
      <Link to="/phan-anh?tab=tra-cuu"><FileSearchOutlined /> <span>Tra cứu<span className="pub-service-detail"> phản ánh</span></span></Link>
      <Link to="/phan-anh?tab=cong-khai"><CheckCircleOutlined /> <span>Kết quả<span className="pub-service-detail"> công khai</span></span></Link>
    </nav>
  );

  return (
    <PublicShell width={config?.theme.contentWidth} footer={config?.settings.showFooter ?? true}>
      <div className="pd-page" style={config ? themeStyle(config, dark) : undefined}>
        {hasHeader ? (
          <section className="pd-hero">
            <div className="pub-container pd-hero-inner">
              <span className="pd-hero-unit">Thông tin công khai</span>
              <h1>Kết quả điều hành{overview && ` năm ${overview.year}`}</h1>
              {services}
            </div>
          </section>
        ) : (
          <div className="pub-container pub-shortcuts">{services}</div>
        )}
        {page.error && !page.data ? (
          <div className="pub-container pd-page-body">
            <Result
              status="warning"
              title="Chưa tải được trang"
              subTitle={errorText(page.error)}
              extra={
                <Button icon={<ReloadOutlined />} onClick={() => void page.refetch()}>
                  Thử lại
                </Button>
              }
            />
          </div>
        ) : !page.data ? (
          <HomeSkeleton />
        ) : (
          <div className="pub-container pd-page-body">
            <PublicRenderer config={page.data.config} data={page.data.data} />
          </div>
        )}
      </div>
    </PublicShell>
  );
}
