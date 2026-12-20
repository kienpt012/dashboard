import { SlidersHorizontal } from 'lucide-react';
import { Breadcrumb, Button, Drawer, Flex, Grid, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

type Crumb = { label: ReactNode; to?: string };

type PageProps = {
  title: ReactNode;
  /** Thẻ nhỏ cạnh tiêu đề: mã, tình trạng… */
  tags?: ReactNode;
  /** Dòng thông tin ngắn dưới tiêu đề (dữ liệu, không phải lời giải thích). */
  meta?: ReactNode;
  extra?: ReactNode;
  breadcrumb?: Crumb[];
  children: ReactNode;
  /** Bỏ giới hạn chiều rộng cho bảng nhiều cột. */
  wide?: boolean;
};

/** Khung chung của mọi màn hình quản trị: tiêu đề, thao tác chính, nội dung. */
export function Page({ title, tags, meta, extra, breadcrumb, children, wide }: PageProps) {
  return (
    <div className={`page${wide ? ' page-wide' : ''}`}>
      {breadcrumb && (
        <Breadcrumb
          className="page-crumbs"
          items={breadcrumb.map(item => ({ title: item.to ? <Link to={item.to}>{item.label}</Link> : item.label }))}
        />
      )}
      <Flex className="page-head" align="flex-start" justify="space-between" gap={16} wrap>
        <div className="page-title">
          <Flex align="center" gap={10} wrap>
            <Typography.Title level={1}>{title}</Typography.Title>
            {tags}
          </Flex>
          {meta && <div className="page-meta">{meta}</div>}
        </div>
        {extra && (
          <Flex className="page-extra" gap={8} wrap align="center">
            {extra}
          </Flex>
        )}
      </Flex>
      {children}
    </div>
  );
}

/** Thanh lọc phía trên bảng. */
export function Toolbar({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <Flex className="toolbar" gap={8} wrap align="center" justify="space-between">
      <Flex gap={8} wrap align="center" style={{ flex: 1, minWidth: 0 }}>
        {children}
      </Flex>
      {extra && (
        <Flex gap={8} wrap align="center">
          {extra}
        </Flex>
      )}
    </Flex>
  );
}

type FilterProps = {
  search?: ReactNode;
  filters: ReactNode;
  /** Bộ lọc thường dùng đặt cạnh ô tìm kiếm. */
  quick?: ReactNode;
  extra?: ReactNode;
  active?: number;
  compact?: boolean;
  onClear?: () => void;
};

export function FilterBar({ search, filters, quick, extra, active = 0, compact, onClear }: FilterProps) {
  const screens = Grid.useBreakpoint();
  const [open, setOpen] = useState(false);
  const inline = !compact && (screens.xl || (!search && screens.md));
  const showQuick = screens.lg;
  const hasPanel = !!filters || (!showQuick && !!quick) || (!screens.md && !!extra);
  if (inline) {
    return <Toolbar extra={extra}>{search}{quick}{filters}</Toolbar>;
  }
  return (
    <>
      <Flex className="toolbar" gap={10} align="center" wrap>
        {search && <div className="filter-search">{search}</div>}
        {showQuick && quick}
        {hasPanel && (
          <Button
            icon={<SlidersHorizontal size={16} />}
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className={active ? 'filter-active' : ''}
          >
            {screens.md ? 'Bộ lọc' : 'Lọc'}{active > 0 && <span className="filter-count">{active}</span>}
          </Button>
        )}
        {screens.md && extra && <Flex gap={8} wrap align="center" style={{ marginInlineStart: 'auto' }}>{extra}</Flex>}
      </Flex>
      <Drawer
        title="Bộ lọc" placement="right" open={open} onClose={() => setOpen(false)}
        size="min(396px, 100vw)"
        footer={
          <Flex justify="flex-end" gap={10}>
            {onClear && <Button disabled={!active} onClick={onClear}>Xóa bộ lọc</Button>}
            <Button type="primary" onClick={() => setOpen(false)}>Xem kết quả</Button>
          </Flex>
        }
      >
        <Flex vertical gap={16} className="filter-stack">
          {!screens.md && extra}
          {!showQuick && quick}
          {filters}
        </Flex>
      </Drawer>
    </>
  );
}
