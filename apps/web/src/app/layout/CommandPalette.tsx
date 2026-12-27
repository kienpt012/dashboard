import { AimOutlined, BgColorsOutlined, EnterOutlined, FileTextOutlined, HistoryOutlined, LogoutOutlined, SearchOutlined } from '@ant-design/icons';
import { Empty, Input, Modal, Spin, Tag } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useUser } from '@/app/session';
import { useApi } from '@/hooks/useApi';
import { query } from '@/lib/api';
import { can, isGlobal } from '@/lib/roles';
import type { DirectiveList } from '@/pages/directives/types';
import type { Target } from '@/types/core';
import { fold, navItems } from '../nav';
import { JarvisMark } from './Jarvis';

type Group = 'recent' | 'target' | 'directive' | 'page' | 'action';
type Entry = { key: string; icon: React.ReactNode; label: string; hint?: string; to?: string; run?: () => void; group: Group };
type RecentItem = { to: string; label: string; hint?: string; kind: 'target' | 'directive' | 'page' };

const RECENT_LIMIT = 5;
const GROUP_LABELS: Record<Group, string> = {
  recent: 'Mở gần đây',
  target: 'Chỉ tiêu',
  directive: 'Văn bản chỉ đạo',
  page: 'Màn hình',
  action: 'Thao tác',
};

function recentKey(userId?: string) {
  return `ioc_recent_nav:${userId ?? 'anon'}`;
}

function readRecent(userId?: string): RecentItem[] {
  try {
    const raw = localStorage.getItem(recentKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RecentItem => Boolean(item && typeof item === 'object' && typeof (item as RecentItem).to === 'string' && typeof (item as RecentItem).label === 'string'))
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

function writeRecent(userId: string | undefined, item: RecentItem): RecentItem[] {
  const next = [item, ...readRecent(userId).filter(entry => entry.to !== item.to)].slice(0, RECENT_LIMIT);
  try {
    localStorage.setItem(recentKey(userId), JSON.stringify(next));
  } catch {
    /* trình duyệt chặn lưu trữ */
  }
  return next;
}

function useDebounced<T>(value: T, delay = 250) {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setCurrent(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return current;
}

/** Ctrl K: tìm màn hình, chỉ tiêu và văn bản chỉ đạo theo tên hoặc mã, gõ không dấu vẫn ra. */
export function CommandPalette({ open, onClose, onCopilot, onTheme, onLogout }: { open: boolean; onClose: () => void; onCopilot: () => void; onTheme: () => void; onLogout: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useUser();
  const scoped = !isGlobal(user);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<RecentItem[]>(() => readRecent(user?.id));
  const listRef = useRef<HTMLDivElement>(null);
  const term = useDebounced(text.trim());
  const targets = useApi<Target[]>(open && term.length >= 2 ? `/targets${query({ search: term })}` : null, { keepPrevious: true });
  const directives = useApi<DirectiveList>(open && term.length >= 2 ? `/directives${query({ q: term })}` : null, { keepPrevious: true });

  useEffect(() => {
    setRecent(readRecent(user?.id));
  }, [user?.id, open]);

  useEffect(() => {
    const path = location.pathname.length > 1 ? location.pathname.replace(/\/$/, '') : location.pathname;
    const item = navItems.find(entry => !entry.standalone && entry.path === path);
    if (!item || !can(user, item.roles)) return;
    const label = (scoped && item.scopedLabel) || item.label;
    setRecent(writeRecent(user?.id, { to: item.path, label, kind: 'page' }));
  }, [location.pathname, user, scoped]);

  useEffect(() => {
    if (open) {
      setText('');
      setActive(0);
    }
  }, [open]);

  const entries = useMemo<Entry[]>(() => {
    const needle = fold(text.trim());
    const match = (value: string) => !needle || fold(value).includes(needle);

    const recentEntries: Entry[] = !needle
      ? recent
          .filter(item => {
            const nav = navItems.find(entry => entry.path === item.to);
            return nav ? can(user, nav.roles) : /^\/admin\/(targets|van-ban-chi-dao)\/[^/?#]+$/.test(item.to);
          })
          .map(item => ({
            key: `recent:${item.to}`,
            icon: item.kind === 'target' ? <AimOutlined /> : item.kind === 'directive' ? <FileTextOutlined /> : <HistoryOutlined />,
            label: item.label,
            hint: item.hint,
            to: item.to,
            group: 'recent',
          }))
      : [];

    const pages: Entry[] = navItems
      .filter(item => can(user, item.roles) && !recentEntries.some(entry => entry.to === item.path))
      .filter(item => match(`${item.screen} ${item.label} ${item.scopedLabel ?? ''} ${item.keywords}`))
      .map(item => ({ key: item.path, icon: item.icon, label: (scoped && item.scopedLabel) || item.label, to: item.path, group: 'page' }));

    const foundTargets: Entry[] =
      term.length >= 2
        ? (targets.data ?? []).slice(0, 8).map(target => ({
            key: target.id,
            icon: <AimOutlined />,
            label: target.title,
            hint: target.department?.name,
            to: `/admin/targets/${target.id}`,
            group: 'target',
          }))
        : [];

    const foundDirectives: Entry[] =
      term.length >= 2
        ? (directives.data?.items ?? []).slice(0, 6).map(directive => ({
            key: `dir:${directive.id}`,
            icon: <FileTextOutlined />,
            label: directive.name,
            hint: directive.docNumber || undefined,
            to: `/admin/van-ban-chi-dao/${directive.id}`,
            group: 'directive',
          }))
        : [];

    const actions: Entry[] = [
      { key: 'act-copilot', icon: <JarvisMark size={16} />, label: 'Mở Jarvis', hint: 'Ctrl J', run: onCopilot, group: 'action' as const },
      { key: 'act-theme', icon: <BgColorsOutlined />, label: 'Đổi giao diện sáng/tối', run: onTheme, group: 'action' as const },
      { key: 'act-logout', icon: <LogoutOutlined />, label: 'Đăng xuất', run: onLogout, group: 'action' as const },
    ].filter(item => match(`${item.label} tro ly giao dien sang toi dang xuat`));

    return [...recentEntries, ...foundTargets, ...foundDirectives, ...pages, ...actions];
  }, [text, term, recent, targets.data, directives.data, user, scoped, onCopilot, onTheme, onLogout]);

  useEffect(() => setActive(0), [text]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function go(entry?: Entry) {
    if (!entry) return;
    onClose();
    if (entry.to && (entry.group === 'target' || entry.group === 'directive' || entry.group === 'page' || entry.group === 'recent')) {
      const kind = entry.group === 'recent' ? (recent.find(item => item.to === entry.to)?.kind ?? 'page') : entry.group;
      setRecent(writeRecent(user?.id, { to: entry.to, label: entry.label, hint: entry.hint, kind }));
    }
    if (entry.run) entry.run();
    else if (entry.to === '/trinh-chieu') window.open(entry.to, '_blank', 'noopener');
    else if (entry.to) navigate(entry.to);
  }

  return (
    <Modal open={open} onCancel={onClose} footer={null} closable={false} width={600} destroyOnHidden className="palette" styles={{ body: { padding: 0 } }} style={{ top: 96 }}>
      <Input
        autoFocus
        size="large"
        variant="borderless"
        prefix={<SearchOutlined />}
        suffix={targets.isFetching || directives.isFetching ? <Spin size="small" /> : <Tag style={{ marginInlineEnd: 0 }}>Esc</Tag>}
        placeholder="Tìm màn hình, chỉ tiêu, văn bản chỉ đạo"
        value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive(value => Math.min(entries.length - 1, value + 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive(value => Math.max(0, value - 1));
          } else if (event.key === 'Enter') {
            go(entries[active]);
          }
        }}
        style={{ padding: '14px 16px' }}
      />
      <div className="palette-list" ref={listRef}>
        {entries.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy" />
        ) : (
          entries.map((entry, index) => (
            <div key={entry.key}>
              {(index === 0 || entries[index - 1].group !== entry.group) && (
                <div className="palette-group">{GROUP_LABELS[entry.group]}</div>
              )}
              <button
                type="button"
                data-index={index}
                className={`palette-item${index === active ? ' active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(entry)}
              >
                <span className="palette-icon">{entry.icon}</span>
                <span className="palette-label">{entry.label}</span>
                {entry.hint && <span className="palette-hint">{entry.hint}</span>}
                {index === active && <EnterOutlined className="palette-enter" />}
              </button>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
