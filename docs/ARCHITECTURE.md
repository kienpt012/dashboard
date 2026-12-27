# Kiến trúc hệ thống (kèm lớp AI)

Kiến trúc nền: monorepo npm workspaces — `apps/api` (NestJS 11 + Prisma 6, modular monolith), `apps/web` (React 19 + Vite), PostgreSQL 17 và Docker Compose. Lớp AI được tích hợp vào cùng API theo [quyết định D-001](DECISIONS.md).

## 1. Sơ đồ thành phần

```mermaid
flowchart LR
  subgraph client["Trình duyệt"]
    WEB["apps/web · React 19\nKho văn bản · Xác minh trích xuất · Dashboard"]
  end
  subgraph docker["Docker Compose"]
    NGINX["nginx (web)\nproxy /api/, timeout 60s"]
    subgraph API["apps/api · NestJS modular monolith"]
      DOM["Domain hiện có\ntargets · dashboard · feedback\nimport · users · audit-logs …"]
      DOCS["documents.ts\nupload · re-extract · delete"]
      CAND["candidates.ts\nsửa · duyệt · từ chối"]
      WORKER["extraction-worker.ts\noutbox claim + parse + extract"]
      COPILOT["copilot.ts\ntruy vấn · xem trước · xác nhận"]
      TESS["Tesseract OCR\nvie + eng"]
    end
    PG[("PostgreSQL 17\nSourceDocument · DocumentPage\nDocumentChunk · ExtractionJob\nIndicatorCandidate · Target …")]
  end
  subgraph localai["AI cục bộ trên máy host"]
    OLLAMA["Ollama\nqwen3:4b-instruct-2507 (trích xuất)\nbge-m3 (embedding)"]
  end
  WEB --> NGINX --> API
  DOM --> PG
  DOCS --> PG
  CAND --> PG
  WORKER --> PG
  COPILOT --> PG
  WORKER -->|HTTP /api/chat, /api/embed| OLLAMA
  WORKER -->|execFile| TESS
  COPILOT -->|HTTP /api/chat| OLLAMA
  RAG["pgvector RAG + tra cứu\n(KẾ HOẠCH · giai đoạn 7)"]:::planned
  RAG -.-> PG
  classDef planned stroke-dasharray: 5 5,fill:none
```

Mọi lời gọi model đi qua `OllamaService` (`apps/api/src/ollama.ts`) để thống nhất cấu hình, timeout và bảo đảm không log nội dung tài liệu.

### Thủ tục hành chính cho người dân

Trang công khai `/thu-tuc` và màn hình rà soát `/admin/ra-soat-thu-tuc` dùng chung API và PostgreSQL với phần điều hành. Dữ liệu
gồm phần gốc đóng trong ảnh Docker (`apps/api/data`) và phần thay đổi trong CSDL; API ghép hai phần trong bộ nhớ và thay nguyên khối
khi có bản mới. Tờ khai do trình duyệt điền vào tệp Word, máy chủ chỉ phát mẫu trống và khai báo ô.
Chi tiết: [kiến trúc phần thủ tục hành chính](kien-truc-thu-tuc.md).

## 2. Pipeline bất đồng bộ: upload → duyệt

```mermaid
sequenceDiagram
  participant U as Người dùng
  participant A as API (documents.ts)
  participant W as ExtractionWorker
  participant O as Ollama/Tesseract
  participant R as Người duyệt (candidates.ts)
  U->>A: POST /documents (tệp + metadata)
  A->>A: magic-byte + sha256 dedupe + cấp mã VB-YYYY-NNNN
  A-->>U: 201 (status UPLOADED) — trả lời ngay, không chờ AI
  A->>W: tạo ExtractionJob DOCUMENT_PARSE (cùng transaction)
  W->>W: claim job (FOR UPDATE SKIP LOCKED)
  W->>O: text layer / OCR từng trang (PDF·DOCX·XLSX·ảnh)
  W->>W: chunking ~1800 ký tự, overlap 200, giữ số trang
  W->>W: ghi DocumentPage + DocumentChunk, auto-chain job INDICATOR_EXTRACT
  W->>O: mỗi chunk "có khả năng chứa chỉ tiêu": LLM structured JSON
  W->>W: luật bổ khuyết + kiểm chứng quote + khớp phòng ban + nghi trùng
  W->>W: ghi IndicatorCandidate (PROPOSED, provenance đầy đủ)
  U->>A: polling trạng thái tài liệu/job
  R->>R: đối chiếu quote với chunk, sửa trường sai (humanEdited)
  R->>A: POST /candidates/:id/approve
  A->>A: createTargetWithGeneratedCode → Target (legalBasis + sourceDocumentId)
```

Các bước đánh số: (1) upload đồng bộ chỉ làm validate + lưu; (2) parse; (3) chunk; (4) tự nối job trích xuất; (5) hybrid rule+LLM; (6) ứng viên PROPOSED; (7) người xác minh; (8) duyệt tạo Target có provenance; (9) chỉ tiêu xuất hiện trên Danh mục + Dashboard như mọi Target khác.

## 3. Mô hình worker outbox-claim

`ExtractionJob` nhân bản mô hình `MailOutbox` đã kiểm chứng trong repo (quyết định D-004):

- **Claim nguyên tử**: một câu SQL `FOR UPDATE SKIP LOCKED` chọn job PENDING đến hạn (hoặc PROCESSING có `lockedAt` quá lease) rồi UPDATE sang PROCESSING kèm `lockedBy` = workerId — nhiều API instance chạy song song không tranh nhau job.
- **Lease 10 phút** (dài hơn mail vì job AI chạy hàng phút): API restart giữa chừng thì job được claim lại sau khi lease hết hạn, không mất job.
- **Backoff mũ**: thất bại lần n chờ `20s × 2^(n-1)` (trần 30 phút) trước lần thử tiếp.
- **DEAD_LETTER**: quá `EXTRACTION_MAX_ATTEMPTS` (mặc định 3) job bị chuyển DEAD_LETTER; job parse chết hẳn đồng thời đánh dấu tài liệu FAILED để người dùng biết.
- **Single-flight**: worker trong tiến trình API, mỗi vòng poll (mặc định 4s, `timer.unref()`) chỉ xử lý 1 job — phù hợp job nặng, tránh chiếm hết GPU/RAM.

## 4. Vì sao bất đồng bộ

- nginx của bản triển khai hiện tại có `proxy_read_timeout 60s` — mọi endpoint đồng bộ chạy lâu sẽ đứt kết nối.
- LLM local chạy ~8–10 tok/s (E-001): một chunk mất 50–64 giây, một tài liệu 5–10 trang mất 3–10 phút — không thể giữ HTTP request.
- Upload vì vậy chỉ validate + lưu + tạo job rồi trả lời ngay; frontend theo dõi bằng polling trạng thái. Người dùng tiếp tục làm việc khác trong lúc AI xử lý.

## 5. Ranh giới tin cậy (trust boundaries)

1. **Tệp tải lên**: không tin MIME client — nhận diện bằng magic-byte (kể cả soi entry trong container ZIP để phân biệt DOCX/XLSX), MIME lưu = MIME phát hiện, giới hạn 25MB, dedupe SHA-256.
2. **Nội dung tài liệu**: là DỮ LIỆU, không phải mệnh lệnh — được kẹp giữa delimiter trong prompt, system prompt quy định bỏ qua mọi câu ra lệnh nằm trong văn bản; pipeline trích xuất không có khả năng thực thi tool.
3. **Đầu ra LLM**: cũng là dữ liệu không đáng tin — `sanitizeLlmIndicators` validate từng trường (độ dài, kiểu số, enum, khoảng ngày/năm), kiểm chứng `sourceQuote` bằng string-match với chunk (không khớp ⇒ cảnh báo + hạ trần confidence 0.4) trước khi ghi DB.
4. **Ứng viên → dữ liệu chính thức**: chỉ vượt ranh giới qua người duyệt (ADMIN), tái dùng trust-boundary preview→duyệt→apply của Import Excel; tạo Target qua đúng `createTargetWithGeneratedCode` dùng chung với luồng thủ công.

Chi tiết threat model: [SECURITY.md](SECURITY.md).

## 6. Suy giảm có kiểm soát (graceful degradation)

Trước mỗi job trích xuất, worker kiểm tra `OllamaService.isAvailable()` (timeout 3s). Khi Ollama tắt:

- Pipeline vẫn chạy hoàn toàn bằng rule-based (`extraction-rules.ts`), job ghi `promptVersion = 'rule-only'`, ứng viên gắn method RULE_BASED.
- LLM lỗi ở một chunk riêng lẻ chỉ bỏ qua chunk đó (log cảnh báo không kèm nội dung), không đánh hỏng cả job.
- Heuristic `chunkLikelyHasIndicators` lọc trước để chỉ gọi LLM với chunk có khả năng chứa chỉ tiêu — tiết kiệm GPU.

## 7. Thành phần hiện có và hướng mở rộng

- **RAG + pgvector** (giai đoạn 7): thêm cột vector cho `DocumentChunk` (schema đã chừa sẵn chỗ), đổi image Postgres sang `pgvector/pgvector:pg17` kèm quy trình dump/restore (D-005); hybrid search FTS + vector + citation; màn hình tra cứu kho tri thức.
- **IOC Copilot** (đã triển khai): truy vấn dữ liệu qua công cụ có schema và kiểm soát quyền; hành động duyệt hàng loạt phải qua bước xem trước, xác nhận và ghi `AgentAction`/audit. LLM không được sinh SQL tự do để thực thi.
- **PROGRESS_UPDATE từ báo cáo** (giai đoạn 9): enum `CandidateKind.PROGRESS_UPDATE` đã có sẵn trong schema, luồng trích xuất giá trị thực hiện và duyệt tạo ProgressUpdate chưa hiện thực.
- **Speech-to-text tiếng Việt** (giai đoạn 10): đánh giá whisper.cpp/faster-whisper local.

## Hỏi đáp thủ tục hành chính

`PublicShell` mở khung hỏi đáp trên các trang người dân. Khi mở, web kiểm tra `GET /api/public/tthc-chat/health`. Nếu dịch vụ chưa sẵn sàng, người dân có thể chuyển sang trang phản ánh. Lịch sử lưu trong phiên của tab trình duyệt.

`POST /api/public/tthc-chat` và đường dẫn tương thích `/api/chatbot/chat` dùng chung hạn mức mỗi IP (10 câu/phút, 60 câu/giờ). NestJS kiểm tra đầu vào, chuyển tối đa 20 mục lịch sử sang FastAPI và trả về câu trả lời, gợi ý, trạng thái hội thoại. Trạng thái (`state`) chỉ chứa mã thủ tục và tên nội dung; trình duyệt gửi lại nó trong lịch sử để chatbot hiểu các câu ngắn như "lệ phí bao nhiêu". FastAPI bỏ mã không có trong kho và tự tra lại tên thủ tục. `POST /api/chatbot/classify` yêu cầu JWT.

Dịch vụ [Python](../services/tthc-chatbot/README.md) dùng embedding đa ngôn ngữ MiniLM để tra cứu ChromaDB và gọi Qwen qua Ollama. Kho thủ tục độc lập với dữ liệu văn bản của IOC. Chatbot có thể ngừng hoạt động mà các chức năng khác vẫn chạy.
