# Kiểm tra chung IOC Lái Thiêu trong 60 phút

Ngày kiểm __________ · Phiên bản __________ · Người kiểm __________

Dùng cơ sở thử và tài khoản mẫu. Mở mỗi vai trong một hồ sơ trình duyệt riêng. Chọn Thủ trưởng và Chuyên viên cùng đơn vị. Chỉ đánh dấu khi thấy đúng kết quả. Nếu thiếu dịch vụ, ghi rõ tình huống chưa thử.

## 1. Văn bản và chỉ tiêu · 18 phút

Chuẩn bị hai tệp Excel khác nhau. Dòng đầu gồm **STT**, **Tên chỉ tiêu**, **Đơn vị tính**, **Kế hoạch năm 2026**, **Đơn vị chủ trì**. Nhập hai dòng thử về tỷ lệ giải ngân (93%) và số hộ chuyển lên doanh nghiệp (25 hộ). Ghi đúng tên đơn vị, đổi số liệu ở tệp thứ hai. Nếu đã hết năm 2026, thay bằng năm đang kiểm.

| Tính năng | Vai | Mở ở đâu | Thao tác | Kết quả phải thấy | Đạt |
|---|---|---|---|---|---|
| Bóc tách | Văn thư | Kho văn bản → Tải văn bản lên | Chọn tệp đầu, Gửi trực tiếp, bật Trích xuất chỉ tiêu, bấm Tải và trích xuất | Có hai dòng đúng số, đơn vị tính và nguồn | ☐ |
| Sửa ô | Văn thư | Văn bản vừa tải → Đề xuất trích xuất → Bảng | Điền kỳ Quý, hạn cuối năm kế hoạch, đơn vị chủ trì và các ô còn thiếu. Tải lại trang | Giá trị đã lưu còn đủ, mở được tệp gốc | ☐ |
| Trình bảng | Văn thư | Văn bản vừa tải | Chọn Hoàn thành và gửi Lãnh đạo UBND → Xác nhận gửi | Cả hai dòng chờ duyệt. Kiểm tra quyền Quản trị ở mục 2 trước khi duyệt | ☐ |
| Duyệt bảng | Lãnh đạo UBND | Thông báo → Văn bản vừa trình | Tải Excel bảng đã gửi, đối chiếu rồi chọn Duyệt toàn bảng → Xác nhận duyệt | Danh mục có hai chỉ tiêu, mỗi dòng chỉ tạo một lần | ☐ |
| Đối chiếu | Văn thư → Lãnh đạo Văn phòng | Kho văn bản → Tệp thứ hai | Chọn Qua Văn phòng, trích xuất, điền đủ như trên, Trình bảng. Đổi vai và Duyệt chuyển | Đơn vị chủ trì nhận đúng bảng. Kiểm tra phạm vi đơn vị ở mục 2 trước khi chốt | ☐ |
| Phân công và chốt | Thủ trưởng → Chuyên viên → Thủ trưởng | Thông báo → Đối chiếu chỉ tiêu theo đơn vị | Xác nhận tiếp nhận, Phân công, ghi phạm vi và hạn tương lai. Chuyên viên đối chiếu từng dòng với nguồn, xác nhận và Gửi kết quả. Thủ trưởng Chốt danh sách | Khi các dòng khớp và đủ, bảng chuyển sang Đã chốt | ☐ |
| Chất lượng | Văn thư | Kho văn bản → Chất lượng xử lý | Tìm hai tệp vừa xử lý | Có số dòng bóc tách và thống kê chỉnh sửa | ☐ |

## 2. Phân quyền · 9 phút

| Tính năng | Vai | Mở ở đâu | Thao tác | Kết quả phải thấy | Đạt |
|---|---|---|---|---|---|
| Quản trị | Quản trị hệ thống | Tài khoản, Nhật ký hệ thống, bảng đang chờ duyệt | Mở danh sách tài khoản, tìm lượt trình bảng, kiểm tra nút duyệt | Xem được tài khoản và nhật ký, không duyệt được bảng hay báo cáo kỳ | ☐ |
| Phạm vi đơn vị | Chuyên viên khác đơn vị | Kho văn bản | Mở đường dẫn bảng qua Văn phòng trước khi chốt | Không xem được nội dung đối chiếu chưa giao | ☐ |
| Quyền xem | Người xem | Kho văn bản, `/admin/ra-soat-thu-tuc` | Tìm nút tải lên và truy cập đường dẫn trực tiếp | Không có nút tải lên, không vào được màn hình rà soát | ☐ |
| Quyền duyệt thủ tục | Quản trị hệ thống → Lãnh đạo UBND | Rà soát thủ tục → Tờ khai | Mở cùng một mẫu đang hoạt động, kiểm tra thao tác khóa | Chỉ Lãnh đạo UBND trong hai vai này được khóa mẫu | ☐ |

## 3. Phản ánh và hỏi đáp · 10 phút

| Tính năng | Vai | Mở ở đâu | Thao tác | Kết quả phải thấy | Đạt |
|---|---|---|---|---|---|
| Gửi và tra cứu | Người dân | `/phan-anh` | Gửi nội dung thử về rác trên đường. Dùng hai mã trên biên nhận để tra cứu | Hiện đúng phản ánh và tình trạng tiếp nhận | ☐ |
| Gợi ý xử lý | Văn thư | Phản ánh → Hồ sơ vừa gửi | Mở Phân loại rồi Phân công, kiểm tra nhóm và đơn vị trước khi xác nhận | Khi có dịch vụ, gợi ý cho phép sửa. Khi dịch vụ tắt, vẫn chọn thủ công được | ☐ |
| Hỏi đáp | Người dân | Trang chủ → Hỏi đáp thủ tục | Khi dịch vụ sẵn sàng, hỏi giấy tờ đăng ký khai sinh. Mở liên kết nếu xác định được mã có trong danh mục | Hồ sơ ở `/thu-tuc` đúng mã, câu trả lời giữ nguyên | ☐ |
| Thiếu dịch vụ | Người dân → Văn thư | Trang chủ, Kho thủ tục hành chính | Khi dịch vụ tắt, mở hộp hỏi đáp và kho thủ tục | Có thông báo ngắn, trang vẫn thao tác được, không chờ liên tục | ☐ |

## 4. Thủ tục hành chính · 15 phút

| Tính năng | Vai | Mở ở đâu | Thao tác | Kết quả phải thấy | Đạt |
|---|---|---|---|---|---|
| Tra cứu và căn cứ | Người dân | `/thu-tuc` | Tìm “đăng ký tạm trú”, chọn trường hợp thuê, mượn. Mở văn bản căn cứ rồi quay về | Giữ đúng thủ tục và trường hợp đã chọn | ☐ |
| Tờ khai | Người dân | `/thu-tuc?ho-so=1.001193` | Bấm Điền tờ khai, thử Kiểm tra và tải Word khi còn thiếu. Điền đủ bằng dữ liệu thử rồi tạo tệp | Chỉ rõ trường thiếu, chỉ cho tạo và gắn tệp khi hợp lệ | ☐ |
| Máy dùng chung | Người dân | `/thu-tuc?quay=1` | Mở tờ khai, nhập tên thử, bấm Xong, người tiếp theo. Mở lại cùng mẫu | Hộp hỏi đáp ẩn, tên và tệp cũ được xóa, vẫn ở chế độ tại quầy | ☐ |
| Rà soát | Chuyên viên | Rà soát thủ tục | Xem Việc cần rà, Nguồn cập nhật và Nội dung của phường. Tìm mã 1.001193 | Có danh sách hoặc trạng thái trống rõ ràng, xem được nội dung, không có quyền công bố | ☐ |

## 5. Vận hành · 8 phút

| Tính năng | Vai | Mở ở đâu | Thao tác | Kết quả phải thấy | Đạt |
|---|---|---|---|---|---|
| Điều hướng | Lãnh đạo UBND | Bàn làm việc, Trung tâm điều hành, Bộ chỉ tiêu | Dùng Ctrl+K tìm DL-07 và ND-03. Thử sáng, tối ở rộng 1440 và 390 px | Mỗi mã mở đúng một màn hình, không tràn ngang toàn trang | ☐ |
| Trạng thái | Người vận hành | Cửa sổ lệnh tại thư mục cài đặt Windows | Chạy `ioc.cmd status` trên máy được phép kiểm tra bản mới | Phân biệt trạng thái web, API, cơ sở dữ liệu và dịch vụ hỏi đáp | ☐ |
| Nhật ký | Người vận hành | Cùng cửa sổ lệnh | Chạy `ioc.cmd logs chatbot -Lines 20` | Có nhật ký hoặc thông báo chưa tạo dịch vụ. Các phần khác vẫn chạy | ☐ |

## 6. Nội dung cần thống nhất trước khi đưa lên main

Bảng ghi cách đang áp dụng trên nhánh `battle-wars` ở những chỗ ba nhánh làm khác nhau. Người phụ trách phần việc xác nhận hoặc ghi cách khác.

| Nội dung | Đang áp dụng | Người phụ trách xác nhận | Đồng ý |
|---|---|---|---|
| Quyền duyệt của Quản trị | Quản trị không duyệt báo cáo, đề xuất, bảng chỉ tiêu và nội dung thủ tục. Lãnh đạo UBND và thủ trưởng đơn vị duyệt theo phạm vi | Khang, Kiên | ☐ |
| Tên vai trò | Thủ trưởng đơn vị, Lãnh đạo Văn phòng thay cho Trưởng phòng ở các màn hình quản trị | Khang | ☐ |
| Mã màn hình | DL-05 Bảng dữ liệu, DL-07 Kho thủ tục hành chính, ND-03 Rà soát thủ tục | Cường, Kiên | ☐ |
| Hai nguồn danh mục thủ tục | Trang `/thu-tuc` dùng danh mục trong bản cài, hộp hỏi đáp dùng kho riêng. Câu trả lời chỉ gắn liên kết khi mã có ở cả hai bên | Cường, Kiên | ☐ |
| Gửi phản ánh | Người dân không chọn lĩnh vực, cán bộ xác nhận nhóm và đơn vị khi phân loại | Cường | ☐ |
| Trang công khai mặc định | Mẫu Minh bạch điều hành. Mẫu ưu tiên phản ánh vẫn có trong danh sách mẫu | Kiên, Khang | ☐ |
| Bố cục bảng | Theo giao diện của `dev/kien`, không có cột Số thứ tự ở các bảng liệt kê | Kiên, Khang | ☐ |
| Mô hình cần cài trên máy chủ | Trích xuất `qwen3:4b_chitieu`, hỏi đáp và phân loại `qwen3.5:4b`, tìm thủ tục `bge-m3` | Khang, Cường | ☐ |

**Lỗi hoặc mục chưa thử** · Ghi vai, đường dẫn, thao tác và kết quả thực tế. Che thông tin cá nhân và mã bảo mật trên ảnh đính kèm.
