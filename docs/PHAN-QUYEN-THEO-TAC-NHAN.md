# Phân quyền theo tác nhân

Tài liệu đối chiếu từng chức năng của hệ thống với 7 tác nhân trong báo cáo. Quyền cuối cùng do máy chủ (API) quyết định;
giao diện chỉ ẩn nút/menu cho khớp với máy chủ. Cập nhật: 18/12/2026, nhánh `lam-viec/don-dep-phan-quyen`.

## 1. Tác nhân và vai trò trong hệ thống

| Mã | Tác nhân | Vai trò (`Role`) | Phạm vi dữ liệu |
|---|---|---|---|
| A1 | Văn thư | `CLERK` | Toàn phường (đầu mối tiếp nhận văn bản) |
| A2 | Lãnh đạo Văn phòng (Chánh VP, Phó Chánh VP) | `MANAGER` thuộc phòng loại `OFFICE` | Toàn phường với bảng chỉ tiêu; các tài khoản ngang quyền nhau |
| A3 | Thủ trưởng đơn vị (Phòng KT-HT-ĐT, Phòng VH-XH, TTPVHCC) | `MANAGER` thuộc phòng của mình | Phòng của mình |
| A4 | Chuyên viên | `STAFF` | Phòng của mình, việc được giao |
| A5 | Dịch vụ AI cục bộ | không đăng nhập | Chạy trong tiến trình API (hàng đợi `ExtractionJob`, Ollama, OCR); không có API công khai |
| A6 | Lãnh đạo UBND | `LEADER` | Toàn phường |
| A7 | Quản trị viên | `ADMIN` | Toàn phường, chỉ xem dữ liệu nghiệp vụ |
| — | Người xem | `VIEWER` | Chỉ xem, theo phòng (giữ nguyên) |
| — | Người dân | không đăng nhập | Trang công khai, gửi/tra cứu phản ánh (giữ nguyên) |

Ghi chú A2: mọi chỗ cần "Văn phòng" đều tìm **tất cả** tài khoản `MANAGER` đang hoạt động của phòng `OFFICE`
(`officeManager()` trong `apps/api/src/verification-access.ts`, `officeIds()` trong `verification.ts`), nên Chánh và
Phó Chánh Văn phòng cùng nhận thông báo và ai cũng duyệt/trả được. Không có chỗ nào dựa vào "một" trưởng Văn phòng duy nhất.

## 2. Bảng chức năng × tác nhân

✓ = được làm, 👁 = chỉ xem, — = không có quyền.

### 2.1. Văn bản và đề xuất chỉ tiêu (luồng chính)

| Chức năng | Màn hình / API | A1 | A2 | A3 | A4 | A6 | A7 |
|---|---|---|---|---|---|---|---|
| Tải văn bản lên, chạy AI bóc tách | Kho văn bản · `POST /documents`, `/documents/:id/extract`, `/reparse` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Xoá văn bản | Kho văn bản · `DELETE /documents/:id` | — | — | — | — | — | ✓ |
| Xem văn bản nguồn, tiến độ xử lý | Kho văn bản · `GET /documents…` | ✓ | ✓ | 👁 phòng mình | 👁 việc được giao | ✓ | ✓ |
| Rà đề xuất AI (văn bản cần đối chiếu): sửa, thêm, loại | Kho văn bản → Đề xuất · `PATCH /candidates/:id`, `POST /candidates`, `POST /candidates/:id/reject` | ✓ | — | — | — | — | — |
| Lập bảng theo phòng, trình Lãnh đạo Văn phòng | `POST /verification/:documentId/submit` | ✓ | — | — | — | — | — |
| Duyệt chuyển bảng cho đơn vị / trả lại (bắt buộc lý do) | `POST /verification/:id/decision` (`dispatch`, `return`) | — | ✓ | — | — | — | — |
| Tiếp nhận bảng, giao chuyên viên đối chiếu | `decision` (`receive`, `assign`) | — | — | ✓ | — | — | — |
| Đối chiếu từng dòng với văn bản gốc | `decision` (`review`) | — | — | — | ✓ (được giao) | — | — |
| Chốt bảng / yêu cầu đối chiếu lại / đề nghị Văn phòng sửa | `decision` (`finalize`, `recheck`, `requestCorrection`) | — | — | ✓ | — | — | — |
| Duyệt/gộp đề xuất lẻ (văn bản không cần đối chiếu) | Đề xuất chỉ tiêu · `POST /candidates/:id/approve`, `/merge` | — | ✓ (*) | ✓ phòng mình | — | ✓ | — |

(*) khi Cấu hình → Người phân việc = Văn phòng.

### 2.2. Chỉ tiêu, báo cáo kỳ, đánh giá

| Chức năng | Màn hình / API | A1 | A2 | A3 | A4 | A6 | A7 |
|---|---|---|---|---|---|---|---|
| Xem bảng điều hành, danh mục chỉ tiêu | Trung tâm điều hành, Danh mục chỉ tiêu | ✓ | ✓ | ✓ phòng mình | ✓ phòng mình | ✓ | 👁 |
| Tạo/sửa chỉ tiêu | `POST/PATCH /targets` | — | ✓ phòng mình | ✓ phòng mình | — | ✓ | ✓ |
| Giao chuyên viên phụ trách chỉ tiêu | Hồ sơ chỉ tiêu · `POST /targets/:id/assign` | — | ✓ phòng mình | ✓ phòng mình | — | ✓ | — |
| Báo cáo kết quả kỳ | Hồ sơ chỉ tiêu · `POST /targets/:id/progress` | — | ✓ phòng mình | ✓ phòng mình | ✓ chỉ tiêu được giao | — | — |
| Duyệt báo cáo kỳ / yêu cầu sửa | Duyệt báo cáo · `PATCH /targets/updates/:id/review`, `…/request-revision` | — | ✓ phòng mình | ✓ phòng mình | — | ✓ | — |
| Đánh giá kỳ | Hồ sơ chỉ tiêu · `POST /targets/:id/evaluations` | — | ✓ phòng mình | ✓ phòng mình | — | ✓ | — |
| Yêu cầu giải trình | `POST /targets/:id/explanations` | — | — | — | — | ✓ | — |
| Trả lời giải trình | `…/explanations/:id/respond` | — | ✓ | ✓ | ✓ người phụ trách | — | — |
| Nhập số liệu Excel | Nhập số liệu Excel · `/imports` | — | ✓ | ✓ | ✓ | 👁 | ✓ (nạp số liệu khởi tạo) |
| Công khai, lưu trữ chỉ tiêu | `PATCH /targets/:id/visibility`, `/archive`, `/publish` | — | — | — | — | ✓ | ✓ |
| Mô hình dự báo | Mô hình dự báo · `/forecast` | — | — | — | — | ✓ | ✓ |

### 2.3. Hệ thống

| Chức năng | Màn hình / API | A1 | A2 | A3 | A4 | A6 | A7 |
|---|---|---|---|---|---|---|---|
| Tài khoản | Tài khoản · `/users` | — | — | — | — | — | ✓ |
| Phòng ban | Phòng ban · `POST/PATCH /departments` | 👁 | 👁 | 👁 | 👁 | 👁 | ✓ |
| Cấu hình, thiết lập địa phương | Cấu hình, Thiết lập · `/settings`, `/setup`, `/locality` | — | — | — | — | — | ✓ |
| Nhật ký hệ thống | Nhật ký hệ thống · `/audit-logs` | — | — | — | — | — | ✓ |
| Góp ý, báo lỗi (xử lý) | `/bug-reports` | gửi | gửi | gửi | gửi | gửi | ✓ |
| Trang công khai, ứng dụng công vụ | `/public-dashboard`, `/workspace/apps/admin` | — | — | — | — | — | ✓ |

## 3. Chỗ lệch đã sửa trong nhánh này

| # | Chỗ lệch | Đã sửa |
|---|---|---|
| 1 | ADMIN duyệt/gộp/từ chối đề xuất chỉ tiêu | Bỏ ADMIN khỏi `@Roles` và khỏi `canDecideCandidate()`; lượt tự thông qua của hệ thống vẫn chạy (không qua hàm này) |
| 2 | ADMIN duyệt báo cáo kỳ, yêu cầu sửa báo cáo | Bỏ ADMIN khỏi `PATCH /targets/updates/:id/review` và `request-revision`; cờ `canReview` trả về giao diện = false |
| 3 | ADMIN báo cáo số liệu và được tự duyệt ngay | Bỏ ADMIN khỏi `POST /targets/:id/progress`; nhãn "Quản trị ghi nhận" bị bỏ |
| 4 | ADMIN giao chuyên viên, đánh giá kỳ, yêu cầu giải trình | Bỏ ADMIN khỏi `assign`, `evaluations`; giải trình chỉ còn Lãnh đạo UBND |
| 5 | Giao diện hiện nút duyệt cho ADMIN rồi máy chủ báo 403 | `APPROVERS`, `REPORTERS` trong `apps/web/src/lib/roles.ts` bỏ ADMIN; `IMPORTERS` tách riêng, giữ ADMIN |
| 6 | Nhãn "Chánh Văn phòng" (số ít) dù Phó Chánh ngang quyền | Đổi thành "Lãnh đạo Văn phòng" ở thông báo, trạng thái bảng, cấu hình |
| 7 | Vai trò MANAGER hiển thị "Trưởng phòng" | Đổi thành "Thủ trưởng đơn vị" |

## 4. Để nguyên, cần anh/chị quyết

- **Phản ánh người dân**: ADMIN vẫn được duyệt kết quả, đóng, từ chối, công khai phản ánh (`/feedbacks/:id/review`, `close`, `reject`, `publish`). Nếu muốn ADMIN chỉ xem, bỏ `Role.ADMIN` ở các route này trong `apps/api/src/feedback.ts`.
- **Tạo/sửa chỉ tiêu, công khai, lưu trữ, dự báo**: ADMIN vẫn làm được (dùng `LEADERSHIP_ROLES`). Đây là thao tác dữ liệu, không phải duyệt; giữ để quản trị nạp dữ liệu ban đầu.
- **Nhập số liệu Excel**: ADMIN vẫn nhập được (kiểm thử `roles-v2` yêu cầu như vậy).
- **Lãnh đạo UBND** chưa xem được bảng đối chiếu theo phòng (`visibleSheets` trả rỗng cho LEADER); văn bản nguồn và chỉ tiêu thì xem được đầy đủ.
