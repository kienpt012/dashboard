# Kế hoạch cải thiện giao diện (sau góp ý 10/2026)

Phạm vi: ứng dụng web `apps/web`. Mỗi mục ghi căn cứ: mã góp ý G-xx trong
[05-gop-y-sau-bao-cao-2026-10.md](05-gop-y-sau-bao-cao-2026-10.md), hoặc "nội bộ" khi là vấn đề tự phát hiện trong mã.
Hiện trạng ghi dưới đây đã đối chiếu với mã nguồn ngày 02/12/2026.

## 0. Góp ý giao diện của khách hàng: tình trạng

| Mã | Nội dung | Tình trạng |
|---|---|---|
| G-30 | Tiêu đề khối, tiêu đề bảng chìm vào nền | Phần lớn đã làm: tiêu đề khối có nền riêng, vạch màu nhấn, chữ 18px đậm (`styles/global.css`, `.shell .ant-card > .ant-card-head`); tiêu đề bảng có nền riêng (`app/theme.tsx`, token `Table`). Còn rà các trang nằm ngoài `.shell` (Bàn làm việc, trang công khai). |
| G-31 | Giữ dòng tiêu đề bảng khi cuộn | Đã làm: mọi `Table` sticky mặc định (`components/antd-defaults.tsx`). |
| G-32 | Cảnh báo: tên chỉ tiêu trước, trạng thái ngắn | Đã làm (`apps/api/src/alert-text.ts`). |
| G-33 | Hoạt động gần đây: màu theo loại, hiện ngày giờ | Đã làm (`activityColor` trong `pages/dashboard/OpsCenter.tsx`). |
| G-34 | Phản ánh: thấy ngay lĩnh vực | Không thuộc kế hoạch này. |

Kế hoạch dưới đây chủ yếu là việc nội bộ (dễ đọc, gọn thao tác), không còn góp ý giao diện nào của khách đang mở trừ phần
rà G-30.

## 1. Đợt 1: tác động cao, ít rủi ro

### 1.1. Cỡ chữ tối thiểu ở Bàn làm việc (nội bộ; liên quan G-06: Bàn làm việc là trang vào hằng ngày)

- **Hiện trạng**: `pages/workspace/workspace.css` và `desk.css` có nhiều nhãn 8–10px (`.ws-section-label` 9px, `.ws-footer`
  9px, `.desk-note-due` 10px…); trên màn hình ≤ 760px `.ws-identity small` còn **6px**, `.ws-footer` 8px. Cùng selector bị
  khai báo lại ở nhiều chỗ (`.ws-identity small` ở dòng 21, 165, 178).
- **Làm**: nâng mọi chữ ở hai tệp lên tối thiểu 11px (nhãn phụ, thời gian, chú thích) và 12px cho chữ có nghĩa đọc (ghi chú
  note, hạn); gộp các khai báo trùng về một chỗ. Không đổi bố cục.
- **Xong khi**: `grep -E "font-size:\s*([0-9]|10)(\.[0-9]+)?px"` trên hai tệp không còn kết quả (trừ biểu tượng có chú
  thích lý do); ảnh chụp 1366×768 và 1920×1080, sáng và tối, không vỡ dòng ở thanh trên và thẻ note.

### 1.2. Bộ lọc hai tầng và chip lọc ở Danh mục chỉ tiêu (nội bộ)

- **Hiện trạng**: `pages/targets/Targets.tsx` đặt khoảng 10 ô lọc trên một thanh, gãy nhiều dòng ở laptop.
- **Làm**: thanh chính giữ Tìm kiếm, Năm, Phòng ban, Trạng thái; các lọc còn lại (Bộ chỉ tiêu, Loại, Văn bản, Nguy cơ dự
  báo, Liên kết, Đã lưu trữ) vào nút **Bộ lọc khác** có số lọc đang bật. Dưới thanh hiện chip cho mọi lọc đang áp dụng, bấm
  × để bỏ, có **Đặt lại**. Giữ nguyên tham số URL hiện có để liên kết cũ, ghim trên Bàn làm việc vẫn mở đúng.
- **Xong khi**: ở 1366px thanh lọc nằm trên một dòng; mở một liên kết lọc cũ cho kết quả như trước.

### 1.3. Đưa Cảnh báo, Việc bị treo lên đầu Trung tâm điều hành (nội bộ)

- **Hiện trạng**: thứ tự trong `OpsCenter.tsx`: Tình trạng + Việc cần xử lý → Văn bản chỉ đạo → Dự báo → bảng Bộ chỉ tiêu →
  bảng Theo phòng ban → Cảnh báo/Việc bị treo + Hoạt động gần đây.
- **Làm**: chuyển hàng Cảnh báo/Việc bị treo + Hoạt động gần đây lên ngay dưới hàng đầu. Chỉ đổi thứ tự, không đổi khối.
- **Ghi chú**: cán bộ xem việc hằng ngày ở Bàn làm việc (G-06); thay đổi này chủ yếu phục vụ lãnh đạo mở trang điều hành.

## 2. Đợt 2: tiện thao tác

### 2.1. Số việc trên menu (nội bộ)

- **Hiện trạng**: `useCounts()` trong `app/layout/AdminLayout.tsx` chỉ đếm cho Duyệt báo cáo và Phản ánh.
- **Làm**: thêm số cho Việc của tôi và Đề xuất chỉ tiêu, lấy từ cùng nguồn số đang dùng ở Bàn làm việc (không thêm API đếm
  riêng nếu đã có).

### 2.2. Ô tìm nhanh `Ctrl K` (nội bộ)

- **Hiện trạng**: `app/layout/CommandPalette.tsx` tìm Chỉ tiêu, Màn hình và 3 thao tác.
- **Làm**: khi chưa gõ, hiện 5 màn hình/chỉ tiêu mở gần nhất (lưu `localStorage`, bọc try/catch); thêm nhóm Văn bản chỉ đạo.

### 2.3. Gom màu Bàn làm việc về biến `--ws-*` (nội bộ)

- **Hiện trạng**: `Workspace.tsx` bọc `ConfigProvider` riêng với màu viết cứng; `workspace.css` có khoảng 100 mã màu hex và
  khối ghi đè `.ws-light` ở cuối tệp.
- **Làm**: khai báo bộ `--ws-*` cho hai chủ đề sáng/tối ở một chỗ, thay mã hex bằng biến, bỏ khối ghi đè. Làm **sau** 1.1 để
  chỉ sửa tệp CSS một lượt cho mỗi loại thay đổi.
- **Xong khi**: ảnh chụp trước/sau ở cả hai chủ đề giống nhau (thay đổi thuần cấu trúc).

### 2.4. Cảnh báo tương phản khi chọn màu chủ đạo (nội bộ)

- **Hiện trạng**: `pages/system/Setup.tsx` cho chọn `primaryColor` tuỳ ý.
- **Làm**: tính tỷ lệ tương phản chữ trắng trên màu đã chọn; dưới 4.5:1 thì hiện cảnh báo ngay dưới ô chọn màu kèm gợi ý màu
  đậm hơn. Không tự đổi màu của địa phương.

## 3. Để sau (chưa có căn cứ đủ mạnh)

| Đề xuất | Lý do chưa làm |
|---|---|
| Dạng thẻ thay bảng trên điện thoại (OpsCenter, Danh mục chỉ tiêu) | Không có góp ý về dùng trên điện thoại; tạo hai giao diện song song phải bảo trì. Làm khi có người dùng thật trên điện thoại. |
| Thu gọn menu theo từng nhóm | Menu bên đã thu gọn được cả thanh (`ioc_nav_collapsed`); chờ phản hồi người dùng. |
| Thanh điều khiển tự ẩn, chế độ hiệu năng cao cho Trình chiếu | Chưa có số đo máy chiếu bị giật; chưa có góp ý. |
| Skeleton riêng theo từng loại trang | Lợi ích nhỏ so với 15 chỗ đang dùng `PageSkeleton`. |
| Tìm kiếm trên trang công khai | Chờ khi trang công khai có nhiều chỉ tiêu. |
| Chế độ lưới, bộ lọc cho giấy note | Chưa có phản hồi về note bị chồng; xem lại sau khi dùng thật. |

## 4. Việc kèm theo mỗi đợt

- **Hướng dẫn sử dụng**: thay đổi bố cục làm cũ ảnh trong `docs/huong-dan-su-dung/` (mã màn hình BLV-01, DH-01, CT-02…).
  Mỗi đợt chụp lại ảnh các màn hình bị ảnh hưởng và dựng lại DOCX/PDF bằng công cụ trong thư mục đó.
- **Kiểm tra**: `npm run test:workspace`, `npm run build`; ảnh chụp 1366×768 và 1920×1080, sáng và tối, cho mỗi màn hình đã sửa.
- **Ghi quyết định**: thay đổi có lựa chọn đáng nhớ (ví dụ ngưỡng cỡ chữ, bỏ dạng thẻ trên điện thoại) ghi vào
  [DECISIONS.md](../DECISIONS.md).
