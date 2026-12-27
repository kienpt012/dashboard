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

## D-048 · 2026-12-23 · Thủ tục hành chính: lớp dữ liệu của phường trên dữ liệu quốc gia, mẫu tờ khai là dữ liệu, thay đổi có người rà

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

## D-049 · 2026-12-25 · Mười mẫu tờ khai viết bằng mã được theo dõi và khoá như mẫu khai báo; khoá mẫu không làm mất nội dung đang điền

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

## D-050 · 2026-12-27 · Bảng điều khiển vận hành đi kèm bản cài, chạy bằng PowerShell có sẵn của Windows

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
