import { ArrowLeftOutlined } from '@ant-design/icons';
import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useLocality } from '@/app/locality';
import { BrandMark } from '@/components/BrandMark';
import './auth.css';

/** Khung hai cột của trang đăng nhập và khôi phục mật khẩu. */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  const locality = useLocality();
  useEffect(() => {
    document.title = `${title} · ${locality.brandName}`;
  }, [title, locality.brandName]);
  return (
    <div className="auth">
      <aside className="auth-side">
        <Link to="/" className="auth-brand">
          <BrandMark size={40} />
          {locality.brandName}
        </Link>
        <div className="auth-side-title">
          <strong>Trung tâm điều hành</strong>
          <span>{locality.agencyName}</span>
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <h1>{title}</h1>
          {children}
          <Link to="/" className="auth-back">
            <ArrowLeftOutlined /> Trang thông tin công khai
          </Link>
        </div>
      </main>
    </div>
  );
}
