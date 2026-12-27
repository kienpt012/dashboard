# Tính mới và đóng góp của đề tài

Mỗi đóng góp ghi rõ trạng thái bằng chứng. Kết quả và dữ liệu tái lập được tổng hợp trong [nhật ký thí nghiệm](experiments/README.md).

## 1. Pipeline trích xuất chỉ tiêu hành chính tiếng Việt local-first trên phần cứng phổ thông

Pipeline đầu-cuối (đa định dạng → OCR tiếng Việt → chunking giữ dấu vết trang → LLM structured output) chạy trọn trên GPU 4GB VRAM (GTX 1650) với hai cơ chế chống hallucination gắn vào từng kết quả: **độ tin cậy từng trường** (`fieldConfidence`) và **kiểm chứng câu trích nguyên văn** (quote không khớp chunk ⇒ cảnh báo + hạ trần confidence 0.4).

- **[đã có bằng chứng]** vertical slice hoạt động trên bộ tài liệu mẫu; E-001: 4/4 chỉ tiêu đúng, quote nguyên văn 4/4, số kiểu VN parse đúng, ~8–10 tok/s sau tối ưu.
- **[đã có bằng chứng]** E-003 đo độ chính xác theo trường trên dataset-v1; CER OCR trên scan chất lượng thấp vẫn cần bổ sung.

## 2. Mô hình dữ liệu provenance đầy đủ cho dữ liệu AI đề xuất trong hệ thống hành chính

Thiết kế 5 bảng (SourceDocument → DocumentPage/DocumentChunk → ExtractionJob → IndicatorCandidate) + cột provenance trên dữ liệu chính thức (`Target.legalBasis`, `sourceDocumentId`), tạo chuỗi truy vết không đứt: văn bản → trang → câu trích → model/promptVersion → người duyệt → chỉ tiêu chính thức; kèm quy tắc retention (không xóa tài liệu còn chỉ tiêu đã duyệt tham chiếu).

- **[đã có bằng chứng]** schema đã migrate và vận hành (migration `document_ai_foundation`); mô tả đầy đủ ở [DATA_DICTIONARY.md](DATA_DICTIONARY.md).

## 3. Kiến trúc human-in-the-loop tái dùng trust-boundary nghiệp vụ sẵn có

Thay vì phát minh luồng duyệt mới, đề tài chứng minh có thể **nhân bản trust-boundary của Import Excel** (preview → duyệt → apply) và mô hình MailOutbox (claim SKIP LOCKED, lease, backoff, DEAD_LETTER) cho dữ liệu AI: ứng viên PROPOSED → người duyệt → Target qua đúng hàm cấp mã dùng chung; re-extract idempotent không ghi đè công sức con người (`humanEdited`).

- **[đã có bằng chứng]** hiện thực hoàn chỉnh trong `candidates.ts` / `extraction-worker.ts`; bộ kiểm thử hồi quy tiếp tục được duy trì khi tích hợp lớp AI.

## 4. So sánh thực nghiệm rule-based vs local LLM trên văn bản hành chính tiếng Việt

Cả hai phương án cùng chạy trong một hệ thống với cùng schema đầu ra (`extractionMethod` RULE_BASED/LLM), tạo điều kiện so sánh công bằng trên cùng dataset; kiến trúc hybrid (LLM chính, luật bổ khuyết + fallback, D-007) là phương án đề xuất.

- **[đã có bằng chứng]** hai bộ trích xuất và cơ chế hybrid vận hành; lựa chọn model có căn cứ benchmark công khai (VMLU/VN-MTEB — [research/02-model-selection.md](research/02-model-selection.md)).
- **[đã có bằng chứng]** E-003 ghi nhận rule-based đạt F1 0,75 và LLM/hybrid đạt F1 1,0 trên dataset-v1; phạm vi dữ liệu synthetic được nêu rõ trong tài liệu kết quả.

## 5. Bài học triển khai AI trong ràng buộc chính quyền cơ sở

Tổng kết kinh nghiệm thiết kế dưới ràng buộc thực tế: riêng tư dữ liệu (không cloud LLM), chi phí 0 đồng API, khả năng chạy offline, phần cứng phổ thông — dẫn tới các quyết định có thể tái áp dụng: pipeline bất đồng bộ né giới hạn ~10 tok/s, lộ trình nâng cấp model theo bậc thay vì đổi kiến trúc, graceful degradation về rule-based, và điều kiện tiên quyết nghiêm ngặt trước khi nhận một bản fine-tune (bản LoRA v2 đang chạy được đo trước/sau trên cùng đoạn, cùng prompt; dữ liệu huấn luyện tiếp gồm dữ liệu tổng hợp qua bộ chia đoạn production và dữ liệu thật từ người duyệt — [AI_MODEL_STRATEGY.md](AI_MODEL_STRATEGY.md) §3).

- **[đã có bằng chứng]** chuỗi quyết định D-001…D-008 kèm căn cứ trong [nhật ký quyết định](DECISIONS.md); số đo hiệu năng nền tảng E-001/E-002.
- **[chờ thí nghiệm]** đánh giá hiệu quả nghiệp vụ (RQ4) và đánh giá định lượng IOC Copilot (RQ5).

## 6. Tra cứu thủ tục và điền tờ khai cho người dân từ nguồn công bố chính thức

Danh mục thủ tục quốc gia viết cho cơ quan quản lý: tên dài, nơi nhận và khoản thu nằm rải trong phần trình tự. Đề tài giữ nguyên bản công bố và đặt thêm một lớp dữ liệu của phường (cách gọi đời thường, nơi nộp, thời hạn, khoản thu), mỗi mục mang căn cứ và câu trích để máy đối chiếu lại được. Tìm kiếm gộp từ khóa, nghĩa của câu và từ điển tình huống; mô hình chỉ mã hóa câu hỏi trên máy chủ của phường, không sinh câu trả lời. Tờ khai mô tả bằng tệp khai báo và điền ngay trong trình duyệt, thông tin người khai không gửi về máy chủ. Văn bản mới được đọc theo lịch, đối chiếu số hiệu với căn cứ của từng thủ tục rồi lập việc rà soát cho cán bộ, không tự sửa nội dung đang công bố.

- **[đã có bằng chứng]** 7.161 thủ tục tra cứu được; 321 thủ tục hay gặp ở phường đều có nơi nộp và giấy tờ, 295 có thời hạn, 113 có mức thu kèm căn cứ ([nghiep-vu-thu-tuc-hanh-chinh.md](nghiep-vu-thu-tuc-hanh-chinh.md)).
- **[đã có bằng chứng]** bộ đánh giá 140 câu hỏi soạn sẵn, đo sau khi chốt dữ liệu: đúng ngay 89,3%, nằm trong ba dòng đầu 95,7%; chỉ dùng từ khóa là 81,4% và 92,1%; mốc ban đầu 41,4% và 42,9%. Bộ này đã dùng để theo dõi trong lúc làm, chưa phải bộ kiểm tra độc lập ([kien-truc-thu-tuc.md](kien-truc-thu-tuc.md)).
- **[đã có bằng chứng]** 46 mẫu tờ khai điền được cho 82 thủ tục; bộ kiểm trên trình duyệt xác nhận không có yêu cầu mạng nào mang nội dung người khai nhập (`npm run qa:forms`).
- **[chờ thí nghiệm]** thử với người dân và cán bộ tại quầy; phường xác nhận các mức thu, nơi nhận đang ghi theo phân công của địa phương.
