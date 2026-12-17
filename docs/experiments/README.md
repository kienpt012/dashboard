# Thí nghiệm và kết quả

Kết quả chi tiết và dữ liệu tái lập được lưu trong thư mục này. Mỗi thí nghiệm có ID.

## E-001 · 2026-07-26 · Smoke test trích xuất structured tiếng Việt (Qwen3-4B local)

- **Thiết lập**: GTX 1650 4GB, Ollama 0.32.4, `qwen3:4b-instruct-2507-q4_K_M`, temperature 0.1,
  JSON-schema constrained (`format`), văn bản kế hoạch 4 chỉ tiêu (~335 token prompt).
- **Kết quả**: 4/4 chỉ tiêu nhận diện đúng (tên, giá trị, đơn vị, đơn vị chủ trì); sourceQuote nguyên văn
  chính xác 4/4; số kiểu VN parse đúng ("3.450 tỷ đồng" → 3450; "95,5%" → 95.5).
- **Lỗi quan sát được**: tần suất báo cáo sai 2/4 khi văn bản không nêu rõ trong cùng câu (đoán MONTHLY/SEMIANNUAL
  thay vì null) → prompt v1 bổ sung quy tắc số 7 (mapping tần suất + bắt buộc null khi không nêu).
- **Hiệu năng**: lần 1 (cold + num_ctx 8192): 85.7s/503 tok. Sau bật OLLAMA_FLASH_ATTENTION=1 +
  KV q8_0: 52–64s/~500 tok (~8–10 tok/s eval), GPU offload 67–73% (model không vừa trọn 4GB do
  hệ điều hành chiếm VRAM). Kết luận: đủ dùng cho pipeline bất đồng bộ; không đủ cho chat realtime dài.

## E-002 · 2026-07-26 · Embedding bge-m3 tiếng Việt

- `/api/embed` với 2 câu tiếng Việt: 1024 chiều, lần đầu 8.8s (gồm load model), các lần sau <1s. CPU-friendly.

## E-003 · 2026-07-26 · Benchmark rule vs LLM vs hybrid (dataset-v1, 28 chỉ tiêu, 5 định dạng)

- **Kết quả** (chi tiết và file tái lập: [results.md](results.md)):
  rule P=0.90/R=0.643/F1=0.75 (~20ms, mù bảng XLSX 0/6);
  llm P=1.0/R=1.0/F1=1.0 (~19.6 phút; field: value/unit/direction 1.0, department 0.929,
  deadline 0.857, frequency 0.75 — lỗi chủ yếu là đoán tần suất khi văn bản không nêu);
  hybrid P=1.0/R=1.0/F1=1.0, giữ nguyên hoạt động khi LLM chết (2 tài liệu fallback luật trong lần chạy).
- **Kết luận RQ2**: hybrid là cấu hình production; fine-tune chưa có căn cứ.

## E-004 · 2026-07-26 · Hai lỗi hạ tầng phát hiện nhờ benchmark

- Trần `OLLAMA_TIMEOUT_MS` 240s giết lời gọi sinh >2000 token (chunk 8 chỉ tiêu ≈ 4 phút ở 10 tok/s)
  → nâng mặc định 480s.
- Trần headersTimeout 300s của undici fetch (Node) giết lời gọi >5 phút bất kể AbortSignal
  → chuyển OllamaService sang streaming (header về ngay, không còn trần); xác minh bằng lần chạy
  llm sạch 15-38-49 (5/5 tài liệu thành công, có lời gọi 366s).

## E-005 · 2026-07-27 · Vòng lặp cải tiến trên văn bản thật PL1 (QĐ 333): 19/39 → 39/39

- Ground truth đếm tự động: 26 chỉ tiêu đánh số + 13 thành phần "-" = 39 dòng.
- Nguyên nhân gốc thiếu 20 dòng: cạn ngân sách sinh token (num_ctx 4096) làm JSON đứt →
  mất trọn/mất đuôi chunk; đo được qua phân bố 13/0/6 ứng viên trên 3 chunk cũ.
- Fix: chunk 8-hàng-bảng + tiêu đề mục, num_ctx 8192, vá JSON cắt, prompt v4 cha–con +
  đơn vị-trước-giá-trị, hậu xử lý tất định. Kết quả: **39/39 dòng, 39/39 có lĩnh vực,
  0 rác tiêu đề bảng**; 2 dòng nhiễu thật tự bị hạ confidence (0.4–0.62).
- Chi tiết và bảng trước/sau: [real-qd333-results.md](real-qd333-results.md).

## E-006 · 2026-12-03 · Model gốc và bản fine-tune v2 trên cùng đoạn, cùng prompt (CHƯA XONG)

- **Thiết lập**: `scripts/eval-extraction-model.ts` (D-041), bộ đề `eval/sets/model-real-v1.json`: QĐ 015 mẫu (30 chỉ tiêu,
  đáp án người soạn) và Điều 3 dự thảo 01 theo QĐ 333 (37 chỉ tiêu, đáp án Claude soạn, **chưa rà**). 12 đoạn qua cổng lọc
  của worker, prompt `extract-v4`, temperature 0, CPU (MX350 không dùng được), chấm ở mức model.
- **Model gốc `qwen3:4b-instruct-2507-q4_K_M`** (xong 12/12 đoạn, 52 phút): recall 80,6 %, precision 88,5 %, F1 84,4 %.
  QĐ 015: F1 93,3 % (28/30); dự thảo 01: recall 70,3 %, precision 83,9 %, F1 76,5 %. Đơn vị đúng 53/54, ký hiệu mức 51/51,
  chiều đánh giá 22/26, **số thứ tự 0/54** (model gốc không điền số thứ tự cho mục văn xuôi). Lỗi chính ở dự thảo 01: gộp
  "35 giường bệnh, 18 bác sĩ, 31 điều dưỡng/10.000 dân" và "Tỉ lệ trường đạt chuẩn: Mầm non…; Tiểu học…" thành một bản ghi.
- **Bản v2 `qwen3-chitieu:v2-fix`**: lần chạy thứ hai dừng ở 9/12 đoạn, lại vì máy hết RAM (còn 1,6 GB trống). QĐ 015 đã
  đủ 6/6 đoạn nên so được trên văn bản này (chấm lại từ câu trả lời đã lưu):

  | QĐ 015 (30 chỉ tiêu) | Recall | Precision | F1 | Số thứ tự | Đơn vị | Ký hiệu mức | Câu trích không khớp | Giây/đoạn (trung vị) |
  |---|---|---|---|---|---|---|---|---|
  | Model gốc | 93,3 % | 93,3 % | 93,3 % | 0/28 | 28/28 | 28/28 | 6,7 % | 284 |
  | v2-fix | 100 % | 96,8 % | 98,4 % | 30/30 | 30/30 | 30/30 | 0 % | 231 |

  Model gốc đọc "125,5 tỷ đồng" thành 125.500 và gắn "0 vụ ngộ độc thực phẩm" vào tên chỉ tiêu khác. v2 đủ 30/30, thừa
  một bản ghi lấy từ số liệu năm trước ("Số ca mắc năm 2025 là 120 ca"), đúng loại lỗi quy tắc 4 của prompt cấm. Dự thảo
  01 còn thiếu 3/6 đoạn của v2.
- **Chạy tiếp**: `--resume` dùng lại 12 câu trả lời của model gốc trong `eval/results/model-real-v1/*/raw.jsonl`, chỉ gọi
  phần còn thiếu. v2 nay đã đủ 12/12 đoạn (kết quả cả quy trình ở E-007). Còn chờ: `qwen3-chitieu:v2-tmpl` (khuôn hội thoại khớp lúc huấn luyện), tập tổng hợp
  `model-synth-v1`.

## E-007 · 2026-12-05 · Chấm cả quy trình: bóc tách, thứ tự, số thứ tự, nhóm, lĩnh vực

- **Cách đo**: `scripts/eval-pipeline-offline.ts` chạy worker thật (lọc đoạn, Qwen, bộ đọc bảng, bỏ trùng, xếp thứ tự,
  số thứ tự, nhóm, lĩnh vực, B10) trên đoạn chia lại từ `.pages.json`, câu trả lời Qwen lấy từ bản lưu của E-006 (v2
  nay đủ 12/12 đoạn). Không cần CSDL, không gọi model; không có bge-m3 nên lĩnh vực chỉ theo đề mục, tên, gợi ý của
  model. Thứ tự = tỷ lệ cặp chỉ tiêu đã ghép giữ đúng trước–sau như văn bản. Bộ chấm so ký hiệu mức theo nghĩa ("≥ 106%" của
  ô bảng = ">= 106").
- **Văn xuôi, 2 văn bản mẫu, 67 chỉ tiêu** (`eval/results/pipeline-real-v1/report.md`; đáp án lĩnh vực của dự thảo 01
  do Claude gán, chưa có người rà):

  | Model | Recall | Precision | F1 | Bản ghi đúng mọi trường | Thứ tự | Số thứ tự | Nhóm | Lĩnh vực | Chiều | Đơn vị |
  |---|---|---|---|---|---|---|---|---|---|---|
  | Gốc | 86,6 % (58/67) | 95,1 % (58/61) | 90,6 % | 76,1 % (51/67) | 100 % | 58/58 | 58/58 | 56/58 | 26/30 | 57/58 |
  | v2-fix | 98,5 % (66/67) | 97,1 % (66/68) | 97,8 % | 88,1 % (59/67) | 100 % | 66/66 | 66/66 | 65/66 | 36/36 | 62/66 |

- **Bảng đọc bằng code, 4 văn bản tổng hợp, 80 chỉ tiêu** (`eval/results/pipeline-synth-table/report.md`, không gọi
  Qwen): recall và precision 80/80, ký hiệu mức 80/80, số thứ tự 72/72, thứ tự 100 %, đơn vị 77/80, chiều 76/80, bản ghi
  đúng mọi trường 75/80. Lỗi: chỉ tiêu xếp hạng "≤ hạng 3" mất đơn vị "hạng" và bị coi là càng cao càng tốt; "Tỷ lệ khu
  phố không có tệ nạn ma túy" bị coi là càng thấp càng tốt. Bảng không có hàng tiêu đề chuyển sang Qwen (D-022) nên chưa
  chấm ở đây.
- **Lỗi còn lại**: lĩnh vực của "học sinh/sinh viên ngành khoa học, công nghệ" hoà điểm từ khoá Giáo dục và Kinh tế nên rơi
  về đề mục rộng "Văn hoá - xã hội"; đơn vị "% trong GRDP", "% lực lượng lao động…" (v2); chiều của xếp hạng PCI, PAPI và
  "tỷ lệ kéo giảm" (model gốc). Bản ghi số liệu nền "120 ca" của v2 có cờ `loai_thong_tin` nhưng vẫn vào danh sách duyệt.
- **Chưa đo**: văn bản scan (OCR), văn bản thật khác bố cục, phần nhiệm vụ (Điều 4), gợi ý mã trong danh mục chuẩn
  (B11–B14, chưa có đáp án), bảng không có hàng tiêu đề.

## Hướng thí nghiệm tiếp theo

- Dataset v2 từ văn bản thật đã ẩn danh và tỷ lệ trường cần người dùng chỉnh sửa.
- Đo lại độ chính xác theo trường sau mỗi thay đổi prompt.
- So sánh model ở chế độ ưu tiên độ chính xác và đo CER trên bản scan chất lượng thấp.

Xem [kế hoạch thí nghiệm](experiment-plan.md) và [so sánh mô hình](model-comparison.md).
