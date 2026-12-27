# Hạn chế đã biết

## Hệ thống nền (có từ trước)

1. Đã có workflow GitHub Actions để kiểm tra build/test khi làm việc qua GitHub; kiểm thử AI/OCR đầy đủ vẫn cần máy chạy Ollama, model local và Docker vì runner CI không có bộ runtime/model này.
2. Rate limit trong bộ nhớ tiến trình — chỉ đúng với 1 API instance.
3. Danh sách chỉ tiêu/status filter lọc trong JS sau khi load toàn bộ — chậm nếu >1000 chỉ tiêu.
4. `ImportBatch.createdBy` lưu username (không phải FK) — đổi tên đăng nhập làm mồ côi quyền apply batch.
5. nginx `proxy_read_timeout 60s` — endpoint đồng bộ chạy lâu sẽ đứt (pipeline AI đã thiết kế bất đồng bộ để né).

## Lớp AI (mới)

6. GTX 1650 4GB không chứa trọn Qwen3-4B + KV cache → offload ~30% sang CPU, ~10 tok/s.
   Trích xuất 1 tài liệu 5–10 trang mất 3–10 phút (chạy nền). Không phù hợp chat realtime dài.
   Chunk chứa nhiều chỉ tiêu (≥8) sinh JSON >2000 token ≈ 4 phút/lời gọi — vì vậy
   `OLLAMA_TIMEOUT_MS` mặc định 480s (đừng hạ dưới 300s trên máy GPU 4GB kẻo job nhiều
   chỉ tiêu timeout hàng loạt; đã gặp thực tế ở benchmark 26/07).
7. OCR Tesseract đọc tốt bản in rõ nét; scan mờ/nghiêng nhiều hoặc chữ viết tay sẽ kém —
   đường nâng cấp là ocr-service (Docling + VietOCR, [D-015](DECISIONS.md)). Bộ đọc dự phòng không còn trần 20 trang
   (`EXTRACTION_MAX_OCR_PAGES=0`); nếu đặt trần, số trang chưa OCR được ghi trên lượt xử lý thay vì để trống im lặng.
8. Tần suất báo cáo "6 tháng" không nằm trong enum TargetFrequency (MONTHLY/QUARTERLY/YEARLY) —
   ứng viên để trống tần suất kèm cảnh báo, người duyệt chọn tay. Cân nhắc thêm SEMIANNUAL khi mở rộng enum.
9. Bảng bị ngắt qua nhiều trang PDF: text layer đọc theo trang nên dòng bảng có thể đứt giữa chunk;
   chunk overlap 200 ký tự giảm thiểu nhưng chưa xử lý triệt để (giai đoạn table-extraction chuyên sâu).
10. Ô gộp trong Excel: exceljs trả giá trị ở ô đầu vùng gộp, các ô còn lại rỗng — hàng phụ thuộc ngữ cảnh
    dọc có thể mất thông tin đơn vị chủ trì; LLM thường suy được từ ngữ cảnh sheet nhưng cần người xác minh.
11. Tài liệu Bytes trong Postgres (≤25MB/tệp) — xem D-008; production nên chuyển object storage.
12. Đối sánh phòng ban theo tên (Dice ≥ 0.62) có thể bỏ sót tên viết tắt lạ — khi đó để trống, người duyệt chọn.
13. Worker chạy trong tiến trình API — restart API giữa chừng job sẽ được claim lại sau lease 10 phút (an toàn
    nhưng chậm); nhiều API instance vẫn an toàn nhờ SKIP LOCKED nhưng chưa được test tải.
14. Worker single-flight xử lý trọn một job rồi mới sang job kế: tài liệu 64+ chunk chiếm hàng đợi
    hàng giờ, chặn tài liệu nhỏ phía sau (head-of-line blocking — quan sát thực tế với Excel 8 sheet
    của QĐ 333). Hướng xử lý: xen kẽ job nhỏ giữa các chunk, hoặc hàng đợi ưu tiên theo kích thước.
15. Máy ngủ (sleep) giữa chừng làm treo lời gọi LLM đang chạy; job được reclaim sau lease nhưng
    mất tiến độ chunk của lần chạy dở. Chunk-level checkpoint là cải tiến tương lai.
16. Trường `category` của ứng viên đôi khi vẫn bị model bỏ trống trên bảng thật. Pipeline đã truyền tiêu
    đề mục gần nhất vào từng chunk và bộ lọc lĩnh vực của lệnh duyệt hàng loạt còn đối chiếu tên chỉ tiêu,
    nhưng người duyệt vẫn cần xác minh các bảng có tiêu đề/ô gộp bất thường.

17. Giọng nói của Jarvis dùng Web Speech API của trình duyệt: Chrome/Edge chuyển âm thanh tới dịch vụ nhận
    dạng của Google/Microsoft (cần mạng, cần HTTPS hoặc localhost); Firefox chưa hỗ trợ. Mặc định tắt chế độ
    gọi tên, mỗi người tự bật. Khi cần xử lý giọng nói hoàn toàn trong mạng nội bộ, thay phần nhận dạng
    (`apps/web/src/app/layout/jarvis/voice.ts`) bằng mô hình nhận dạng chạy trên máy chủ (ví dụ Whisper).

## Chuỗi cung ứng phần mềm

17. Audit ngày 27/07/2026 còn 12 cảnh báo high và 1 moderate, không có critical. Các cảnh báo high quy
    về ExcelJS/brace-expansion, React Router RSC và PostCSS. Ứng dụng không dùng React Server Components;
    PostCSS chỉ chạy lúc build; ExcelJS vẫn là dependency runtime cho import/export nhưng bản 4.4.0 hiện
    chưa có bản vá tương thích. Không chạy `npm audit fix --force` vì npm sẽ hạ ExcelJS xuống 3.4.0 và có
    nguy cơ phá vỡ luồng Excel; cần theo dõi upstream và kiểm thử hồi quy trước khi pin/override major.

## Kết nối dữ liệu ngoài

18. Chưa kiểm tra chữ ký số XML (XML-DSig) trong phản hồi của nguồn: hệ thống chỉ nhận biết phản hồi có chữ ký và ghi
    vào nhật ký kết nối. Cần chứng thư của bên ký và quy định kiểm tra của từng dịch vụ.
19. Mới kiểm thử với máy chủ giả lập; chưa gọi LGSP thật. Cấu hình từng nguồn phải điền theo đặc tả dịch vụ khi phường
    được cấp tài khoản kết nối.
20. Access token LGSP giữ trong bộ nhớ từng tiến trình API; chạy nhiều bản API thì mỗi bản xin token riêng.

## Thủ tục hành chính

21. Trang giúp chuẩn bị hồ sơ, chưa nộp hồ sơ trực tuyến và chưa đăng nhập VNeID. Muốn nộp qua mạng, người dân sang Cổng Dịch vụ
    công quốc gia.
22. Chưa phải thủ tục nào của phường cũng có mẫu điền trên trang; thủ tục chưa có mẫu vẫn xem được giấy tờ và tải biểu mẫu gốc.
23. Lấy cập nhật từ Cổng Dịch vụ công quốc gia cần máy chủ có đường mạng tới được cổng này. Không tới được thì danh mục giữ bản đang
    dùng và lượt lấy ghi lỗi ở `Nguồn cập nhật`.
24. Địa chỉ, điện thoại, giờ làm việc của nơi tiếp nhận và một số mức lệ phí cần địa phương xác nhận trước khi mở cho người dân, xem mục 9
    của [nghiệp vụ thủ tục hành chính](nghiep-vu-thu-tuc-hanh-chinh.md).
25. Quét QR căn cước chỉ giúp điền nhanh, không xác thực danh tính. Đọc chip cần đầu đọc riêng, chưa hỗ trợ.
