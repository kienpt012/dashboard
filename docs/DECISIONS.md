# Quyết định kiến trúc

Mỗi quyết định: bối cảnh → phương án đã cân nhắc → lựa chọn → căn cứ. Quyết định chỉ được
đảo ngược khi có bằng chứng mới, ghi rõ lý do và tác động migration.

Các số D-043 đến D-047 dành cho phần trích xuất văn bản đang làm ở nhánh `dev/khang`.

## D-001 · 2026-07-26 · Modular monolith, không tách microservice ở giai đoạn prototype

- **Phương án**: (a) giữ NestJS monolith mở rộng thêm module; (b) tách AI service Python/FastAPI; (c) microservices đầy đủ.
- **Chọn**: (a). Toàn bộ ingestion/OCR/extraction viết bằng Node trong `apps/api`.
- **Căn cứ**: repo hiện một-ngôn-ngữ với quy ước rất chặt (transaction+audit+version guard); máy dev 16GB RAM
  không gánh thêm stack Python nặng; mọi thư viện cần thiết có bản Node thuần hoặc native-prebuilt
  (unpdf/pdfjs, mammoth, exceljs, Tesseract spawn, Ollama HTTP). Python sidecar chỉ cân nhắc lại khi
  benchmark chứng minh cần PaddleOCR/RapidOCR (ghi ở AI_MODEL_STRATEGY).

## D-002 · 2026-07-26 · Local LLM: Qwen3-4B-Instruct-2507 Q4_K_M qua Ollama

- **Phương án**: qwen3:4b, qwen2.5:3b/7b, gemma3:4b, phi-4-mini, llama3.2, SeaLLMs, Sailor2, Vistral, PhoGPT.
- **Chọn**: `qwen3:4b-instruct-2507-q4_K_M` (2.5GB) chính; `qwen2.5:7b-instruct` là phương án accuracy-mode chạy batch nếu cần.
- **Căn cứ**: dòng Qwen có bằng chứng tiếng Việt mạnh nhất trong nhóm chạy vừa GPU 4GB (VMLU: Qwen2.5-7B 57.51
  vs Vistral-7B 50.07 vs SeaLLM-7b-v2 45.79); Apache 2.0; structured output + tool calling; đo thực tế trên
  GTX 1650: ~10 token/s, trích xuất 1 chunk ≈ 50–60s (chấp nhận được vì pipeline bất đồng bộ).
  qwen2.5:3b bị loại vì license non-commercial; phi-4-mini/llama3.2 không hỗ trợ tiếng Việt chính thức.
  Chi tiết benchmark: [AI_MODEL_STRATEGY.md](AI_MODEL_STRATEGY.md).

## D-003 · 2026-07-26 · Embedding bge-m3, OCR Tesseract native vie

- **bge-m3** (1.2GB, 1024d): top nhóm chạy được trên VN-MTEB (64.90), official Ollama, context 8K, không cần prefix.
- **Tesseract 5 native + vie (tessdata_best)**: nhanh trên CPU, cài 1 installer, spawn từ Node, không cần Python.
  Đường nâng cấp đã ghi nhận: RapidOCR (ONNX) → Qwen2.5-VL-3B/Vintern-1B khi gặp scan chất lượng xấu.

## D-004 · 2026-07-26 · Job bất đồng bộ bằng bảng ExtractionJob theo mô hình MailOutbox, chưa dùng Redis

- **Căn cứ**: repo đã có mô hình outbox hoàn chỉnh (claim `FOR UPDATE SKIP LOCKED`, lease, backoff, DEAD_LETTER,
  single-flight worker). Extraction là job nặng chạy phút nên lease 10 phút, mỗi vòng 1 job. Redis/BullMQ chỉ
  cần khi chạy nhiều API instance — ngoài phạm vi prototype (đồng bộ với ghi chú rate-limit hiện có của repo).

## D-005 · 2026-07-26 · Trì hoãn pgvector sang giai đoạn RAG

- Vertical slice không cần semantic search. Đổi image `postgres:17-alpine` → `pgvector/pgvector:pg17` là thao
  tác phá vỡ volume hiện có (musl→glibc collation) nên chỉ làm cùng lúc với giai đoạn RAG, kèm hướng dẫn
  dump/restore. Schema chunk đã thiết kế sẵn chỗ (DocumentChunk) để thêm cột vector sau.

## D-006 · 2026-07-26 · Luồng AI đề xuất → người duyệt (không auto-approve)

- IndicatorCandidate (PROPOSED → APPROVED/REJECTED) nhân bản trust-boundary của Import Excel
  (preview → duyệt → apply). Duyệt tạo Target qua đúng hàm cấp mã dùng chung (`createTargetWithGeneratedCode`).
  Ứng viên đã qua tay người (humanEdited) không bao giờ bị re-extract ghi đè. Mọi field AI có confidence
  riêng + sourceQuote được kiểm chứng lại bằng string-match với chunk (quote không khớp ⇒ confidence bị hạ trần 0.4).

## D-007 · 2026-07-26 · Chiến lược trích xuất hybrid: LLM chính, rule-based bổ khuyết + fallback

- LLM đọc từng chunk (đã lọc bằng heuristic `chunkLikelyHasIndicators` để tiết kiệm GPU); rule-based chạy song
  song, chỉ thêm ứng viên mà LLM bỏ sót (so theo giá trị số), gắn method RULE_BASED. Khi Ollama tắt, hệ thống
  vẫn hoạt động bằng rule-based (graceful degradation). Benchmark riêng từng phương án ở giai đoạn đánh giá.

## D-008 · 2026-07-26 · Tài liệu lưu Bytes trong Postgres (≤25MB), chưa dùng object storage

- Nhất quán với FeedbackAttachment hiện có; blob không bao giờ được select trong query danh sách;
  worker chỉ đọc blob khi xử lý. Giới hạn được ghi trong [hạn chế đã biết](KNOWN_ISSUES.md); object storage là hướng production.

## D-009 · 2026-10-14 · "Áp dụng nhiều địa bàn" = mỗi địa phương một bản cài, cấu hình bằng hồ sơ địa phương và thư viện mẫu

- **Bối cảnh**: buổi trao đổi với khách hàng (ghi âm 035_1) có lúc hiểu "nhiều địa bàn" là một hệ thống tổng hợp,
  so sánh nhiều xã. Ý của nhóm là **mang đi địa phương nào cũng cài và dùng được ngay**.
- **Phương án**: (a) đa thuê bao (multi-tenant) một CSDL nhiều xã; (b) mỗi địa phương một bản cài, mọi thứ đặc thù
  nằm trong dữ liệu cấu hình; (c) giữ nguyên, sửa tay mã nguồn cho từng nơi.
- **Chọn**: (b). Bảng `LocalityProfile` (một dòng `default`) giữ loại đơn vị, tên, cơ quan, tỉnh, mã ĐVHC, liên hệ,
  màu; trình hướng dẫn `/admin/thiet-lap` áp dụng mẫu cơ cấu tổ chức (`templates/org-templates.ts`) và bộ chỉ tiêu
  (`templates/*.ts`). Giao diện, email, tệp Excel xuất ra đều đọc tên từ hồ sơ địa phương.
- **Căn cứ**: dữ liệu chỉ tiêu và phản ánh của xã là dữ liệu nội bộ, quyền quản lý thuộc từng UBND; Nghị định
  150/2025 (sửa bởi 370/2025) cho tỉnh quyết định cơ cấu phòng nên không thể đóng cứng; đa thuê bao làm mọi truy vấn
  phải mang thêm khoá địa phương — rủi ro rò dữ liệu chéo cao hơn nhiều so với lợi ích ở quy mô cấp xã.

## D-010 · 2026-10-14 · Nhiều "bộ chỉ tiêu" song song, thư viện mẫu là mã nguồn có căn cứ đã xác minh

- **Bối cảnh**: một phường cùng lúc chịu nhiều hệ chỉ tiêu khác bản chất: kế hoạch KT-XH thành phố giao
  (QĐ 333/QĐ-UBND, báo cáo trước ngày 20 hằng tháng), chấm điểm chuyển đổi số DTI (QĐ 3336/QĐ-UBND, 8 nhóm 100 điểm),
  chỉ tiêu thống kê cấp xã (Thông tư 148/2026/TT-BTC, 55 chỉ tiêu), nhiệm vụ địa phương tự đặt.
- **Chọn**: bảng `Framework` với `kind` ∈ PLAN/SCORE/TASK/STAT và `issuingLevel`; chỉ tiêu có cha–con, số thứ tự,
  mã chuẩn, nhóm, điểm tối đa, thang chấm. Thư viện mẫu viết bằng TypeScript (kiểm tra bằng test: DTI tổng 100 điểm,
  TT148 đủ 55 mã, KT-XH đủ 30 chỉ tiêu) thay vì nhập tay qua giao diện.
- **Căn cứ**: mẫu là tri thức pháp lý cần được rà soát như mã (review, test, lịch sử thay đổi). Mỗi mẫu ghi căn cứ và
  phạm vi áp dụng; mẫu của một tỉnh chỉ gợi ý cho đơn vị thuộc tỉnh đó. Văn bản đầu vào chưa xác minh (vd kết quả của
  một công cụ AI đối chiếu sai với ảnh bản gốc) bị loại.

## D-011 · 2026-10-14 · Hồ sơ chỉ tiêu ba phần; minh chứng chỉ nhận ảnh/PDF ≤ 10 MB

- **Chọn**: mỗi chỉ tiêu có (1) chỉ đạo điều hành (`TargetDirective`), (2) thực hiện (báo cáo theo kỳ `periodKey` +
  nguồn số liệu + giải trình + minh chứng `Evidence`), (3) đánh giá theo kỳ (`TargetEvaluation`, bắt buộc ghi chú khi
  chưa đạt). Văn bản nguồn của đề xuất được duyệt tự trở thành văn bản chỉ đạo.
- **Căn cứ**: đây đúng là cách cán bộ đang làm hồ sơ chấm điểm DTI và báo cáo QĐ 333 (văn bản → số liệu → minh
  chứng → tự đánh giá). Minh chứng lưu `Bytes` như D-008 nhưng chỉ ảnh/PDF (kiểm tra magic-byte); Word/Excel đi qua
  Kho văn bản để được OCR/trích xuất và tránh tệp thực thi đội lốt.

## D-012 · 2026-10-14 · Chỉ tiêu tự tính bằng công thức JSON khai báo trên kho dữ liệu nghiệp vụ

- **Phương án**: (a) biểu thức dạng chuỗi chạy `eval`/thư viện biểu thức; (b) JSON khai báo có lược đồ cố định;
  (c) chỉ cho nhập tay.
- **Chọn**: (b). `Dataset` (cột có kiểu) + `DatasetRow` (JSONB); bộ máy `formula.ts` thuần TypeScript: phép gộp,
  điều kiện, tỷ lệ/phần trăm, quy tắc điểm (linear, capped, threshold, steps, binary, band), trả kèm dấu vết. Bảng hệ
  thống `feedback` đọc trực tiếp phân hệ phản ánh, không chép dữ liệu cá nhân.
- **Căn cứ**: người dùng không thể chèn mã; máy chủ kiểm tra cấu trúc trước khi lưu; mọi con số tự tính truy ngược
  được về dòng dữ liệu gốc — điều kiện để lãnh đạo tin số liệu. Nhập Excel theo mẫu sinh từ khai báo cột.

## D-013 · 2026-10-14 · Tự thông qua có trách nhiệm (bổ sung D-006)

- **Bối cảnh**: khách hàng nêu "trưởng phòng không duyệt thì việc treo mãi"; D-006 cấm tự duyệt kết quả AI.
- **Chọn**: báo cáo số liệu chờ duyệt quá `reportAutoApproveDays` và đề xuất chỉ tiêu **do người trình** quá
  `proposalAutoApproveDays` được hệ thống tự thông qua; sự kiện ghi rõ người đáng lẽ phải duyệt và được tính vào màn
  hình "Trách nhiệm người đứng đầu". Kết quả AI **không bao giờ** vào hàng chờ tự thông qua khi chưa có người bấm trình
  (D-006 giữ nguyên với AI). Không tự thông qua nếu số liệu chỉ tiêu đã thay đổi sau lúc gửi hoặc đề xuất thiếu trường
  bắt buộc — khi đó leo thang lên lãnh đạo.
- **Căn cứ**: biến "chờ vô hạn" thành "chờ có hạn và có người chịu trách nhiệm"; khớp tinh thần Nghị định 335/2025 về
  đánh giá công chức theo kết quả nhiệm vụ và tiến độ.

## D-014 · 2026-10-14 · Sáu vai trò và bộ giám sát thời hạn chạy trong tiến trình API

- **Chọn**: thêm `LEADER` (Chủ tịch/Phó Chủ tịch: giao, duyệt, đánh giá, yêu cầu giải trình toàn địa phương) và
  `CLERK` (Văn thư: tiếp nhận văn bản, rà soát đề xuất AI, chuyển phản ánh; không báo cáo số liệu) — tách thẩm quyền
  nghiệp vụ khỏi `ADMIN` kỹ thuật. Bộ giám sát (`accountability-worker.ts`) chạy định kỳ trong API như worker outbox
  (D-004): tự thông qua, nhắc thiếu báo cáo kỳ, nhắc chưa giao người, leo thang việc bị treo/giải trình quá hạn; mỗi
  thông báo có `dedupeKey` nên chạy lại không nhắc trùng.
- **Căn cứ**: bản 1 dồn mọi quyền nghiệp vụ vào tài khoản quản trị, không khớp bộ máy UBND cấp xã. Không thêm Redis
  hay cron ngoài vì một bản cài phục vụ một địa phương (D-009).
- **Câu hỏi mở**: thời hạn hiện tính theo ngày lịch; nếu khách hàng yêu cầu ngày làm việc cần thêm lịch nghỉ lễ.

## D-015 · 2026-11-01 · Quy trình xử lý văn bản bản 2: ocr-service (Docling + VietOCR), chia đoạn theo mục, B10, bge-m3 + pgvector

- **Bối cảnh**: đánh giá VB-2026-0007 cho thấy bộ đọc cũ bỏ trống trang scan sau trang 20, cắt đôi tên chỉ tiêu ở chỗ
  xuống dòng của PDF, ghi job COMPLETED kèm tên model dù Qwen hết giờ ở mọi đoạn, và so trùng chỉ bằng Dice. Bản quy
  trình chốt 26/10 (17 bước B1–B17) là căn cứ thiết kế.
- **Chọn**:
  - B2–B6 ở dịch vụ Python riêng `services/ocr`: Docling đọc thẳng PDF có lớp chữ và Word, dựng bảng bằng TableFormer
    và cấu trúc tài liệu; trang scan và ảnh qua OpenCV (xoay thẳng, gỡ dấu đỏ), RapidOCR tìm dòng, VietOCR đọc, bộ đọc
    thứ hai PP-OCRv5 latin để so; dòng hai bộ đọc lệch nhau hoặc có âm tiết sai luật tiếng Việt mang cờ `can_ra_soat`.
    Dịch vụ là tùy chọn (profile `ocr`); API giữ bộ đọc pdf.js + Tesseract làm dự phòng, bỏ trần 20 trang.
  - B7 ở API (cần cả văn bản): đoạn theo mục, mang `heading_path`, câu đầu mục, id phần tử nguồn; giữ định dạng
    `[Mục: …]` và bảng dạng chữ để mô hình fine-tune `qwen3-chitieu` đọc được.
  - B8: temperature 0, gọi lại một lần khi JSON hỏng; Qwen lỗi thì dùng luật và ghi rõ trên job và bản ghi; đoạn không
    có chữ số và ô biểu mẫu cố định không gửi Qwen.
  - B10: 8 luật (cấu trúc, bám nguồn, đơn vị, miền giá trị, năm và hạn, tên, nhất quán, chất lượng OCR) gắn cờ, chạy
    lại khi người duyệt sửa.
  - B11–B14: bge-m3 qua Ollama, vector lưu `double precision[]` + chỉ mục HNSW biểu thức `vector(1024)` riêng cho chỉ
    tiêu và danh mục; xếp TRUNG / GAN_TRUNG / MOI theo ngưỡng 0,95 / 0,85; gợi ý mã từ thư viện bộ chỉ tiêu mẫu.
  - pgvector biên dịch trên `postgres:17-alpine` để giữ volume (không đổi sang image Debian).
- **Khác với bản quy trình**: (1) bản ghi TRUNG không tự gộp vào kho; mọi đề xuất AI vẫn qua người duyệt theo D-006,
  người duyệt có thêm nút "Gộp vào" chỉ tiêu có sẵn. (2) Danh mục chỉ tiêu chưa đưa vào prompt Qwen (giữ đúng định
  dạng mô hình đang fine-tune); mã được gợi ý bằng vector. (3) Prisma chưa có kiểu vector nên cột là mảng số thực, chỉ
  mục HNSW trên biểu thức ép kiểu. (4) Ảnh dòng OCR đã sửa chưa được lưu thành dữ liệu huấn luyện VietOCR.
- **Câu hỏi mở**: CER của VietOCR trên dataset1, ngưỡng gộp hai bộ đọc, ngưỡng B14 trên vài trăm cặp đã gán nhãn, thời
  gian mỗi trang trên CPU máy chủ, dung lượng image ocr-service.

## D-016 · 2026-11-05 · Luật chỉ thay Qwen khi Qwen lỗi, bỏ bổ khuyết mặc định (sửa D-007; chốt 11/11)

- Chạy thử trên máy người dùng (QĐ 015 mẫu, Qwen gốc và bản fine-tune): Qwen bắt 29–30/30 chỉ tiêu, còn mọi ứng viên
  thừa của bản fine-tune đều do luật bổ khuyết thêm vào từ câu số liệu nền ("Số liệu nền năm 2025 là 80 hộ", "Kết quả
  cân, đo…"). Bổ khuyết theo giá trị số không phân biệt được chỉ tiêu với số liệu nền.
- Đoạn Qwen đọc được thì chỉ lấy kết quả Qwen. Luật vẫn chạy đầy đủ khi Qwen lỗi, hết giờ, Ollama tắt hoặc đoạn vượt
  trần `EXTRACTION_MAX_LLM_CHUNKS` (graceful degradation của D-007 giữ nguyên).
- `EXTRACTION_RULE_FILL_IN=true` bật lại bổ khuyết kiểu D-007 cho máy chỉ có model yếu.


## D-017 · 2026-11-06 · Thứ tự, số thứ tự, nhóm và lĩnh vực của đề xuất lấy từ cấu trúc văn bản

- **Bối cảnh**: chạy thử file mẫu QĐ 015 (32 chỉ tiêu, 3 mục) cho thấy màn hình duyệt không theo thứ tự văn bản và
  không gom theo mục. Nguyên nhân ở lớp ứng dụng: bước bỏ trùng sắp theo độ tin cậy, API trả theo thời điểm tạo, giao
  diện chỉ in đề mục thành một dòng chữ; số thứ tự do model điền (model gốc 0/32, bản fine-tune 22/31) và lĩnh vực
  do model đoán từng đoạn (từng xếp chỉ tiêu an toàn thực phẩm vào an ninh - quốc phòng dù đề mục ghi y tế).
- **Chọn**: không train hay viết prompt theo mẫu văn bản, mà lấy từ chính văn bản (`extraction-structure.ts`):
  - thứ tự đọc `documentOrder` = số đoạn × 10000 + vị trí câu trích trong đoạn; API sắp theo cột này khi xem một văn
    bản; bỏ trùng vẫn giữ bản tin cậy cao nhưng không đổi thứ tự;
  - số thứ tự dò trong văn bản gốc trước ("(9)", "9.", "a)", ô STT đầu hàng bảng), model là phương án phụ; hai chỉ
    tiêu cùng một mục dùng chung số như văn bản;
  - `groupName` = cấp đề mục đầu tiên mà các chỉ tiêu bắt đầu khác nhau, giữ đúng chữ của văn bản;
  - `category` là lĩnh vực chuẩn (8 lĩnh vực, sửa danh sách ở một chỗ), theo thứ tự: từ khoá trong đề mục, so nghĩa
    bge-m3 với mô tả lĩnh vực, gợi ý của model, từ khoá trong tên; không đủ căn cứ thì để trống cho người duyệt chọn;
  - duyệt thành chỉ tiêu thì mang theo số thứ tự, nhóm và thứ tự sang `Target.ordinal/groupName/sortOrder`.
- **Câu hỏi mở**: ngưỡng so nghĩa bge-m3 (0,45 và cách biệt 0,02) chưa đo trên dữ liệu thật; chỉ tiêu cha
  (`parentId`) chưa tự nối khi duyệt.
- **Đã chốt (06/11)**: màn hình duyệt mặc định gom theo đề mục văn bản; dashboard gom theo lĩnh vực chuẩn.

## D-018 · 2026-11-06 · Bảng chỉ tiêu Excel theo khuôn Phụ lục 1 để chuyên viên chuẩn hoá rồi tải lên

- **Bối cảnh**: chuyên viên cần xem kết quả bóc tách trực quan như phụ lục giao chỉ tiêu, sửa hàng loạt trong Excel,
  rồi đưa lên hệ thống để gửi các phòng chuyên môn.
- **Chọn**: `GET /documents/:id/candidate-sheet` xuất các đề xuất chưa duyệt theo khuôn PL1 (STT | Chỉ tiêu | Đơn vị
  tính | Kế hoạch năm | Đơn vị chủ trì báo cáo | Ghi chú), hàng nhóm số La Mã theo đề mục văn bản, hàng "-" cho chỉ
  tiêu thành phần, kế hoạch giữ chữ gốc ("≥ 95,5", "9.800 USD/người"); thêm cột Lĩnh vực, Kỳ báo cáo, Hạn, Chiều đánh
  giá, Xử lý (Giữ/Bỏ), trang và trích dẫn nguồn; mã và phiên bản đề xuất ở cột ẩn. `POST` cùng đường dẫn đọc file đã
  sửa: mặc định chỉ xem trước (sửa, thêm, loại, đổi thứ tự, lỗi); `apply=1` mới ghi, có lỗi thì không ghi gì;
  `submit=1` trình các đề xuất đủ thông tin, mỗi phòng chủ trì (trưởng phòng) và lãnh đạo nhận một thông báo cho đề
  xuất của phòng mình (D-006 giữ nguyên: vẫn phải duyệt).
- **Quy tắc**: phiên bản trong file khác trên hệ thống thì báo lỗi, không ghi đè; xoá hàng không loại đề xuất (phải
  chọn "Bỏ"); quyền sửa, chuyển phòng, loại giống các nút trên màn hình duyệt; không thêm bảng lưu lần nhập.

## D-019 · 2026-11-06 · Ký hiệu ngưỡng ở cột Kế hoạch đọc từ câu trích dẫn bằng bảng cụm từ

- **Bối cảnh**: văn bản ghi "ít nhất 125,5 tỷ đồng", "từ 8% trở lên", "không vượt quá 2%"; bảng PL1 chỉ có con số
  thì mất nghĩa ngưỡng. Người dùng cần cột Kế hoạch có ký hiệu >=, >, <=, <, =.
- **Chọn**: không dạy model hay thêm bảng giải thích vào prompt. `target-threshold.ts` dò cụm từ sát ngay con số mục
  tiêu trong câu trích dẫn (cụm phủ định và cụm dài xét trước; "từ 60 tuổi trở lên", "trẻ em dưới năm tuổi" không
  tính vì không đứng sát con số mục tiêu) và cho ">= 125,5", "< 6,5", "= 100", "70 - 75", "khoảng 12.000". Không
  thấy con số trong câu trích thì để nguyên số, không đoán.
- **Số trần** (bảng PL2 chỉ ghi "% | 60", khoảng một nửa số hàng): văn bản không ghi ký hiệu nên model hay code đều
  không "nhận ra" được. Tạm suy theo chiều đánh giá (càng cao càng tốt → >=, càng thấp càng tốt → <=), ô tô xanh kèm
  chú thích "hệ thống suy ra" để chuyên viên rà.
- **Thứ hạng** (bổ sung 09/11): số ngay sau "hạng", "top", "nhóm" thì số nhỏ hơn là tốt hơn: "từ hạng 10 trở lên",
  "top 10" là <= 10; "hạng 5" trần suy <= 5 (tô xanh). "Đạt tỉ lệ 38%", "tăng bình quân 7%" là "=".
- **Đã chốt (06/11)**: số trần suy theo chiều đánh giá như trên; ký hiệu và số ghi chung một cột Kế hoạch đúng kiểu
  PL1 (không tách cột Ký hiệu).
- **Phạm vi**: chỉ điền khi xuất bảng (đề xuất có `targetText` thì dùng chữ đó); ký hiệu tự điền mà chuyên viên giữ
  nguyên thì không tính là sửa. Chuyên viên sửa thành ">= 130" thì lưu `targetText`, màn hình chỉ tiêu ghép thêm
  đơn vị tính. Không ghi vào CSDL lúc bóc tách để các màn hình đang hiển thị `targetText` không mất đơn vị.
- **Câu hỏi mở**: đánh giá hoàn thành theo ký hiệu chưa làm; "khoảng X" tính đạt từ mức nào chờ người dùng chốt.

## D-020 · 2026-11-11 · Kiểm tra đủ mục: đếm mục đánh số trong văn bản, hỏi lại Qwen các mục thiếu

- **Bối cảnh**: VB-2026-0008 hai lần mất chỉ tiêu (mục (1)–(13), rồi (22)–(26)) mà lượt trích xuất vẫn báo hoàn tất;
  chỉ phát hiện khi so tay với PDF. B10 kiểm từng bản ghi nên không thấy bản ghi không tồn tại.
- **Chọn**: `extraction-completeness.ts` đếm các mục "(n)" (đầu dòng hoặc sau dấu kết câu) và hàng bảng có ô STT trong
  từng đoạn; mục có số liệu mục tiêu (bỏ số hiệu văn bản, điều khoản) mà không đề xuất nào trích từ đó là mục thiếu.
  Qwen được hỏi lại một lần với đoạn rút gọn chỉ gồm các mục thiếu (tối đa `EXTRACTION_RECHECK_MAX` lần mỗi văn bản);
  bản ghi tìm được ở lượt hỏi lại có cảnh báo riêng. Mục vẫn thiếu ghi vào ghi chú của lượt ("trang 3 mục (22): …") và
  `stats.missingItems` cho người duyệt đối chiếu.
- **Giới hạn**: chỉ áp dụng cho đoạn Qwen đọc được; văn bản không đánh số thì không kiểm được (đợt 2: kiểm "số chưa
  được trích"). Mục có số nhưng không phải chỉ tiêu sẽ thành ghi chú thừa, chấp nhận vì chỉ là nhắc đối chiếu.

## D-021 · 2026-11-11 · Nhớ kết quả Qwen theo đoạn

- **Bối cảnh**: trên CPU, Qwen chiếm khoảng 97% thời gian (VB-2026-0008: 2.068 giây cho 40 đoạn, đọc file 36 giây). Mỗi
  lần sửa code rồi "Đọc lại" là chạy lại cả 35 phút dù phần lớn đoạn không đổi.
- **Chọn**: bảng `LlmExtractionCache` lưu câu trả lời thô của Qwen, khoá bằng SHA-256 của mọi thứ quyết định câu trả
  lời ở temperature 0: phiên bản prompt, tên model, digest của model trong Ollama, schema, và toàn bộ tin nhắn gửi đi.
  Lưu câu trả lời thô (không lưu bản ghi đã làm sạch) để các sửa đổi ở bước làm sạch, B10, nhóm, ký hiệu vẫn có hiệu
  lực khi đọc lại. Không hỏi được digest thì không nhớ; câu trả lời hỏng JSON không được lưu.
- **Vệ sinh dữ liệu**: dòng gắn với văn bản tạo ra nó và bị xoá cùng văn bản; quá `EXTRACTION_LLM_CACHE_DAYS` (mặc định
  90) thì bỏ. Đặt 0 để tắt, ví dụ khi cần đo thời gian chạy thật.

## D-022 · 2026-11-11 · Bảng có hàng, cột được đọc bằng code, không gửi Qwen

- **Bối cảnh**: lần chạy trên máy người dùng (CPU) cho thấy Qwen chiếm gần hết thời gian, trong khi bảng chỉ tiêu
  (Phụ lục, biểu giao chỉ tiêu, file Excel) đã có sẵn cấu trúc hàng và cột. Qwen đọc bảng dễ lệch cột (lấy số của cột
  "Thực hiện" làm kế hoạch), bỏ hàng, và mất mã số, ô kế hoạch nguyên văn.
- **Chọn**: `table-extraction.ts` nhận vai trò từng cột theo chữ ở hàng tiêu đề (STT, tên chỉ tiêu, mã số, đơn vị tính,
  kế hoạch, thực hiện, so sánh, chủ trì, phối hợp, thời hạn, tần suất, ghi chú) rồi lập mỗi hàng một bản ghi
  (`ExtractionMethod.TABLE`, `promptVersion` = `table-v1`). Không có luật riêng cho một mẫu bảng nào: tiêu đề nhiều
  tầng, ô gộp, hàng đánh số cột, hàng nhóm (I, A, chữ in hoa, hàng gộp cả bảng), hàng con (a, -, +), bảng nối trang
  không lặp tiêu đề, và cột của từng địa phương đều suy từ cấu trúc.
- **Cột kế hoạch chính**: cột của chính địa phương, rồi năm của văn bản, rồi "cả năm"; cột quý, tháng bị trừ điểm; cột
  của năm trước coi là số thực hiện. Ô chính trống thì lấy cột kế hoạch khác có số và ghi cảnh báo; các cột kế hoạch
  còn lại chép vào mô tả. Ô kế hoạch giữ nguyên văn ở `targetText` ("Tăng 4-5%", "dưới 1,5%").
- **Bảng nhiệm vụ** (không có cột kế hoạch nhưng có cột chủ trì hoặc thời hạn): mỗi hàng thành đề xuất loại Nhiệm vụ
  (`targetKind = TASK`) theo quy ước hoàn thành 100% ("Hoàn thành", đơn vị %), hạn lấy ở cột thời hạn ("Quý II/2026" là
  30/6/2026), không có thì cuối năm văn bản. Lý do: màn duyệt bắt buộc đủ đơn vị, giá trị, năm, hạn cho mọi loại.
- **Khi nào Qwen vẫn đọc**: bảng không nhận ra hàng tiêu đề, dưới một nửa số hàng lập được bản ghi, hoặc văn bản đã đọc
  từ bản cũ nên hàng không khớp được với đoạn. Hàng có tên nhưng không có giá trị được ghi vào ghi chú của lượt
  ("Bảng có N hàng không lập được đề xuất") và `stats.tableUnreadRows`. `EXTRACTION_TABLE_READER=false` để tắt.
- **Excel**: API tự đọc .xlsx thành bảng có cấu trúc (ô, ô gộp, địa chỉ ô, chỉ sheet đang hiện) nên không cần
  ocr-service. Số trong ô được ghi theo cách người Việt nhìn thấy ("12,1", "95%"), giống nhau ở cả API và ocr-service.
- **Giới hạn**: bảng scan mà OCR đọc sai cấu trúc thì code đọc sai theo; người duyệt vẫn là bước chốt (D-006). Bảng
  ma trận (mỗi cột là một đơn vị) mới lấy cột của chính địa phương, các cột khác chép vào mô tả.

## D-023 · 2026-11-12 · "Mức cần đạt" nhận theo cách viết quanh con số; lĩnh vực theo đề mục của văn bản

- **Bối cảnh**: lượt chạy VB-2026-0008 có 27 cảnh báo "mục chưa có đề xuất" phần lớn ở Điều 4 (nhiệm vụ, giải pháp): mục
  giao việc cũng có con số (ngày hạn, số hiệu văn bản, "02 đợt tập huấn") nên bị coi là chỉ tiêu bị sót. Bộ lọc đoạn
  cho qua mọi đoạn có chữ số và chữ "kế hoạch". Chấm QĐ 015: 2/30 sai lĩnh vực vì từ khoá trong tên thắng đề mục.
- **Chọn**: `target-signal.ts` bỏ các con số không thể là mức cần đạt (số hiệu, điều khoản, ngày tháng, năm, số thứ
  tự, mốc tuổi, mẫu số dân) rồi xét chữ quanh con số còn lại: có %, có đơn vị, hoặc đứng sau từ đo lường ("đạt",
  "trên", "ít nhất", "giảm còn"). Ở phần nhiệm vụ, giải pháp, tổ chức thực hiện (nhận theo đề mục gần nhất) thì đòi
  chặt hơn: phải có % hoặc vừa có từ đo lường vừa có đơn vị. Cùng một phép thử dùng cho bốn chỗ:
  - **Kiểm tra đủ mục** (D-020): mục giao việc không còn bị báo thiếu.
  - **Lọc đoạn** (`EXTRACTION_CHUNK_FILTER=target`, mặc định): đoạn chỉ còn số hiệu, ngày tháng, hoặc đoạn giao việc
    không ghi mức cần đạt thì không gửi Qwen (`stats.skippedNoTarget`). Đặt `basic` để dùng bộ lọc cũ.
  - **Số chưa được trích**: con số ghi rõ là mức cần đạt mà không thuộc đề xuất nào được liệt kê trong ghi chú của
    lượt và `stats.uncoveredNumbers` để người duyệt đối chiếu; không tự lập đề xuất.
  - **Luật B10 "Loại thông tin"**: gắn cờ số liệu nền ("năm 2025 là 80 hộ", "hiện có", "ước thực hiện") và câu trong
    phần nhiệm vụ không ghi mức cần đạt. Chỉ gắn cờ, không tự bỏ (D-006).
- **Lĩnh vực**: đề mục của chính văn bản xét trước (người soạn đã xếp nhóm); đề mục "Văn hoá - xã hội" là nhóm rộng nên
  tên nói rõ Y tế hay Giáo dục thì theo tên. Không có đề mục thì theo nhóm của mục gần nhất trong danh mục chuẩn
  (bge-m3, cùng lần so khớp gợi ý mã), rồi tới từ khoá trong tên, rồi so nghĩa với mô tả lĩnh vực.
- **Đơn vị bình quân theo dân số**: câu trích ghi "trên 10.000 dân", "/vạn dân" mà đơn vị chỉ còn "giường" thì ghép
  thành "giường/10.000 dân" (4 dòng sai đơn vị ở VB-2026-0008).
- **Bỏ trùng**: hai hàng của cùng một bảng luôn là hai bản ghi riêng (nhiệm vụ cùng quy ước 100% hay có tên gần nhau).
- **Giới hạn**: lọc chặt hơn có thể làm sót chỉ tiêu viết khác thường ở phần nhiệm vụ ("xây mới 3 trường"); cần chấm
  lại trên bộ đề khi có thêm văn bản thật.

## D-024 · 2026-11-12 · Tự nhận loại văn bản; hồ sơ xử lý theo loại; nhiệm vụ bóc bằng luật

- **Bối cảnh**: quy trình chỉ bóc "chỉ tiêu kế hoạch" và cán bộ phải tự chọn loại văn bản. Kế hoạch, công văn, chỉ thị
  chủ yếu giao việc có đơn vị thực hiện và thời hạn, không phải chỉ tiêu số.
- **Nhận loại** (`document-type.ts`, không cần model): số ký hiệu theo Nghị định 30/2020/NĐ-CP ("333/QĐ-UBND",
  "05-NQ/ĐU", "30/2020/NĐ-CP"; công văn là "tên cơ quan-đơn vị soạn thảo" như "1234/UBND-VP") rồi tới tên loại in hoa
  ở đầu văn bản. Bước đọc văn bản chỉ điền loại, số ký hiệu, ngày ban hành khi cán bộ để trống (loại "Khác"); cán bộ
  sửa được như cũ. Thêm năm loại: Nghị định, Thông tư, Chỉ thị, Chương trình, Thông báo.
- **Hồ sơ xử lý** (một bảng trong `document-type.ts`): chỉ tiêu được bóc ở mọi loại (bảng bằng code, văn xuôi bằng
  Qwen). Kế hoạch, chương trình bóc thêm nhiệm vụ ở phần nhiệm vụ/tổ chức thực hiện; công văn, chỉ thị, thông báo bóc
  nhiệm vụ ở mọi phần không phải phần chỉ tiêu; báo cáo được ghi chú rằng con số trong câu văn có thể là kết quả.
  Thêm loại mới là thêm một dòng.
- **Nhiệm vụ từ văn xuôi** (`task-extraction.ts`, `promptVersion` = `task-v1`): câu giao việc có đơn vị ("Giao Phòng
  Kinh tế chủ trì, phối hợp với…", "Công an phường tăng cường…", hoặc đề mục "2. Phòng Kinh tế") hoặc có thời hạn
  ("trước ngày 30/6/2026", "trong quý II/2026"). Câu ghi mức cần đạt bằng số là chỉ tiêu, để Qwen đọc. Mỗi nhiệm vụ là
  đề xuất loại Nhiệm vụ theo quy ước hoàn thành 100% như bảng nhiệm vụ (D-022).
- **Vì sao bằng luật, chưa dùng model**: Qwen đã fine-tune chỉ học chỉ tiêu; thêm một lượt model cho nhiệm vụ làm
  gấp đôi thời gian trên CPU, trong khi chưa có văn bản thật có đáp án để đo. Luật chạy tức thì và người duyệt thấy rõ
  đơn vị, hạn lấy từ đâu. Khi có 2–3 kế hoạch, công văn thật kèm đáp án sẽ đo và quyết định có cần model hay không.
- **Excel**: bảng tải về có thêm sheet "Nhiệm vụ" (STT, nội dung, chủ trì, phối hợp, thời hạn, trang, trích dẫn) để xem
  và in; sửa và tải lên vẫn qua sheet "Chỉ tiêu".
- **Định dạng**: nhận thêm .odt, .ods, .rtf (LibreOffice của ocr-service đổi sang .docx/.xlsx như .doc, .xls).
- **Giới hạn**: quyết định ban hành kèm kế hoạch được nhận là Quyết định nên không bóc nhiệm vụ văn xuôi (bảng nhiệm vụ
  vẫn được đọc); đổi loại thành Kế hoạch rồi "Đọc lại" nếu cần. Báo cáo chưa cập nhật tiến độ vào chỉ tiêu đã có.

## D-025 · 2026-11-12 · Gửi nhiều đoạn cho Qwen cùng lúc khi có GPU; một bản cài chạy trên cả CPU và GPU

- **Bối cảnh**: Qwen chiếm khoảng 97% thời gian và worker gửi lần lượt từng đoạn. Người dùng muốn không phụ thuộc hạ
  tầng: cùng một bản cài phải chạy được trên máy chỉ có CPU và máy có GPU.
- **Chọn**: các đoạn đi qua một hàng chạy có giới hạn (`runLimited`); kết quả gom theo đoạn rồi nối lại theo thứ tự đoạn
  nên thứ tự đề xuất và ghi chú không đổi dù chạy song song. `EXTRACTION_LLM_CONCURRENCY=auto` (mặc định) bắt đầu bằng
  1; sau lần gọi Qwen thật đầu tiên API hỏi Ollama `/api/ps`, model nằm trên GPU (từ nửa model trở lên) thì tăng lên 2.
  Đặt số 1–8 để ép. Trên CPU giữ 1: một yêu cầu đã dùng hết nhân, chạy song song chỉ làm các yêu cầu chờ nhau tới hết giờ.
- **ocr-service**: image mặc định vẫn là torch bản CPU; `TORCH_INDEX_URL` (build arg) cho phép build bản CUDA,
  `VIETOCR_DEVICE=auto` dùng GPU khi container thấy GPU và tự lùi về CPU khi không có. `docker-compose.gpu.yml` chỉ thêm
  phần cấp GPU cho container ocr.
- **Chưa đo**: mức tăng tốc thật trên GPU (cần máy có GPU từ 8GB); con số trong tài liệu đề xuất là ước tính.

## D-026 · 2026-11-12 · Báo cáo tổng kết tháng, quý, năm theo mẫu Phụ lục 1

- **Bối cảnh**: phường nộp báo cáo kèm "Phụ lục 1": STT, chỉ tiêu chủ yếu, mã số, đơn vị tính, chỉ tiêu Đảng ủy, chỉ tiêu
  UBND TP, luỹ kế đến hiện tại, ghi chú. File xuất sẵn có (`/exports/targets.xlsx`) là bảng theo dõi, không phải mẫu nộp.
- **Chọn**: `GET /exports/summary-report.xlsx?period=2026|2026-Q3|2026-M09` (`summary-report.ts`), nút "Báo cáo tổng kết"
  ở trang Báo cáo. Lấy chỉ tiêu kế hoạch (PLAN) của năm ở mọi bộ; chỉ tiêu cùng mã số (không có mã thì cùng tên) gộp một
  dòng: cột Đảng ủy là chỉ tiêu cấp `LOCAL`, cột UBND TP là chỉ tiêu cấp trên giao, thiếu thì ghi "Không". Luỹ kế là
  lượt báo cáo đã duyệt mới nhất tính đến hết kỳ (báo cáo tháng/quý theo kỳ nó ghi, báo cáo năm theo ngày nhập). Ghi chú
  là ghi chú của lượt đó kèm "Đạt"/"Chưa đạt". Khổ A4 ngang, dòng tiêu đề lặp ở mỗi trang.
- **Bổ sung ngày 28/12**. Báo cáo tổng kết có thêm bản Word tại `GET /exports/summary-report.docx`.
  Hai định dạng dùng chung phạm vi đọc, dữ liệu đã duyệt, cách chia nhóm và thứ tự dòng của Phụ lục 1.
  Tên hai cột mức giao cố định theo mẫu. Cán bộ điền số báo cáo, ngày ký và soạn phần lời văn riêng.

## D-027 · 2026-11-12 · Bỏ dòng nhắc lại chỉ tiêu ở phần nhiệm vụ và bản ghi Qwen bịa từ câu bên cạnh

- **Bối cảnh**: chấm VB-2026-0008 trên máy (d873e6c) còn 1 dòng trùng ("Tỷ trọng kinh tế số" ở Điều 3, nhắc lại ở Điều 4 với
  tên dài hơn, đơn vị viết khác) và 2 dòng rác (tên không khớp câu trích, giá trị trống hoặc 0 không có trong câu trích).
- **Chọn**: bản ở phần chỉ tiêu và bản ở phần khác cùng giá trị, cùng đơn vị gốc (phần trước dấu cách hoặc "/"), tên này
  là phần đầu tên kia thì bỏ bản ở phần khác. Bản ghi Qwen có cờ "tên không khớp câu trích" và giá trị trống hoặc không có
  nguyên văn trong câu trích thì bỏ hẳn, đếm vào `stats.droppedUnsupported` và ghi chú của lượt trích xuất.
- **Báo cáo tổng kết**: tên cơ quan trong hồ sơ địa phương đã chứa tên phường thì không ghép thêm tên phường.

## D-030 · 2026-11-13 · Bàn làm việc số là trang vào của cán bộ; cấu hình cá nhân một bản ghi JSON, nghiệp vụ lấy trực tiếp

- **Bối cảnh**: góp ý sau buổi báo cáo 21/10/2026 (G-01…G-09): công chức dùng khoảng năm phần mềm, sáng đăng nhập cần
  thấy ngay hôm nay làm gì; lãnh đạo muốn dán giấy nhắc lên bàn của cán bộ.
- **Chọn**: `/admin` là Bàn làm việc; Trung tâm điều hành chuyển sang `/admin/dieu-hanh`. Bố cục, tiện ích, lối tắt, hình
  nền của mỗi người nằm trong một bản ghi `UserWorkspace` (JSON có phiên bản, kiểm tra bằng một bộ quy tắc dùng chung cho
  máy chủ và trình duyệt). Dữ liệu nghiệp vụ trên bàn (nhắc việc, lịch, số đếm, mục ghim) **không lưu trong cấu hình** mà
  tính trực tiếp theo quyền mỗi lần mở (`GET /workspace/briefing`, `/workspace/pins`) — mất quyền là mất mục, không có bản
  sao lệch.
- **Không chọn**: kiến trúc connector/macro và kênh SSE riêng của bản thử trước (PR #26): thêm một tầng hạ tầng cho nhu cầu
  mà hỏi lại định kỳ 30 giây đã đáp ứng.
- **Căn cứ**: một nguồn sự thật cho quyền (các hàm phạm vi sẵn có), cấu hình cá nhân tách khỏi nghiệp vụ nên hỏng cấu hình
  không ảnh hưởng số liệu.

## D-031 · 2026-11-13 · Giấy note là thư riêng giữa người gửi và người nhận; nhắc việc của hệ thống không lưu bảng

- **Chọn**: note người gửi (`DeskNote`, `DeskNoteRecipient`, `DeskNoteReply`) chỉ tác giả và người nhận đọc được — kể cả
  quản trị viên cũng không đọc note của người khác; nhật ký chỉ ghi siêu dữ liệu, không ghi nội dung. Ai gửi được cho ai
  theo bậc: chuyên viên → cùng phòng, lãnh đạo, Chánh Văn phòng; trưởng phòng → thêm cả phòng mình và trưởng phòng khác;
  lãnh đạo, Chánh Văn phòng, quản trị → bất kỳ ai, một phòng, một vai trò hoặc toàn cơ quan. Giới hạn 30 note và 60 trả lời
  mỗi giờ cho một người.
- **Chọn**: "note hệ thống" (thiếu báo cáo, có nguy cơ, nhiệm vụ đến hạn, chờ giải trình, chờ duyệt…) là kết quả tính từ
  dữ liệu chỉ tiêu tại thời điểm xem, không tạo bản ghi; "Ẩn đến mai" lưu trên thiết bị.
- **Căn cứ**: note là kênh nhắc việc cá nhân chứ không phải văn bản giao việc — việc chính thức vẫn là chỉ tiêu, nhiệm vụ,
  chỉ đạo có nhật ký. Nhắc việc tính trực tiếp thì việc xong là giấy tự biến mất, không phải dọn.

## D-032 · 2026-11-13 · Ứng dụng công vụ là danh mục liên kết do quản trị viên khai báo; số trên biểu tượng lấy từ JSON công khai

- **Chọn**: bảng `WorkApp` (tên, địa chỉ, biểu tượng, nhóm, công dụng, đối tượng theo vai trò HOẶC phòng, thứ tự, ẩn/hiện).
  Hệ thống chỉ mở liên kết sang phần mềm khác, không đăng nhập hộ. Huy hiệu số: ứng dụng nội bộ lấy từ IOC theo quyền; ứng
  dụng ngoài khai báo một địa chỉ JSON HTTPS công khai, máy chủ gọi hộ qua lớp chống SSRF (chặn địa chỉ nội bộ, chuyển
  hướng, phản hồi nén/quá cỡ), lưu tạm 5 phút cả khi lỗi; lỗi thì chỉ ẩn con số.
- **Không chọn**: lưu tài khoản/mật khẩu phần mềm khác hoặc RPA đăng nhập hộ — rủi ro bảo mật vượt quá lợi ích "thấy con số".
- **Câu hỏi mở**: khi các phần mềm của tỉnh có API xác thực (SSO), huy hiệu cần thêm cơ chế uỷ quyền theo người dùng.

## D-033 · 2026-11-13 · Lịch làm việc của lãnh đạo: dòng lịch có cấu trúc theo tuần, kèm tệp đã ký; công khai theo tuần và theo dòng

- **Bối cảnh**: G-40 — người dân cần xem lịch làm việc của lãnh đạo UBND; đề xuất ban đầu là tải tệp lịch lên như văn bản.
- **Chọn**: mỗi tuần một `WorkSchedule` (thứ Hai là khoá) gồm các `WorkScheduleEntry` (ngày, buổi/giờ, nội dung, lãnh đạo
  chủ trì, địa điểm, thành phần, có công khai không) và tuỳ chọn một tệp PDF lịch đã ký. Văn phòng, văn thư, lãnh đạo, quản
  trị lập lịch; mọi cán bộ xem. Trang công khai chỉ nhận tuần đã bấm công khai và chỉ các dòng được đánh dấu công khai —
  máy chủ lọc, không trả mã bản ghi hay ghi chú nội bộ.
- **Căn cứ**: dòng lịch có cấu trúc mới đưa được vào "Hôm nay · Ngày mai" của Bàn làm việc, đọc tốt trên điện thoại và
  tách được cuộc họp nội bộ khỏi bản công khai; tệp PDF giữ giá trị pháp lý của bản đã ký.

## D-034 · 2026-11-13 · Mã khôi phục mật khẩu qua tin nhắn: cổng SMS HTTP tuỳ chọn, số điện thoại do quản trị viên khai báo

- **Chọn**: giữ luồng mã một lần sẵn có (HMAC, 10 phút, 5 lần thử, không lộ tài khoản có tồn tại hay không) và thêm kênh
  tin nhắn gọi một cổng SMS HTTP bất kỳ qua biến môi trường (`SMS_GATEWAY_URL`, `SMS_GATEWAY_TOKEN`, `SMS_GATEWAY_BODY`,
  `SMS_OTP_TEMPLATE`). Chưa khai báo thì màn Quên mật khẩu không hiện lựa chọn tin nhắn. Thêm trần 5 yêu cầu tin nhắn mỗi
  giờ cho một tài khoản. Số di động thuộc hồ sơ tài khoản và chỉ quản trị viên sửa được, như email công vụ.
- **Căn cứ**: hệ thống không ràng buộc nhà mạng; người dùng không tự đổi được nơi nhận mã nên chiếm phiên đăng nhập không
  dẫn tới chiếm tài khoản.

## D-035 · 2026-11-14 · Nhiệm vụ của văn bản chỉ đạo là chỉ tiêu loại Nhiệm vụ; mỗi văn bản chỉ đạo là một bộ loại TASK

- **Bối cảnh**: G-10…G-16 — quản lý chương trình công tác, thông báo kết luận, kế hoạch; phân rã thành việc giao cho phòng;
  xem "tháng này phòng phải làm gì"; thống kê việc thực hiện.
- **Chọn**: không dựng hệ thống nhiệm vụ riêng. Mỗi văn bản chỉ đạo là một `Framework(kind=TASK)` có loại văn bản, số ký
  hiệu, ngày ban hành và tệp trong Kho văn bản; mỗi việc là một `Target` loại TASK (mức giao 100 %, một hạn hoàn thành, không
  có kỳ báo cáo định kỳ). Nhờ vậy nhiệm vụ dùng lại nguyên hồ sơ, báo cáo kết quả, minh chứng, duyệt, chỉ đạo, giải trình,
  dòng thời gian và nhắc hạn của chỉ tiêu. Nhiệm vụ gắn được với một chỉ tiêu (`relatedTargetId`) để hồ sơ chỉ tiêu thấy
  lãnh đạo đã chỉ đạo, thúc đẩy bằng những văn bản nào.
- **Quy ước thống kê**: tháng thống kê là tháng đến hạn; "đúng hạn" tính theo ngày nộp báo cáo 100 % đã được duyệt (không
  tính thời gian chờ duyệt vào lỗi của người làm); ngày trễ bình quân tính trên việc hoàn thành trễ, việc còn quá hạn đếm riêng.
- **Căn cứ**: một cơ chế trách nhiệm cho cả chỉ tiêu và nhiệm vụ; ít mã, ít chỗ lệch quyền.

## D-036 · 2026-11-14 · "Người phân việc" là thiết lập của địa phương: Lãnh đạo UBND hoặc Chánh Văn phòng

- **Bối cảnh**: G-12 — ở Lái Thiêu Chánh Văn phòng phân việc cho các phòng; nơi khác do lãnh đạo UBND phân.
- **Chọn**: `SystemSetting.dispatchMode` = `LEADER` (mặc định) hoặc `OFFICE`. Ở chế độ `OFFICE`, trưởng phòng của phòng loại
  Văn phòng được tạo văn bản chỉ đạo, giao việc cho mọi phòng và duyệt đề xuất chỉ tiêu liên phòng (không tự duyệt đề xuất
  của mình). Quyền phân việc **không** kèm quyền báo cáo thay chuyên viên hay giao chuyên viên thay trưởng phòng. Người phân
  việc và thời điểm được ghi trên từng nhiệm vụ, từng đề xuất. Mọi nơi cần biết ai là người phân việc đều gọi `dispatch.ts`.
- **Căn cứ**: D-009 — khác biệt giữa các địa phương là cấu hình, không phải mã riêng.

## D-037 · 2026-11-14 · Quyền xem tách khỏi quyền ghi; lãnh đạo không ghi số liệu

- **Bối cảnh**: G-23 (cán bộ xem được chỉ tiêu phòng khác, không sửa) và G-24 (lãnh đạo chỉ xem và duyệt; số chưa đúng thì
  trả cho chuyên viên cập nhật lại).
- **Chọn**: hai hàm phạm vi riêng — `resolveReadDepartmentScope` cho mọi truy vấn đọc, `resolveDepartmentScope` cho thao tác
  ghi. Thiết lập `crossDepartmentView` (bật mặc định) cho chuyên viên, trưởng phòng, người xem đọc toàn địa phương; công tắc
  "Phòng tôi / Toàn địa phương" mặc định là phòng mình. Việc của tôi, hàng chờ duyệt, số việc cần xử lý vẫn theo phạm vi công
  việc. Vai trò `LEADER` bị chặn gửi báo cáo, nhập Excel và sửa kho dữ liệu; `ADMIN` vẫn ghi nhận số liệu ban đầu và được
  ghi rõ "Quản trị ghi nhận".
- **Chọn**: "Yêu cầu cập nhật lại" trên báo cáo đã duyệt — bản cũ giữ hiệu lực và số chính thức không đổi cho tới khi bản
  thay thế của cùng kỳ được duyệt; toàn bộ lịch sử được giữ.
- **Căn cứ**: người duyệt không đồng thời là người nhập; số chính thức không bao giờ rơi vào trạng thái "đang sửa".

## D-038 · 2026-11-14 · Chỉ tiêu được nhiều văn bản giao: liên kết theo nhóm, không gộp bản ghi

- **Bối cảnh**: G-21 — Thành phố giao một mức, Đảng uỷ phường giao cao hơn một nấc; AI chỉ phát hiện và báo, người có thẩm
  quyền quyết định; sau khi xử lý phải thấy cả hai văn bản.
- **Chọn**: các chỉ tiêu cùng nội dung ở những bộ khác nhau được đặt chung `linkGroupId`. Mỗi chỉ tiêu giữ nguyên mức giao,
  văn bản giao và tiến độ riêng; báo cáo đã duyệt của một chỉ tiêu được **đồng bộ** sang các chỉ tiêu cùng nhóm (bản đồng bộ
  trỏ về báo cáo gốc, minh chứng không sao chép). Hệ thống chỉ **gợi ý** cặp trùng (cùng mã chuẩn hoặc tên tương đồng, cùng
  năm, đơn vị); liên kết, bỏ qua, bỏ liên kết đều do người có quyền bấm và có nhật ký. Chỉ liên kết chỉ tiêu nhập tay, không
  có chỉ tiêu con, cùng tần suất và chiều đánh giá; nhiệm vụ của văn bản chỉ đạo không tham gia.
- **Không chọn**: gộp thành một bản ghi nhiều mức giao — mất khả năng báo cáo riêng theo từng văn bản và khó tương thích với
  báo cáo hai cấp giao của nhánh xử lý văn bản.
- **Căn cứ**: nhập một lần, hai văn bản đều có số; đánh giá đạt/không đạt theo đúng mức của từng cấp giao.

## D-039 · 2026-11-14 · Dự báo khả năng không đạt: hồi quy logistic thuần TypeScript, nói rõ khi chưa đủ dữ liệu

- **Bối cảnh**: G-26 — đề tài cần AI dự đoán khả năng trễ của chỉ tiêu; dữ liệu các kỳ cũ sẽ được cung cấp sau.
- **Chọn**: mô hình hồi quy logistic có chuẩn hoá và điều chuẩn L2, viết bằng TypeScript chạy ngay trong API (không thêm
  dịch vụ Python). 17 đặc trưng lấy từ dữ liệu trách nhiệm sẵn có: mức đạt so với thời gian đã qua, xu hướng các kỳ gần,
  tỷ lệ báo cáo trễ/thiếu, số lần trả lại, chuyển việc, giải trình đang mở, số ngày chưa giao người… Mẫu huấn luyện dựng tại
  các mốc 25/50/65/80 % thời gian của những chỉ tiêu đã kết thúc và **không đọc dữ liệu sau mốc**; tách tập kiểm tra theo
  nhóm chỉ tiêu. Giá trị cuối kỳ ngoại suy theo nhịp thực hiện, kèm khoảng dự báo từ phần dư.
- **Trung thực về dữ liệu**: dưới 40 mẫu, 12 nhóm hoặc thiếu một lớp thì dùng hệ số tiên nghiệm và ghi rõ "chưa đủ dữ liệu";
  lịch sử nhập để huấn luyện nằm ở bảng riêng (`ForecastHistory`), không đụng số vận hành; dữ liệu mô phỏng mang cờ
  `simulated` và mọi màn hình, tệp xuất đều ghi nguồn. Bộ mẫu hiện là mô phỏng — chỉ số đánh giá chưa nói lên độ chính xác
  trên số liệu thật.
- **Phạm vi**: chỉ dự báo chỉ tiêu kế hoạch và chấm điểm; chỉ tiêu thống kê không có mức giao, nhiệm vụ chỉ có xong/chưa
  xong nên theo dõi bằng hạn.
- **Câu hỏi mở**: cần lịch sử thật của địa phương để hiệu chuẩn và đánh giá lại trước khi dùng xác suất cho quyết định.

## D-028 · 2026-11-15 · Máy hết RAM thì lượt trích xuất báo lỗi, không trả bản thiếu từ bộ luật

- **Bối cảnh**: VB-2026-0009 (16 trang) trên máy 16 GB còn dưới 2 GB trống: Ollama trả 500 "out-of-memory during startup"
  cho cả 23/23 đoạn, worker chuyển hết sang bộ luật dự phòng và hoàn tất sau 86 giây với 43 dòng (17/37 chỉ tiêu Điều 3).
  Ghi chú của lượt có nói "Qwen lỗi ở 23/23 đoạn" nhưng kết quả trông như một lượt đã xong.
- **Chọn**: `OllamaOutOfMemoryError` (nhận theo nội dung lỗi của Ollama) là lỗi của cả lượt như `OllamaModelMissingError`:
  dừng, không ghi đè đề xuất cũ, báo "Máy không đủ RAM để nạp model…". Đoạn đã đọc xong vẫn nằm trong bộ nhớ theo đoạn
  nên lượt chạy lại không mất công.
- **Chưa làm**: lỗi khác của Qwen ở mọi đoạn (hết giờ, 500 khác) vẫn dùng bộ luật như cũ và chỉ ghi chú.

## D-029 · 2026-11-16 · Đề mục phần chỉ tiêu phải gọi tên "chỉ tiêu", "mục tiêu" ở đầu đề mục

- **Bối cảnh**: luật bỏ dòng nhắc lại (D-027) không có tác dụng trên VB-2026-0009…0011. Đoạn nhắc lại nằm dưới "Điều 4. Một
  số nhiệm vụ, giải pháp chủ yếu > 1. Huy động… bảo đảm mục tiêu tăng trưởng… > 1.1. Thu, chi ngân sách"; chữ "mục tiêu" nằm
  sâu trong đề mục con làm `sectionKind` xếp cả đoạn vào phần chỉ tiêu, nên hai dòng bị coi là cùng phần.
- **Chọn**: chỉ coi là đề mục phần chỉ tiêu khi "chỉ tiêu", "mục tiêu", "kết quả cần đạt" đứng trong 6 từ đầu của đề mục.
  Ảnh hưởng cả ba chỗ dùng `sectionKind`: lọc đoạn chặt ở phần nhiệm vụ, cờ "có thể là nhiệm vụ", và luật bỏ dòng nhắc lại.
- **Rủi ro**: đề mục phần chỉ tiêu viết dài ("2. Về kinh tế - xã hội, phấn đấu đạt các chỉ tiêu sau") giờ theo đề mục cha.

## D-040 · 2026-12-02 · Kho văn bản hiện bản gốc cho mọi định dạng; chữ đã đọc trình bày theo cấu trúc

- **Bối cảnh**: ở Xác minh trích xuất (DL-04), văn bản Word và ảnh chỉ có phần chữ thô, xuống dòng thưa, đọc dài và khó
  đối chiếu; người dùng yêu cầu nội dung phải hiển thị trực quan, bỏ đoạn giải thích dài trên giao diện.
- **Chọn**: chế độ `Bản gốc` cho PDF (pdf.js, như cũ), Word (thư viện `docx-preview`, Apache-2.0, chỉ tải khi mở văn bản
  Word) và ảnh chụp. Chọn một đề xuất thì đoạn chứa câu trích được tô khung và cuộn tới giữa khung xem, không kéo cả trang.
  `Chữ đã đọc` nhận đề mục, mục đánh số, dòng chi tiết của mục, nối dòng bị ngắt giữa câu và hiện các dòng có ô cách nhau
  bằng tab (Excel, bảng) thành bảng.
- **An toàn**: tệp Word là nội dung không đáng tin — không dựng khối HTML nhúng (altChunk), chỉ giữ liên kết http(s),
  mailto và liên kết nội bộ, mở ở thẻ mới; ảnh nhúng dùng data URL, nằm trong chính sách CSP sẵn có.
- **Không chọn**: chuyển Word sang PDF ở máy chủ (cần LibreOffice trong image API, nặng thêm vài trăm MB).

## D-041 · 2026-12-05 · Cảnh báo sớm theo ngoại suy nhịp độ; xác suất của mô hình phân loại là thông tin bổ sung

- **Bối cảnh**: D-039 xếp chỉ tiêu theo xác suất của hồi quy logistic, nhưng chưa có lịch sử thật để huấn luyện và đánh
  giá mô hình. Giá trị cuối kỳ ngoại suy theo nhịp bình quân từ đầu năm và coi số liệu là của thời điểm xem dự báo; chỉ
  tiêu càng thấp càng tốt dạng đếm (số vụ) bị xử lý như tỷ lệ nên không thấy nguy cơ vượt mức trần. Nguyên tắc đánh giá
  của mô-đun: mô hình phức tạp chỉ được dùng để quyết định khi vượt cả quy tắc ngưỡng cố định và ngoại suy nhịp độ.
- **Chọn**:
  - Dạng chuỗi: lũy kế (tiền, số người, số vụ…) hoặc mức (đơn vị tỷ lệ, phần trăm, điểm, bình quân, có dấu "/"; chỉ tiêu
    chấm điểm). Khi đã có từ hai kỳ, kỳ đầu mới qua ít thời gian mà giá trị đã xấp xỉ kỳ gần nhất thì coi là mức.
  - Số liệu có hiệu lực đến hết kỳ báo cáo, không muộn hơn lúc gửi.
  - Lũy kế: ŷ_T = y_t + r(T − t), r là mức tăng bình quân mỗi tháng của 3 tháng gần nhất (một kỳ thì tính từ đầu kỳ giao);
    khoảng dự báo 95% theo phương pháp trôi (biến động mức tăng các kỳ cộng sai số ước lượng nhịp độ), cần từ 3 kỳ.
    Mức: xu hướng tuyến tính khi có từ 2 kỳ, khoảng dự báo từ phần dư với giá trị t đúng bậc tự do; một kỳ thì giữ mức
    hiện tại và không khẳng định xu hướng.
  - Cảnh báo sớm ba mức `Dự báo không đạt`, `Cần theo dõi`, `Dự báo đạt`: so giá trị dự báo cuối kỳ và khoảng dự báo với
    mức giao theo chiều đánh giá; chỉ tiêu dạng mức mới có một kỳ mà chưa đạt chỉ ở mức `Cần theo dõi`. Danh sách dự báo,
    Trung tâm điều hành (khối Cảnh báo sớm), Trình chiếu (trang Chỉ tiêu cần can thiệp), Danh mục chỉ tiêu (cột, bộ lọc),
    hồ sơ, tệp Excel và Jarvis xếp theo cảnh báo trước, xác suất sau; nơi nào có dự báo cũng ghi phương pháp.
  - Xác suất của mô hình phân loại (D-039) giữ nguyên cách tính, hiển thị cạnh cảnh báo kèm nguồn mô hình.
- **Không đổi**: tình trạng chính thức của chỉ tiêu; cảnh báo chỉ để tham khảo.
- **Công cụ**: `apps/api/src/forecast/trial-cli.ts` chạy thử dự báo trên tệp CSV số liệu thực hiện bằng đúng các hàm của
  API, không cần cơ sở dữ liệu; tệp số liệu để ngoài repo. Cột thực tế cuối kỳ dùng để đối chiếu dự báo đã chốt.
- **Câu hỏi mở**: khai báo dạng chuỗi trên từng chỉ tiêu thay cho quy tắc theo đơn vị. Với chỉ tiêu càng thấp càng tốt
  dạng trần lũy kế, quy tắc tình trạng hiện ghi `Hoàn thành` ngay khi số thực hiện chưa vượt trần, dù kỳ giao chưa kết
  thúc; chạy thử trên số liệu 9 tháng 2026 có trường hợp như vậy trong khi dự báo cuối năm vượt trần — cần quyết định
  riêng. Holt/ETS khi chuỗi đủ 6–8 kỳ.

## D-042 · 2026-12-18 · Kết nối dữ liệu ngoài: nguồn gắn với bảng của Kho dữ liệu, dùng chung đường nhập Excel, bí mật nằm ngoài CSDL

- **Bối cảnh**: theo QĐ 106/2026/QĐ-UBND, dữ liệu dùng chung của Thành phố đi qua LGSP; đơn vị khai thác dùng tài khoản
  kết nối được cấp và gọi API đại diện bằng access token. Các nguồn trả JSON hoặc XML (có nguồn kèm chữ ký số). Phường chưa
  có tài khoản; cần dựng sẵn để khi được cấp chỉ phải khai báo cấu hình. Trước đây số liệu của Kho dữ liệu chỉ vào bằng
  nhập tay và nhập Excel.
- **Phương án**: (a) bộ đồng bộ riêng cho từng nguồn, viết mã theo đặc tả; (b) dịch vụ ETL ngoài (Airbyte, NiFi…) ghi
  thẳng vào CSDL; (c) một nguồn kết nối khai báo được gắn với mỗi bảng, dữ liệu đi qua đúng đường nhập Excel.
- **Chọn**: (c). Ba loại nguồn LGSP, API trực tiếp, tệp; ánh xạ trường nguồn → cột lưu cùng nguồn (`DatasetConnector`);
  đọc XML bằng `saxes` (MIT, không phụ thuộc, từ chối DOCTYPE); tách bước kiểm tra, ghi của nhập Excel thành
  `checkRecords`, `writeRecords` dùng cho cả hai. Lịch suy từ `Chu kỳ cập nhật` của bảng; mỗi lượt ghi `ConnectorRun`.
  Bí mật đọc từ biến môi trường `CONNECTOR_<MÃ>_<TRƯỜNG>` (bản Docker nạp từ `.env.connectors`), CSDL chỉ giữ mã tài
  khoản. Máy chủ nội bộ hoặc http phải có trong `CONNECTOR_ALLOWED_HOSTS`. Dòng do nguồn ghi mang `sourceRunId`,
  `sourceKey` và chỉ đọc; khi nguồn có cột khoá, dòng nhập tay cùng khoá được nguồn nhận về để một kỳ không có hai dòng.
- **Không chọn**: (a) — mỗi nguồn một đoạn mã, chưa có đặc tả để viết; (b) — thêm một hệ thống phải vận hành, ghi thẳng
  vào bảng thì bỏ qua kiểm tra từng dòng, khoá `version`, nhật ký hệ thống và tính lại chỉ tiêu.
- **Căn cứ**: số liệu từ nguồn và từ Excel chịu cùng một quy tắc; cấu hình đổi được trên giao diện khi có đặc tả; lộ CSDL
  hay bản sao lưu không lộ mật khẩu của tài khoản kết nối. Chi tiết: [kết nối dữ liệu ngoài](ket-noi-du-lieu.md).
- **Câu hỏi mở**: kiểm tra chữ ký số XML (XML-DSig) khi có chứng thư và quy định của từng dịch vụ; token giữ trong bộ nhớ
  từng tiến trình API.

## D-043 · 2026-12-02 · Ngưỡng cỡ chữ, bộ lọc hai tầng, ưu tiên cảnh báo và kiểm tra tương phản giao diện

- **Bối cảnh**: rà soát giao diện `apps/web` sau khi hoàn tất phần lớn góp ý G-30…G-34 (`docs/requirements/06-ke-hoach-giao-dien.md`).
- **Chọn**:
  - **Cỡ chữ Bàn làm việc**: đặt ngưỡng tối thiểu `11px` cho nhãn phụ, thời gian, chú thích và `12px` cho nội dung có nghĩa đọc (`workspace.css`, `desk.css`); gom toàn bộ màu sáng/tối của Bàn làm việc về biến `--ws-*` ở một chỗ, bỏ khối ghi đè ở cuối tệp.
  - **Bộ lọc Danh mục chỉ tiêu**: giữ 4 bộ lọc chính (Tìm kiếm, Năm, Phòng ban, Tình trạng) trên thanh chính để vừa một dòng ở 1366px; đưa các lọc phụ vào nút **Bộ lọc khác** kèm hàng chip lọc và nút **Đặt lại**, giữ nguyên tham số URL cũ.
  - **Trung tâm điều hành**: đưa hàng Cảnh báo/Việc bị treo + Hoạt động gần đây lên ngay dưới hàng đầu để lãnh đạo thấy điểm nóng ngay khi mở trang.
  - **Menu & Tìm nhanh**: `useCounts()` dùng lại `/workspace/briefing` cho `Việc của tôi` và `Đề xuất chỉ tiêu`; `CommandPalette` (`Ctrl K`) thêm nhóm Văn bản chỉ đạo và 5 mục mở gần nhất trong `localStorage` (bọc `try/catch`).
  - **Màu chủ đạo ở Thiết lập**: cảnh báo khi độ tương phản chữ trắng trên màu đã chọn dưới `4,5:1` và gợi ý màu đậm hơn, không tự ý đổi màu địa phương chọn.
- **Không chọn (để sau)**: dạng thẻ thay bảng trên điện thoại, thu gọn menu theo từng nhóm, control bar trình chiếu, skeleton riêng theo trang, tìm kiếm trang công khai, chế độ lưới giấy note — chưa có góp ý thực tế từ người dùng để bù chi phí bảo trì giao diện song song.

## D-044 · 2026-12-03 · Đo model trích xuất trước/sau huấn luyện ở mức model, trên cùng đoạn và cùng prompt

- **Bối cảnh**: `qwen3-chitieu:v2-fix` (LoRA trên Qwen3-4B-Instruct-2507) đang chạy production nhưng chưa có số đo so với
  model gốc; tài liệu còn ghi "chưa fine-tune". Đo qua cả quy trình (chạy lại trích xuất trong CSDL) lẫn cả bước hậu xử lý,
  bộ đọc bảng, luật bổ khuyết nên không tách được phần đóng góp của model.
- **Chọn**: `scripts/eval-extraction-model.ts` gửi **cùng các đoạn** (chia lại bằng bộ chia đoạn hiện tại, qua cùng cổng lọc
  của worker), **cùng prompt và schema**, cùng bước làm sạch `sanitizeLlmIndicators` cho từng model, chấm bằng
  `scoreExtraction` (thêm trường chiều đánh giá). Không chấm nhóm/lĩnh vực vì do worker quyết định theo đề mục. Lưu đầu ra
  thô từng đoạn để chạy lại (`--resume`) và để soi lỗi.
- **Bộ đề**: `model-real-v1` (QĐ 015 mẫu, đáp án người soạn; Điều 3 dự thảo 01 theo QĐ 333, đáp án Claude soạn **cần người
  rà**) và `model-synth-v1` (tổng hợp giữ riêng, D-045). Văn bản trong bộ đề không được đưa vào dữ liệu huấn luyện.
- **Giới hạn**: dự thảo 01 dựng theo bố cục QĐ 333 nên có thể gần dữ liệu huấn luyện v2; dữ liệu và tham số huấn luyện v2
  không có trong kho mã.

## D-045 · 2026-12-03 · Dữ liệu huấn luyện tổng hợp theo bố cục QĐ 333, dựng qua bộ chia đoạn production

- **Bối cảnh**: văn bản thật có đáp án ít; gán nhãn tay tốn công; dùng model lớn gán nhãn thì nhãn mang lỗi của model đó.
- **Chọn**: `scripts/generate-training-data.ts` dựng văn bản (trang + phần tử như ocr-service) từ ngân hàng 70 chỉ tiêu, 5
  nhóm có thành phần, nhiều cách viết mức (≥, khoảng, khoảng giá trị, giảm còn dưới, xếp hạng), cả trường hợp khó (số liệu
  năm trước, cột thực hiện, câu ra lệnh cho AI, bảng mất hàng tiêu đề); nhãn biết sẵn khi dựng, câu trích kiểm tra nguyên
  văn. Đoạn gửi model đi qua **đúng** `chunkStructuredPages` và cổng lọc của worker; JSON đáp án theo thứ tự khoá của
  grammar Ollama. Tập kiểm tra giữ riêng phường, 11 chỉ tiêu, 1 nhóm, 7 cách viết.
- **Ràng buộc dùng**: dữ liệu tổng hợp không quá khoảng một nửa tổng số mẫu khi trộn với dữ liệu thật; điểm trên tập tổng
  hợp không thay được điểm trên văn bản thật.
- **Kèm**: `scripts/export-training-data.ts` xuất mẫu thật từ đoạn đã duyệt hết (đề xuất đã duyệt với giá trị sau khi sửa,
  bỏ đề xuất bị loại), tách train/test theo văn bản; thư mục xuất nằm trong `.gitignore`.

## D-046 · 2026-12-03 · Phần căn cứ đầu văn bản không làm câu đầu mục

- **Bối cảnh**: ở dự thảo 01 (VB-2026-0008), đoạn "Căn cứ Luật Tổ chức chính quyền địa phương…; Căn cứ Nghị quyết…" nằm ngay
  dưới đề mục gốc "ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH" nên bị nhận làm câu đầu mục và lặp thành dòng `[Đầu mục: Căn cứ…]`
  (khoảng 300 ký tự) ở **mọi** đoạn của Điều 3: tốn ngữ cảnh, và câu đầu mục không mang thông tin đơn vị chủ trì.
- **Chọn**: đoạn bắt đầu bằng "Căn cứ", "Theo đề nghị", "Xét đề nghị", "Xét tờ trình" không được nhận làm câu đầu mục.
- **Ảnh hưởng**: chữ của các đoạn đó đổi nên khoá bộ nhớ kết quả Qwen (D-021) đổi: văn bản cũ trích xuất lại sẽ gọi Qwen lại
  cho các đoạn này.

## D-047 · 2026-12-03 · Đo tỷ lệ người duyệt phải sửa từng trường, theo nguồn đề xuất

- **Bối cảnh**: trang Chất lượng chỉ đếm đề xuất "đã sửa", không biết sửa trường nào, của bước nào; không có thước đo độ
  chính xác trên văn bản thật ngoài đáp án soạn tay.
- **Chọn**: `GET /documents/quality` trả thêm `corrections`: trong đề xuất đã duyệt, tỷ lệ phải sửa từng trường trích xuất
  (tên, giá trị, cách ghi mức, đơn vị, số thứ tự, chiều, năm, kỳ báo cáo, hạn, phòng phụ trách, lĩnh vực) và tỷ lệ bị loại,
  chia theo nguồn (Qwen, đọc bảng, luật, biểu mẫu). Sửa khung chỉ tiêu, loại chỉ tiêu là phân loại, không tính.
- **Dùng**: so model trước/sau khi đổi trên dữ liệu thật sau một thời gian chạy; chọn đoạn cần đưa vào dữ liệu huấn luyện.

## D-048 · 2026-12-27 · Bỏ con số Qwen tự điền, sửa cách đọc số thập phân, sửa tên bị cụt

- **Bối cảnh**: chạy cả QĐ 333 gốc, "1,18 triệu tỷ đồng" bị đọc thành 118 mà không có cờ vì cách đọc kiểu Anh bỏ mọi dấu
  phẩy; câu không ghi số ("xuất khẩu tăng cao hơn nhập khẩu") bị điền 0%. So với PL1: tên PCI, PAPI cụt ở chữ "xếp", dòng 37,7% mất "Trung học phổ thông".
- **Chọn**: dấu chấm, phẩy chỉ là dấu phân nhóm khi theo sau đủ 3 chữ số. Bản ghi Qwen có giá trị mà câu trích không có chữ số,
  không nói con số bằng chữ thì bỏ, đếm vào `stats.droppedUnsupported`; con số vẫn có trong đoạn mà chưa bản ghi nào trích
  thì giữ (có thể câu trích bị cắt ngắn). Cắt cả cụm "xếp hạng" khỏi đuôi tên.
  Câu trích dạng "A … B 37,7%" mà tên chỉ là A thì tên thành "A — B". Đối tượng đứng sau tỷ lệ ("58% lực lượng lao động
  trong độ tuổi") mà tên không nhắc thì gắn cờ `ten_chi_tieu`, không tự ghép.

## D-049 · 2026-12-18 · Tách dịch vụ hỏi đáp thủ tục hành chính

Giữ mã tra cứu và mô hình trong dịch vụ Python riêng để tái sử dụng quy trình nạp tài liệu, thư viện embedding và ChromaDB. Một worker giữ kho cục bộ. Web gọi qua NestJS để dùng chung cơ chế giới hạn theo IP, kiểm tra dữ liệu và yêu cầu đăng nhập khi phân loại phản ánh.

Kho vector và tài liệu nguồn nằm ngoài Git, cấu hình bằng `TTHC_DATA_DIR`. Đơn vị vận hành sao lưu, cập nhật và kiểm tra kho riêng với việc triển khai mã. Khi dịch vụ chưa sẵn sàng, trang công khai vẫn cung cấp kênh phản ánh.

## D-050 · 2026-12-23 · Thủ tục hành chính: lớp dữ liệu của phường trên dữ liệu quốc gia, mẫu tờ khai là dữ liệu, thay đổi có người rà

- **Bối cảnh**: trang tra cứu thủ tục đọc danh mục quốc gia đóng gói sẵn, đồng bộ bằng lệnh chạy tay, tờ khai viết cứng trong mã.
  Đo ngày 23/12/2026: 41% trong 140 câu hỏi đời thường cho đúng thủ tục ở vị trí đầu, 36% không ra kết quả; 679 trong 1.099
  thủ tục cấp xã là của tỉnh khác; kho văn bản có 327 trong 447 số nghị định năm 2026 mà không có cảnh báo. Dữ liệu quốc gia
  ghi UBND cấp xã chứng thực giao dịch, trong khi Quyết định 21/2026/QĐ-UBND đã chuyển việc này của phường Lái Thiêu sang tổ
  chức hành nghề công chứng từ 27/04/2026.
- **Phương án**: (a) giữ danh mục quốc gia, cải thiện từ điển tìm kiếm; (b) chép danh mục thành bản riêng của phường và biên tập
  trực tiếp; (c) giữ nguyên bản công bố, phủ một lớp dữ liệu của phường lên trên.
- **Chọn**: (c). Bốn lớp: bản công bố, lớp của phường, mẫu tờ khai, văn bản; mỗi lớp gồm phần gốc trong ảnh Docker và phần
  thay đổi trong PostgreSQL. Bản công bố mới hiện ngay vì là nguồn chính thức; phần do phường soạn gắn "đang cập nhật" đến khi
  có người rà. Tìm kiếm chạy song song từ khoá và theo nghĩa trên cách gọi đời thường, gộp bằng RRF; thiếu mô hình thì chỉ dùng
  từ khoá. Mẫu tờ khai là khai báo JSON kèm tệp Word lấy từ Công báo, điền trên trình duyệt.
- **Không chọn**: (a) — không sửa được nơi nhận sai và thủ tục của tỉnh khác; (b) — phường không có thẩm quyền sửa thủ tục do bộ,
  Thành phố công bố (Nghị định 385/2026, Điều 16), và mỗi lần nguồn đổi phải gộp tay.
- **Căn cứ**: cập nhật không phải dựng lại ảnh; quay lại bản trước bằng một thao tác; thêm tờ khai không sửa mã; dữ liệu tờ khai
  không rời máy người dân. Chi tiết: [nghiệp vụ](nghiep-vu-thu-tuc-hanh-chinh.md), [kiến trúc](kien-truc-thu-tuc.md).
- **Câu hỏi mở**: kết nối chính thức tới cơ sở dữ liệu quốc gia về thủ tục hành chính thay cho đọc phần công khai; địa chỉ, giờ
  làm việc, mức lệ phí của phường; chuyển mẫu hộ tịch theo Luật Hộ tịch 03/2026/QH16 trước 01/03/2027.

## D-051 · 2026-12-25 · Mười mẫu tờ khai viết bằng mã được theo dõi và khoá như mẫu khai báo; khoá mẫu không làm mất nội dung đang điền

- **Bối cảnh**: CT01, TK01 và tám mẫu hộ tịch có trước bộ máy khai báo, ánh xạ ô nằm trong mã của trang điền. Văn bản ban hành các mẫu này
  bị thay thế thì phần cập nhật không mở việc rà cho mẫu, người duyệt cũng không khoá được, dù đây là mẫu của các việc hằng ngày như
  khai sinh, kết hôn, cư trú.
- **Phương án**: (a) viết lại mười mẫu thành khai báo; (b) giữ nguyên trang điền, khai riêng số hiệu văn bản, phụ lục, thủ tục dùng mẫu để
  theo dõi và khoá; (c) khoá bằng cách phát hành bản mới của trang.
- **Chọn**: (b), ở `apps/api/data/mapped-forms.json`. Trang rà soát, việc rà và `ProcedureFormState` dùng chung cho cả hai loại. API chỉ nhắc
  tới mẫu ánh xạ khi mẫu đang ngừng dùng; không hỏi được trạng thái thì coi như ngừng. Trang điền kiểm lại lúc mở và lúc tạo tệp Word;
  mẫu ngừng dùng thì giữ nội dung đã điền để xem lại, nêu lý do, không tạo tệp Word.
- **Không chọn**: (a) — mười mẫu có phần điền riêng trong `forms/word.ts` (bảng thành viên của CT01, chỗ chấm của TK01), viết lại phải đối chiếu
  từng mẫu, nên làm dần khi mẫu thay đổi; (c) — chậm, phải dựng lại ảnh, bản nháp đang mở không biết mẫu đã ngừng.
- **Căn cứ**: người dân không nộp phải mẫu cũ; người đang điền không mất công. Tám mẫu hộ tịch sẽ được thay khi có thông tư hướng dẫn Luật
  Hộ tịch 03/2026/QH16.

## D-052 · 2026-12-27 · Bảng điều khiển vận hành đi kèm bản cài, chạy bằng PowerShell có sẵn của Windows

- **Bối cảnh**: hệ thống chạy trên máy Windows của phường, người vận hành không chuyên. Khởi động và dừng đã có tệp chạy riêng, nhưng sao lưu,
  khôi phục, đối chiếu migration và đổi nhánh vẫn là các lệnh Docker, Git gõ tay theo tài liệu; gõ sai một bước khôi phục là mất dữ liệu.
- **Phương án**: (a) giữ tài liệu hướng dẫn lệnh; (b) dùng công cụ quản trị container (Portainer, giao diện Docker Desktop); (c) một tệp
  `ioc.cmd` gọi `scripts/ioc.ps1`, chạy trên PowerShell 5.1 có sẵn.
- **Chọn**: (c). Khôi phục, đổi nhánh và áp migration đều tự sao lưu trước. Bản sao lưu được đọc lại ngay và ghi mã SHA-256. Khôi phục nạp vào
  một cơ sở dữ liệu tạm rồi mới thay; API không khởi động được thì trả lại dữ liệu cũ. Đổi nhánh báo trước migration nào sẽ chạy, migration
  nào nhánh đích không có. Mọi lệnh chỉ tác động bản cài trong thư mục chứa `ioc.cmd`.
- **Không chọn**: (a) — phụ thuộc vào việc gõ đúng thứ tự; (b) — phải cài thêm và cấp quyền Docker, không biết về migration và không kiểm bản sao lưu.
- **Căn cứ**: không cài thêm phần mềm; cú pháp, mã hoá tệp và mã thoát có kiểm thử tự động (`scripts/qa-workspace-launchers.test.ts`).
- **Câu hỏi mở**: sao lưu theo lịch và cất một bản ngoài máy chủ.

## D-050 · 2026-12-28 · Phạm vi từng phần việc trên nhánh `battle-wars`

- **Bối cảnh**: nhánh gộp ba phần việc. Phần xử lý văn bản và phần hỏi đáp mang theo thay đổi về quyền, chức danh, cách tính
  hoàn thành và cách hiển thị ở những màn hình không thuộc phần đó.
- **Chọn**: phần văn bản gồm kho văn bản, đọc OCR, trích xuất, đối chiếu bảng chỉ tiêu và mô hình. Phần hỏi đáp gồm hộp hỏi đáp
  thủ tục và gợi ý phân loại phản ánh. Mọi phần còn lại giữ như `dev/kien`: quyền của Quản trị, chức danh Trưởng phòng và Chánh
  Văn phòng, cách tính hoàn thành chỉ tiêu, cảnh báo, trang công khai, tìm nhanh, biểu mẫu phản ánh có chọn lĩnh vực.
- **Không áp dụng trên nhánh này**: báo cáo tổng kết theo Phụ lục 1 (D-026), các mục giao diện ngoài kho văn bản của D-043, màn
  hình quản lý kho hỏi đáp của D-049.
- **Quyền ở thao tác mới**: gộp đề xuất và duyệt bảng chỉ tiêu mở cho Quản trị, như quyền duyệt đề xuất sẵn có. Duyệt chuyển, tiếp
  nhận và chốt bảng đối chiếu vẫn theo vai trong luồng đối chiếu.
- **Gợi ý phân loại phản ánh**: người dân đã chọn lĩnh vực thì chỉ hiện gợi ý. Hệ thống chỉ điền sẵn khi người dân chọn `Nội dung khác`.
