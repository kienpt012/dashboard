import { DesktopOutlined, LogoutOutlined, MoonOutlined, SunOutlined, UserOutlined } from '@ant-design/icons';
import { ArrowUpRight, ChartColumn, ChevronDown, ClipboardList, Database, Menu, MessagesSquare, Moon, PanelLeft, Search, Settings, Sun } from 'lucide-react';
import { Avatar, Button, Drawer, Dropdown, Grid, Layout, Tooltip, type MenuProps } from 'antd';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { BrandMark } from '@/components/BrandMark';
import { useLocality } from '@/app/locality';
import { useMe } from '@/app/session';
import { useThemeMode, type ThemeChoice } from '@/app/theme';
import { BackToTop } from '@/components/Scroll';
import { ErrorBoundary, PageSkeleton } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { session } from '@/lib/api';
import type { Dossier } from '@/types/domain';
import { APPROVERS, can, initials, isGlobal, roleLabel } from '@/lib/roles';
import { navGroups, navItems, routeInfo, type NavItem } from '../nav';
import { BugReport } from './BugReport';
import { CommandPalette } from './CommandPalette';
import { Jarvis, JarvisMark, type JarvisHandle, type JarvisVoiceState } from './Jarvis';
import { Notifications } from './Notifications';
import { PinToWorkspace } from '@/pages/workspace/PinToWorkspace';
import './layout.css';

const COLLAPSE_KEY = 'ioc_nav_collapsed';

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function Brand({ collapsed }: { collapsed?: boolean }) {
  const locality = useLocality();
  return (
    <Link to="/admin" aria-label={locality.brandName} className={`brand${collapsed ? ' collapsed' : ''}`}>
      <BrandMark size={38} />
      {!collapsed && (
        <span className="brand-text">
          <strong>{locality.brandName}</strong>
          <span>{locality.configured ? locality.agencyName : 'Trung tâm điều hành'}</span>
        </span>
      )}
    </Link>
  );
}

function useCounts() {
  const user = useMe();
  const approvals = useApi<unknown[]>(can(user, APPROVERS) ? '/targets/pending-updates' : null, { refetchInterval: 120_000 });
  const feedback = useApi<{ received?: number; reopenRequested?: number }>('/feedbacks/stats', { refetchInterval: 120_000 });
  return {
    '/admin/approvals': approvals.data?.length ?? 0,
    '/admin/feedback': (feedback.data?.received ?? 0) + (feedback.data?.reopenRequested ?? 0),
  } as Record<string, number>;
}

const mainPaths = ['/admin', '/admin/dieu-hanh', '/admin/viec-cua-toi', '/admin/lich-lam-viec'];
const sections = [
  { name: 'Công tác', icon: ClipboardList },
  { name: 'Chỉ tiêu', icon: ChartColumn },
  { name: 'Dữ liệu', icon: Database },
  { name: 'Người dân', icon: MessagesSquare },
  { name: 'Hệ thống', icon: Settings },
];

function NavMenu({ collapsed, onNavigate, task }: { collapsed?: boolean; onNavigate?: () => void; task: boolean }) {
  const user = useMe();
  const { pathname } = useLocation();
  const counts = useCounts();
  const scoped = !isGlobal(user);
  const allowed = (item: NavItem) => can(user, item.roles);
  const label = (item: NavItem) => (scoped && item.scopedLabel) || item.label;
  const sectionPath = task ? '/admin/van-ban-chi-dao' : pathname;
  const active = navItems.find(item => item.path === sectionPath || (item.path !== '/admin' && sectionPath.startsWith(item.path + '/')));
  const groups = navGroups.map(({ items }, i) => ({
    ...sections[i],
    items: items.filter(item => allowed(item) && !item.hideInSidebar && !mainPaths.includes(item.path) && !item.standalone),
  })).filter(group => group.items.length);
  const current = groups.find(group => group.items.some(item => item === active))?.name;
  const [expanded, setExpanded] = useState<string | undefined>(current ?? 'Chỉ tiêu');
  useEffect(() => { if (current) setExpanded(current); }, [current, pathname]);

  function link(item: NavItem, nested = false) {
    const name = label(item);
    const anchor = (
      <Link
        key={item.path}
        className="nav-link"
        aria-label={name}
        aria-current={item === active ? 'page' : undefined}
        to={item.path}
        target={item.standalone ? '_blank' : undefined}
        rel={item.standalone ? 'noopener' : undefined}
        onClick={onNavigate}
      >
        {!nested && item.icon}
        {!collapsed && <span>{name}</span>}
        {!collapsed && counts[item.path] > 0 && <b className="nav-count">{counts[item.path]}</b>}
        {!collapsed && item.standalone && <ArrowUpRight size={15} />}
      </Link>
    );
    return collapsed ? <Tooltip key={item.path} title={name} placement="right">{anchor}</Tooltip> : anchor;
  }

  return (
    <nav className={collapsed ? 'side-nav is-compact' : 'side-nav'} aria-label="Điều hướng chính">
      <div className="sider-scroll">
        {navItems.filter(item => allowed(item) && mainPaths.includes(item.path)).map(item => link(item))}
        <div className="nav-divider" />
        {groups.map(({ name, icon: Icon, items }) => {
          const open = expanded === name;
          const count = items.reduce((sum, item) => sum + (counts[item.path] || 0), 0);
          const style = 'nav-link nav-heading' + (name === current ? ' current' : '');
          if (collapsed) {
            const menu = items.map(item => ({ key: item.path, icon: item.icon, label: <Link to={item.path}>{label(item)}</Link> }));
            return (
              <Dropdown key={name} placement="bottomLeft" trigger={['click', 'hover']} menu={{ items: menu, selectedKeys: [active?.path ?? ''] }}>
                <button type="button" className={style} aria-label={name}><Icon size={19} /></button>
              </Dropdown>
            );
          }
          return (
            <div key={name} className="nav-section">
              <button type="button" className={style} aria-expanded={open} onClick={() => setExpanded(open ? undefined : name)}>
                <Icon size={18} />
                <span>{name}</span>
                {!open && count > 0 && <b className="nav-count">{count}</b>}
                <ChevronDown size={15} className="nav-chevron" />
              </button>
              <div className="nav-children" inert={!open}>
                <div>{items.map(item => link(item, true))}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="nav-footer">
        {navItems.filter(item => item.standalone && allowed(item)).map(item => link(item))}
        <BugReport collapsed={collapsed} />
      </div>
    </nav>
  );
}

const THEME_ITEMS: { key: ThemeChoice; label: string; icon: React.ReactNode }[] = [
  { key: 'light', label: 'Sáng', icon: <SunOutlined /> },
  { key: 'dark', label: 'Tối', icon: <MoonOutlined /> },
  { key: 'system', label: 'Theo hệ thống', icon: <DesktopOutlined /> },
];

export default function AdminLayout() {
  const user = useMe();
  const location = useLocation();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const mobile = !screens.lg;
  const theme = useThemeMode();
  const locality = useLocality();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const isWorkspace = location.pathname.replace(/\/$/, '') === '/admin';
  const [workspaceFocus, setWorkspaceFocus] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [copilot, setCopilot] = useState(false);
  const [voice, setVoice] = useState<JarvisVoiceState>('off');
  const clientSettings = useApi<{ jarvisIntro: boolean }>('/settings/client', { staleTime: 300_000 });
  const jarvisRef = useRef<JarvisHandle>(null);
  const openJarvis = useCallback(() => setCopilot(true), []);
  const closeJarvis = useCallback(() => setCopilot(false), []);
  /** Bấm nút, Ctrl J, hộp tìm kiếm: mở Jarvis (kèm hiệu ứng, lời chào), hoặc đóng nếu đang mở. */
  const toggleJarvis = useCallback(() => {
    if (copilotRef.current) setCopilot(false);
    else jarvisRef.current?.summon(false);
  }, []);
  const copilotRef = useRef(copilot);
  copilotRef.current = copilot;
  // Dùng kết quả của trang hồ sơ để chọn đúng nhóm điều hướng, không gọi thêm API.
  const target = useMatch('/admin/targets/:id');
  const record = useApi<Dossier>(target && `/targets/${target.params.id}/dossier`, { enabled: false });
  const task = record.data?.kind === 'TASK';
  const pageName = task ? 'Hồ sơ nhiệm vụ' : routeInfo(location.pathname, !isGlobal(user)).label;

  useEffect(() => {
    setDrawer(false);
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  useEffect(() => {
    if (!isWorkspace) setWorkspaceFocus(false);
    const onFocus = (event: Event) => {
      if (isWorkspace) setWorkspaceFocus((event as CustomEvent<boolean>).detail === true);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setWorkspaceFocus(false);
    };
    window.addEventListener('ioc:workspace-focus', onFocus);
    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('ioc:workspace-focus', onFocus);
      window.removeEventListener('keydown', onEscape);
    };
  }, [isWorkspace]);

  useEffect(() => {
    const onCommand = () => setPalette(true);
    const onJarvis = () => jarvisRef.current?.summon(false);
    window.addEventListener('ioc:open-command', onCommand);
    window.addEventListener('ioc:open-jarvis', onJarvis);
    return () => {
      window.removeEventListener('ioc:open-command', onCommand);
      window.removeEventListener('ioc:open-jarvis', onJarvis);
    };
  }, []);

  // Liên kết cũ /admin/copilot: mở sẵn Jarvis.
  useEffect(() => {
    if ((location.state as { copilot?: boolean } | null)?.copilot) setCopilot(true);
  }, [location.state]);

  useEffect(() => {
    document.title = `${pageName} · ${locality.brandName}`;
  }, [pageName, locality.brandName]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette(value => !value);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        toggleJarvis();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleJarvis]);

  function toggle() {
    if (mobile) {
      setDrawer(true);
      return;
    }
    setCollapsed(value => {
      try {
        localStorage.setItem(COLLAPSE_KEY, value ? '0' : '1');
      } catch {
        /* bỏ qua */
      }
      return !value;
    });
  }

  function logout() {
    session.clear();
    navigate('/admin/login', { replace: true });
  }

  const userMenu: MenuProps = {
    items: [
      {
        key: 'who',
        type: 'group',
        label: (
          <div className="user-card">
            <strong>{user.fullName}</strong>
            <span>{user.position || roleLabel[user.role]}</span>
            {user.department && <span>{user.department.name}</span>}
          </div>
        ),
      },
      { type: 'divider' },
      { key: 'profile', icon: <UserOutlined />, label: 'Hồ sơ cá nhân', onClick: () => navigate('/admin/profile') },
      {
        key: 'theme',
        icon: theme.dark ? <MoonOutlined /> : <SunOutlined />,
        label: 'Giao diện',
        children: THEME_ITEMS.map(item => ({
          key: `theme-${item.key}`,
          icon: item.icon,
          label: item.label,
          onClick: () => theme.setChoice(item.key),
        })),
      },
      { type: 'divider' },
      { key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', danger: true, onClick: logout },
    ],
    selectedKeys: [`theme-${theme.choice}`],
  };

  const siderWidth = collapsed ? 72 : 248;

  return (
    <Layout className={`shell${isWorkspace ? ' shell-workspace' : ''}${isWorkspace && workspaceFocus ? ' shell-workspace-focus' : ''}`} hasSider>
      {!mobile && !(isWorkspace && workspaceFocus) && (
        <Layout.Sider width={248} collapsedWidth={72} collapsed={collapsed} trigger={null} className="shell-sider" style={{ position: 'fixed', insetBlock: 0, insetInlineStart: 0 }}>
          <Brand collapsed={collapsed} />
          <NavMenu task={task} collapsed={collapsed} />
        </Layout.Sider>
      )}
      {mobile && (
        <Drawer placement="left" open={drawer} onClose={() => setDrawer(false)} size={272} closable={false} styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column' } }} className="shell-drawer">
          <Brand />
          <NavMenu task={task} onNavigate={() => setDrawer(false)} />
        </Drawer>
      )}
      <Layout style={{ marginInlineStart: mobile || (isWorkspace && workspaceFocus) ? 0 : siderWidth, transition: 'margin-inline-start 0.2s' }}>
        <Layout.Header className="shell-header">
          <Button
            type="text"
            className="head-btn"
            icon={mobile ? <Menu size={21} /> : <PanelLeft size={19} />}
            onClick={toggle}
            aria-label="Thu gọn hoặc mở rộng điều hướng"
          />
          <button type="button" aria-label="Tìm kiếm" className="search-trigger" onClick={() => setPalette(true)}>
            <Search size={17} />
            <span className="search-label">Tìm trang, chỉ tiêu…</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="head-actions">
            {!isWorkspace && <PinToWorkspace key={user.id} title={record.data?.title || pageName} />}
            <Tooltip title={voice === 'idle' ? 'Jarvis đang nghe — nói “Jarvis” để gọi (Ctrl J)' : 'Jarvis (Ctrl J)'}>
              <Button
                type="text"
                className={`head-btn jarvis-btn voice-${voice}${copilot ? ' on' : ''}`}
                icon={<JarvisMark size={19} state={voice} />}
                onClick={toggleJarvis}
                aria-label="Jarvis"
              >{screens.lg && 'Trợ lý'}</Button>
            </Tooltip>
            <Tooltip title={theme.dark ? 'Giao diện sáng' : 'Giao diện tối'}>
              <Button type="text" className="head-btn" aria-label="Đổi giao diện sáng tối"
                icon={theme.dark ? <Sun size={19} /> : <Moon size={18} />}
                onClick={() => theme.setChoice(theme.dark ? 'light' : 'dark')} />
            </Tooltip>
            <Notifications />
            <Dropdown menu={userMenu} trigger={['click']} placement="bottomRight">
              <button type="button" className="user-chip" aria-label="Tài khoản">
                <Avatar size={34} className="user-avatar">
                  {initials(user.fullName)}
                </Avatar>
                {screens.md && (
                  <span className="user-chip-text">
                    <strong>{user.fullName}</strong>
                    {user.fullName !== roleLabel[user.role] && <span>{roleLabel[user.role]}</span>}
                  </span>
                )}
                {screens.md && <ChevronDown size={14} />}
              </button>
            </Dropdown>
          </div>
        </Layout.Header>
        <Layout.Content className={`shell-content${isWorkspace ? ' shell-content-workspace' : ''}`}>
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </Layout.Content>
      </Layout>
      <CommandPalette
        open={palette}
        onClose={() => setPalette(false)}
        onCopilot={() => jarvisRef.current?.summon(false)}
        onTheme={() => theme.setChoice(theme.dark ? 'light' : 'dark')}
        onLogout={logout}
      />
      <Jarvis open={copilot} onOpen={openJarvis} onClose={closeJarvis} onVoiceState={setVoice} introEnabled={clientSettings.data?.jarvisIntro ?? true} ref={jarvisRef} />
      <BackToTop />
    </Layout>
  );
}
