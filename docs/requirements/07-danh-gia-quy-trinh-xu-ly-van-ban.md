# Đánh giá quy trình xử lý văn bản (bản 2) và đề xuất bổ sung

Đối chiếu ngày 02/12/2026 giữa mã nguồn (`apps/api/src`, `services/ocr`) và tài liệu ([DECISIONS.md](../DECISIONS.md)
D-015…D-029, [kết quả thí nghiệm](../experiments/results.md), [bộ đề gold-v2](../../eval/gold-v2/README.md)).

## 1. Chức năng của từng khâu

| # | Khâu | Chức năng riêng | Kỹ thuật | Mã nguồn |
|---|---|---|---|---|
| 1 | Tiếp nhận | Nhận tệp, xác định định dạng thật bằng magic-byte (không tin MIME), chặn tệp trùng bằng SHA-256, cấp mã `VB-YYYY-NNNN`, tạo job đọc trong cùng giao dịch rồi trả lời ngay. | Luật | `documents.ts` |
| 2 | Đọc và nhận dạng chữ | Lấy chữ, bố cục (khung từng dòng/ô) và phần tử cấu trúc (đoạn, đề mục, bảng) từ PDF, Word, Excel, ảnh. Trang scan được làm thẳng, gỡ dấu đỏ, đọc bằng hai bộ OCR và gắn cờ `can_ra_soat` khi hai bộ lệch nhau hoặc âm tiết sai luật tiếng Việt. Dịch vụ lỗi thì dùng bộ đọc dự phòng. | **AI**: Docling/TableFormer, RapidOCR, VietOCR, PP-OCRv5; dự phòng pdf.js + Tesseract | `services/ocr`, `document-processing.ts`, `ocr-service.ts` |
| 3 | Nhận loại văn bản | Đọc số ký hiệu theo Nghị định 30/2020 và tên loại ở đầu văn bản để điền loại, số, ngày ban hành khi cán bộ để trống; chọn hồ sơ xử lý theo loại (bóc chỉ tiêu, nhiệm vụ hay cả hai). | Luật | `document-type.ts` |
| 4 | Chia đoạn theo cấu trúc | Cắt văn bản theo mục chứ không theo số ký tự; mỗi đoạn mang chuỗi đề mục, câu đầu mục, loại đoạn (văn xuôi/bảng/biểu mẫu), id phần tử nguồn. | Luật | `structured-chunking.ts` |
| 5 | Khoanh phần của địa phương | Với phụ lục giao cho nhiều xã, phường (PL2 QĐ 333, 336 trang), chỉ giữ các trang của địa phương mình. | Luật | `extraction-worker.ts` (`localitySection`) |
| 6 | Lọc đoạn | Bỏ đoạn không có chữ số, không có dấu hiệu chỉ tiêu, hoặc chỉ có số hiệu/ngày tháng; ở phần nhiệm vụ đòi chặt hơn. Giảm số lần gọi model. | Luật | `target-signal.ts`, `extraction-rules.ts` |
| 7a | Đọc bảng | Nhận vai trò cột theo hàng tiêu đề (STT, tên, đơn vị, kế hoạch, chủ trì…), lập mỗi hàng một bản ghi; bảng không có cột kế hoạch thì thành nhiệm vụ. | Luật (dựa trên bảng do AI dựng ở khâu 2) | `table-extraction.ts` |
| 7b | Trích chỉ tiêu từ văn xuôi | Gửi đoạn cho Qwen với schema JSON, temperature 0; JSON hỏng thì hỏi lại một lần, vá JSON bị cắt; nhớ câu trả lời theo đoạn; chạy song song khi model nằm trên GPU. | **AI**: Qwen3-4B (bản gốc hoặc fine-tune `qwen3-chitieu`) qua Ollama, prompt `extract-v4` | `extraction-llm.ts`, `ollama.ts` |
| 7c | Bóc nhiệm vụ từ văn xuôi | Câu giao việc có đơn vị chủ trì hoặc thời hạn thành đề xuất loại Nhiệm vụ. | Luật | `task-extraction.ts` |
| 7d | Dự phòng bằng luật | Chỉ chạy khi Qwen lỗi, hết giờ, tắt hoặc vượt trần số đoạn; mọi bản ghi ghi rõ lý do. Hết RAM, thiếu model thì dừng cả lượt. | Luật | `extraction-rules.ts` |
| 8 | Kiểm tra đủ mục | Đếm mục đánh số và hàng bảng có số liệu; mục chưa có đề xuất thì hỏi lại Qwen riêng phần đó; còn thiếu thì ghi chú cho người duyệt. Liệt kê con số mục tiêu chưa thuộc đề xuất nào. | Luật + **AI** (hỏi lại) | `extraction-completeness.ts` |
| 9 | Bỏ trùng, thứ tự, nhóm, lĩnh vực | Bỏ bản trùng do đoạn chồng lấn, cận khoảng, dòng nhắc lại; xếp theo vị trí trong văn bản; số thứ tự và nhóm lấy từ văn bản; lĩnh vực chuẩn theo đề mục rồi tới so nghĩa. | Luật + **AI** (bge-m3 so nghĩa lĩnh vực) | `extraction-worker.ts`, `extraction-structure.ts` |
| 10 | Đối sánh kho và danh mục | So từng đề xuất với chỉ tiêu đang có và danh mục mẫu: TRUNG / GẦN TRÙNG / MỚI, gợi ý mã chuẩn và đơn vị. | **AI**: bge-m3 + pgvector (Dice khi Ollama tắt) | `indicator-matching.ts` |
| 11 | Kiểm tra hợp lệ (B10) | 8 luật (cấu trúc, bám nguồn, đơn vị, miền giá trị, năm và hạn, tên, loại thông tin, chất lượng OCR) và luật nhất quán toàn văn bản; bỏ bản ghi Qwen bịa từ câu bên cạnh; chấm độ tin cậy. Chạy lại khi người duyệt sửa. | Luật | `extraction-validation.ts`, `extraction-scoring.ts`, `target-threshold.ts` |
| 12 | Ghi đề xuất và nguồn gốc | Lưu đề xuất kèm trang, câu trích, phần tử nguồn, model, phiên bản prompt, phương pháp. | — | `IndicatorCandidate`, `SourceAnchor` |
| 13 | Rà soát và duyệt | Người dùng đối chiếu câu trích trên PDF, sửa (ghi `editedFields`), xuất/nhập Excel khuôn PL1, trình; người có quyền duyệt, gộp vào chỉ tiêu có sẵn hoặc từ chối. Duyệt tạo chỉ tiêu qua cùng hàm với luồng tay. AI không bao giờ tự duyệt. Có thể duyệt hàng loạt qua Jarvis/Copilot (xem trước, xác nhận). | Người; **AI** ở Copilot | `candidates.ts`, `candidate-sheet.ts`, `copilot.ts`, `pages/documents/DocumentReview.tsx` |
| 14 | Truy vết nguồn | Từ hồ sơ chỉ tiêu mở đúng dòng trong văn bản gốc, tô sáng vùng chữ. | Luật | `source-anchor.ts`, `source-locator.ts` |
| 15 | Giám sát chất lượng | Thống kê theo văn bản: tỷ lệ OCR cần rà, đoạn Qwen lỗi, đề xuất bị gắn cờ theo luật, số đề xuất đã sửa. | — | `documents.ts` (`GET /documents/quality`) |

**Hạ tầng chung:** job nền theo mẫu outbox (claim `SKIP LOCKED`, lease, backoff, DEAD_LETTER, huỷ giữa chừng); không gửi dữ
liệu ra ngoài; nội dung văn bản là dữ liệu, không phải lệnh (chống prompt injection).

## 2. Thiếu sót

### 2.1. Bằng chứng đánh giá (ảnh hưởng lớn nhất khi bảo vệ)

1. **Số liệu công bố là của bản 1 trên dữ liệu tự soạn.** `experiments/results.md` chấm pipeline tháng 7 trên
   `dataset-v1` (5 tệp, 28 chỉ tiêu tổng hợp) và cho F1 = 1,00. Quy trình bản 2 (D-015…D-029) chưa có bảng kết quả tổng
   hợp; số đo nằm rải trong các quyết định ("29–30/30", "2/30 sai lĩnh vực"). `eval/gold-v2` mới có **một** đáp án
   (`qd015.json`). F1 = 1,00 trên 28 mẫu tự soạn dễ bị hội đồng coi là chưa đủ sức thuyết phục.
2. **Tài liệu mâu thuẫn về fine-tune.** `AI_MODEL_STRATEGY.md` mục 3 và `THESIS_CONTRIBUTION.md` ghi "chưa bắt đầu
   fine-tune", trong khi D-015, D-016, `eval/gold-v2/README.md` nói tới `qwen3-chitieu:v2` (train trên `van-ban-mau-232`
   và PL2 QĐ 333), và máy đang có `Modelfile`, `lora-chitieu-v2.zip`. `.env.example` vẫn dùng model gốc. Chưa có báo
   cáo huấn luyện (dữ liệu, cách tách tập, tham số LoRA, so với model gốc).
3. **Chưa có ablation**: chưa đo riêng đóng góp của từng thành phần (bộ đọc bảng, kiểm tra đủ mục, lọc đoạn, B10,
   fine-tune) nên khó trả lời câu hỏi "phần nào là AI, AI đóng góp bao nhiêu".
4. **Các ngưỡng chưa đo**: CER của VietOCR và ngưỡng gộp hai bộ OCR (D-015); ngưỡng bge-m3 0,95/0,85 cho trùng và
   0,45 cho lĩnh vực (D-015, D-017); tốc độ trên GPU (D-025).
5. **RQ4 (giảm công nhập liệu) chưa trả lời** dù đã có dữ liệu: `editedFields` được ghi khi sửa nhưng
   `GET /documents/quality` chỉ đếm số đề xuất đã sửa, không tính tỷ lệ sửa theo trường.
6. **RQ5 (Copilot) chưa có bộ câu hỏi chấm.**

### 2.2. Chức năng

7. **Chưa đọc số thực hiện từ báo cáo.** `CandidateKind.PROGRESS_UPDATE` có trong schema nhưng không có mã nào dùng
   (D-024: "báo cáo chưa cập nhật tiến độ vào chỉ tiêu đã có"). Đây là mắt xích nối văn bản với số liệu điều hành.
8. **Nhiệm vụ trong văn xuôi chỉ bóc bằng luật, chưa đo** (D-024). Văn bản chỉ đạo là tính năng lớn của bản 2 nhưng phần
   AI ở đây là yếu nhất.
9. **Qwen lỗi ở mọi đoạn vì lý do khác hết RAM/thiếu model** (hết giờ, lỗi 500) vẫn rơi về luật và kết thúc như một lượt
   bình thường (D-028 "chưa làm").
10. **Chỉ tiêu cha chưa tự nối khi duyệt** (`parentId`, D-017).
11. **Đánh giá đạt/không đạt theo ký hiệu ngưỡng** (">= 95", "70 - 75") chưa làm (D-019).
12. **Chưa có tra cứu kho văn bản theo nghĩa (RAG).** pgvector đã có nhưng chỉ dùng cho chỉ tiêu và danh mục
    (`IndicatorEmbedding`); đoạn văn bản chưa được nhúng, Jarvis chưa trả lời được "văn bản nào giao chỉ tiêu X" kèm trích dẫn.
13. **Chưa có vòng phản hồi về dữ liệu huấn luyện**: sửa của người duyệt (`editedFields`) và dòng OCR đã sửa không được
    gom thành dữ liệu train/đáp án (D-015 mục 4).
14. **Hàng đợi một luồng**: văn bản lớn chặn văn bản nhỏ phía sau (KNOWN_ISSUES 14).

## 3. Đề xuất, theo thứ tự ưu tiên

### Ưu tiên 1: trước khi bảo vệ (chủ yếu là đo và viết, ít mã)

| Việc | Cách làm | Kết quả để đưa vào báo cáo |
|---|---|---|
| Bộ đề gold-v2 đủ lớn | 8–10 văn bản **chưa dùng để train**, đủ loại: quyết định văn xuôi, phụ lục bảng PDF, Excel, scan, kế hoạch có nhiệm vụ. Đáp án do người soạn. | Bảng precision/recall/F1 và độ chính xác từng trường theo loại văn bản |
| Ablation | Chạy `scripts/score-extraction.mjs` cho: chỉ luật · Qwen gốc · Qwen fine-tune · pipeline đầy đủ · pipeline bỏ từng thành phần (bộ đọc bảng, kiểm tra đủ mục, B10). Đặt `EXTRACTION_LLM_CACHE_DAYS=0` khi đo thời gian. | Bảng đóng góp của từng thành phần |
| Báo cáo fine-tune | Dữ liệu train, cách tách train/test, tham số LoRA, số epoch, so model gốc với bản fine-tune trên gold-v2. Sửa `AI_MODEL_STRATEGY.md`, `THESIS_CONTRIBUTION.md` cho khớp. | Một mục riêng trong báo cáo; hết mâu thuẫn tài liệu |
| Tỷ lệ sửa theo trường (RQ4) | Mở rộng `GET /documents/quality`: từ `editedFields` của đề xuất đã duyệt tính % đề xuất không phải sửa và % sửa theo từng trường. | Con số "AI điền đúng X % trường, cán bộ chỉ sửa Y trường/chỉ tiêu" |
| Đo OCR | CER của VietOCR và Tesseract trên 20–30 trang scan có đáp án. | Bảng so sánh hai bộ đọc |

### Ưu tiên 2: chức năng làm tăng giá trị AI

- **Đọc số thực hiện từ báo cáo** (PROGRESS_UPDATE): khớp tên chỉ tiêu trong báo cáo với chỉ tiêu đang có bằng bge-m3,
  trích số thực hiện và kỳ báo cáo, tạo báo cáo số liệu chờ duyệt như luồng chuyên viên báo cáo. Đóng kín vòng
  "văn bản giao → số liệu thực hiện → cảnh báo, dự báo".
- **Báo lỗi rõ khi Qwen hỏng quá nửa số đoạn** (mở rộng D-028), thay vì kết thúc như lượt thường.
- **Đo bóc nhiệm vụ bằng luật** trên 2–3 kế hoạch thật có đáp án; dưới ngưỡng thì thử thêm lượt Qwen cho nhiệm vụ.

### Ưu tiên 3: hướng phát triển (ghi trong báo cáo, chưa cần làm)

- Tra cứu kho văn bản theo nghĩa có trích dẫn (nhúng `DocumentChunk`, tìm kết hợp toàn văn + vector).
- Vòng phản hồi: đề xuất đã sửa và dòng OCR đã sửa thành dữ liệu cho lần fine-tune sau.
- Tự nối chỉ tiêu cha khi duyệt; đánh giá đạt theo ký hiệu ngưỡng; hàng đợi ưu tiên văn bản nhỏ.

## 4. Mức độ ứng dụng AI khi trình bày trước hội đồng

### Điểm mạnh

- **AI nằm trong nghiệp vụ, không phải lớp trang trí**: OCR tiếng Việt, LLM trích xuất có cấu trúc, embedding đối sánh
  ngữ nghĩa, hồi quy logistic dự báo, agent có bước xem trước và xác nhận. Mỗi model có vai trò rõ.
- **Thiết kế có trách nhiệm**, hợp với cơ quan nhà nước: chạy cục bộ (không gửi văn bản ra ngoài), con người duyệt
  cuối cùng, truy vết tới từng câu trích, kiểm chứng câu trích chống bịa, suy giảm có kiểm soát khi model hỏng.
- **Có quá trình kỹ thuật thật**: mỗi thay đổi có bối cảnh, số đo trên văn bản thật và quyết định ghi lại
  (D-015…D-029). Đây là chất liệu tốt để trả lời câu hỏi "vì sao làm như vậy".
- **Chạy trên phần cứng phổ thông** (GPU 4 GB hoặc chỉ CPU): ràng buộc thực tế, có số đo.

### Câu hỏi hội đồng nhiều khả năng đặt ra

1. *"F1 = 1,0 trên 28 mẫu tự soạn có ý nghĩa gì?"* → cần bộ đề gold-v2 nhiều văn bản thật (ưu tiên 1).
2. *"Phần lớn là luật, vậy AI đóng góp bao nhiêu?"* → cần bảng ablation. Cách trình bày: hệ thống dùng AI ở chỗ AI
   mạnh (OCR, đọc văn xuôi, so nghĩa) và dùng luật ở chỗ cần tất định, kiểm chứng được (bảng có cấu trúc, kiểm tra hợp
   lệ), kèm số đo cho từng lựa chọn (D-016, D-022).
3. *"Có fine-tune không, tốt hơn model gốc bao nhiêu, có rò dữ liệu train sang tập chấm không?"* → cần báo cáo fine-tune
   và sửa mâu thuẫn tài liệu.
4. *"Dự báo được huấn luyện trên dữ liệu gì?"* → dữ liệu mô phỏng; hệ thống đã ghi rõ điều này (D-039). Nên nói thẳng
   và trình bày như năng lực sẵn sàng chờ dữ liệu thật.
5. *"Model 4B có đủ không?"* → ràng buộc phần cứng cấp xã và riêng tư, cùng số đo chất lượng trên văn bản thật.

### Nhận định

- **Về hệ thống và mức tích hợp AI**: ở mức khá đến tốt so với một đồ án tốt nghiệp. Độ sâu kỹ thuật, tính thực tế và
  cách xử lý rủi ro AI là điểm cộng rõ.
- **Về bằng chứng khoa học**: hiện là điểm yếu nhất. Nếu bổ sung được ưu tiên 1 (bộ đề thật, ablation, báo cáo
  fine-tune, tỷ lệ sửa), phần AI có cơ sở để được đánh giá tốt đến rất tốt. Nếu không, hội đồng dễ đánh giá
  "làm nhiều nhưng chứng minh ít".
- Kết quả cuối cùng còn tuỳ thành phần hội đồng: hội đồng thiên về kỹ thuật phần mềm sẽ chấm cao phần hệ thống; hội
  đồng thiên về AI/ML sẽ hỏi kỹ phần đánh giá và fine-tune.

## 5. Đã làm ngày 03/12/2026

| Mục ở §2 | Đã làm | Còn lại |
|---|---|---|
| 1. Bộ đề, 3. ablation (phần model) | `scripts/eval-extraction-model.ts`: đo nhiều model trên cùng đoạn, cùng prompt, cùng cổng lọc; báo cáo recall/precision/F1, độ đúng đơn vị, số thứ tự, ký hiệu kế hoạch, chiều đánh giá, JSON hỏng, câu trích không khớp, giây/đoạn (D-041). Bộ đề `model-real-v1` (QĐ 015 + Điều 3 dự thảo 01, đáp án `eval/gold-v2/qd333-du-thao-01.json` do Claude soạn, **cần người rà**) và `model-synth-v1` (8 văn bản tổng hợp giữ riêng). | Thêm văn bản thật chưa dùng để train (Excel, scan, kế hoạch có nhiệm vụ); ablation cả quy trình (bỏ bộ đọc bảng, kiểm tra đủ mục, B10). |
| 2. Mâu thuẫn tài liệu fine-tune | Sửa `AI_MODEL_STRATEGY.md` §3, `THESIS_CONTRIBUTION.md`; cấu hình LoRA v2 ghi theo `adapter_config.json`. Kết quả trước/sau: E-006 trong `docs/experiments/README.md`. | Ghi dữ liệu, số epoch, learning rate, cách chia tập của bản v2 (không có trong kho mã). |
| 5. Tỷ lệ sửa theo trường (RQ4) | `GET /documents/quality` trả `corrections`; trang Chất lượng hiện bảng "Người duyệt phải sửa" theo trường và nguồn (D-044). | Cần dữ liệu duyệt thật để có số. |
| 9. Qwen hỏng mọi đoạn vì lỗi khác | Quá nửa số đoạn hỏng thì ghi chú mở đầu "Kết quả chưa đáng tin…", `stats.degraded`, chữ đỏ ở Lượt xử lý. | — |
| 13. Vòng phản hồi dữ liệu huấn luyện | `scripts/export-training-data.ts` xuất mẫu từ đoạn đã duyệt hết (giá trị sau khi sửa, bỏ đề xuất bị loại), tách train/test theo văn bản (D-042). | Dòng OCR đã sửa chưa gom thành đáp án OCR. |
| (mới) Dữ liệu huấn luyện | `scripts/generate-training-data.ts`: 832 mẫu train, 101 mẫu val theo bố cục QĐ 333, qua bộ chia đoạn production; hướng dẫn huấn luyện ở `training/README.md` (D-042). | Huấn luyện bản v3 trên máy có GPU rồi đo lại bằng hai bộ đề. |
| (mới) Câu đầu mục lặp phần căn cứ | Bộ chia đoạn không nhận đoạn "Căn cứ…", "Theo đề nghị…" làm câu đầu mục (D-043). | — |
| (mới) Khuôn hội thoại khác lúc huấn luyện | `Modelfile` chèn khối `<think>` rỗng mà lúc huấn luyện không có; tạo `qwen3-chitieu:v2-tmpl` để đo. | Đổi `Modelfile` nếu E-006 cho thấy khuôn khớp tốt hơn. |

Chưa làm: đọc số thực hiện từ báo cáo (7), đo bóc nhiệm vụ (8), tự nối chỉ tiêu cha (10), đánh giá theo ký hiệu ngưỡng (11),
RAG kho văn bản (12), hàng đợi ưu tiên (14), đo CER OCR (4).
