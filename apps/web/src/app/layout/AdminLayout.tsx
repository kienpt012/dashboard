import {
  BugOutlined,
  DesktopOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SearchOutlined,
  SettingOutlined,
  SunOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Avatar, Badge, Button, Drawer, Dropdown, Grid, Layout, Menu, Tooltip, type MenuProps } from 'antd';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useLocality } from '@/app/locality';
import { useMe } from '@/app/session';
import { useThemeMode, type ThemeChoice } from '@/app/theme';
import { BackToTop } from '@/components/Scroll';
import { ErrorBoundary, PageSkeleton } from '@/components/States';
import { useApi } from '@/hooks/useApi';
import { session } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { can, initials, isGlobal, roleLabel } from '@/lib/roles';
import { navGroups, routeInfo } from '../nav';
import { BugReport } from './BugReport';
import { CommandPalette } from './CommandPalette';
import { Jarvis, JarvisMark, type JarvisHandle, type JarvisVoiceState } from './Jarvis';
import { Notifications } from './Notifications';
import { PinToWorkspace } from '@/pages/workspace/PinToWorkspace';
import type { DeskBriefingData } from '@/pages/workspace/desk-api';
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
    <Link to="/admin" className={`brand${collapsed ? ' collapsed' : ''}`}>
      <span className="brand-mark brand-mark-logo">
        <img src="/logo.jpg" alt={locality.brandName} className="brand-logo-img" />
      </span>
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
  const feedback = useApi<{ received?: number; reopenRequested?: number }>('/feedbacks/stats', { refetchInterval: 120_000 });
  const briefing = useApi<DeskBriefingData>('/workspace/briefing', { refetchInterval: 120_000 });
  return {
    '/admin/feedback': (feedback.data?.received ?? 0) + (feedback.data?.reopenRequested ?? 0),
    '/admin/viec-cua-toi': briefing.data?.counts.work ?? 0,
    '/admin/proposals': briefing.data?.counts.proposals ?? 0,
  } as Record<string, number>;
}

function NavMenu({ collapsed, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const user = useMe();
  const location = useLocation();
  const navigate = useNavigate();
  const counts = useCounts();
  const scoped = !isGlobal(user);

  const selected = routeInfo(location.pathname, scoped).path;
  const selectedKey = navGroups.flatMap(group => group.items).find(item => item.path !== '/admin' && selected.startsWith(item.path))?.path ?? selected;

  const { items, activeSubmenu } = useMemo(() => {
    let foundSubmenu: string | undefined;
    const renderItem = (item: (typeof navGroups)[number]['items'][number]) => {
      const label = (scoped && item.scopedLabel) || item.label;
      const count = counts[item.path] ?? 0;
      return {
        key: item.path,
        icon: item.icon,
        label: (
          <span className="menu-label">
            <span>{label}</span>
            {count > 0 && !collapsed && <Badge count={count} size="small" overflowCount={99} />}
          </span>
        ),
        title: label,
      };
    };

    const menuItems: MenuProps['items'] = navGroups
      .map(group => {
        const visible = group.items.filter(item => !item.hideInSidebar && can(user, item.roles));
        const children: NonNullable<MenuProps['items']> = [];
        const submenus = new Map<string, NonNullable<MenuProps['items']>>();

        for (const item of visible) {
          if (item.submenu) {
            const subKey = `submenu:${group.label}:${item.submenu}`;
            if (item.path === selectedKey) foundSubmenu = subKey;
            let list = submenus.get(item.submenu);
            if (!list) {
              list = [];
              submenus.set(item.submenu, list);
              children.push({
                key: subKey,
                icon: <SettingOutlined />,
                label: item.submenu,
                children: list,
              });
            }
            list.push(renderItem(item));
          } else {
            children.push(renderItem(item));
          }
        }

        return {
          type: 'group' as const,
          key: group.label,
          label: group.label,
          children,
        };
      })
      .filter(group => group.children.length > 0);

    return { items: menuItems, activeSubmenu: foundSubmenu };
  }, [user, scoped, counts, collapsed, selectedKey]);

  const [openKeys, setOpenKeys] = useState<string[]>(() => (activeSubmenu ? [activeSubmenu] : []));
  useEffect(() => {
    if (activeSubmenu) {
      setOpenKeys(prev => (prev.includes(activeSubmenu) ? prev : [...prev, activeSubmenu]));
    }
  }, [activeSubmenu]);

  return (
    <Menu
      mode="inline"
      inlineCollapsed={collapsed}
      items={items}
      selectedKeys={[selectedKey]}
      openKeys={collapsed ? undefined : openKeys}
      onOpenChange={keys => {
        if (!collapsed) setOpenKeys(keys as string[]);
      }}
      onClick={({ key }) => {
        onNavigate?.();
        if (key === '/trinh-chieu') window.open('/trinh-chieu', '_blank', 'noopener');
        else navigate(key);
      }}
      className="side-menu"
    />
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
  const [loadedAt, setLoadedAt] = useState(() => new Date());
  const info = routeInfo(location.pathname, !isGlobal(user));

  useEffect(() => {
    setDrawer(false);
    setLoadedAt(new Date());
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
    document.title = `${info.label} · ${locality.brandName}`;
  }, [info.label, locality.brandName]);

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
      { key: 'bug-report', icon: <BugOutlined />, label: 'Góp ý, báo lỗi', onClick: () => window.dispatchEvent(new Event('ioc:open-bug-report')) },
      { type: 'divider' },
      { key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', danger: true, onClick: logout },
    ],
    selectedKeys: [`theme-${theme.choice}`],
  };

  const siderWidth = collapsed ? 64 : 240;

  return (
    <Layout className={`shell${isWorkspace ? ' shell-workspace' : ''}${isWorkspace && workspaceFocus ? ' shell-workspace-focus' : ''}`} hasSider>
      {!mobile && !(isWorkspace && workspaceFocus) && (
        <Layout.Sider width={240} collapsedWidth={64} collapsed={collapsed} trigger={null} className="shell-sider" style={{ position: 'fixed', insetBlock: 0, insetInlineStart: 0 }}>
          <Brand collapsed={collapsed} />
          <div className="sider-scroll">
            <NavMenu collapsed={collapsed} />
          </div>
        </Layout.Sider>
      )}
      {mobile && (
        <Drawer placement="left" open={drawer} onClose={() => setDrawer(false)} size={272} closable={false} styles={{ body: { padding: 0 } }} className="shell-drawer">
          <Brand />
          <NavMenu onNavigate={() => setDrawer(false)} />
        </Drawer>
      )}
      <Layout style={{ marginInlineStart: mobile || (isWorkspace && workspaceFocus) ? 0 : siderWidth, transition: 'margin-inline-start 0.2s' }}>
        <Layout.Header className="shell-header">
          <Button
            type="text"
            className="head-btn"
            icon={mobile ? <MenuOutlined /> : collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={toggle}
            aria-label="Thu gọn hoặc mở rộng điều hướng"
          />
          <button type="button" className="search-trigger" onClick={() => setPalette(true)}>
            <SearchOutlined />
            <span className="search-label">Tìm kiếm</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="head-actions">
            {!isWorkspace && <PinToWorkspace key={user.id} title={info.label} />}
            <Tooltip title={voice === 'idle' ? 'Jarvis đang nghe — nói “Jarvis” để gọi (Ctrl J)' : 'Jarvis (Ctrl J)'}>
              <Button
                type="text"
                className={`head-btn jarvis-btn voice-${voice}${copilot ? ' on' : ''}`}
                icon={<JarvisMark size={20} state={voice} />}
                onClick={toggleJarvis}
                aria-label="Jarvis"
              />
            </Tooltip>
            <BugReport modalOnly />
            <Notifications />
            <Dropdown menu={userMenu} trigger={['click']} placement="bottomRight">
              <button type="button" className="user-chip" aria-label="Tài khoản">
                <Avatar size={30} className="user-avatar">
                  {initials(user.fullName)}
                </Avatar>
                {screens.md && (
                  <span className="user-chip-text">
                    <strong>{user.fullName}</strong>
                    <span>{roleLabel[user.role]}</span>
                  </span>
                )}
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
        <footer className="screen-strip" aria-label="Định danh màn hình">
          <span>{locality.brandName}</span>
          <span>{dateTime(loadedAt)}</span>
        </footer>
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
