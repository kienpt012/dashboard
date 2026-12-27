import { LoginOutlined, MenuOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons';
import { Button, Grid } from 'antd';
import { lazy, Suspense, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { localityTitle, useLocality } from '@/app/locality';
import { useThemeMode } from '@/app/theme';
import { BrandMark } from '@/components/BrandMark';
import { BackToTop } from '@/components/Scroll';
import { currentYear } from '@/lib/format';
import { readDesk } from '@/pages/procedures/Desk';
import { TthcChatbot } from './TthcChatbot';
import './public.css';

// Ngăn trình đơn chỉ tải khi mở lần đầu, không làm chậm trang trên điện thoại.
const Drawer = lazy(() => import('antd/es/drawer'));

const LINKS = [
  { to: '/', label: 'Trang chủ', end: true },
  { to: '/thu-tuc', label: 'Thủ tục hành chính', end: false },
  { to: '/phan-anh', label: 'Phản ánh, kiến nghị', end: false },
  { to: '/lich-lam-viec', label: 'Lịch làm việc', end: false },
];

/** Khung chung của khu vực dành cho người dân: đầu trang, điều hướng, chân trang. */
export function PublicShell({ children, title, width, footer = true }: { children: ReactNode; title?: string; width?: number; footer?: boolean }) {
  const locality = useLocality();
  const { dark, setChoice } = useThemeMode();
  const screens = Grid.useBreakpoint();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const unit = locality.configured ? localityTitle(locality) : 'Trung tâm điều hành';

  useEffect(() => setOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    document.title = title ? `${title} · ${unit}` : `${locality.brandName} · ${unit}`;
  }, [title, unit, locality.brandName]);

  const nav = LINKS.map(link => (
    <NavLink key={link.to} to={link.to} end={link.end} reloadDocument={link.to === '/thu-tuc' || location.pathname === '/thu-tuc'} className={({ isActive }) => `pub-nav-link${isActive ? ' active' : ''}`}>
      {link.label}
    </NavLink>
  ));

  return (
    <div className="pub" style={width ? ({ '--pub-width': `${width}px` } as CSSProperties) : undefined}>
      <header className="pub-header">
        <div className="pub-container pub-header-inner">
          <Link to="/" className="pub-brand">
            <BrandMark size={38} />
            <strong>{unit}</strong>
          </Link>
          {screens.lg ? (
            <nav className="pub-nav" aria-label="Điều hướng">
              {nav}
            </nav>
          ) : null}
          <div className="pub-actions">
            <Button
              type="text"
              icon={dark ? <SunOutlined /> : <MoonOutlined />}
              aria-label={dark ? 'Dùng giao diện sáng' : 'Dùng giao diện tối'}
              onClick={() => setChoice(dark ? 'light' : 'dark')}
            />
            {screens.lg ? (
              <Link reloadDocument to="/admin/login" className="pub-login">
                <LoginOutlined /> Cán bộ đăng nhập
              </Link>
            ) : (
              <Button type="text" icon={<MenuOutlined />} onClick={() => { setOpened(true); setOpen(true); }} aria-label="Mở menu" />
            )}
          </div>
        </div>
      </header>
      {opened && <Suspense><Drawer open={open} onClose={() => setOpen(false)} placement="right" size={280} title={unit}>
        <nav className="pub-nav vertical">{nav}</nav>
        <Link reloadDocument to="/admin/login" className="pub-login">
          <LoginOutlined /> Cán bộ đăng nhập
        </Link>
      </Drawer></Suspense>}
      <main className="pub-main">{children}</main>
      {footer && (
        <footer className="pub-footer">
          <div className="pub-container pub-footer-inner">
            <div>
              <strong>{locality.agencyName}</strong>
              {locality.address && <span>{locality.address}</span>}
              {locality.phone && <span>Điện thoại {locality.phone}</span>}
              {locality.email && <span>{locality.email}</span>}
              {locality.website && (
                <a href={locality.website} target="_blank" rel="noopener noreferrer">
                  {locality.website}
                </a>
              )}
            </div>
            <span>© {currentYear()} {locality.brandName}</span>
          </div>
        </footer>
      )}
      <BackToTop />
      {!readDesk() && <TthcChatbot />}
    </div>
  );
}

/** Tiêu đề khu vực trong trang công khai. */
export function PublicSection({ title, extra, children, id, tone }: { title?: ReactNode; extra?: ReactNode; children: ReactNode; id?: string; tone?: 'alt' }) {
  return (
    <section className={`pub-section${tone ? ` ${tone}` : ''}`} id={id}>
      <div className="pub-container">
        {(title || extra) && (
          <div className="pub-section-head">
            {title && <h2>{title}</h2>}
            {extra}
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
