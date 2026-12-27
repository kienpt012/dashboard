import {
  PanelsTopLeft, ChartNoAxesCombined, ListChecks, Presentation, ClipboardCheck, Files, CalendarRange, CalendarDays, Layers, Target, FilePlus2, FileCheck2, ChartColumn, Database, FolderClosed, Sheet, Cable, MessagesSquare, Globe, MapPinned, Network, Users, ChartSpline, Settings2, History, MessageSquareWarning, UserRound, LayoutGrid, FileSearch
} from 'lucide-react';
import type { ReactNode } from 'react';
import { ADMINS, ALL, APPROVERS, IMPORTERS, LEADERSHIP, SUPERVISORS, WORKING } from '@/lib/roles';
import type { Role } from '@/types/auth';

export type NavItem = {
  path: string;
  label: string;
  /** Nhãn khi người dùng chỉ phụ trách một phòng. */
  scopedLabel?: string;
  icon: ReactNode;
  roles: readonly Role[];
  /** Mã màn hình khi gửi góp ý. */
  screen: string;
  /** Từ khoá không dấu cho ô tìm kiếm nhanh. */
  keywords: string;
  /** Mở ngoài khung quản trị (trình chiếu toàn màn hình). */
  standalone?: boolean;
  /** Ẩn khỏi thanh menu bên (vẫn giữ cho Ctrl+K và định danh tuyến). */
  hideInSidebar?: boolean;
  /** Gom vào menu con có thể thu gọn trong nhóm. */
  submenu?: string;
};

export type NavGroup = { label: string; items: NavItem[] };

export const navGroups: NavGroup[] = [
  {
    label: 'Điều hành',
    items: [
      { path: '/admin', label: 'Bàn làm việc', icon: <PanelsTopLeft size={18} />, roles: ALL, screen: 'BLV-01', keywords: 'ban lam viec ca nhan workspace widget tien ich hinh nen loi tat' },
      { path: '/admin/dieu-hanh', label: 'Trung tâm điều hành', scopedLabel: 'Điều hành của phòng', icon: <ChartNoAxesCombined size={18} />, roles: ALL, screen: 'DH-01', keywords: 'tong quan dieu hanh dashboard' },
      { path: '/admin/viec-cua-toi', label: 'Việc của tôi', icon: <ListChecks size={18} />, roles: ALL, screen: 'DH-02', keywords: 'viec cua toi can lam' },
      { path: '/trinh-chieu', label: 'Trình chiếu', icon: <Presentation size={18} />, roles: ALL, screen: 'DH-03', keywords: 'trinh chieu man hinh lon phong hop', standalone: true, hideInSidebar: true },
      { path: '/admin/trach-nhiem', label: 'Trách nhiệm', icon: <ClipboardCheck size={18} />, roles: SUPERVISORS, screen: 'DH-04', keywords: 'trach nhiem cham duyet nguoi dung dau' },
      { path: '/admin/van-ban-chi-dao', label: 'Văn bản chỉ đạo', icon: <Files size={18} />, roles: ALL, screen: 'DH-05', keywords: 'van ban chi dao nhiem vu phan viec thong ke' },
      { path: '/admin/viec-theo-thang', label: 'Việc theo tháng', icon: <CalendarRange size={18} />, roles: ALL, screen: 'DH-07', keywords: 'viec theo thang ke hoach cong tac in danh sach', hideInSidebar: true },
      { path: '/admin/lich-lam-viec', label: 'Lịch làm việc', icon: <CalendarDays size={18} />, roles: ALL, screen: 'DH-08', keywords: 'lich lam viec lich cong tac lanh dao tuan' },
    ],
  },
  {
    label: 'Chỉ tiêu',
    items: [
      { path: '/admin/bo-chi-tieu', label: 'Bộ chỉ tiêu', icon: <Layers size={18} />, roles: ALL, screen: 'CT-01', keywords: 'bo chi tieu thu vien mau' },
      { path: '/admin/targets', label: 'Danh mục chỉ tiêu', scopedLabel: 'Chỉ tiêu của phòng', icon: <Target size={18} />, roles: ALL, screen: 'CT-02', keywords: 'chi tieu danh muc kpi' },
      { path: '/admin/proposals', label: 'Đề xuất chỉ tiêu', icon: <FilePlus2 size={18} />, roles: ALL, screen: 'CT-03', keywords: 'de xuat chi tieu moi' },
      { path: '/admin/approvals', label: 'Duyệt báo cáo', icon: <FileCheck2 size={18} />, roles: APPROVERS, screen: 'CT-04', keywords: 'duyet bao cao so lieu', hideInSidebar: true },
      { path: '/admin/reports', label: 'Báo cáo tổng hợp', scopedLabel: 'Báo cáo của phòng', icon: <ChartColumn size={18} />, roles: ALL, screen: 'CT-05', keywords: 'bao cao tong hop xuat excel in' },
    ],
  },
  {
    label: 'Dữ liệu',
    items: [
      { path: '/admin/kho-du-lieu', label: 'Kho dữ liệu', icon: <Database size={18} />, roles: ALL, screen: 'DL-01', keywords: 'kho du lieu bang du lieu' },
      { path: '/admin/documents', label: 'Kho văn bản', icon: <FolderClosed size={18} />, roles: ALL, screen: 'DL-02', keywords: 'van ban tai lieu trich xuat' },
      { path: '/admin/kho-thu-tuc', label: 'Kho thủ tục hành chính', icon: <FileCheck2 size={18} />, roles: ALL, screen: 'DL-07', keywords: 'thu tuc hanh chinh chatbot cap nhat du lieu' },
      { path: '/admin/imports', label: 'Nhập số liệu Excel', scopedLabel: 'Nộp báo cáo Excel', icon: <Sheet size={18} />, roles: IMPORTERS, screen: 'DL-03', keywords: 'nhap excel tai len' },
      { path: '/admin/ket-noi-du-lieu', label: 'Kết nối dữ liệu', icon: <Cable size={18} />, roles: ADMINS, screen: 'DL-06', keywords: 'ket noi du lieu lgsp api dong bo nhat ky ket noi' },
    ],
  },
  {
    label: 'Người dân',
    items: [
      { path: '/admin/feedback', label: 'Phản ánh', scopedLabel: 'Phản ánh của phòng', icon: <MessagesSquare size={18} />, roles: ALL, screen: 'ND-01', keywords: 'phan anh kien nghi' },
      { path: '/admin/public-dashboard', label: 'Trang công khai', icon: <Globe size={18} />, roles: ADMINS, screen: 'ND-02', keywords: 'trang cong khai cong thong tin' },
      { path: '/admin/ra-soat-thu-tuc', label: 'Rà soát thủ tục', icon: <FileSearch size={18} />, roles: WORKING, screen: 'ND-03', keywords: 'ra soat thu tuc hanh chinh to khai khoa mau noi dung phuong bao sai' },
    ],
  },
  {
    label: 'Hệ thống',
    items: [
      { path: '/admin/thiet-lap', label: 'Thiết lập địa phương', icon: <MapPinned size={18} />, roles: ADMINS, screen: 'HT-01', keywords: 'thiet lap dia phuong khoi tao', submenu: 'Quản trị & Cấu hình' },
      { path: '/admin/departments', label: 'Phòng ban', scopedLabel: 'Thông tin phòng', icon: <Network size={18} />, roles: ALL, screen: 'HT-02', keywords: 'phong ban don vi' },
      { path: '/admin/users', label: 'Tài khoản', icon: <Users size={18} />, roles: ADMINS, screen: 'HT-03', keywords: 'tai khoan nguoi dung phan quyen' },
      { path: '/admin/du-bao', label: 'Mô hình dự báo', icon: <ChartSpline size={18} />, roles: LEADERSHIP, screen: 'HT-09', keywords: 'mo hinh du bao nguy co huan luyen lich su', submenu: 'Quản trị & Cấu hình' },
      { path: '/admin/settings', label: 'Cấu hình', icon: <Settings2 size={18} />, roles: ADMINS, screen: 'HT-04', keywords: 'cau hinh thoi han nguong', submenu: 'Quản trị & Cấu hình' },
      { path: '/admin/audit-logs', label: 'Nhật ký hệ thống', icon: <History size={18} />, roles: ADMINS, screen: 'HT-05', keywords: 'nhat ky lich su thao tac', submenu: 'Quản trị & Cấu hình' },
      { path: '/admin/bao-loi', label: 'Góp ý, báo lỗi', icon: <MessageSquareWarning size={18} />, roles: ADMINS, screen: 'HT-06', keywords: 'bao loi gop y', submenu: 'Quản trị & Cấu hình' },
      { path: '/admin/profile', label: 'Hồ sơ cá nhân', icon: <UserRound size={18} />, roles: ALL, screen: 'HT-07', keywords: 'ho so mat khau bao mat', hideInSidebar: true },
      { path: '/admin/ung-dung', label: 'Ứng dụng công vụ', icon: <LayoutGrid size={18} />, roles: ADMINS, screen: 'HT-08', keywords: 'ung dung cong vu phan mem dock loi tat', submenu: 'Quản trị & Cấu hình' },
    ],
  },
];

export const navItems = navGroups.flatMap(group => group.items);

const EXTRA: { prefix: string; label: string; screen: string; group: string }[] = [
  { prefix: '/admin/van-ban-chi-dao/', label: 'Chi tiết văn bản chỉ đạo', screen: 'DH-06', group: 'Điều hành' },
  { prefix: '/admin/targets/', label: 'Hồ sơ chỉ tiêu', screen: 'CT-06', group: 'Chỉ tiêu' },
  { prefix: '/admin/documents/', label: 'Xác minh trích xuất', screen: 'DL-04', group: 'Dữ liệu' },
  { prefix: '/admin/kho-du-lieu/', label: 'Bảng dữ liệu', screen: 'DL-05', group: 'Dữ liệu' },
];

export function routeInfo(pathname: string, scoped: boolean) {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
  for (const group of navGroups) {
    const item = group.items.find(entry => entry.path === path);
    if (item) return { label: (scoped && item.scopedLabel) || item.label, screen: item.screen, group: group.label, path: item.path };
  }
  const extra = EXTRA.find(entry => path.startsWith(entry.prefix));
  if (extra) return { label: extra.label, screen: extra.screen, group: extra.group, path };
  return { label: 'Trung tâm điều hành', screen: 'IOC', group: 'Điều hành', path };
}

/** Bỏ dấu tiếng Việt để tìm kiếm không cần gõ dấu. */
export function fold(text: string) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}
