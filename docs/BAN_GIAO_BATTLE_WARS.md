# Bàn giao nhánh `battle-wars`

Đọc hết trang này trước khi chạy hoặc sửa nhánh. Cập nhật 28/12/2026.

## 1. Phạm vi

Nhánh gồm toàn bộ `dev/kien`, cộng đúng phần việc của Khang và Cường ([D-050](DECISIONS.md)).

| Người phụ trách | Phần giữ trên nhánh | Mã chính |
|---|---|---|
| Khang | Kho văn bản của cán bộ, đọc OCR, trích chỉ tiêu, bảng chỉ tiêu Excel, đối chiếu chỉ tiêu, mô hình trích xuất | `apps/api/src`: `documents`, `document-*`, `extraction-*`, `candidates`, `candidate-sheet`, `verification*`, `table-extraction`, `task-extraction`, `ocr-service`, `ollama` và các tệp đi kèm; `apps/web/src/pages/documents`; `services/ocr`; `eval` |
| Cường | Gợi ý phân loại phản ánh, hộp hỏi đáp thủ tục ở trang công khai | `services/tthc-chatbot`; `apps/api/src/chatbot-proxy.ts`, `feedback-ai.ts`; `apps/web/src/pages/public/TthcChatbot.tsx`, `pages/feedback/FeedbackSuggestion.tsx` |
| Kiên | Mọi phần còn lại, giữ như `dev/kien`: màn hình điều hành, chỉ tiêu, báo cáo, quyền, chức danh, cách tính hoàn thành, quản trị, thủ tục hành chính, trang công khai, biểu mẫu phản ánh | |

## 2. Quy tắc khi sửa

1. Việc thuộc phần hệ thống làm trên `dev/kien` trước, rồi đưa sang nhánh này. Sửa phần của ai thì báo người đó.
2. Lấy thêm từ `dev/khang`, `dev/final-v1` hoặc `cuong/dev` thì chỉ lấy tệp thuộc phần ở mục 1. Các nhánh đó kèm thay đổi ở phần hệ thống.
3. Không đưa lại những thứ đã bỏ: quy tắc Quản trị không được duyệt, chức danh "Thủ trưởng đơn vị" và "Lãnh đạo Văn phòng", cách tính hoàn
   thành theo ngưỡng, báo cáo tổng kết xuất Excel và Word, màn Kho thủ tục hành chính trong trang quản trị. Cần xem lại thì mã còn ở commit `e5da9b4`.
4. Không sửa, xoá hay đẩy lên nhánh của người khác. Không gộp vào `main` khi cả nhóm chưa chốt.
5. Kho này công khai. Không đưa lên `.env`, mật khẩu, khoá, tệp mô hình, số liệu nội bộ.
6. Không chạy `docker compose down -v` vì lệnh này xoá cơ sở dữ liệu. Khi dùng `docker compose up`, nêu rõ `postgres api web`; bỏ trống
   tên thì Docker dựng luôn dịch vụ hỏi đáp.

## 3. Chạy nhánh

```
git switch battle-wars
git pull
```

Cài lần đầu theo [README](../README.md). Trên Windows chạy `start-ioc.cmd`, máy khác chạy `docker compose up -d --build postgres api web`.
Mở `http://localhost:8080`.

Chưa có mô hình của Khang thì đặt hai dòng sau trong `.env`. Thiếu hai dòng này, việc trích chỉ tiêu báo chưa có mô hình.

```
OLLAMA_EXTRACT_MODEL=qwen3:4b-instruct-2507-q4_K_M
OLLAMA_CHAT_MODEL=qwen3:4b-instruct-2507-q4_K_M
```

Tài khoản mẫu: `admin` (Quản trị), `chu.tich` (Lãnh đạo UBND), `van.thu` (Văn thư), `chanh.vp` (Chánh Văn phòng), `lan.anh` (Trưởng phòng),
`staff.ktht` (Chuyên viên), `viewer.ktht` (Người xem). Mật khẩu là `DEMO_ADMIN_PASSWORD` và `DEMO_USER_PASSWORD` trong `.env`.

## 4. Ba phần chưa chạy thật

Mã đã gộp và kiểm thử tự động đạt, nhưng chưa phần nào chạy với mô hình hoặc dữ liệu thật vì chưa có tệp.

### 4.1. Mô hình trích chỉ tiêu

Cần tệp `.gguf` của `qwen3:4b_chitieu` và `Modelfile` đi kèm, đặt chung một thư mục ngoài kho mã.

```
ollama create qwen3:4b_chitieu -f Modelfile
```

Đặt `OLLAMA_EXTRACT_MODEL=qwen3:4b_chitieu` trong `.env`, giữ nguyên `OLLAMA_CHAT_MODEL` cho trợ lý, rồi chạy `docker compose up -d api`.
Mở Kho văn bản, bấm `Trích xuất lại` ở một văn bản đã đọc và so với kết quả cũ. Với mô hình gốc, bốn tệp thử (PDF chữ, PDF quét, Word, Excel)
đều trích đúng chỉ tiêu.

### 4.2. Đọc OCR bằng Docling và VietOCR

```
COMPOSE_PROFILES=ocr
OCR_SERVICE_URL=http://ocr:8000
```

Đặt hai dòng trên trong `.env` rồi chạy `docker compose up -d --build ocr api`. Lần đầu tải khoảng 2 GB. Chưa bật thì API dùng bộ đọc dự phòng:
PDF quét vẫn đọc được nhưng có chữ sai dấu. Chi tiết ở [services/ocr](../services/ocr/README.md).

### 4.3. Hỏi đáp thủ tục và gợi ý phản ánh

Cần thư mục dữ liệu ChromaDB theo đúng cấu trúc trong [services/tthc-chatbot](../services/tthc-chatbot/README.md) và mô hình `qwen3.5:4b`.
Đặt `TTHC_DATA_DIR` trong `.env`, chạy `docker compose up -d --build chatbot`. Đạt khi `GET /api/public/tthc-chat/health` trả `ready: true`.
Chưa bật thì nút hỏi đáp báo chưa sẵn sàng và cán bộ phân loại phản ánh thủ công.

## 5. Lỗi còn để lại

Trợ lý Jarvis chưa lọc theo phòng nêu trong câu hỏi. Đăng nhập `chu.tich`, hỏi "Phòng Văn hóa – Xã hội có bao nhiêu chỉ tiêu có nguy cơ?" thì
nhận số của cả phường.

- **Nguyên nhân**: `ruleBasedPlan` trong `apps/api/src/copilot.ts` không điền `departmentName`. Chỉ nhánh dùng mô hình có điền, mà nhánh đó chỉ
  chạy khi không luật nào khớp.
- **Hướng sửa**: trong `message()`, khi `departmentName` còn trống thì tìm tên phòng đang hoạt động trong câu hỏi, kể cả cách gọi ngắn như
  "Phòng Văn hóa". So theo cụm từ liền nhau sau `normalizeVietnamese`, tên dài xét trước. Không đưa cả câu vào `matchDepartmentByName`: hàm này
  tính theo từng từ rời nên "công tác an sinh" sẽ bị nhận là Công an. Bỏ qua lệnh duyệt hàng loạt và câu hỏi phòng chậm nhất.
- **Phải giữ**: `resolveReadDepartmentScope`, để không ai xem quá quyền. Câu trả lời nêu rõ tên phòng.
- **Phép thử**: thêm vào `apps/api/test/copilot.test.ts`. Sửa trên `dev/kien` trước rồi đưa sang đây.

## 6. Kiểm trước khi đẩy

```
npm run test -w @ioc/api
npm run test:procedures
npm run test:ward
npm run test:workspace
npm run typecheck -w @ioc/web
```

Ngày 28/12/2026 bốn bộ có 720, 168, 21 và 47 phép thử, đều đạt. 18 phép trong bộ đầu tự bỏ qua khi chưa đặt `PROCEDURE_DB_TEST=1` và một cơ sở
PostgreSQL thử riêng.

Sau đó so phần hệ thống với `dev/kien`:

```
git diff --stat origin/dev/kien -- apps/api/src apps/web/src
```

Tệp ngoài phần của Khang và Cường mà còn khác thì phải có lý do. Hiện chỉ có: nhắc hạn đối chiếu (`accountability-worker.ts`), mô hình riêng cho
trợ lý (`copilot.ts`), chỗ gọi gợi ý phản ánh (`feedback.ts`, `FeedbackAdmin.tsx`), đề xuất lấy từ văn bản (`Proposals.tsx`), nhãn cho thao tác
mới trong nhật ký (`audit-logs.ts`, `work.ts`, `AuditLogs.tsx`), nút hỏi đáp (`PublicShell.tsx`), đường mức giao trên biểu đồ dự báo
(`ForecastViews.tsx`), độ rộng một cột (`BugReports.tsx`), kiểu dữ liệu và định dạng dùng chung (`types`, `lib`, `global.css`, `app.module.ts`).

Thử tay theo [bảng kiểm chung](KIEM_TRA_CHUNG.md).
