# Kế hoạch tích hợp chatbot thủ tục hành chính (AI_dashboard) vào IOC

Ngày lập: 2026-12-18 · Nhánh: `cuong/dev`

## 1. Hiện trạng

**Nguồn `E:\AI_dashboard`** (không phải git repo):
- `huong_dan_thu_tuc/` — chatbot RAG hướng dẫn TTHC: `chatbot_agent.py` (hàm `process_chat_message(message, history)`), `lam_ro_cau_hoi.py`, `tim_thu_tuc.py`, `tu_dien_thu_tuc.py`, script nạp dữ liệu `ingest_rag.py`, `pdf_to_markdown.py`, `cap_nhat_du_lieu.py`, `tthc_sync.py`…; dữ liệu `chroma_db/` (70 MB), `raw_pdfs/` (34 MB), `cleaned_markdown/` (7.5 MB), `data/`.
- `phan_anh/` — phân loại phản ánh (`phan_loai_phan_anh.phan_loai`), `chroma_phan_anh/`.
- `api.py` — FastAPI cổng 8001: `POST /chat`, `POST /classify` (+ health). `app.py` — giao diện Streamlit cũ (không dùng nữa).
- LLM: Ollama `http://127.0.0.1:11434` cứng trong code, model `QWEN_MODEL_NAME` (mặc định `qwen3.5:4b`); embedding HuggingFace `paraphrase-multilingual-MiniLM-L12-v2`. Bắt buộc `--workers 1`.

**Repo IOC (đã có thay đổi chưa commit từ lần thử trước):**
- `apps/api/src/chatbot-proxy.ts` — `ChatbotProxyController` (`/chatbot/chat`, `/chatbot/classify`) proxy sang `CHATBOT_API_URL`, chưa có rate limit.
- `apps/web/src/app/layout/Chatbot.tsx` — Drawer 2 tab (thủ tục / phân loại), đang gắn vào **AdminLayout** (sai đối tượng), tự gọi `fetch` với `VITE_API_URL`, không dùng `@/lib/api`.
- CSS thêm vào `layout.css`.

## 2. Mục tiêu

1. Đưa mã Python của chatbot vào repo thành một service riêng, chạy được bằng một lệnh, cấu hình qua biến môi trường.
2. Chatbot TTHC xuất hiện trên **giao diện người dân** (các trang dùng `PublicShell`: `/`, `/phan-anh`, `/phan-anh/cong-khai/:code`, `/lich-lam-viec`), không còn ở trang quản trị.
3. Tinh chỉnh cho phù hợp người dân: chỉ còn chức năng hỏi đáp thủ tục, ngôn ngữ thân thiện, chống lạm dụng, hiển thị markdown an toàn, dùng được trên điện thoại.

Ngoài phạm vi lần này: gắn bộ phân loại phản ánh vào luồng xử lý phản ánh (để đợt sau; giữ endpoint nhưng không lộ ra công khai).

## 3. Các bước

### B1. Đưa service Python vào repo — `services/tthc-chatbot/`
- Sao chép từ `E:\AI_dashboard`: `api.py`, toàn bộ `.py` của `huong_dan_thu_tuc/` và `phan_anh/`, `DANH_SACH_CAU_HOI_TEST.md`. **Không** chép `app.py` (Streamlit), `__pycache__`, `logs/`, `ket_qua_test/`, `*.docx`, `*.pdf` báo cáo, `outputs/`, `Claude outputs/`.
- Dữ liệu lớn (`chroma_db/`, `raw_pdfs/`, `cleaned_markdown/`, `data/`, `chroma_phan_anh/`, `phan_anh/data/`) **không đưa vào git**: thêm vào `.gitignore`; đọc đường dẫn từ biến môi trường `TTHC_DATA_DIR` (mặc định là thư mục của module như hiện nay) để có thể trỏ về `E:\AI_dashboard`.
- Sửa cấu hình cứng thành biến môi trường: `OLLAMA_BASE_URL` (mặc định `http://127.0.0.1:11434`), `QWEN_MODEL_NAME`, `CHATBOT_ALLOWED_ORIGINS`. Không đổi logic RAG/lời giải.
- `api.py`: thêm `GET /health` (trả trạng thái nạp model/vector store), giới hạn `history` ≤ 20 mục, mỗi mục ≤ 4000 ký tự, `role` chỉ nhận `user|assistant`.
- Tạo `requirements.txt` (pin theo bản đang chạy được: fastapi, uvicorn, pydantic, langchain-core, langchain-huggingface, langchain-chroma, chromadb, sentence-transformers, requests, python-dotenv, … — kiểm tra bằng import thực tế trong các file).
- `README.md` của service: cài venv, `uvicorn api:app --port 8001 --workers 1`, nạp lại dữ liệu bằng `ingest_rag.py`.
- `scripts/start-chatbot.ps1`: tạo venv nếu chưa có, cài requirements, chạy uvicorn với `TTHC_DATA_DIR`.

### B2. API NestJS — `apps/api/src/chatbot-proxy.ts`
- Đổi thành endpoint công khai dưới nhóm public: `POST /public/tthc-chat` (giữ `/chatbot/chat` là alias nếu đơn giản, nếu không thì bỏ). `/chatbot/classify` chuyển sang yêu cầu đăng nhập (`JwtAuthGuard`) — không công khai.
- Rate limit theo IP bằng `RateLimitService` + `getClientIp` (mẫu ở `feedback.ts`): ví dụ 10 câu/phút và 60 câu/giờ mỗi IP, thông báo tiếng Việt.
- Thêm `GET /public/tthc-chat/health` → gọi `/health` của service (timeout 3 s) để giao diện biết chatbot có sẵn hay không.
- Timeout gọi service giữ 120 s; thông báo lỗi cho người dân không nhắc tới "FastAPI" hay chi tiết kỹ thuật.
- Cấu hình: `CHATBOT_API_URL` thêm vào `.env.example`/`deploy/production.env.example` và `docker-compose.yml` (mặc định `http://host.docker.internal:8001` trong container).
- Viết test cho controller (validation, rate limit, map lỗi) theo phong cách test hiện có của `@ioc/api`.

### B3. Giao diện người dân — `apps/web`
- Chuyển `Chatbot.tsx` sang `apps/web/src/pages/public/TthcChatbot.tsx` (+ `tthc-chatbot.css`), gắn vào `PublicShell` để mọi trang công khai đều có. **Gỡ** `<Chatbot />` và import khỏi `AdminLayout.tsx`; dời CSS chatbot khỏi `layout.css`.
- Chỉ còn hỏi đáp thủ tục (bỏ tab phân loại phản ánh).
- Nút nổi góc phải dưới "Hỏi đáp thủ tục" (không chồng nút "lên đầu trang" nếu có); mở Drawer bên phải trên desktop, toàn màn hình trên điện thoại (≤ 576px).
- Gọi API qua `http` trong `@/lib/api` (không tự dựng `fetch`/`VITE_API_URL`).
- Trả lời hiển thị markdown bằng bộ render an toàn sẵn có trong `@/lib/markdown` (đã có test bảo mật); gợi ý (`suggestions`) là nút bấm.
- Câu hỏi mẫu sát thực tế phường: đăng ký khai sinh, đăng ký kết hôn, chứng thực bản sao, đăng ký thường trú/tạm trú, cấp giấy phép xây dựng (bỏ "sổ hộ khẩu" vì đã bãi bỏ).
- Trạng thái chờ ("Đang tra cứu…", có thể mất tới 1–2 phút), nút "Cuộc hỏi mới" xoá lịch sử; lưu lịch sử trong `sessionStorage`.
- Gọi health khi mở: nếu không sẵn sàng thì hiện thông báo thân thiện + liên kết tới trang `/phan-anh` thay vì ô nhập.
- Câu miễn trừ nhỏ dưới ô nhập: "Thông tin mang tính tham khảo; vui lòng đối chiếu tại Bộ phận một cửa."
- Truy cập: nút có `aria-label`, Enter gửi / Shift+Enter xuống dòng, focus vào ô nhập khi mở.

### B4. Khởi động & tài liệu
- `scripts/start-ioc.ps1`: thêm bước tuỳ chọn khởi động chatbot (bỏ qua khi `-NoAI` hoặc khi không có Python/`TTHC_DATA_DIR`), không làm hỏng luồng hiện có.
- Cập nhật `docs/ARCHITECTURE.md` (service mới), `docs/DEPLOYMENT.md` (cách chạy), `docs/DECISIONS.md` (ghi quyết định: service Python tách riêng, proxy qua Nest, dữ liệu vector ngoài git).

### B5. Kiểm tra
- `npm run build` (api + web) không lỗi; `npm test` của api pass; `npm run test:workspace` pass.
- `python -m py_compile` toàn bộ file trong `services/tthc-chatbot`.
- Nếu môi trường có Python + Ollama: chạy service, gọi thử `/health` và một câu hỏi trong `DANH_SACH_CAU_HOI_TEST.md`.

## 4. Tiêu chí hoàn thành
- Trang `/` và `/phan-anh` có nút chatbot; trang `/admin/*` không còn.
- Không đăng nhập vẫn hỏi được; vượt rate limit nhận 429 tiếng Việt.
- `/chatbot/classify` không gọi được khi chưa đăng nhập.
- Không có file dữ liệu lớn hay `__pycache__` trong git.
- Build và test xanh.
