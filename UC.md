# Tài liệu Thiết kế Use Case — Hệ thống IOC Cấp Xã

> **Hệ thống:** Trung tâm điều hành thông minh (IOC) cho UBND xã, phường, đặc khu  
> **Triết lý vận hành:** *"Từ dữ liệu đến trách nhiệm"* — Số liệu lấy từ kho dữ liệu nghiệp vụ hoặc do cán bộ báo cáo kèm minh chứng, tổng hợp thành các bộ chỉ tiêu trên màn hình điều hành, và mọi trạng thái chờ đều có thời hạn cùng người chịu trách nhiệm cụ thể.  
> **Căn cứ pháp lý & kỹ thuật:** Nghị định `150/2025/NĐ-CP` (sửa bởi `370/2025/NĐ-CP`), Thông tư `148/2026/TT-BTC` (55 chỉ tiêu thống kê cấp xã), Nghị định `335/2025/NĐ-CP`, Quyết định `333/QĐ-UBND` & `3336/QĐ-UBND`, cùng mã nguồn thực tế (`apps/api`, `apps/web`, `services/ocr`).

---

## Mục lục

1. [Tổng quan Hệ thống & Mô hình Tổ chức UBND Cấp xã](#1-tổng-quan-hệ-thống--mô-hình-tổ-chức-ubnd-cấp-xã)
2. [Thiết kế Use Case Tổng quát Toàn hệ thống](#2-thiết-kế-use-case-tổng-quát-toàn-hệ-thống)
3. [Thiết kế Use Case Chi tiết Từng Phòng ban & Khối Đơn vị](#3-thiết-kế-use-case-chi-tiết-từng-phòng-ban--khối-đơn-vị)
   - [3.1. Khối Lãnh đạo UBND (Chủ tịch, Phó Chủ tịch — `LEADER`)](#31-khối-lãnh-đạo-ubnd-chủ-tịch-phó-chủ-tịch--leader)
   - [3.2. Văn phòng HĐND và UBND (`VP` — Chánh Văn phòng, Văn thư, Chuyên viên VP)](#32-văn-phòng-hđnd-và-ubnd-vp--chánh-văn-phòng-văn-thư-chuyên-viên-vp)
   - [3.3. Phòng Kinh tế, Hạ tầng và Đô thị (`KTHTDT` tại Phường / `KT` tại Xã)](#33-phòng-kinh-tế-hạ-tầng-và-đô-thị-kthtdt-tại-phường--kt-tại-xã)
   - [3.4. Phòng Văn hóa – Xã hội (`VHXH`)](#34-phòng-văn-hóa--xã-hội-vhxh)
   - [3.5. Trung tâm Phục vụ hành chính công (`TTCC`)](#35-trung-tâm-phục-vụ-hanh-chinh-công-ttcc)
   - [3.6. Công an, Ban Chỉ huy Quân sự & Các đơn vị phối hợp (`CAND`, `QS`, `MTTQ`, `BHXH`, `TKCS`)](#36-công-an-ban-chỉ-huy-quân-sự--các-đơn-vị-phối-hợp-cand-qs-mttq-bhxh-tkcs)
   - [3.7. Cổng Công khai Người dân & Quản trị Hệ thống (`Citizen` & `ADMIN`)](#37-cổng-công-khai-người-dân--quản-trị-hệ-thống-citizen--admin)
4. [Luồng Phối hợp Liên phòng ban Điển hình](#4-luồng-phối-hợp-liên-phòng-ban-điển-hình)
5. [Đặc tả Chi tiết các Use Case Cốt lõi](#5-đặc-tả-chi-tiết-các-use-case-cốt-lõi)

---

## 1. Tổng quan Hệ thống & Mô hình Tổ chức UBND Cấp xã

Hệ thống IOC được thiết kế theo kiến trúc **một bản cài cho một địa phương** (`LocalityProfile` — quyết định `D-009`), cho phép cấu hình linh hoạt loại hình đơn vị (`PHUONG`, `XA`, `DAC_KHU`, `TRUONG_HOC`, `CO_QUAN_KHAC`), cơ cấu phòng ban, chế độ người phân việc (`dispatchMode` = `LEADER` hoặc `OFFICE`) và các bộ chỉ tiêu chuẩn mà không cần sửa mã nguồn.

### Bảng 1.1 — Danh mục Tác nhân (Actors)

| STT | Tác nhân nghiệp vụ | Enum `Role` (CSDL) | Phạm vi Đọc dữ liệu | Phạm vi Ghi / Thẩm quyền chính |
|---|---|---|---|---|
| 1 | **Lãnh đạo UBND** (Chủ tịch, Phó Chủ tịch) | `LEADER` | Toàn địa phương | Giao việc/phân việc chỉ đạo, duyệt đề xuất, duyệt báo cáo, yêu cầu giải trình, lập đánh giá kỳ, xác nhận duyệt hàng loạt qua Jarvis. **Không tự ghi nhận số liệu thay chuyên viên** (D-037). |
| 2 | **Văn thư** | `CLERK` | Toàn địa phương | Tải văn bản nguồn, rà soát/hiệu chỉnh đề xuất AI, xuất/nhập bảng PL1, trình đề xuất, lập lịch làm việc tuần, tiếp nhận & chuyển phản ánh về phòng; tạo bảng/dòng dữ liệu. Không báo cáo số liệu chỉ tiêu. |
| 3 | **Trưởng phòng / Trưởng đơn vị** | `MANAGER` | Toàn địa phương *(khi bật `crossDepartmentView`)* / Phòng mình | Giao chỉ tiêu cho chuyên viên phòng mình, duyệt/trả lại báo cáo số liệu của phòng, trả lời giải trình, xử lý/duyệt phản ánh của phòng. Nếu thuộc phòng `OFFICE` và `dispatchMode = OFFICE`: được phân việc văn bản chỉ đạo & duyệt đề xuất liên phòng. |
| 4 | **Chuyên viên / Cán bộ** | `STAFF` | Toàn địa phương *(khi bật `crossDepartmentView`)* / Phòng mình | Báo cáo số liệu theo kỳ kèm minh chứng, nộp báo cáo Excel, cập nhật Kho dữ liệu của phòng, chuyển việc cho đồng nghiệp (`≤ maxTransfers`), đề xuất chỉ tiêu mới, xử lý hồ sơ phản ánh được giao. |
| 5 | **Người xem** | `VIEWER` | Phòng mình / Toàn địa phương *(chỉ đọc)* | Chỉ xem dashboard, chỉ tiêu, bảng việc; xem phản ánh ở chế độ đã che dữ liệu liên hệ cá nhân. Không có quyền tạo, sửa, duyệt. |
| 6 | **Quản trị hệ thống** | `ADMIN` | Toàn địa phương | Thiết lập địa phương 5 bước, quản lý phòng ban, tài khoản, cấu hình thời hạn, ứng dụng công vụ, Public Dashboard Studio, công bố snapshot, huấn luyện mô hình dự báo, xem nhật ký hệ thống & xử lý báo lỗi. |
| 7 | **Người dân / Doanh nghiệp** | *Công khai (No Auth)* | Chỉ dữ liệu đã công bố | Xem cổng thông tin chỉ tiêu & lịch làm việc tuần công khai; gửi phản ánh kiến nghị, tra cứu bằng Mã hồ sơ + Mã bảo mật, bổ sung thông tin, đánh giá hài lòng, đề nghị mở lại. |
| 8 | **Lớp AI / OCR & Dự báo** *(Tác nhân hệ thống)* | `«system»` | Nội bộ | `ocr-service` (Docling, TableFormer, RapidOCR, VietOCR), `Qwen3-4B` (trích xuất & Jarvis), `bge-m3` + `pgvector` (so trùng & gợi ý mã), mô hình hồi quy logistic 17 đặc trưng dự báo nguy cơ. |
| 9 | **Bộ giám sát thời hạn** *(Tác nhân hệ thống)* | `«system»` (`AccountabilityWorker`) | Toàn hệ thống | Chạy định kỳ mỗi 60s: tự thông qua báo cáo/đề xuất quá hạn có truy vết trách nhiệm, nhắc thiếu báo cáo kỳ, nhắc chưa giao người, leo thang việc bị treo (`bounceCount ≥ 3`) & giải trình quá hạn, tính lại chỉ tiêu từ phản ánh. |

### Bảng 1.2 — Cơ cấu Phòng ban / Đơn vị trong Hệ thống (`org-templates.ts`)

| Mã phòng | Tên phòng ban / đơn vị | `DepartmentKind` | `OrgRole` | Chức năng & Mảng chỉ tiêu phụ trách |
|---|---|---|---|---|
| `VP` | **Văn phòng HĐND và UBND** | `OFFICE` | `OFFICE` | Tổng hợp, văn thư – lưu trữ, tư pháp – hộ tịch, nội vụ, thi đua – khen thưởng, cải cách hành chính (CCHC), chuyển đổi số (5 bảng Kho dữ liệu DTI), lịch công tác lãnh đạo, tiếp công dân & phân luồng phản ánh. |
| `KTHTDT` *(Phường)* / `KT` *(Xã)* | **Phòng Kinh tế, Hạ tầng và Đô thị** / **Phòng Kinh tế** | `SPECIALIZED` | `ECONOMY` | Tài chính – ngân sách, kế hoạch – đầu tư công (giải ngân), công thương, xây dựng, quy hoạch, giao thông, đô thị, đất đai, tài nguyên – môi trường, cây xanh *(ở xã thêm nông nghiệp, thủy lợi, NTM, OCOP)*. |
| `VHXH` | **Phòng Văn hóa – Xã hội** | `SPECIALIZED` | `SOCIAL` | Văn hóa, thông tin, thể thao, du lịch, giáo dục, y tế, dân số, lao động – việc làm, bảo hiểm xã hội, giảm nghèo, bảo trợ xã hội, dân tộc – tôn giáo. |
| `TTCC` | **Trung tâm Phục vụ hành chính công** | `CENTER` | `CENTER` | Tiếp nhận & trả kết quả TTHC, một cửa liên thông, dịch vụ công trực tuyến, thanh toán trực tuyến, số hóa hồ sơ (`ho_so_tthc_thang`), thu phí – lệ phí. |
| `CAND` | **Công an** *(Đơn vị phối hợp tùy chọn)* | `OTHER` | `POLICE` | An ninh trật tự, phòng chống tội phạm, ma túy, PCCC, an toàn giao thông, dữ liệu dân cư; xử lý phản ánh ANTT mức Khẩn. |
| `QS` | **Ban Chỉ huy Quân sự** *(Tùy chọn)* | `OTHER` | `MILITARY` | Quốc phòng địa phương, công tác tuyển quân, huấn luyện dân quân tự vệ. |
| `MTTQ` · `BHXH` · `TKCS` | **MTTQ · BHXH cơ sở · Thống kê cơ sở** *(Tùy chọn)* | `OTHER` | `FRONT` · `SOCIAL_INSURANCE` · `STATISTICS` | Giám sát phản biện xã hội; độ bao phủ BHXH/BHYT/BHTN; số liệu thống kê & tổng hợp 55 chỉ tiêu Thông tư `148/2026/TT-BTC`. |

### Bảng 1.3 — Ma trận Phân quyền Use Case theo Vai trò & Phòng ban

| Nhóm chức năng nghiệp vụ | `ADMIN` | `LEADER` | `CLERK` (`VP`) | `MANAGER` (`VP`*) | `MANAGER` (Phòng CM) | `STAFF` | `VIEWER` | Người dân |
|---|---|---|---|---|---|---|---|---|
| Bàn làm việc số, Giấy note & Jarvis | Toàn cục | Toàn cục | Toàn cục | Toàn cục | Phòng/Cá nhân | Phòng/Cá nhân | Chỉ xem | — |
| Trung tâm điều hành & Trình chiếu | Toàn cục | Toàn cục | Toàn cục | Toàn cục | Xem liên phòng* | Xem liên phòng* | Xem | — |
| Kho văn bản & Rà soát đề xuất AI | Toàn quyền | Xem / Duyệt | Tải · Sửa · Trình | Theo chế độ | Sửa · Duyệt (phòng) | Tải · Rà soát · Trình | Chỉ xem | — |
| Phân việc Văn bản chỉ đạo (`dispatch`) | Có | Khi `LEADER` | — | Khi `OFFICE` | — | — | — | — |
| Giao chỉ tiêu tới Chuyên viên | Có | Có | — | Phòng VP | Phòng mình | Chuyển việc (`≤1` lần) | — | — |
| Báo cáo số liệu kỳ & Nhập Excel | Có (hiệu lực ngay) | **Không** | **Không** | Gửi chờ duyệt | Gửi chờ duyệt | Gửi chờ duyệt | **Không** | — |
| Duyệt báo cáo & Yêu cầu cập nhật lại | Có | Có | — | Phòng VP | Phòng mình (trừ tự gửi) | — | — | — |
| Yêu cầu giải trình / Đánh giá kỳ | Có | Có | — | — | — | — | — | — |
| Trả lời giải trình | Có | — | — | Phòng VP | Phòng mình | Chỉ tiêu được giao | — | — |
| Kho dữ liệu nghiệp vụ (tạo / nhập dòng) | Có / Có | Có / Có | Có / Có | — / Bảng phòng | — / Bảng phòng | — / Bảng phòng | — | — |
| Tiếp nhận & Chuyển phản ánh dân | Có | Có | Có | Có | Trong phòng | — | — | Gửi & Tra cứu |
| Xử lý, Duyệt & Công bố phản ánh | Xử lý·Duyệt·Công bố | Xử lý · Duyệt | — | Trong phòng | Trong phòng | Hồ sơ được giao | Đã che PII | Đánh giá / Mở lại |
| Thiết lập địa phương, Tài khoản, Studio | Toàn quyền | Dự báo | — | — | — | — | — | — |

*\*Ghi chú: Khi `SystemSetting.crossDepartmentView = true` (mặc định), `MANAGER`, `STAFF`, `VIEWER` xem được chỉ tiêu của phòng khác ở chế độ chỉ đọc; mọi thao tác ghi vẫn khóa chặt trong phạm vi phòng mình. Khi `dispatchMode = OFFICE`, Trưởng phòng thuộc `OFFICE` (`VP`) được phân việc chỉ đạo và duyệt đề xuất liên phòng.*

---

## 2. Thiết kế Use Case Tổng quát Toàn hệ thống

Hệ thống bao gồm **18 Use Case tổng quát (`UC-G01` → `UC-G18`)** gom thành **6 nhóm phân hệ**, kết nối trực tiếp giữa 7 tác nhân con người và 2 tác nhân tự động (`Lớp AI/OCR & Dự báo` và `AccountabilityWorker`).

![Sơ đồ Use Case Tổng quát Hệ thống IOC Cấp xã](docs/uc/01-uc-tong-quat.svg)

### Giao diện tổng quan thực tế của hệ thống

| Bố cục tổng thể & Thanh điều hướng | Bàn làm việc số (Trang vào hằng ngày) |
|---|---|
| ![Bố cục chung hệ thống IOC](docs/huong-dan-su-dung/anh/tq-bo-cuc.png) | ![Bàn làm việc số của cán bộ](docs/huong-dan-su-dung/anh/dh-00.png) |

### Bảng 2.1 — Danh mục Use Case Tổng quát (`UC-G01` → `UC-G18`)

| Mã UC | Tên Use Case tổng quát | Tác nhân chính | Tác nhân phối hợp / Hệ thống | Màn hình |
|---|---|---|---|---|
| `UC-G01` | Sử dụng Bàn làm việc số & Giấy note | Mọi cán bộ đăng nhập | `AccountabilityWorker` | `BLV-01` (`/admin`) |
| `UC-G02` | Giám sát Trung tâm điều hành & Trình chiếu | `LEADER`, `MANAGER`, `STAFF`, `VIEWER` | `ADMIN` | `DH-01`, `DH-03` |
| `UC-G03` | Tra cứu & duyệt nhanh qua Trợ lý Jarvis | `LEADER`, `MANAGER`, `STAFF`, `CLERK` | `Lớp AI (Qwen3)` | HUD Jarvis (`Ctrl+J`) |
| `UC-G04` | Tải văn bản & chuẩn hóa siêu dữ liệu | `CLERK`, `STAFF`, `MANAGER`, `LEADER`, `ADMIN` | — | `DL-02` (`/admin/documents`) |
| `UC-G05` | OCR & AI trích xuất chỉ tiêu, nhiệm vụ | `Lớp AI/OCR` (`«include»` từ `UC-G04`) | `Docling`, `VietOCR`, `Qwen3`, `bge-m3` | `DL-04` |
| `UC-G06` | Rà soát, chuẩn hóa PL1 & Trình đề xuất | `CLERK`, `STAFF`, `MANAGER` | — | `DL-04`, `CT-03` |
| `UC-G07` | Phê duyệt / Gộp đề xuất thành Chỉ tiêu | `LEADER`, `MANAGER`, `ADMIN` | `AccountabilityWorker` | `CT-03` (`/admin/proposals`) |
| `UC-G08` | Phân rã Văn bản chỉ đạo & Giao chuyên viên | `LEADER` / `Chánh VP`, `MANAGER` | `STAFF` | `DH-05`, `DH-06`, `DH-07` |
| `UC-G09` | Báo cáo số liệu theo kỳ kèm minh chứng | `STAFF`, `MANAGER`, `ADMIN` | — | `CT-06`, `DH-02` |
| `UC-G10` | Duyệt báo cáo / Yêu cầu cập nhật lại | `MANAGER`, `LEADER`, `ADMIN` | `STAFF` | `CT-04` (`/admin/approvals`) |
| `UC-G11` | Tự thông qua & Leo thang khi quá hạn | `AccountabilityWorker` (`«extend»` `UC-G10`) | `LEADER`, `MANAGER` | `DH-04` (`/admin/trach-nhiem`) |
| `UC-G12` | Yêu cầu giải trình & Đánh giá kết quả kỳ | `LEADER`, `ADMIN`, `MANAGER`, `STAFF` | — | `CT-06` (`/admin/targets/:id`) |
| `UC-G13` | Cập nhật Kho dữ liệu / Nhập số liệu Excel | `STAFF`, `MANAGER`, `CLERK`, `ADMIN` | — | `DL-01`, `DL-03`, `DL-05` |
| `UC-G14` | Tự tính điểm chỉ tiêu theo công thức JSON | `Hệ thống (formula.ts)` (`«include»` `UC-G13`) | `AccountabilityWorker` | `CT-06` |
| `UC-G15` | Gửi, tra cứu & đánh giá Phản ánh kiến nghị | `Người dân` | `Cổng SMTP/SMS` | `/phan-anh` |
| `UC-G16` | Xử lý phản ánh SLA & Công bố ẩn danh | `CLERK`, `MANAGER`, `STAFF`, `ADMIN` | `Người dân` | `ND-01` (`/admin/feedback`) |
| `UC-G17` | Thiết lập hồ sơ địa phương, tài khoản & cấu hình | `ADMIN` | `Mọi người dùng` | `HT-01`..`HT-08` |
| `UC-G18` | Biên tập Cổng công khai, Nhật ký & Dự báo | `ADMIN`, `LEADER` | `Mô hình Dự báo (Logistic)` | `ND-02`, `HT-05`, `HT-09` |

---

## 3. Thiết kế Use Case Chi tiết Từng Phòng ban & Khối Đơn vị

### 3.1. Khối Lãnh đạo UBND (Chủ tịch, Phó Chủ tịch — `LEADER`)

Khối Lãnh đạo sử dụng hệ thống ở góc độ **chỉ đạo – giám sát – phê duyệt – đánh giá** với phạm vi toàn địa phương. Theo quyết định `D-037`, Lãnh đạo **không trực tiếp ghi nhận số liệu báo cáo** nhằm bảo đảm tính khách quan giữa người thực hiện và người kiểm soát; khi số liệu đã duyệt có sai sót, Lãnh đạo kích hoạt luồng *"Yêu cầu cập nhật lại"*.

![Sơ đồ Use Case Khối Lãnh đạo UBND](docs/uc/02-uc-lanh-dao-ubnd.svg)

#### Giao diện điều hành & trình chiếu phục vụ Lãnh đạo

| Trung tâm điều hành (`DH-01`) | Trình chiếu phòng họp (`DH-03`) | Trách nhiệm người đứng đầu (`DH-04`) |
|---|---|---|
| ![Trung tâm điều hành](docs/huong-dan-su-dung/anh/dh-01.png) | ![Trình chiếu phòng họp](docs/huong-dan-su-dung/anh/dh-03.jpg) | ![Trách nhiệm người đứng đầu](docs/huong-dan-su-dung/anh/dh-04.png) |

#### Bảng 3.1 — Danh mục Use Case Khối Lãnh đạo UBND (`UC-LD01` → `UC-LD12`)

| Mã UC | Tên Use Case | Mô tả nghiệp vụ & Quy tắc áp dụng |
|---|---|---|
| `UC-LD01` | Xem Bàn làm việc số (Hôm nay · Ngày mai) | Vừa đăng nhập mở `/admin`, xem lịch họp hôm nay/ngày mai, nhắc việc hệ thống, số báo cáo/đề xuất chờ duyệt, khay ứng dụng công vụ. |
| `UC-LD02` | Dán Giấy note chỉ đạo cho cán bộ, phòng | Gửi giấy note nhắc việc trực tiếp lên bàn của bất kỳ cán bộ, trưởng phòng hoặc toàn cơ quan; theo dõi ai đã xem / đã xong / trả lời ngắn (giới hạn 30 note/giờ). |
| `UC-LD03` | Giám sát Trung tâm điều hành & Việc bị treo | Theo dõi biểu đồ tiến độ chung, từng bộ chỉ tiêu (`PLAN`, `SCORE`, `TASK`, `STAT`), bảng phòng ban, luồng cảnh báo đỏ và mục *"Việc bị treo"* (`bounceCount ≥ 3`). |
| `UC-LD04` | Mở Trình chiếu phòng họp toàn màn hình | Bật `/trinh-chieu` trên TV phòng họp 1920×1080, tự động luân chuyển slide theo bộ chỉ tiêu, từng phòng và chỉ tiêu bị treo sau `wallboardRotateSeconds` giây. |
| `UC-LD05` | Xem Dự báo nguy cơ không đạt cuối kỳ | Xem xác suất không đạt của từng chỉ tiêu (mô hình hồi quy logistic 17 đặc trưng), giá trị ngoại suy cuối kỳ và 3 yếu tố ảnh hưởng chính (ghi rõ nguồn dữ liệu). |
| `UC-LD06` | Giám sát Trách nhiệm người đứng đầu | Kiểm tra thống kê theo phòng: báo cáo chờ duyệt lâu nhất, số lần bị hệ thống tự thông qua (`autoApproved`), số đề xuất bị từ chối kèm lý do, giải trình quá hạn, lần đăng nhập gần nhất của trưởng phòng. |
| `UC-LD07` | Phân việc từ Văn bản chỉ đạo (`LEADER`) | Khi `dispatchMode = LEADER`: chọn văn bản từ Kho văn bản, phân rã thành các nhiệm vụ cụ thể (mục tiêu 100%, hạn hoàn thành, phòng chủ trì, phòng phối hợp, gắn chỉ tiêu liên quan). |
| `UC-LD08` | Duyệt / Từ chối đề xuất chỉ tiêu mới | Xem xét đề xuất đã trình (`SUBMITTED`), phê duyệt tạo `Target` chính thức (hoặc gộp vào chỉ tiêu có sẵn), hoặc từ chối kèm lý do bắt buộc. |
| `UC-LD09` | Duyệt báo cáo hoặc Yêu cầu cập nhật lại | Duyệt báo cáo số liệu chờ duyệt; hoặc bấm *"Yêu cầu cập nhật lại"* trên báo cáo đã duyệt — số chính thức giữ nguyên cho đến khi bản thay thế được duyệt. |
| `UC-LD10` | Yêu cầu Trưởng phòng giải trình chỉ tiêu đỏ | Bấm yêu cầu giải trình trên chỉ tiêu *Có nguy cơ* / *Quá hạn*; hệ thống đặt hạn `explanationDueDays` (mặc định 3 ngày) và gửi thông báo cho Trưởng phòng + Chuyên viên. |
| `UC-LD11` | Lập Đánh giá kỳ & Biện pháp chấn chỉnh | Tạo `TargetEvaluation` theo kỳ (`EXCEEDED`, `ACHIEVED`, `PARTIAL`, `NOT_ACHIEVED`), bắt buộc nhập nhận xét và văn bản/biện pháp chấn chỉnh nếu chưa đạt. |
| `UC-LD12` | Gọi Jarvis & Xác nhận duyệt hàng loạt | Mở HUD Jarvis (`Ctrl+J` hoặc giọng nói *"Jarvis"*), truy vấn nhanh tình hình; tạo bản xem trước duyệt hàng loạt đề xuất (`AgentAction`, tối đa 50 mục, TTL 15 phút) và bấm xác nhận. |

---

### 3.2. Văn phòng HĐND và UBND (`VP` — Chánh Văn phòng, Văn thư, Chuyên viên VP)

Văn phòng HĐND và UBND là **trạm trung chuyển tri thức và điều phối trung tâm** của địa phương, quy tụ 3 nhóm vai trò phối hợp chặt chẽ: **Văn thư (`CLERK`)**, **Chánh Văn phòng (`MANAGER - VP`)** và **Chuyên viên Văn phòng (`STAFF - VP`)**.

![Sơ đồ Use Case Văn phòng HĐND và UBND](docs/uc/03-uc-van-phong-hdnd-ubnd.svg)

#### Giao diện nghiệp vụ trọng tâm của Văn phòng

| Kho văn bản (`DL-02`) | Xác minh trích xuất AI (`DL-04`) | Văn bản chỉ đạo (`DH-05`) | Lịch làm việc tuần (`DH-08`) |
|---|---|---|---|
| ![Kho văn bản](docs/huong-dan-su-dung/anh/dl-02.png) | ![Xác minh trích xuất AI](docs/huong-dan-su-dung/anh/dl-04.png) | ![Văn bản chỉ đạo](docs/huong-dan-su-dung/anh/dh-05.png) | ![Lịch làm việc lãnh đạo](docs/huong-dan-su-dung/anh/dh-08.png) |

#### Bảng 3.2 — Danh mục Use Case Văn phòng HĐND và UBND (`UC-VP01` → `UC-VP13`)

| Mã UC | Tên Use Case | Vai trò thực hiện | Mô tả nghiệp vụ & Điểm kỹ thuật đặc thù |
|---|---|---|---|
| `UC-VP01` | Tải văn bản nguồn lên Kho văn bản | `CLERK`, `STAFF` | Upload PDF, DOCX, DOC, XLSX, XLS, ODT, ODS, RTF, ảnh scan (`≤ 25 MB`), kiểm tra magic-byte & chống trùng SHA-256, cấp mã `VB-YYYY-NNNN`. |
| `UC-VP02` | Theo dõi tiến độ OCR & AI trích xuất | `Lớp AI/OCR` + `CLERK` | Theo dõi job `DOCUMENT_PARSE` (`Docling + RapidOCR + VietOCR` hoặc `pdf.js + Tesseract`) và `INDICATOR_EXTRACT` (`table-extraction` + `Qwen3-4B` + `bge-m3`); cho phép hủy hoặc bấm *"Đọc lại"*. |
| `UC-VP03` | Đối chiếu PDF, sửa đề xuất & Trình duyệt | `CLERK`, `STAFF` | So sánh câu trích dẫn `sourceQuote` được tô sáng trên PDF gốc; kiểm tra cờ OCR `can_ra_soat`, cờ B10, cảnh báo trùng `TRUNG/GAN_TRUNG`; sửa trường sai (ghi nhận `humanEdited`) rồi bấm **Trình** (`SUBMITTED`). |
| `UC-VP04` | Xuất / Nhập bảng Excel chuẩn hóa PL1 | `CLERK`, `STAFF` | Tải Excel khuôn Phụ lục 1 (`GET /documents/:id/candidate-sheet`), chỉnh sửa hàng loạt tên/mức kế hoạch/phòng chủ trì/chọn Giữ hoặc Bỏ, upload lại để Xem trước (`preview`) → Áp dụng (`apply=1`) & Trình (`submit=1`). |
| `UC-VP05` | Tạo Văn bản chỉ đạo & Phân việc các phòng | `MANAGER` (`VP`) | Khi `dispatchMode = OFFICE` (mô hình UBND Lái Thiêu): Chánh Văn phòng tạo bộ nhiệm vụ từ văn bản chỉ đạo (Chương trình công tác, Thông báo kết luận) và phân giao cho các phòng chuyên môn. |
| `UC-VP06` | Duyệt đề xuất chỉ tiêu (chế độ `OFFICE`) | `MANAGER` (`VP`) | Khi `dispatchMode = OFFICE`: Chánh Văn phòng duyệt đề xuất chỉ tiêu liên phòng đã trình (trừ đề xuất do chính mình trình). |
| `UC-VP07` | Lập Lịch làm việc tuần & Đính kèm PDF ký | `CLERK`, `MANAGER` (`VP`), `STAFF` (`VP`) | Tạo lịch theo tuần (khóa theo ngày thứ Hai), nhập từng dòng lịch (`ngày, buổi/giờ, nội dung, lãnh đạo chủ trì, địa điểm, thành phần, cờ công khai`) và đính kèm bản PDF lịch đã ký. |
| `UC-VP08` | Công khai Lịch làm việc lên Cổng thông tin | `CLERK`, `MANAGER` (`VP`) | Bấm công khai tuần lịch đã duyệt; máy chủ tự động lọc bỏ các cuộc họp nội bộ (`isPublic = false`) trước khi hiển thị cho người dân trên trang công khai. |
| `UC-VP09` | Cập nhật 5 bảng Kho dữ liệu CĐS (DTI) | `STAFF` (`VP`), `CLERK` | Nhập dữ liệu (tay hoặc Excel) vào 5 bảng do Văn phòng làm chủ quản: `cuoc_hop_cds`, `van_ban_cds`, `tin_bai_cds`, `bao_cao_dti_quy`, `tap_huan_ccvc`. |
| `UC-VP10` | Tự tính điểm các nhóm chỉ số DTI | `Hệ thống` (`«include»`) | Ngay khi dữ liệu 5 bảng trên thay đổi, `formula.ts` tự động tính điểm các chỉ số chuyển đổi số tương ứng kèm dấu vết từng dòng dữ liệu gốc. |
| `UC-VP11` | Báo cáo & duyệt chỉ tiêu CCHC, Tư pháp, Nội vụ | `STAFF` (`VP`), `MANAGER` (`VP`) | Thực hiện chu trình báo cáo số liệu kỳ kèm minh chứng và duyệt nội bộ các chỉ tiêu hành chính – nội vụ thuộc Văn phòng. |
| `UC-VP12` | Tiếp nhận & Phân luồng phản ánh về phòng | `CLERK`, `MANAGER` (`VP`) | Xem phản ánh mới tiếp nhận (`RECEIVED`), phân loại nhóm vấn đề/mức độ ưu tiên và chuyển về đúng phòng chuyên môn xử lý. |
| `UC-VP13` | Thống kê thực hiện Văn bản chỉ đạo & Xuất Excel | `MANAGER` (`VP`), `STAFF` (`VP`) | Theo dõi tỷ lệ hoàn thành, tỷ lệ đúng hạn, số ngày trễ bình quân theo từng văn bản chỉ đạo, theo phòng, theo tháng và xuất báo cáo Excel. |

---

### 3.3. Phòng Kinh tế, Hạ tầng và Đô thị (`KTHTDT` tại Phường / `KT` tại Xã)

Đây là phòng chuyên môn có khối lượng chỉ tiêu định lượng lớn và phức tạp nhất (thu ngân sách, giải ngân vốn đầu tư công, quản lý trật tự đô thị, đất đai, môi trường — ở cấp xã bao gồm thêm nông nghiệp, thủy lợi, NTM, OCOP). Phòng sử dụng mạnh các tính năng **liên kết chỉ tiêu đa văn bản**, **phiếu nguồn số liệu**, **báo cáo Excel định kỳ** và **giải trình tiến độ**.

![Sơ đồ Use Case Phòng Kinh tế, Hạ tầng và Đô thị](docs/uc/04-uc-phong-kinh-te-ha-tang-do-thi.svg)

#### Giao diện tác nghiệp của Phòng Kinh tế, Hạ tầng và Đô thị

| Danh mục chỉ tiêu (`CT-02`) | Hồ sơ chỉ tiêu 3 phần (`CT-06`) | Nhập số liệu Excel (`DL-03`) | Duyệt báo cáo (`CT-04`) |
|---|---|---|---|
| ![Danh mục chỉ tiêu](docs/huong-dan-su-dung/anh/ct-02.png) | ![Hồ sơ chỉ tiêu](docs/huong-dan-su-dung/anh/ct-06.png) | ![Nhập số liệu Excel](docs/huong-dan-su-dung/anh/dl-03.png) | ![Duyệt báo cáo](docs/huong-dan-su-dung/anh/ct-04.png) |

#### Bảng 3.3 — Danh mục Use Case Phòng Kinh tế, Hạ tầng và Đô thị (`UC-KT01` → `UC-KT14`)

| Mã UC | Tên Use Case | Vai trò | Mô tả nghiệp vụ & Quy tắc áp dụng |
|---|---|---|---|
| `UC-KT01` | Giao chỉ tiêu & nhiệm vụ cho chuyên viên | `MANAGER` | Giao từng chỉ tiêu KT-XH và nhiệm vụ tháng của phòng cho đúng chuyên viên phụ trách (xử lý cảnh báo *Chưa giao người* quá `assignmentStallDays`). |
| `UC-KT02` | Liên kết chỉ tiêu cùng nội dung (Đảng ủy & TP) | `MANAGER` | Xác nhận hoặc hủy cặp gợi ý trùng giữa chỉ tiêu do Thành phố giao (QĐ 333) và chỉ tiêu do Đảng ủy phường giao (mức giao cao hơn) vào cùng `linkGroupId`. |
| `UC-KT03` | Chuyển việc đồng nghiệp hoặc Trả Trưởng phòng | `STAFF` | Chuyên viên chuyển chỉ tiêu/nhiệm vụ cho đồng nghiệp cùng phòng kèm lý do tối đa `maxTransfers` lần (mặc định 1); hết lượt phải trả về Trưởng phòng. Tăng `bounceCount`. |
| `UC-KT04` | Đề xuất chỉ tiêu KT-XH mới phát sinh | `STAFF`, `MANAGER` | Khởi tạo đề xuất chỉ tiêu mới (gắn văn bản giao hoặc tạo thủ công), trình Lãnh đạo/Chánh VP duyệt; quá `proposalAutoApproveDays` (3 ngày) sẽ tự thông qua. |
| `UC-KT05` | Khai báo Phiếu nguồn số liệu (Kho bạc, ĐTC) | `STAFF`, `MANAGER` | Cập nhật hệ thống nguồn (vd *Hệ thống quản lý đầu tư công; Kho bạc Nhà nước*), cơ quan cung cấp, hướng dẫn lấy số để người thay thế vẫn kế thừa được. |
| `UC-KT06` | Báo cáo số liệu kỳ kèm minh chứng PDF/ảnh | `STAFF`, `MANAGER` | Nhập giá trị thực hiện theo kỳ (`2026-M10`, `2026-Q3`...), nguồn số liệu lần này, giải trình nguyên nhân nếu chưa đạt và đính kèm tối đa 5 minh chứng (ảnh/PDF `≤ 10 MB`). |
| `UC-KT07` | Tự đồng bộ số liệu sang chỉ tiêu liên kết | `Hệ thống` (`«include»`) | Khi báo cáo của một chỉ tiêu trong `linkGroupId` được duyệt, hệ thống tự động nhân bản số thực hiện (`mirroredFromId`) sang các chỉ tiêu liên kết và đánh giá riêng theo từng mức giao. |
| `UC-KT08` | Tải mẫu, đối soát & nộp báo cáo Excel | `STAFF`, `MANAGER` | Tải phiếu Excel của riêng phòng mình (khóa cột định danh & phiên bản), điền cột `Giá trị mới` & `Ghi chú`, upload để **Xem trước** đối soát xung đột → **Áp dụng** hàng loạt. |
| `UC-KT09` | Cập nhật lại số liệu khi Lãnh đạo yêu cầu | `STAFF` | Khi báo cáo đã duyệt bị Lãnh đạo bấm *Yêu cầu cập nhật lại*, chuyên viên nộp bản thay thế; số liệu chính thức chỉ đổi sau khi bản mới được duyệt. |
| `UC-KT10` | Trưởng phòng duyệt / trả lại báo cáo số liệu | `MANAGER` | Đối chiếu số liệu đề xuất với minh chứng và phiên bản chỉ tiêu, bấm Duyệt (không tự duyệt báo cáo của chính mình) hoặc Từ chối kèm lý do. |
| `UC-KT11` | Trả lời Giải trình chỉ tiêu chậm / nguy cơ | `MANAGER`, `STAFF` | Nhập nội dung giải trình nguyên nhân, giải pháp, cam kết tiến độ cho các yêu cầu giải trình từ Lãnh đạo (vd giải ngân đầu tư công vướng giải phóng mặt bằng) trong hạn `explanationDueDays`. |
| `UC-KT12` | In Việc theo tháng & Xuất Phụ lục 1 tổng kết | `MANAGER`, `STAFF` | Xem, in bảng *Việc theo tháng* của phòng gom theo văn bản chỉ đạo; xuất báo cáo tổng kết theo mẫu Phụ lục 1 (so sánh mức Đảng ủy giao – UBND TP giao – lũy kế). |
| `UC-KT13` | Xử lý hiện trường & trình kết quả phản ánh | `MANAGER`, `STAFF` | Tiếp nhận phản ánh về hạ tầng, chiếu sáng, đường giao thông, rác thải, trật tự xây dựng; phân công cán bộ xử lý hiện trường, đính ảnh/biên bản và trình duyệt kết quả. |
| `UC-KT14` | Xem số liệu phòng mình & liên phòng (chỉ đọc) | `VIEWER`, `STAFF`, `MANAGER` | `VIEWER` xem toàn bộ chỉ tiêu của phòng mình; cán bộ phòng có thể bật công tắc *"Toàn địa phương"* để tham khảo tiến độ phòng khác (chỉ đọc). |

---

### 3.4. Phòng Văn hóa – Xã hội (`VHXH`)

Phòng Văn hóa – Xã hội quản lý số lượng chỉ tiêu đa dạng lĩnh vực (Giáo dục, Y tế, Dân số, Giảm nghèo, Lao động, Bảo trợ xã hội, Văn hóa – Thể thao), đặc trưng bởi cấu trúc **chỉ tiêu Cha – Con**, **tần suất báo cáo đa dạng** (tháng, quý, 6 tháng, năm), **chỉ tiêu Thống kê TT148**, và **tương tác nhiều vòng với công dân** khi xử lý phản ánh an sinh xã hội.

![Sơ đồ Use Case Phòng Văn hóa – Xã hội](docs/uc/05-uc-phong-van-hoa-xa-hoi.svg)

#### Giao diện đặc thù của Phòng Văn hóa – Xã hội

| Chỉ tiêu Cha – Con (`CT-06`) | Đánh giá chỉ tiêu theo kỳ (`CT-06`) | Chi tiết xử lý Phản ánh dân (`ND-01`) |
|---|---|---|
| ![Chỉ tiêu cha con](docs/huong-dan-su-dung/anh/ct-06-chi-tieu-con.png) | ![Đánh giá theo kỳ](docs/huong-dan-su-dung/anh/ct-06-danh-gia.png) | ![Chi tiết phản ánh](docs/huong-dan-su-dung/anh/nd-01-chi-tiet.png) |

#### Bảng 3.4 — Danh mục Use Case Phòng Văn hóa – Xã hội (`UC-VH01` → `UC-VH12`)

| Mã UC | Tên Use Case | Vai trò | Mô tả nghiệp vụ |
|---|---|---|---|
| `UC-VH01` | Phân công chỉ tiêu mảng VH-GD-YT-ASXH | `MANAGER` | Giao chỉ tiêu theo mảng chuyên môn cho từng chuyên viên (y tế, trường học, hộ nghèo, văn hóa). |
| `UC-VH02` | Theo dõi & tổng hợp Chỉ tiêu Cha từ Con | `MANAGER`, `Hệ thống` | Các chỉ tiêu thành phần (`parentId`) do nhiều mảng phụ trách báo cáo riêng; hệ thống tự động tổng hợp tiến độ/điểm lên chỉ tiêu cha (`ValueSource.CHILDREN`). |
| `UC-VH03` | Phối hợp đơn vị liên ngành thu thập số liệu | `STAFF`, `Đơn vị phối hợp` | Làm việc với đầu mối BHXH, Y tế, Trường học, MTTQ (`TargetCoordinator`) để chốt số liệu định kỳ (BHYT, tỷ lệ tiêm chủng, trường đạt chuẩn quốc gia). |
| `UC-VH04` | Đề xuất chỉ tiêu mới từ kế hoạch ngành | `STAFF`, `MANAGER` | Đề xuất bổ sung chỉ tiêu/nhiệm vụ mới từ văn bản chuyên ngành (y tế dự phòng, lễ hội, phổ cập giáo dục). |
| `UC-VH05` | Báo cáo chỉ tiêu theo tháng / quý / 6 tháng / năm | `STAFF`, `MANAGER` | Báo cáo đúng khóa kỳ (`2026-Mxx`, `2026-Qx`, `2026-H1`, `2026`) kèm minh chứng biên bản công nhận, danh sách chi trả bảo trợ xã hội. |
| `UC-VH06` | Cập nhật chỉ tiêu Thống kê cấp xã (TT148) | `STAFF` | Nhập số liệu kỳ cho các chỉ tiêu thuộc nhóm văn hóa, y tế, giáo dục, lao động trong bộ 55 chỉ tiêu Thông tư `148/2026/TT-BTC` (trạng thái *Đã có số liệu / Chưa có số liệu*). |
| `UC-VH07` | Duyệt báo cáo phòng & Trả lời giải trình | `MANAGER`, `STAFF` | Trưởng phòng duyệt số liệu chuyên viên gửi; giải trình các chỉ tiêu biến động theo mùa (tuyển sinh đầu năm học, dịch bệnh theo mùa). |
| `UC-VH08` | Tham gia Đánh giá sơ kết 6 tháng & cuối năm | `MANAGER`, `LEADER` | Theo dõi kết quả đánh giá theo kỳ từ Lãnh đạo, đính kèm tài liệu chứng minh hoàn thành biện pháp khắc phục. |
| `UC-VH09` | Phân công chuyên viên xác minh hồ sơ | `MANAGER` | Tiếp nhận phản ánh về chế độ chính sách, hộ nghèo, người có công, tiếng ồn/văn hóa và phân công cho chuyên viên xác minh. |
| `UC-VH10` | Yêu cầu công dân bổ sung (tạm dừng SLA) | `STAFF` | Chuyển trạng thái sang `WAITING_CITIZEN` khi thiếu giấy tờ xác minh; hệ thống **tạm dừng đồng hồ SLA** của phòng và đặt hạn phản hồi riêng cho công dân (`feedbackCitizenResponseDays`). |
| `UC-VH11` | Ghi nhận nhật ký liên hệ điện thoại / email | `STAFF`, `MANAGER` | Lưu vết mỗi lần gọi điện hoặc gửi email trao đổi trực tiếp với người dân (`FeedbackEvent`: kênh, kết quả, ghi chú). |
| `UC-VH12` | Trình & Duyệt kết quả phản ánh công khai | `STAFF`, `MANAGER` | Chuyên viên trình tóm tắt kết quả xử lý; Trưởng phòng phê duyệt để công khai phản hồi lên trang tra cứu của công dân (người trình không tự duyệt). |

---

### 3.5. Trung tâm Phục vụ hành chính công (`TTCC`)

Trung tâm Phục vụ hành chính công (`DepartmentKind.CENTER`) là đơn vị **vận hành theo dữ liệu nguồn chuẩn hóa cao nhất**. Chỉ cần cập nhật một bảng dữ liệu duy nhất hằng tháng (`ho_so_tthc_thang`), hệ thống tự động tính điểm cho hàng loạt chỉ số Chuyển đổi số (DTI), chỉ tiêu KT-XH và chỉ tiêu Thống kê TT148 — đúng tinh thần *"nhập một lần, dùng nhiều nơi"*.

![Sơ đồ Use Case Trung tâm Phục vụ hành chính công](docs/uc/06-uc-trung-tam-phuc-vu-hanh-chinh-cong.svg)

#### Giao diện Kho dữ liệu & Truy vết công thức của Trung tâm PVHCC

| Kho dữ liệu nghiệp vụ (`DL-01`) | Bảng dữ liệu chi tiết (`DL-05`) | Truy vết cách tính tự động (`CT-06`) |
|---|---|---|
| ![Kho dữ liệu](docs/huong-dan-su-dung/anh/dl-01.png) | ![Bảng dữ liệu chi tiết](docs/huong-dan-su-dung/anh/dl-05.png) | ![Truy vết cách tính](docs/huong-dan-su-dung/anh/ct-06-cach-tinh.png) |

#### Bảng 3.5 — Danh mục Use Case Trung tâm PVHCC (`UC-TC01` → `UC-TC10`)

| Mã UC | Tên Use Case | Vai trò | Mô tả nghiệp vụ |
|---|---|---|---|
| `UC-TC01` | Nhập số liệu tháng vào bảng `ho_so_tthc_thang` | `STAFF`, `MANAGER` | Ghi dòng số liệu hằng tháng trước ngày 20: tổng hồ sơ, nộp trực tuyến, trực tuyến toàn trình, giải quyết đúng hạn, kết quả điện tử, đã số hóa, thanh toán trực tuyến. |
| `UC-TC02` | Tự tính điểm DTI (6.3–6.7), KT-XH & X0302 | `Hệ thống` (`«include»`) | `formula.ts` tự động tính lại ngay khi có dòng mới và sinh bản ghi `ProgressUpdate` đã duyệt *"tự tính từ dữ liệu"* cho chỉ số DTI 6.3, 6.4, 6.6, 6.7, chỉ tiêu KT-XH đúng hạn và thống kê X0302. |
| `UC-TC03` | Nhập hàng loạt dữ liệu TTHC từ mẫu Excel | `STAFF` | Tải mẫu Excel sinh từ cấu trúc cột của bảng `ho_so_tthc_thang`, điền số liệu từ Cổng dịch vụ công và import lên hệ thống có kiểm tra kiểu dữ liệu. |
| `UC-TC04` | Truy vết ngược số liệu từ điểm DTI về dòng gốc | `MANAGER`, `LEADER` | Bấm vào con số/điểm số trên hồ sơ chỉ tiêu để xem chính xác các dòng dữ liệu tử số/mẫu số đã tạo ra kết quả đó (`D-012`). |
| `UC-TC05` | Báo cáo chỉ tiêu thu phí, lệ phí (con Thu NS) | `STAFF` | Báo cáo kết quả thu phí, lệ phí TTHC — đóng vai trò chỉ tiêu con cấu thành vào chỉ tiêu cha *Tổng thu ngân sách nhà nước* của địa phương. |
| `UC-TC06` | Đính kèm ảnh chụp Cổng DVC làm minh chứng | `STAFF` | Tải ảnh chụp màn hình thống kê từ Hệ thống thông tin giải quyết TTHC của Tỉnh/Thành phố gắn kèm kỳ báo cáo để kiểm chứng. |
| `UC-TC07` | Duyệt báo cáo & Giám sát tỷ lệ số hóa | `MANAGER` | Duyệt các chỉ tiêu báo cáo tay (thu phí, mức độ hài lòng) và giám sát độ mới dữ liệu (`lastDataAt`) của kho TTHC. |
| `UC-TC08` | Phản hồi lần đầu phản ánh TTHC (hạn 2 ngày) | `STAFF`, `MANAGER` | Tiếp nhận phản ánh liên quan đến thái độ phục vụ, chậm trả kết quả hồ sơ hành chính; gửi phản hồi công khai hoặc yêu cầu bổ sung mã hồ sơ trong hạn 2 ngày. |
| `UC-TC09` | Xử lý, trình duyệt phản ánh TTHC đúng SLA | `STAFF`, `MANAGER` | Xác minh, xử lý hồ sơ trễ hạn/vướng mắc, trình Lãnh đạo Trung tâm duyệt kết quả trả lời người dân đúng SLA (10 ngày chuẩn, 1–5 ngày nếu khẩn/cao). |
| `UC-TC10` | Cập nhật bảng hệ thống `feedback` tự tính KPI | `Hệ thống` (`«include»`) | Mọi thay đổi trạng thái hồ sơ phản ánh tự động phản ánh vào bảng hệ thống `feedback` (chỉ đọc), làm đầu vào cho `AccountabilityWorker` tính lại chỉ tiêu *"Tỷ lệ xử lý phản ánh đúng hạn"* mỗi 10 phút. |

---

### 3.6. Công an, Ban Chỉ huy Quân sự & Đơn vị phối hợp (`CAND`, `QS`, `MTTQ`, `BHXH`, `TKCS`)

Các đơn vị ngành dọc và tổ chức phối hợp (`DepartmentKind.OTHER`) có thể bật trong quá trình Thiết lập địa phương (`Setup`), chịu trách nhiệm quản lý các chỉ tiêu đặc thù về **quốc phòng – an ninh (chiều càng thấp càng tốt)**, **chỉ tiêu thống kê/bảo hiểm** và **nhiệm vụ cao điểm/phản ánh khẩn cấp**.

![Sơ đồ Use Case Công an, Quân sự & Đơn vị phối hợp](docs/uc/07-uc-cong-an-quan-su-don-vi-phoi-hop.svg)

#### Giao diện tác nghiệp nhiệm vụ của đơn vị

| Bảng Việc theo tháng (`DH-07`) | Màn hình Việc của tôi (`DH-02`) |
|---|---|
| ![Việc theo tháng](docs/huong-dan-su-dung/anh/dh-07.png) | ![Việc của tôi](docs/huong-dan-su-dung/anh/dh-02.png) |

#### Bảng 3.6 — Danh mục Use Case Công an, Quân sự & Đơn vị phối hợp (`UC-LL01` → `UC-LL10`)

| Mã UC | Tên Use Case | Đơn vị / Vai trò | Mô tả nghiệp vụ |
|---|---|---|---|
| `UC-LL01` | Giao & báo cáo chỉ tiêu kéo giảm (chiều giảm) | `CAND` (`MANAGER`, `STAFF`) | Quản lý các chỉ tiêu `LOWER_IS_BETTER` (số vụ phạm pháp hình sự, số vụ cháy nổ, TNGT). Quy tắc hệ thống: giá trị `0` trước khi có báo cáo đầu tiên vẫn là *Chưa bắt đầu*, chỉ sau khi nộp báo cáo `0` mới tính *Hoàn thành*. |
| `UC-LL02` | Báo cáo chỉ tiêu tuyển quân, dân quân tự vệ | `QS` (`MANAGER`, `STAFF`) | Báo cáo tiến độ gọi công dân nhập ngũ (đạt 100% chỉ tiêu giao), huấn luyện dân quân tự vệ, trực sẵn sàng chiến đấu kèm văn bản xác nhận. |
| `UC-LL03` | Cập nhật số liệu TT148 & độ bao phủ BHYT | `BHXH`, `TKCS`, `MTTQ` | Nhập số liệu kỳ đối với các chỉ tiêu thống kê cấp xã (TT148), tỷ lệ người dân tham gia BHYT/BHXH, tỷ lệ khu dân cư văn hóa. |
| `UC-LL04` | Duyệt báo cáo đơn vị & Giải trình ngưỡng đỏ | `CAND`, `QS` (`MANAGER`) | Chỉ huy đơn vị duyệt báo cáo của cán bộ trước hạn; trả lời giải trình cho Chủ tịch UBND nếu xảy ra vụ việc làm vượt ngưỡng chỉ tiêu chiều giảm. |
| `UC-LL05` | Thực hiện nhiệm vụ tuần tra / đợt cao điểm | `CAND`, `QS` (`STAFF`) | Tiếp nhận các nhiệm vụ loại `TASK` phát sinh từ Kế hoạch cao điểm tấn công tội phạm, bảo vệ lễ Tết, phòng chống thiên tai; cập nhật % hoàn thành kèm báo cáo kết quả. |
| `UC-LL06` | Xem & in bảng Việc theo tháng của đơn vị | `MANAGER`, `STAFF` | Lọc danh sách nhiệm vụ và chỉ tiêu đến hạn theo từng tháng, in bảng để giao ban nội bộ Công an / Quân sự. |
| `UC-LL07` | Cung cấp số liệu với vai trò Đơn vị phối hợp | `MTTQ`, `CAND`, `BHXH`, `TKCS` | Đối chiếu các chỉ tiêu mà đơn vị mình nằm trong danh sách *Đơn vị phối hợp* (`TargetCoordinator`) để gửi số liệu đầu vào cho phòng chủ trì (`KTHTDT`, `VHXH`, `VP`). |
| `UC-LL08` | Theo dõi Lịch tuần Lãnh đạo bố trí lực lượng | `CAND`, `QS` | Xem lịch công tác tuần của Lãnh đạo UBND (hội nghị lớn, tiếp dân, lễ hội) để chủ động bố trí lực lượng bảo vệ ANTT. |
| `UC-LL09` | Tiếp nhận & xử lý phản ánh ANTT mức Khẩn (1 ngày) | `CAND` (`MANAGER`, `STAFF`) | Xử lý các phản ánh mức `URGENT` (gây rối trật tự, tụ tập trái phép, mất an toàn PCCC) với SLA rút gọn còn **1 ngày**. |
| `UC-LL10` | Báo cáo kết quả hiện trường & Trình duyệt đóng | `CAND` (`STAFF`, `MANAGER`) | Ghi nhận kết quả xử lý tại hiện trường, đính ảnh minh chứng và trình duyệt để đóng hồ sơ phản ánh. |

---

### 3.7. Cổng Công khai Người dân & Quản trị Hệ thống (`Citizen` & `ADMIN`)

Phân hệ này đóng vai trò **hai đầu mút của hệ thống**: một đầu là **Quản trị hệ thống (`ADMIN`)** chịu trách nhiệm khởi tạo địa phương, quản trị bảo mật, thiết kế cổng thông tin và giám sát vận hành; đầu kia là **Người dân / Doanh nghiệp** tương tác minh bạch với chính quyền không cần tài khoản.

![Sơ đồ Use Case Cổng Công khai & Quản trị Hệ thống](docs/uc/08-uc-cong-cong-khai-va-quan-tri.svg)

#### Giao diện Cổng công khai & Quản trị hệ thống

| Cổng công khai (`CC-01`) | Gửi phản ánh trên di động (`CC-02`) | Public Dashboard Studio (`ND-02`) | Thiết lập địa phương (`HT-01`) |
|---|---|---|---|
| ![Cổng công khai](docs/huong-dan-su-dung/anh/cc-01.png) | ![Gửi phản ánh di động](docs/huong-dan-su-dung/anh/cc-02-dien-thoai.png) | ![Public Studio](docs/huong-dan-su-dung/anh/nd-02.png) | ![Thiết lập địa phương](docs/huong-dan-su-dung/anh/ht-01.png) |

#### Bảng 3.7 — Danh mục Use Case Cổng Công khai & Quản trị Hệ thống (`UC-PQ01` → `UC-PQ14`)

| Mã UC | Tên Use Case | Tác nhân | Mô tả nghiệp vụ & Ràng buộc an toàn |
|---|---|---|---|
| `UC-PQ01` | Xem Dashboard chỉ tiêu công khai & Lịch tuần | `Người dân` | Truy cập `/` và `/lich-lam-viec` để xem các chỉ tiêu đã đóng băng bản chụp công bố, phản ánh điển hình và lịch công tác tuần (kèm PDF đã ký) của Lãnh đạo UBND. |
| `UC-PQ02` | Gửi Phản ánh (nhận Mã hồ sơ & Mã bảo mật) | `Người dân` | Truy cập `/phan-anh`, điền nội dung, đính ảnh/tệp, tick xác nhận xử lý dữ liệu cá nhân (`consentPolicyVersion`); dùng `clientSubmissionId` chống gửi trùng; nhận **Mã phản ánh** và **Mã bảo mật** (chỉ hiện 1 lần, DB lưu hash). |
| `UC-PQ03` | Tra cứu tiến độ & Bổ sung thông tin hồ sơ | `Người dân` | Nhập đủ cả 2 mã để tra cứu trao đổi công khai & mốc SLA; bổ sung tài liệu khi hồ sơ ở trạng thái `WAITING_CITIZEN` (hồ sơ tự quay lại `IN_PROGRESS` và cộng bù thời gian tạm dừng). |
| `UC-PQ04` | Đánh giá hài lòng / Đề nghị mở lại (≤ 3 lần) | `Người dân` | Chấm điểm hài lòng (1–5 sao) khi hồ sơ `RESOLVED` (đồng thời đóng hồ sơ); hoặc gửi yêu cầu mở lại trong vòng 30 ngày, tối đa 3 lần nếu có căn cứ mới. |
| `UC-PQ05` | Chạy trình Thiết lập địa phương 5 bước | `ADMIN` | Cấu hình `/admin/thiet-lap`: thông tin đơn vị & mã ĐVHC, chọn/chỉnh mẫu phòng ban (`org-templates`), nạp bộ chỉ tiêu mẫu (TT148, KT-XH, DTI), đặt thời hạn trách nhiệm, khởi tạo tài khoản ban đầu. |
| `UC-PQ06` | Quản lý Phòng ban, Tài khoản & Thu hồi token | `ADMIN` | Tạo/khóa/sửa phòng ban & tài khoản; bảo đảm luôn còn ít nhất 1 `ADMIN` hoạt động; đặt lại mật khẩu sẽ tăng `tokenVersion` thu hồi ngay lập tức mọi phiên đăng nhập cũ. |
| `UC-PQ07` | Cấu hình Thời hạn trách nhiệm & Chế độ phân việc | `ADMIN` | Cấu hình `dispatchMode` (`LEADER`/`OFFICE`), `crossDepartmentView`, `reportAutoApproveDays` (7), `proposalAutoApproveDays` (3), `explanationDueDays` (3), `maxTransfers` (1), `jarvisIntro`. |
| `UC-PQ08` | Khai báo khay Ứng dụng công vụ (`WorkApps`) | `ADMIN` | Thêm liên kết các phần mềm công vụ (QLVB, Một cửa, Thư công vụ) theo vai trò/phòng; cấu hình `badgeUrl` JSON qua lớp chống SSRF để hiển thị số việc mới trên Bàn làm việc. |
| `UC-PQ09` | Đổi mật khẩu & Khôi phục OTP Email / SMS | `Mọi cán bộ` | Tự đổi mật khẩu mạnh (10–128 ký tự, đủ 4 nhóm ký tự); hoặc dùng OTP HMAC 6 số (hiệu lực 10 phút, tối đa 5 lần thử) qua Email công vụ / cổng SMS (do Admin khai báo SĐT). |
| `UC-PQ10` | Gửi & Xử lý Báo lỗi kèm ảnh chụp màn hình | `Mọi cán bộ`, `ADMIN` | Bấm nút *Báo lỗi* nổi trên mọi màn hình (tự gắn URL, mã màn hình `screenCode`, kích thước khung nhìn, ảnh chụp); `ADMIN` quản lý trạng thái xử lý tại `/admin/bao-loi`. |
| `UC-PQ11` | Thiết kế Cổng công khai (`Public Studio`) | `ADMIN` | Kéo thả/cấu hình các khối hiển thị trên bản nháp `PublicDashboard`, xem trước và phát hành thành `PublicDashboardRevision` bất biến (có thể khôi phục về revision cũ). |
| `UC-PQ12` | Công bố Snapshot chỉ tiêu & Phản ánh điển hình | `ADMIN` | Bấm *Công bố* để chụp riêng dữ liệu chỉ tiêu (`published*`) hoặc phản ánh đã giải quyết lên cổng công khai; thay đổi nội bộ sau đó không tự làm thay đổi bản đã công bố. |
| `UC-PQ13` | Quét & Xác nhận ẩn danh dữ liệu cá nhân (PII) | `Hệ thống` (`«include»`) | Trước khi công bố phản ánh điển hình, hệ thống tự loại thông tin liên hệ và quét lại SĐT, email, số định danh, họ tên, địa chỉ; phát hiện còn PII sẽ chặn công bố. |
| `UC-PQ14` | Huấn luyện Dự báo & Tra cứu Nhật ký kiểm toán | `ADMIN`, `LEADER` | Nhập lịch sử thật vào `ForecastHistory` để huấn luyện lại mô hình hồi quy logistic (`ForecastModel`); `ADMIN` tra cứu `AuditLog` (metadata đã qua allowlist an toàn). |

---

## 4. Luồng Phối hợp Liên phòng ban Điển hình

### 4.1. Luồng 1: Từ Văn bản Giao chỉ tiêu → Bóc tách AI → Giao việc → Báo cáo → Trách nhiệm quá hạn

```mermaid
sequenceDiagram
  autonumber
  participant VT as Văn thư (VP)
  participant AI as Lớp AI / OCR (Worker)
  participant LD as Chánh VP / Lãnh đạo
  participant TP as Trưởng phòng CM
  participant CV as Chuyên viên phòng
  participant WK as AccountabilityWorker

  VT->>AI: Tải văn bản PDF/Word/Scan (POST /documents)
  AI->>AI: B2-B14: OCR (Docling/VietOCR) -> Qwen3 -> bge-m3 -> B10
  AI-->>VT: Sinh ứng viên PROPOSED kèm trích dẫn & cờ rà soát
  VT->>VT: Đối chiếu PDF / Sửa hàng loạt Excel PL1
  VT->>LD: Bấm Trình đề xuất (SUBMITTED, hẹn 3 ngày)
  alt Duyệt trong hạn
    LD->>TP: Phê duyệt / Gộp tạo Target chính thức
  else Quá proposalAutoApproveDays (3 ngày)
    WK->>TP: Tự thông qua đề xuất & ghi WorkEvent trách nhiệm
  end
  TP->>CV: Giao chỉ tiêu cho Chuyên viên (nhắc nếu >3 ngày chưa giao)
  CV->>TP: Nộp báo cáo số liệu kỳ + Minh chứng (PENDING)
  alt Duyệt hoặc Trả lại trong hạn
    TP-->>CV: Duyệt (cập nhật Target + đồng bộ linkGroupId) / Từ chối
  else Quá reportAutoApproveDays (7 ngày)
    WK->>LD: Tự thông qua báo cáo + Ghi trách nhiệm Trưởng phòng lên DH-04
  end
  opt Chỉ tiêu có nguy cơ / Quá hạn
    LD->>TP: Yêu cầu giải trình (hạn 3 ngày)
    TP->>LD: Trả lời nguyên nhân, giải pháp & Lãnh đạo Đánh giá kỳ
  end
```

### 4.2. Luồng 2: Người dân Phản ánh → Văn phòng Phân luồng → Phòng CM Xử lý SLA → Công bố & Tự tính KPI

```mermaid
sequenceDiagram
  autonumber
  participant ND as Người dân (/phan-anh)
  participant VP as Văn thư / Chánh VP
  participant PM as Phòng chuyên môn (KTHTDT/VHXH/TTCC/CAND)
  participant AD as Quản trị (ADMIN)
  participant SYS as Hệ thống (formula.ts)

  ND->>VP: Gửi phản ánh + ảnh (Nhận Mã hồ sơ + Mã bảo mật hash)
  VP->>PM: Phân loại mức ưu tiên & Chuyển đúng phòng xử lý
  PM->>PM: Giao chuyên viên, phản hồi đầu tiên (≤ 2 ngày)
  opt Thiếu thông tin hiện trường / hồ sơ
    PM->>ND: Yêu cầu bổ sung (WAITING_CITIZEN — Tạm dừng đồng hồ SLA)
    ND->>PM: Bổ sung thông tin (Hồ sơ về IN_PROGRESS, cộng bù SLA)
  end
  PM->>PM: Chuyên viên trình kết quả -> Trưởng phòng duyệt -> RESOLVED
  ND->>ND: Tra cứu bằng 2 mã & Chấm điểm hài lòng (Đóng hồ sơ)
  opt Chọn làm Phản ánh điển hình
    AD->>SYS: Kiểm tra quét PII ẩn danh & Chụp Snapshot công khai
  end
  SYS->>SYS: Cập nhật bảng feedback -> Tự tính lại chỉ tiêu xử lý đúng hạn
```

---

## 5. Đặc tả Chi tiết các Use Case Cốt lõi

### `UC-SPEC-01`: Tải văn bản nguồn, OCR & AI bóc tách đề xuất chỉ tiêu/nhiệm vụ

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-01` — Tải văn bản nguồn, OCR & AI bóc tách đề xuất chỉ tiêu/nhiệm vụ |
| **Tác nhân** | **Chính:** `CLERK`, `STAFF`, `MANAGER`, `LEADER`, `ADMIN` · **Hệ thống:** `ExtractionWorker`, `ocr-service`, `Ollama (Qwen3, bge-m3)` |
| **Mô tả** | Cho phép cán bộ đưa văn bản điều hành lên hệ thống; worker nền tự động phân tích cấu trúc, OCR, bóc tách chỉ tiêu/nhiệm vụ bằng bảng code + Qwen3 + luật và đối sánh trùng với kho chỉ tiêu hiện có. |
| **Tiền điều kiện** | Người dùng đã đăng nhập với vai trò cho phép tải lên; tệp thuộc định dạng hợp lệ (`PDF`, `DOCX`, `DOC`, `XLSX`, `XLS`, `ODT`, `ODS`, `RTF`, `JPG/PNG/WEBP/TIFF`), dung lượng `≤ 25 MB`. |
| **Hậu điều kiện** | Văn bản được lưu với mã `VB-YYYY-NNNN`; các `DocumentPage`, `DocumentChunk` và ứng viên `IndicatorCandidate` (`PROPOSED`) có đầy đủ tọa độ trích dẫn, điểm tin cậy và cờ kiểm tra B10 được tạo trong DB. |
| **Luồng sự kiện chính** | 1. Người dùng chọn tệp, điền siêu dữ liệu (có thể để trống loại/số hiệu để hệ thống tự nhận theo NĐ 30/2020) và bấm Tải lên.<br>2. API kiểm tra magic-byte (và entry trong ZIP/OLE2), tính `sha256` chống trùng, lưu `SourceDocument`, tạo `ExtractionJob (DOCUMENT_PARSE)` trong cùng transaction và trả `201 Created` ngay lập tức.<br>3. `ExtractionWorker` claim job bằng `FOR UPDATE SKIP LOCKED` (lease 10 phút).<br>4. Bước B2–B6: Gọi `ocr-service` theo lô 4 trang (Docling dựng bố cục/bảng + OpenCV nắn nghiêng, gỡ dấu đỏ + RapidOCR/VietOCR đọc 2 lớp & kiểm tra âm tiết tiếng Việt); tự động nối job `INDICATOR_EXTRACT`.<br>5. Bước B7–B9: Chia đoạn theo cấu trúc đề mục (`structured-chunking`); nếu là phụ lục giao nhiều xã/phường thì khoanh đúng trang của địa phương mình (`localitySection`). Đọc bảng có cấu trúc bằng `table-extraction.ts`, câu giao việc bằng `task-extraction.ts`, văn xuôi chứa số liệu mục tiêu bằng `Qwen3` (`temperature = 0`, schema JSON, cache 90 ngày), kiểm tra thiếu mục (`completeness`).<br>6. Bước B10–B14: Chạy `bge-m3` + `pgvector` phân loại `TRUNG` (`≥ 0.95`), `GAN_TRUNG` (`0.85–0.95`), `MOI` và gợi ý `standardCode`; chạy 9 luật kiểm tra B10 (`extraction-validation.ts`), kiểm chứng `sourceQuote` và ghi các `IndicatorCandidate (PROPOSED)`. |
| **Luồng thay thế & Ngoại lệ** | - **A1 (`autoExtract = false`):** Chỉ parse và lập chỉ mục văn bản để tra cứu/làm căn cứ chỉ đạo, không chạy trích xuất AI.<br>- **A2 (Ollama tắt / quá tải):** Worker hạ cấp êm sang `extraction-rules.ts` (`RULE_BASED`), ghi rõ trên job.<br>- **E1 (Trùng SHA-256):** Từ chối tải lên kèm mã văn bản đã tồn tại.<br>- **E2 (Hết RAM / Thiếu model khi nạp Ollama):** Dừng job và báo lỗi rõ trên lượt xử lý (D-028), giữ nguyên kết quả các đoạn đã cache.<br>- **E3 (`ocr-service` tắt hoặc lỗi):** Tự động rơi về bộ đọc dự phòng `pdf.js + Tesseract (vie+eng)` và ghi chú trên `parserVersion`. |

---

### `UC-SPEC-02`: Văn thư rà soát, chuẩn hóa qua bảng Excel PL1 & Trình đề xuất

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-02` — Rà soát đề xuất AI, chuẩn hóa Excel Phụ lục 1 & Trình duyệt |
| **Tác nhân** | **Chính:** `CLERK` (Văn thư), `STAFF`, `MANAGER` |
| **Mô tả** | Cán bộ kiểm tra lại kết quả AI trên văn bản gốc (hoặc sửa hàng loạt bằng Excel theo khuôn Phụ lục 1) trước khi trình lên người có thẩm quyền duyệt thành chỉ tiêu chính thức. |
| **Tiền điều kiện** | Văn bản ở trạng thái `PROCESSED`, có ít nhất 1 đề xuất ở trạng thái `PROPOSED`. |
| **Hậu điều kiện** | Các trường chỉnh sửa được ghi vào `editedFields` (`humanEdited = true` — không bị ghi đè khi chạy lại trích xuất); các đề xuất đạt chuẩn chuyển sang `SUBMITTED` và gắn hạn `autoApproveAt` theo `proposalAutoApproveDays`. |
| **Luồng sự kiện chính** | 1. Người dùng mở chi tiết văn bản (`/admin/documents/:id`), hệ thống hiển thị danh sách đề xuất theo đúng thứ tự đọc trong văn bản (`documentOrder`), gom theo đề mục gốc (`groupName`).<br>2. Khi chọn 1 đề xuất, `PdfViewer` tự động cuộn tới đúng trang và tô sáng câu trích dẫn; người dùng kiểm tra các thẻ cảnh báo B10, độ lệch 2 bản OCR và gợi ý trùng.<br>3. Người dùng bấm *Sửa* để chuẩn hóa tên, ngưỡng kế hoạch (`targetText`), đơn vị, phòng chủ trì; hoặc chọn *Gộp vào chỉ tiêu có sẵn* nếu thuộc nhóm `TRUNG/GAN_TRUNG`.<br>4. Người dùng bấm *Trình* trên từng đề xuất hoặc nhóm đề xuất sạch.<br>5. Hệ thống kiểm tra đủ trường bắt buộc, chuyển trạng thái `SUBMITTED`, tính `autoApproveAt` và gửi thông báo tới người duyệt (Lãnh đạo hoặc Chánh VP/Trưởng phòng). |
| **Luồng thay thế** | - **A1 (Chuẩn hóa hàng loạt qua Excel PL1 — D-018):** Tải Excel khuôn Phụ lục 1 (có cột ẩn ID + `version` và ký hiệu ngưỡng `>=`, `<=` từ `target-threshold.ts`), sửa trực tiếp trên Excel, chọn `Giữ`/`Bỏ`, tải lên để **Xem trước** lỗi/thay đổi → bấm **Áp dụng & Trình** nguyên tử.<br>- **A2 (Đề xuất sai/nhiễu):** Bấm *Loại* (`REJECTED`) kèm lý do để lưu vết tỷ lệ sửa phục vụ đánh giá chất lượng (`GET /documents/quality`). |

---

### `UC-SPEC-03`: Phân rã Văn bản chỉ đạo thành Nhiệm vụ giao phòng ban

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-03` — Phân rã Văn bản chỉ đạo thành Nhiệm vụ giao phòng ban |
| **Tác nhân** | **Chính:** `LEADER` (khi `dispatchMode = LEADER`) hoặc `MANAGER` thuộc `VP` (khi `dispatchMode = OFFICE`) |
| **Mô tả** | Biến Chương trình công tác, Thông báo kết luận, Kế hoạch thành một bộ nhiệm vụ (`Framework(kind = TASK)`) gồm các đầu việc cụ thể giao cho từng phòng chủ trì và phòng phối hợp. |
| **Tiền điều kiện** | Người dùng đúng thẩm quyền phân việc theo thiết lập `SystemSetting.dispatchMode`; phòng chủ trì đang hoạt động. |
| **Hậu điều kiện** | Tạo `Framework(kind=TASK)` liên kết với `SourceDocument` và các `Target(kind=TASK, targetValue=100, unit='%')`; Trưởng phòng nhận thông báo và bảng *Việc theo tháng* cập nhật ngay. |
| **Luồng sự kiện chính** | 1. Người phân việc mở `/admin/van-ban-chi-dao`, chọn *Tạo văn bản chỉ đạo* và liên kết tệp từ Kho văn bản (nhập số ký hiệu, ngày ban hành, người ký).<br>2. Trong chi tiết văn bản, người dùng thêm từng nhiệm vụ: nội dung việc, phòng chủ trì, các phòng phối hợp, hạn hoàn thành và (tùy chọn) liên kết tới chỉ tiêu (`relatedTargetId`).<br>3. Hệ thống lưu giao dịch, ghi nhận `dispatchedById`/`dispatchedAt` và phát thông báo tới Trưởng phòng chủ trì. |
| **Luồng thay thế** | - **A1 (Kế thừa từ trích xuất AI):** Các nhiệm vụ đã được bóc ở `documents/:id` (`targetKind = TASK`) khi được duyệt sẽ tự động gắn vào văn bản chỉ đạo tương ứng. |

---

### `UC-SPEC-04`: Trưởng phòng giao chỉ tiêu & Cơ chế chống "đá việc"

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-04` — Giao chỉ tiêu cho Chuyên viên & Kiểm soát chuyển việc |
| **Tác nhân** | **Chính:** `MANAGER` (Trưởng phòng), `STAFF` (Chuyên viên) · **Hệ thống:** `AccountabilityWorker` |
| **Mô tả** | Trưởng phòng phân công người chịu trách nhiệm cụ thể cho từng chỉ tiêu/nhiệm vụ của phòng; hệ thống giới hạn số lần chuyên viên chuyển việc để ngăn tình trạng đùn đẩy trách nhiệm. |
| **Tiền điều kiện** | Chỉ tiêu thuộc phòng của Trưởng phòng (hoặc `LEADER`/`ADMIN`); chuyên viên nhận việc đang hoạt động và thuộc cùng phòng. |
| **Hậu điều kiện** | Cập nhật `assigneeId`, `assignedAt`, `assignedById`; ghi `WorkEvent`; nếu `bounceCount ≥ 3` thì chỉ tiêu tự động xuất hiện ở danh sách *"Việc bị treo"* trên màn hình Lãnh đạo. |
| **Luồng sự kiện chính** | 1. Trưởng phòng mở hồ sơ chỉ tiêu (hoặc danh sách chưa giao), chọn *Giao việc* và chỉ định một Chuyên viên trong phòng.<br>2. Chuyên viên nhận việc tại `/admin/viec-cua-toi` và giấy note hệ thống trên Bàn làm việc.<br>3. Nếu không thuộc phạm vi phụ trách, chuyên viên bấm *Chuyển việc*, chọn đồng nghiệp cùng phòng và bắt buộc nhập lý do (`transferCount` tăng 1, `bounceCount` tăng 1). |
| **Luồng thay thế & Ngoại lệ** | - **A1 (Vượt giới hạn chuyển việc):** Khi `transferCount ≥ maxTransfers` (mặc định `1`), hệ thống khóa nút chuyển cho đồng nghiệp, chuyên viên chỉ có thể bấm **Trả về Trưởng phòng** kèm lý do (`bounceCount` tiếp tục tăng).<br>- **E1 (Quá hạn chưa giao):** Chỉ tiêu chưa có `assigneeId` quá `assignmentStallDays` (3 ngày) → hệ thống nhắc Trưởng phòng; quá `2 × assignmentStallDays` (6 ngày) → leo thang báo lên Lãnh đạo. |

---

### `UC-SPEC-05`: Chuyên viên báo cáo số liệu theo kỳ kèm minh chứng & Đồng bộ liên kết

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-05` — Báo cáo số liệu kỳ kèm minh chứng & Đồng bộ chỉ tiêu liên kết |
| **Tác nhân** | **Chính:** `STAFF`, `MANAGER` |
| **Mô tả** | Cán bộ gửi báo cáo tiến độ/số liệu thực hiện cho một kỳ báo cáo cụ thể kèm nguồn số liệu và tệp minh chứng để chờ duyệt. |
| **Tiền điều kiện** | Chỉ tiêu không bị lưu trữ, có `valueSource = MANUAL` (không phải chỉ tiêu tự tính `COMPUTED` hay `CHILDREN`), và không có báo cáo `PENDING` khác đang chờ duyệt trên cùng chỉ tiêu. |
| **Hậu điều kiện** | Sinh `ProgressUpdate(reviewStatus = PENDING)` gắn `periodKey`, `baseVersion`, cùng các bản ghi `Evidence` (ảnh/PDF `≤ 10 MB`, liên kết hoặc văn bản trong kho); số liệu chính thức trên `Target` chưa thay đổi. |
| **Luồng sự kiện chính** | 1. Chuyên viên mở hồ sơ chỉ tiêu (`CT-06`) hoặc chọn nhanh từ *Việc của tôi*, bấm **Báo cáo số liệu**.<br>2. Chọn kỳ báo cáo (`2026-M10`, `2026-Q3`...), nhập giá trị số (hoặc mô tả bằng chữ), nguồn số liệu lần này và giải trình nếu tiến độ thấp.<br>3. Đính kèm minh chứng (tối đa 5 tệp ảnh/PDF kiểm tra magic-byte, URL hoặc văn bản kho) và gửi.<br>4. Hệ thống tạo bản ghi `PENDING` và thông báo tới Trưởng phòng phê duyệt. |
| **Luồng thay thế & Ngoại lệ** | - **E1 (Đã có báo cáo chờ duyệt):** Từ chối gửi thêm để tránh xung đột phiên bản.<br>- **E2 (Chỉ tiêu `COMPUTED` / `CHILDREN` / Vai trò `LEADER`):** API chặn thao tác nhập báo cáo tay (`403`/`400`). |

---

### `UC-SPEC-06`: Duyệt báo cáo, Yêu cầu cập nhật lại & Tự động thông qua quá hạn

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-06` — Duyệt báo cáo số liệu, Yêu cầu cập nhật lại & Tự thông qua |
| **Tác nhân** | **Chính:** `MANAGER`, `LEADER`, `ADMIN` · **Hệ thống:** `AccountabilityWorker` |
| **Mô tả** | Người có thẩm quyền kiểm tra số liệu đề xuất và minh chứng để duyệt chính thức; nếu để quá hạn sẽ tự thông qua kèm ghi nhận trách nhiệm người duyệt. |
| **Tiền điều kiện** | Có báo cáo `PENDING`; người duyệt không phải là tác giả của báo cáo đó (trừ `ADMIN` có quyền duyệt theo cơ chế quản trị). |
| **Hậu điều kiện** | `ProgressUpdate` chuyển `APPROVED`, `Target.currentValue`, `status`, `version` được cập nhật nguyên tử; đồng bộ sang các chỉ tiêu cùng `linkGroupId` và tính lại chỉ tiêu cha (nếu có). |
| **Luồng sự kiện chính** | 1. Người duyệt mở `/admin/approvals`, đối chiếu giá trị hiện tại, giá trị mới, nguồn và minh chứng đính kèm.<br>2. Bấm **Duyệt** (gửi kèm `baseVersion`).<br>3. Trong transaction `Serializable`: API kiểm tra `baseVersion === Target.version`, cập nhật `currentValue`, tính lại `status` (`evaluateTarget`), tăng `Target.version`, gọi `mirrorApprovedReport` đồng bộ sang các chỉ tiêu cùng `linkGroupId` và `rollupParents` lên chỉ tiêu cha.<br>4. Ghi `AuditLog` và `WorkEvent`. |
| **Luồng thay thế & Ngoại lệ** | - **A1 (Từ chối):** Bắt buộc nhập lý do trả lại để chuyên viên nộp lại.<br>- **A2 (Yêu cầu cập nhật lại trên báo cáo ĐÃ duyệt — D-037):** Lãnh đạo gửi lý do; bản cũ giữ nguyên hiệu lực cho tới khi chuyên viên nộp bản mới và được duyệt thay thế.<br>- **A3 (Quá hạn `reportAutoApproveDays = 7`):** `AccountabilityWorker` tự chuyển thành `APPROVED` (`autoApproved = true`), ghi `responsibleUserId` = Trưởng phòng vào `WorkEvent` để hiển thị trên màn hình *Trách nhiệm người đứng đầu*. Nếu `Target.version` đã đổi sau khi gửi → chặn tự thông qua và leo thang lên Lãnh đạo. |

---

### `UC-SPEC-07`: Cập nhật Kho dữ liệu nghiệp vụ & Tự tính điểm chỉ tiêu theo công thức JSON

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-07` — Cập nhật Kho dữ liệu nghiệp vụ & Tự động tính điểm chỉ tiêu |
| **Tác nhân** | **Chính:** `STAFF`, `MANAGER`, `CLERK`, `ADMIN` · **Hệ thống:** Bộ máy `formula.ts` |
| **Mô tả** | Cán bộ nhập dòng dữ liệu nghiệp vụ (như số liệu TTHC, cuộc họp CĐS) vào `Dataset`; hệ thống tự động tính lại toàn bộ các chỉ tiêu đang tham chiếu bảng dữ liệu đó. |
| **Tiền điều kiện** | Bảng dữ liệu đang hoạt động; người dùng thuộc đơn vị chủ quản của bảng (hoặc `ADMIN`/`LEADER`/`CLERK`). |
| **Hậu điều kiện** | `DatasetRow` được lưu/cập nhật kèm `lastDataAt`; mọi chỉ tiêu `valueSource = COMPUTED` liên quan cập nhật số liệu mới và sinh bản ghi `ProgressUpdate(APPROVED)` *"tự tính từ dữ liệu"* kèm dấu vết. |
| **Luồng sự kiện chính** | 1. Cán bộ mở `/admin/kho-du-lieu/:code`, thêm từng dòng hoặc nhập file Excel theo mẫu cột động của bảng.<br>2. API kiểm tra kiểu dữ liệu từng cột (`text`, `number`, `date`, `boolean`, `enum`) và trường bắt buộc.<br>3. Lưu `DatasetRow` và gọi `recomputeTargets`.<br>4. `formula.ts` đánh giá cây biểu thức JSON an toàn (`count`, `sum`, `avg`, `ratio`, `percent`, quy tắc điểm `linear`, `capped`, `threshold`, `steps`, `binary`), trả về giá trị + danh sách ID các dòng dữ liệu gốc.<br>5. Cập nhật `Target`, ghi `ProgressUpdate` tự động và cuộn lên chỉ tiêu cha. |
| **Luồng thay thế** | - **A1 (Mẫu số bằng 0):** Phép chia `ratio`/`percent` trả về `0` an toàn, không lỗi chia cho 0.<br>- **A2 (Bảng hệ thống `feedback`):** Chỉ đọc; tự động kích hoạt tính lại mỗi 10 phút qua `AccountabilityWorker`. |

---

### `UC-SPEC-08`: Lãnh đạo yêu cầu giải trình & Đánh giá kết quả theo kỳ

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-08` — Yêu cầu giải trình chỉ tiêu yếu kém & Đánh giá kết quả theo kỳ |
| **Tác nhân** | **Chính:** `LEADER`, `ADMIN` (Yêu cầu & Đánh giá); `MANAGER`, `STAFF` (Trả lời giải trình) |
| **Mô tả** | Thiết lập cơ chế giải trình và chốt đánh giá định kỳ (6 tháng, quý, năm) kèm biện pháp chấn chỉnh cho các chỉ tiêu không đạt. |
| **Tiền điều kiện** | Tác nhân yêu cầu/đánh giá có vai trò `LEADER` hoặc `ADMIN`. |
| **Hậu điều kiện** | Tạo `ExplanationRequest` (`OPEN` → `ANSWERED`) và `TargetEvaluation` theo cặp duy nhất `(targetId, periodKey)`. |
| **Luồng sự kiện chính** | 1. Trên màn hình điều hành hoặc hồ sơ chỉ tiêu đỏ/nguy cơ, Lãnh đạo bấm **Yêu cầu giải trình**, nhập nội dung câu hỏi.<br>2. Hệ thống đặt `dueAt = now + explanationDueDays` (3 ngày), gửi thông báo + giấy note hệ thống cho Trưởng phòng và Chuyên viên được giao.<br>3. Trưởng phòng/Chuyên viên mở hồ sơ chỉ tiêu, nhập nguyên nhân – giải pháp khắc phục để chuyển trạng thái thành `ANSWERED`.<br>4. Tại tab *Đánh giá* của hồ sơ chỉ tiêu, Lãnh đạo chọn kỳ đánh giá, xếp loại (`Vượt`, `Đạt`, `Đạt một phần`, `Không đạt`) và ghi nhận biện pháp/văn bản chấn chỉnh. |
| **Luồng thay thế & Ngoại lệ** | - **E1 (Quá hạn giải trình):** `AccountabilityWorker` đánh dấu quá hạn, hiển thị cảnh báo đỏ trên Trung tâm điều hành và mục Trách nhiệm người đứng đầu.<br>- **E2 (Đánh giá `PARTIAL` / `NOT_ACHIEVED` nhưng bỏ trống ghi chú):** API từ chối lưu, bắt buộc nêu nguyên nhân hoặc biện pháp chấn chỉnh (D-011). |

---

### `UC-SPEC-09`: Người dân gửi, tra cứu phản ánh & Quy trình xử lý SLA có tạm dừng

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-09` — Tiếp nhận, tra cứu phản ánh công dân & Xử lý theo SLA |
| **Tác nhân** | **Chính:** `Người dân` · **Phối hợp:** `CLERK`, `MANAGER`, `STAFF`, `LEADER`, `ADMIN` · **Hệ thống:** `MailOutbox` |
| **Mô tả** | Quy trình khép kín từ lúc công dân gửi phản ánh không cần tài khoản đến khi cơ quan giải quyết, duyệt công khai và công bố phản ánh điển hình (đã ẩn danh PII). |
| **Tiền điều kiện** | Người dân điền đầy đủ nội dung, nhóm vấn đề, thông tin liên hệ và xác nhận đồng ý xử lý dữ liệu cá nhân. |
| **Hậu điều kiện** | Hồ sơ đi trọn vòng đời `RECEIVED → ASSIGNED → IN_PROGRESS → (WAITING_CITIZEN) → PENDING_REVIEW → RESOLVED → CLOSED`; gửi email thông báo tiến độ bất đồng bộ qua `MailOutbox` (nếu có email & SMTP). |
| **Luồng sự kiện chính** | 1. Tại `/phan-anh`, trình duyệt sinh `clientSubmissionId` chống gửi trùng; công dân gửi phản ánh (kèm ảnh/tệp nếu bật) và nhận **Mã phản ánh** + **Mã bảo mật** (chỉ hiện 1 lần).<br>2. Văn thư/Quản trị phân loại mức ưu tiên (tính `firstResponseDueAt = +2 ngày`, `dueAt = +1/5/10/15 ngày` theo mức độ) và chuyển phòng chuyên môn.<br>3. Trưởng phòng giao cán bộ xử lý; cán bộ trao đổi, đính kết quả và trình duyệt.<br>4. Trưởng phòng (khác người trình) hoặc Lãnh đạo/Admin duyệt kết quả → trạng thái `RESOLVED`, tóm tắt kết quả công khai cho người dân xem khi tra cứu bằng đủ 2 mã.<br>5. Công dân đánh giá hài lòng (1–5 sao) → hồ sơ chuyển `CLOSED`. |
| **Luồng thay thế & Ngoại lệ** | - **A1 (Tạm dừng SLA — `WAITING_CITIZEN`):** Khi cần dân bổ sung thông tin, đồng hồ `dueAt` tạm dừng; khi dân phản hồi qua cổng tra cứu, thời gian chờ được cộng bù vào `dueAt`. Nếu dân quá hạn không bổ sung → đóng với lý do `NO_CITIZEN_RESPONSE` (không tính lỗi KPI cơ quan).<br>- **A2 (Đề nghị mở lại):** Công dân yêu cầu mở lại trong 30 ngày (`≤ 3` lần); Lãnh đạo/Admin duyệt chấp thuận hoặc từ chối kèm lý do.<br>- **E1 (Dò mã bảo mật / Chứa PII khi công bố):** Sai một trong hai mã đều trả thông báo chung; Admin công bố phản ánh điển hình bị chặn nếu hệ thống quét vẫn sót SĐT/email/họ tên/địa chỉ. |

---

### `UC-SPEC-10`: Vận hành Trợ lý ảo Jarvis/Copilot (Truy vấn & Duyệt hàng loạt an toàn)

| Thuộc tính | Nội dung đặc tả |
|---|---|
| **Mã & Tên Use Case** | `UC-SPEC-10` — Vận hành Trợ lý ảo Jarvis/Copilot trong điều hành |
| **Tác nhân** | **Chính:** `LEADER`, `MANAGER`, `STAFF`, `CLERK`, `ADMIN` · **Hệ thống:** `CopilotService`, `Ollama (Qwen3)` |
| **Mô tả** | Hỗ trợ cán bộ hỏi nhanh tình hình bằng tiếng Việt (gõ phím hoặc gọi *"Jarvis"* qua micro trên HTTPS) và duyệt hàng loạt đề xuất chỉ tiêu an toàn qua cơ chế 2 bước (Xem trước – Xác nhận). |
| **Tiền điều kiện** | Người dùng đã đăng nhập; tính năng nhận dạng giọng nói yêu cầu chạy trên HTTPS hoặc `localhost` (Chrome/Edge). |
| **Hậu điều kiện** | Truy vấn đọc chỉ trả số liệu trong đúng phạm vi quyền của người dùng (không ảo giác SQL); lệnh duyệt hàng loạt tạo bản ghi kiểm toán `AgentAction` (`EXECUTED`) và sinh `Target` trong transaction nguyên tử. |
| **Luồng sự kiện chính** | 1. Người dùng nhấn `Ctrl+J` hoặc nói *"Jarvis"* để mở HUD trợ lý và đặt câu hỏi (vd *"Có bao nhiêu chỉ tiêu nguy cơ?"*, *"Lịch lãnh đạo tuần này"*, *"Dự báo chỉ tiêu dễ trễ"*).<br>2. `CopilotService` phân loại ý định qua bộ quy tắc nhanh (`ruleBasedPlan`) hoặc fallback sang `Qwen3` (`timeout 15s`, JSON schema 12 intents).<br>3. Thực thi công cụ đọc tương ứng (`copilot-read-tools.ts`) theo `resolveReadDepartmentScope` của người gọi và trả kết quả kèm đường dẫn mở nhanh.<br>4. Với lệnh ghi (`"Duyệt các đề xuất đạt tin cậy cao của văn bản VB-..."`): tạo `AgentAction (PROPOSED, TTL 15 phút, ≤ 50 mục)`, tự loại bỏ mục nghi trùng/thiếu trường, hiển thị bảng xem trước.<br>5. Người dùng bấm nút **Xác nhận** bằng tay → API kiểm tra lại đúng người ra lệnh, quyền `isLeadership`, `expectedVersion` từng đề xuất và thực thi duyệt đồng loạt. |
| **Luồng thay thế & Ngoại lệ** | - **A1 (Chặn xác nhận bằng giọng nói):** Giao diện không cho phép xác nhận hành động ghi dữ liệu chỉ bằng khẩu lệnh để tránh thao tác nhầm.<br>- **E1 (Hết hạn 15 phút hoặc bị hạ quyền giữa chừng):** `confirmAction` kiểm tra lại `role` hiện tại từ DB và `expiresAt`, từ chối thực thi nếu đã hết hạn hoặc mất quyền. |
