# Chiến lược model AI

Bản tóm tắt định hướng. Căn cứ lựa chọn (VMLU, VN-MTEB, so sánh OCR và số đo thực tế) nằm ở [tài liệu lựa chọn mô hình](research/02-model-selection.md); quyết định chính thức được ghi trong [nhật ký quyết định kiến trúc](DECISIONS.md) (D-002, D-003).

## 1. Stack hiện dùng

| Vai trò | Model | Lý do chính |
|---|---|---|
| Trích xuất | `qwen3:4b-instruct-2507-q4_K_M` (2.5GB, Apache 2.0) | Dòng Qwen mạnh nhất tiếng Việt trong nhóm vừa GPU 4GB; structured output + tool calling; đo thực tế ~10 tok/s (E-001). |
| Embedding (giai đoạn RAG) | `bge-m3` (1.2GB, 1024d) | Top nhóm chạy được trên VN-MTEB (64.90), official Ollama, context 8K, không cần prefix (E-002). |
| OCR | Tesseract 5 native + `vie` (tessdata_best) | Nhanh trên CPU, 1 installer, spawn từ Node — không cần Python. |

Tổng tải ~3.8GB, toàn bộ license cho phép, chạy hoàn toàn local.

## 2. Lộ trình nâng cấp theo bậc (chỉ nâng khi có bằng chứng điểm nghẽn)

**OCR** (khi benchmark E-004 cho thấy scan xấu vượt khả năng Tesseract):

1. Tesseract 5 + vie (hiện tại) → 2. RapidOCR (ONNX, sidecar pip nhẹ) → 3. VLM: Qwen2.5-VL-3B (Ollama) hoặc Vintern-1B-v3.5 (VLM chuyên tiếng Việt).

**LLM trích xuất**:

1. `qwen3:4b` → 2. model 7B chạy **batch/accuracy-mode** nếu benchmark cho thấy lợi ích rõ ràng → 3. **fine-tune LoRA — chỉ nhận khi có bằng chứng** (hiện tại: bản v2 đang chạy, xem §3), với các điều kiện tiên quyết:
   - prompt + schema đã được tối ưu hết mức (hết dư địa cải thiện rẻ);
   - có dataset gán nhãn đủ lớn từ dữ liệu thật;
   - có baseline định lượng để so sánh;
   - tách train/validation/test nghiêm ngặt;
   - metric per-field cải thiện rõ so với baseline mới được chấp nhận.

## 3. Fine-tuning: bản LoRA v2 đang chạy, đang đo trước/sau

**Hiện trạng.** Production dùng `qwen3-chitieu:v2-fix` (`OLLAMA_EXTRACT_MODEL` trong `.env`): LoRA trên
`unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit`, r = 32, alpha = 32, dropout 0, áp vào q/k/v/o và gate/up/down, xuất GGUF
Q4_K_M (cấu hình đọc từ `adapter_config.json` trong `lora-chitieu-v2.zip`). Dữ liệu huấn luyện (văn bản mẫu và PL2 QĐ 333),
số epoch, learning rate và cách chia tập của bản v2 **chưa được lưu trong kho mã** — cần bổ sung vào
[experiments/README.md](experiments/README.md) để kết quả tái lập được.

**Đo.** So model gốc `qwen3:4b-instruct-2507-q4_K_M` với bản v2 trên cùng đoạn, cùng prompt, cùng schema
(`scripts/eval-extraction-model.ts`, D-041): văn bản thật có đáp án (`eval/sets/model-real-v1.json`) và tập tổng hợp giữ
riêng (`eval/sets/model-synth-v1.json`). Kết quả: E-006 trong [experiments/README.md](experiments/README.md).

**Dữ liệu cho lần huấn luyện tiếp.** Dữ liệu tổng hợp theo bố cục QĐ 333 dựng qua bộ chia đoạn production (D-042,
[training/README.md](../training/README.md)) và dữ liệu thật xuất từ kết quả người duyệt (`scripts/export-training-data.ts`).
Điều kiện chấp nhận bản mới giữ như §2: tách train/validation/test theo văn bản, F1 và độ đúng từng trường trên văn bản thật
không giảm và tốt hơn rõ ở ít nhất một chỉ số; sau khi chạy thật thì theo dõi thêm tỷ lệ người duyệt phải sửa từng trường
(D-044).

**Lưu ý khi đóng gói.** Khuôn hội thoại trong `Modelfile` phải khớp khuôn lúc huấn luyện: bản v2 được huấn luyện với lượt
trả lời mở bằng `<|im_start|>assistant
` nhưng `Modelfile` lại chèn khối `<think>` rỗng. Bản `qwen3-chitieu:v2-tmpl`
(cùng trọng số, khuôn khớp) được đo cùng trong E-006.

## 4. Ghi nhận model (model registry tối giản)

Thay cho bảng registry riêng (tránh phình schema ở prototype):

- Mỗi `ExtractionJob` và mỗi `IndicatorCandidate` ghi `model` (tag Ollama) + `promptVersion` (`extract-v1` / `rule-v1` / `rule-only`).
- Đổi prompt bắt buộc tăng `EXTRACTION_PROMPT_VERSION` (`extraction-llm.ts`) — mọi kết quả quy về được đúng cấu hình sinh ra nó.
- Nhật ký và dữ liệu đánh giá tập trung tại [thư mục thí nghiệm](experiments/README.md); màn hình quản lý model là hạng mục mở rộng.
