# Công việc đã thực hiện: Trần Vỹ Khang

Tổng hợp từ lịch sử commit của nhánh `dev/khang`, giai đoạn 24/10/2026 đến 27/12/2026.
Phạm vi chính: xử lý văn bản và chỉ tiêu, phân quyền, giao diện, thử nghiệm mô hình trích xuất.

## Tóm tắt

| Mảng | Kết quả chính |
|---|---|
| Xử lý văn bản, chỉ tiêu | Quy trình bản 2 từ đọc văn bản đến duyệt chỉ tiêu; bảng chỉ tiêu theo khuôn Phụ lục 1, sửa và trình duyệt ngay trên web |
| Phân quyền | Tách quản trị hệ thống khỏi duyệt nghiệp vụ; bảng quyền theo 7 tác nhân |
| Giao diện | Trang người dân, menu, bàn làm việc, trung tâm điều hành, việc của tôi, danh mục chỉ tiêu |
| Mô hình AI | Công cụ sinh dữ liệu huấn luyện và chấm điểm; so sánh 4 bản fine-tune |
| Tài liệu | Use case, phân quyền, kế hoạch giao diện, đánh giá quy trình, nhật ký quyết định |

## 1. Xử lý văn bản và chỉ tiêu

### 1.1. Quy trình xử lý văn bản bản 2 (01/11 đến 16/11)

Phát triển cùng Claude trên nhánh `claude/quy-trinh-xu-ly-van-ban-v2`, tích hợp vào `dev/khang`.

- **Đọc văn bản:** dịch vụ OCR riêng (Docling, RapidOCR, VietOCR), so hai bản đọc để phát hiện chỗ đọc sai.
- **Chia đoạn và trích xuất:** chia theo đề mục, trích xuất bằng Qwen chạy cục bộ. Luật chỉ thay khi Qwen không đọc được đoạn (D-016).
- **Bảng biểu:** bảng có hàng, cột và tệp Excel được đọc bằng code, không gửi mô hình (D-022).
- **Chống thiếu và thừa:** hỏi lại các mục đánh số bị bỏ sót (D-020), bỏ dòng nhắc lại và bản ghi mô hình tự bịa (D-027).
- **So trùng:** dùng `bge-m3` và `pgvector`.
- **Loại văn bản:** tự nhận loại, bóc nhiệm vụ từ kế hoạch và công văn (D-024).
- **Vận hành:** nhớ kết quả theo đoạn (D-021), chạy được trên CPU và GPU (D-025), báo lỗi rõ khi hết RAM (D-028), sao lưu database hằng đêm.
- **Báo cáo:** xuất tổng kết tháng, quý, năm theo mẫu Phụ lục 1 (D-026).

### 1.2. Bảng đối chiếu và đo chất lượng (tháng 12)

- Thêm bảng đối chiếu chỉ tiêu của từng đơn vị (`verification.ts`, `Verification.tsx`), kèm migration `verification_sheets`.
- Đọc bảng từ PDF có kẻ khung và bản quét (`pdf-grid.ts`, `scan-grid.ts`).
- Đo tỷ lệ người duyệt phải sửa từng trường, chia theo nguồn đề xuất (D-047).
- Không lặp phần căn cứ đầu văn bản vào từng đoạn gửi mô hình (D-046).

### 1.3. Bảng chỉ tiêu trên web (commit `33f881e`)

- Sửa từng ô ngay trên web, có kiểm tra dữ liệu và chặn ghi đè khi người khác vừa sửa.
- Trình cả bảng cho Lãnh đạo UBND hoặc Thủ trưởng đơn vị; báo rõ dòng còn thiếu thông tin.
- Duyệt cả bảng và gửi thông báo gộp cho người liên quan.
- Chuyên viên rà soát được các dòng AI đề xuất cho đơn vị mình.
- Chỉnh giao diện tải văn bản lên.

### 1.4. Sửa lỗi bóc tách (27/12, D-048)

- Đọc đúng số thập phân: `1,18` không còn bị hiểu là `118`.
- Bỏ con số mô hình tự điền khi câu trích không ghi số.
- Bổ sung phần tên chỉ tiêu bị cụt, cảnh báo khi tên chưa rõ tỷ lệ tính trên đối tượng nào.

## 2. Phân quyền

Nhánh `battle-wars` không áp dụng mục này, xem [D-050](DECISIONS.md).

- Quản trị hệ thống không còn duyệt đề xuất chỉ tiêu, duyệt báo cáo kỳ, giao chuyên viên hay đánh giá kỳ.
- Yêu cầu giải trình chỉ dành cho Lãnh đạo UBND.
- Chánh và Phó Chánh Văn phòng ngang quyền, dùng chung nhãn "Lãnh đạo Văn phòng".
- Thống nhất nhãn "Thủ trưởng đơn vị" thay cho "Trưởng phòng".
- Quyền hiển thị trên giao diện khớp với máy chủ, có kiểm thử cho vai trò quản trị.

## 3. Giao diện

Nhánh `battle-wars` giữ giao diện của `dev/kien`, trừ kho văn bản.

- **Trang người dân:** làm lại bố cục trang chủ, trang phản ánh và màu sắc.
- **Khu quản trị:** tinh gọn menu bên, bàn làm việc, trung tâm điều hành, việc của tôi và bảng chỉ tiêu.
- **Danh mục chỉ tiêu:** bộ lọc hai tầng; tìm nhanh bằng `Ctrl K` có thêm văn bản chỉ đạo và mục mở gần đây (D-043).
- **Dễ đọc hơn:** đặt cỡ chữ tối thiểu, cảnh báo màu thiếu tương phản, ẩn mã nội bộ ở kho dữ liệu, kho văn bản và phản ánh.
- **Nhật ký hệ thống:** hiện đủ nhãn tiếng Việt cho các thao tác.

## 4. Mô hình trích xuất chỉ tiêu

- Viết công cụ sinh dữ liệu huấn luyện theo bố cục QĐ 333 (`generate-training-data.ts`, D-045) và xuất mẫu thật đã duyệt (`export-training-data.ts`).
- Viết công cụ chấm điểm mô hình trên cùng đoạn và cùng prompt (`eval-extraction-model.ts`, D-044), và chấm cả quy trình (`eval-pipeline-offline.ts`).
- Fine-tune và so sánh 4 mô hình trên cùng bộ dữ liệu. Kết quả ngày 26/12/2026 trên Điều 3 của QĐ 333 gốc, 37 chỉ tiêu:

| Mô hình fine-tune | Recall | Precision | F1 |
|---|---|---|---|
| Qwen3.5 2B v3 | 100% | 100% | 100% |
| Qwen3 4B v3 | 97,3% | 100% | 98,6% |
| Qwen3.5 4B v3 | 97,3% | 100% | 98,6% |
| Gemma3 4B v3 | 83,8% | 88,6% | 86,1% |

Qwen3 4B gốc, chưa fine-tune, đạt F1 86,1% trên cùng văn bản.

**Lựa chọn:** dùng Qwen3 4B v3 (`qwen3:4b_chitieu`). Khi chạy cả văn bản qua quy trình thật, bản 2B bị lặp vô hạn ở một đoạn và đọc "1,18" thành "118"; bản 4B đúng 14/14 chỉ tiêu rõ ràng ở Điều 4.

**Giới hạn khi trích dẫn số liệu:**

- 12/26 mục của Điều 3 có câu chữ trùng nhiều với dữ liệu huấn luyện, nên điểm cao hơn thực tế và chỉ dùng để so các mô hình với nhau.
- Chỉ đo trên một văn bản: lệch một chỉ tiêu là khoảng 1,4 điểm F1, nên ba bản Qwen coi như ngang nhau.
- Đáp án do Claude soạn, chưa có người rà toàn bộ.
- Gemma3 và Qwen3 huấn luyện 4-bit, Qwen3.5 huấn luyện 16-bit.

Dữ liệu huấn luyện, tệp mô hình và kết quả chấm chi tiết chưa đưa vào kho mã.

## 5. Tích hợp nhánh và dọn dẹp mã

- Gộp `main` và `dev/kien` vào `dev/khang`, giữ phân quyền và quy trình xử lý văn bản bản 2 khi có xung đột.
- Khôi phục quy trình bản 2 sau khi `main` hoàn tác PR #27.
- Bỏ các hàm, thành phần giao diện và kiểu dữ liệu không còn dùng.

## 6. Tài liệu

- [Thiết kế use case](../UC.md) và 8 sơ đồ trong [`docs/uc`](uc/).
- [Kế hoạch giao diện](requirements/06-ke-hoach-giao-dien.md).
- [Đánh giá quy trình xử lý văn bản](requirements/07-danh-gia-quy-trinh-xu-ly-van-ban.md).
- [Nhật ký quyết định](DECISIONS.md): các mã D-0xx nhắc ở trên.

## Mốc commit chính

| Ngày | Commit | Nội dung |
|---|---|---|
| 24/10/2026 | `a33c3b1` | Cập nhật giao diện mới |
| 08/11/2026 | `863b900` | Chỉnh giao diện trang người dân |
| 16/11/2026 | `646bfd8` | Tích hợp quy trình xử lý văn bản bản 2 |
| 16/11/2026 | `068ec54` | Gọn trang người dân, ẩn mã nội bộ |
| 18/12/2026 | `3ae7975` | Bảng đối chiếu, đọc bảng PDF, công cụ huấn luyện và chấm điểm, use case |
| 18/12/2026 | `b176ecd` | Dọn mã không còn dùng |
| 18/12/2026 | `c67e529` | Phân quyền theo chức vụ |
| 19/12/2026 | `a118e5f` | Tinh gọn giao diện quản trị |
| 21/12/2026 | `0783625` | Gộp `dev/kien` vào `dev/khang` |
| 27/12/2026 | `33f881e` | Sửa, trình và duyệt bảng chỉ tiêu trên web |
