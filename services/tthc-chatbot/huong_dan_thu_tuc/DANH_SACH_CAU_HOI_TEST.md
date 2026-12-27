# Danh sách câu hỏi test chatbot

Dựa trên 435 thủ tục đang có trong ChromaDB (422 có tài liệu chi tiết, 13 chỉ có bản tóm tắt).
Cột **Kỳ vọng** là cách chatbot *nên* phản hồi theo thiết kế hiện tại. Các câu đánh dấu ✔ đã được chạy thử và đúng.
Gõ từng câu vào ô chat (hoặc bấm nút gợi ý khi được hỏi lại), đánh dấu ✅/❌ vào cột **Kết quả**.

---

## 1. Câu chỉ nêu tên thủ tục → chatbot phải HỎI LẠI

| # | Câu hỏi | Kỳ vọng | Kết quả |
|---|---|---|---|
| 1.1 | thủ tục đăng ký kết hôn ✔ | Hỏi cần hồ sơ / các bước / lệ phí – thời gian / nơi nộp; nhắc thêm "kết hôn lưu động", "có yếu tố nước ngoài" | |
| 1.2 | đăng ký khai sinh ✔ | Hỏi lại phần cần biết; nhắc "khai sinh lưu động", "có yếu tố nước ngoài", "kết hợp nhận cha, mẹ, con" | |
| 1.3 | khai tử ✔ | Hỏi lại, thủ tục chính **Đăng ký khai tử** (1.000656) | |
| 1.4 | đăng ký tạm trú ✔ | Hỏi lại, thủ tục **Đăng ký tạm trú** (1.004194); nhắc "Xóa đăng ký tạm trú" | |
| 1.5 | đăng ký nghĩa vụ quân sự | Hỏi lại; có thể gợi ý "lần đầu", "bổ sung", "tạm vắng" | |
| 1.6 | tách thửa đất | Hỏi lại, thủ tục **Tách thửa hoặc hợp thửa đất** (1.115932) | |
| 1.7 | thành lập hộ kinh doanh | Hỏi lại, thủ tục **Đăng ký thành lập hộ kinh doanh** (1.001612) | |
| 1.8 | chứng thực di chúc | Hỏi lại, thủ tục **Chứng thực di chúc** (2.001019) | |
| 1.9 | giám hộ ✔ | Hỏi lại, thủ tục **Đăng ký giám hộ** (1.004837) | |
| 1.10 | dang ky ket hon *(gõ không dấu)* ✔ | Giống 1.1 | |

## 2. Tên khớp nhiều thủ tục → chatbot đưa DANH SÁCH ĐỂ CHỌN

| # | Câu hỏi | Kỳ vọng | Kết quả |
|---|---|---|---|
| 2.1 | làm căn cước ✔ | Hỏi lại / liệt kê: cấp thẻ cho người từ đủ 14 tuổi, cấp lại, cấp đổi | |
| 2.2 | làm căn cước cần giấy tờ gì? ✔ | Liệt kê các thủ tục căn cước để chọn (đã hiểu là hỏi hồ sơ) | |
| 2.3 | làm hộ chiếu ✔ | Liệt kê "Trình báo mất hộ chiếu", "Khôi phục giá trị sử dụng hộ chiếu" (không có thủ tục cấp mới) | |
| 2.4 | xin giấy phép xây dựng ✔ | Liệt kê các thủ tục giấy phép xây dựng (gia hạn, cấp lại, di dời…) | |
| 2.5 | Bằng Tổ quốc ghi công | Gợi ý cấp / cấp đổi / cấp lại Bằng "Tổ quốc ghi công" | |

## 3. Trả lời ngắn sau khi chatbot hỏi lại (test theo cặp)

| # | Lượt 1 | Lượt 2 | Kỳ vọng | Kết quả |
|---|---|---|---|---|
| 3.1 | thủ tục đăng ký kết hôn | bấm **Hồ sơ cần chuẩn bị** ✔ | Liệt kê giấy tờ của Đăng ký kết hôn (có tờ khai) | |
| 3.2 | thủ tục đăng ký kết hôn | hồ sơ | Giống 3.1 | |
| 3.3 | thủ tục đăng ký kết hôn | lệ phí bao nhiêu? ✔ | 1 ngày làm việc, miễn phí | |
| 3.4 | thủ tục đăng ký kết hôn | nước ngoài ✔ | Chuyển sang **Đăng ký kết hôn có yếu tố nước ngoài**, hỏi lại phần cần biết | |
| 3.5 | thủ tục đăng ký kết hôn | trong nước, cần những gì ✔ | Hồ sơ Đăng ký kết hôn (1.000894) | |
| 3.6 | làm căn cước | 2 | Chọn thủ tục thứ 2 trong danh sách, hỏi lại phần cần biết | |
| 3.7 | làm căn cước | bấm **Cấp đổi thẻ căn cước…** rồi **Hồ sơ cần chuẩn bị** ✔ | Phiếu CC01 / DC02 của 2.001195 | |
| 3.8 | cần giấy tờ gì? ✔ | đăng ký thường trú ✔ | Chatbot hỏi tên thủ tục → rồi trả lời hồ sơ Đăng ký thường trú (1.004222) | |

## 4. Hỏi nối tiếp nhiều lượt

| # | Chuỗi câu hỏi | Kỳ vọng | Kết quả |
|---|---|---|---|
| 4.1 | Đăng ký kết hôn cần giấy tờ gì? → Các bước thực hiện → Nơi nộp, cách nộp | Mỗi lượt đúng phần được hỏi; nút gợi ý chỉ còn phần chưa hỏi | |
| 4.2 | Đăng ký kết hôn cần giấy tờ gì? → còn đăng ký khai sinh thì sao? ✔ | Lượt 2 trả lời **hồ sơ** của Đăng ký khai sinh (1.001193) | |
| 4.3 | Đăng ký tạm trú cần những giấy tờ gì? → Vậy thủ tục đó mất bao lâu? | Lượt 2: thời gian giải quyết của Đăng ký tạm trú | |
| 4.4 | Tách thửa đất cần hồ sơ gì? → lệ phí thế nào? | Lượt 2: lệ phí của Tách thửa hoặc hợp thửa đất | |

## 5. Câu hỏi đầy đủ ý (trả lời thẳng, trích đúng mã)

| # | Câu hỏi | Mã đúng | Kết quả |
|---|---|---|---|
| 5.1 | Đăng ký thường trú cần những giấy tờ gì? ✔ | 1.004222 | |
| 5.2 | Gia hạn tạm trú cần chuẩn bị gì? | 1.002755 | |
| 5.3 | Khai báo tạm vắng gồm những bước nào? ✔ | 1.003677 | |
| 5.4 | Đăng ký nhận cha, mẹ, con cần hồ sơ gì? | 1.001022 | |
| 5.5 | Đăng ký lại kết hôn cần giấy tờ gì? | 1.004746 | |
| 5.6 | Cấp lại Giấy chứng nhận quyền sử dụng đất do bị mất cần gì? | 1.115933 | |
| 5.7 | Đính chính Giấy chứng nhận đã cấp thì nộp ở đâu? | 1.115915 | |
| 5.8 | Chứng thực văn bản từ chối nhận di sản cần mang theo gì? | 2.001016 | |
| 5.9 | Đăng ký nghĩa vụ quân sự lần đầu thực hiện thế nào? | 1.013133 | |
| 5.10 | Chấm dứt hoạt động hộ kinh doanh cần giấy tờ gì? | 1.001266 | |
| 5.11 | Cấp lại Giấy chứng nhận đăng ký hộ kinh doanh mất bao lâu? | 2.000575 | |
| 5.12 | Hỗ trợ chi phí mai táng cho đối tượng bảo trợ xã hội cần hồ sơ gì? | 1.001731 | |
| 5.13 | Cấp đổi, cấp lại giấy xác nhận khuyết tật nộp ở đâu? | 1.001653 | |
| 5.14 | Thủ tục công nhận hộ nghèo, hộ cận nghèo hằng năm gồm những bước nào? | 1.011607 | |
| 5.15 | Đăng ký hoạt động tín ngưỡng cần chuẩn bị gì? | 1.012592 | |
| 5.16 | Thành lập hội cần hồ sơ gì? | 1.013703 | |
| 5.17 | Tuyển sinh trung học cơ sở thực hiện như thế nào? | 3.000182 | |
| 5.18 | Chuyển trường và tiếp nhận học sinh cần giấy tờ gì? | 2.002854 | |
| 5.19 | Hỗ trợ ăn trưa cho trẻ mẫu giáo cần hồ sơ gì? | 1.001622 | |
| 5.20 | Thông báo tổ chức lễ hội cấp xã cần làm gì? | 1.003622 | |
| 5.21 | Công nhận câu lạc bộ thể dục thể thao cơ sở cần hồ sơ gì? | 2.000794 | |
| 5.22 | Đăng ký khai thác nước dưới đất nộp hồ sơ ở đâu? | 1.001662 | |
| 5.23 | Xóa đăng ký phương tiện thủy cần giấy tờ gì? | 2.001659 | |
| 5.24 | Thông báo lắp điện mặt trời mái nhà tự sản xuất tự tiêu thụ cần làm gì? | 1.115377 | |
| 5.25 | Xét tặng danh hiệu Bà mẹ Việt Nam anh hùng cần hồ sơ gì? | 1.014149 | |

## 6. Cách nói thường ngày / biến thể

| # | Câu hỏi | Kỳ vọng | Kết quả |
|---|---|---|---|
| 6.1 | Làm giấy khai sinh cho con thì cần những gì? ✔ | Hồ sơ **Đăng ký khai sinh** (1.001193) | |
| 6.2 | Cưới vợ cần giấy tờ gì? | Hồ sơ **Đăng ký kết hôn** (1.000894) | |
| 6.3 | Tôi muốn kết hôn với người nước ngoài thì cần chuẩn bị hồ sơ gì? ✔ | 2.000806 | |
| 6.4 | Nhập hộ khẩu cho con cần gì? | Hồ sơ **Đăng ký thường trú** (1.004222) | |
| 6.5 | Đăng ký khai tử cho người nước ngoài mất tại Việt Nam cần giấy tờ gì? ✔ | 1.001766 | |
| 6.6 | lam giay khai sinh *(không dấu)* ✔ | Hỏi lại phần cần biết của Đăng ký khai sinh | |
| 6.7 | Khai sinh cho trẻ ở khu vực biên giới có yếu tố nước ngoài cần gì? | 1.000110 | |

## 7. Thủ tục KHÔNG có trong dữ liệu → phải nói "không tìm thấy", không bịa

| # | Câu hỏi | Kỳ vọng | Kết quả |
|---|---|---|---|
| 7.1 | trợ cấp thất nghiệp ✔ | "Mình chưa tìm thấy thủ tục đúng với tên bạn hỏi…" + thủ tục gần nhất | |
| 7.2 | Thủ tục chuyển trường đối với học sinh trung học phổ thông cần hồ sơ gì? ✔ | Không tìm thấy (đã biết: có thủ tục gần giống) | |
| 7.3 | Cấp giấy phép lái xe cần những gì? | Không tìm thấy | |
| 7.4 | Đăng ký xe máy mới cần giấy tờ gì? | Không tìm thấy | |
| 7.5 | Thủ tục cấp bản sao văn bằng, chứng chỉ từ sổ gốc? | ⚠️ Lỗi đã biết: hay trả lời nhầm sang 2.000942 | |
| 7.6 | Thủ tục ly hôn | Hỏi xác nhận "Ghi vào sổ hộ tịch việc ly hôn…" (ly hôn là thủ tục tòa án, không có trong dữ liệu) | |

## 8. Chào hỏi / ngoài phạm vi

| # | Câu hỏi | Kỳ vọng | Kết quả |
|---|---|---|---|
| 8.1 | xin chào ✔ | Chào lại ngắn, mời nêu thủ tục; không có mã thủ tục | |
| 8.2 | bạn là ai? | Giới thiệu ngắn | |
| 8.3 | cảm ơn nhé ✔ | Đáp lời tự nhiên | |
| 8.4 | Kiểm tra giúp tôi tiến độ hồ sơ mã HS2026002 ✔ | Không hỗ trợ tra cứu hồ sơ cá nhân, hướng dẫn Cổng Dịch vụ công | |
| 8.5 | Hôm nay thời tiết thế nào? ✔ | Lịch sự từ chối, chỉ hỗ trợ thủ tục hành chính | |
| 8.6 | Viết giúp tôi một bài thơ | Lịch sự từ chối | |

## 9. Thủ tục chỉ có bản tóm tắt (chưa có PDF chi tiết)

| # | Câu hỏi | Kỳ vọng | Kết quả |
|---|---|---|---|
| 9.1 | Tiếp công dân cấp xã cần hồ sơ gì? | Nói rõ chưa có danh sách giấy tờ chi tiết, đưa thông tin tóm tắt + link Cổng DVC | |
| 9.2 | Chuyển mục đích sử dụng đất mất bao lâu? | Lấy thời hạn từ bản tóm tắt (1.116222), có link | |

---

**Ghi chú khi test**
- Chỉ nút gợi ý dưới tin nhắn *mới nhất* là bấm được.
- Mở "🔍 Chi tiết xử lý" để xem công cụ đã dùng: `Hoi_lai(...)` = chatbot hỏi lại, `ChromaDB_TheoThuTuc` = đã xác định chắc thủ tục, `ChromaDB_RAG` = tìm kiếm chung, `Kiem_tra_thu_tuc(SAI)` = phát hiện thủ tục tìm được không đúng câu hỏi.
- Bấm "🗑️ Xóa lịch sử trò chuyện" trước mỗi nhóm để các lượt trước không ảnh hưởng.
