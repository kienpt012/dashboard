# Dữ liệu công khai về phường Lái Thiêu cho mô hình dự báo

Cập nhật 02/12/2026. Bổ sung cho D-039 (câu hỏi mở: cần lịch sử thật để hiệu chuẩn mô hình dự báo khả năng không đạt).

## 1. Số liệu tìm được

Chỉ ghi số liệu nói đúng về phường Lái Thiêu (sau sắp xếp từ 01/7/2025: toàn bộ phường Lái Thiêu, Bình Nhâm và phần còn lại
của phường Vĩnh Phú), chép nguyên văn từ nguồn.

| Kỳ | Số liệu | Chỉ tiêu liên quan | Nguồn |
|---|---|---|---|
| 9 tháng 2026 | Thu ngân sách nhà nước lũy kế hơn 1.430 tỷ đồng, vượt 126% dự toán giao | CT3 | [1] |
| 9 tháng 2026 | Giải ngân vốn ngân sách địa phương đạt 76,04% kế hoạch | CT39 | [1] |
| 9 tháng 2026 | Hồ sơ giải quyết đúng và trước hạn tại Trung tâm Phục vụ hành chính công đạt 99,86% | CT44 | [1] |
| 9 tháng 2026 | Giới thiệu việc làm, thu nhập ổn định cho hơn 3.000 lao động | CT14 | [1] |
| 01–15/7/2025 | Tiếp nhận 3.484 hồ sơ (phường 793; chi nhánh văn phòng đăng ký đất đai 224; công an 2.467) | CT44 | [2] |
| 7/2025 | Giải quyết trên 200 hồ sơ mỗi ngày; tỷ lệ đúng hạn, trước hạn 100% | CT44 | [3] |
| 7/2025 | Diện tích 15,461 km²; dân số 118.852 người | Mẫu số chỉ tiêu tính theo dân số | [3] |
| 2025 | Trung tâm Phục vụ hành chính công: 363 thủ tục, 76 lĩnh vực, 17 quầy; 15 tổ công nghệ số cộng đồng, 141 thành viên | Cải cách hành chính, chuyển đổi số | [2] |

Không tìm thấy công khai: điểm Bộ chỉ số phục vụ người dân, doanh nghiệp của riêng phường; báo cáo 6 tháng; kết quả cuối
năm 2025; số liệu các phường cũ trước sắp xếp theo bộ chỉ tiêu hiện hành.

## 2. Đánh giá

| Câu hỏi | Kết luận |
|---|---|
| Đủ để huấn luyện mô hình? | Không. Mô hình cần ít nhất hai kỳ cho mỗi chỉ tiêu, mỗi năm và kết quả cuối kỳ của các năm đã kết thúc (D-039: tối thiểu 40 mẫu, 12 nhóm, đủ hai lớp). Nguồn công khai chỉ có vài mốc rời của 2025–2026; phường mới chưa có năm trọn vẹn nào đã tổng kết. |
| Dùng được vào việc gì? | Đối chiếu mốc 9 tháng 2026 với báo cáo của phường (bản lưu nội bộ, không đưa vào kho mã): các số trên khớp về thu ngân sách, giải ngân và hồ sơ đúng hạn. Dân số dùng làm mẫu số cho chỉ tiêu tính theo đầu người. |
| Đánh giá thật sớm nhất | Lấy tiến độ 9 tháng 2026 làm đầu vào, chốt dự báo khả năng không đạt cuối năm của từng chỉ tiêu, đối chiếu khi phường tổng kết năm 2026 (khoảng 01/2027). Dự báo chốt trước khi biết kết quả nên không rò rỉ dữ liệu. |

## 3. Đề nghị phường cung cấp

| Dữ liệu | Dùng để | Mẫu |
|---|---|---|
| Báo cáo tháng hoặc quý 2025–2026 của 30 chỉ tiêu Quyết định 333 và 7 chỉ tiêu Nghị quyết Đảng ủy | Huấn luyện, hiệu chuẩn | HT-09 → `Tải mẫu lịch sử` |
| Thống kê hồ sơ thủ tục hành chính theo tháng từ 7/2025 (Hệ thống thông tin giải quyết thủ tục hành chính) | Chuỗi tháng thật dài nhất có thể lấy ngay cho CT44 | Xuất Excel của hệ thống, nhập qua HT-09 |
| Báo cáo tổng kết năm 2025 và năm 2026 | Nhãn đạt hoặc không đạt cuối kỳ | Văn bản, tải vào Kho văn bản |

## 4. Nguồn

1. Báo Sài Gòn Giải Phóng, 14/10/2026. [Phường Lái Thiêu thu ngân sách đạt 126% kế hoạch](https://www.sggp.org.vn/phuong-lai-thieu-thu-ngan-sach-dat-126-ke-hoach-post876489.html).
2. Doanh nghiệp và Hội nhập, 21/7/2025. [Phường Lái Thiêu (TP. Hồ Chí Minh): Vận hành ổn định sau sắp xếp chính quyền địa phương](https://doanhnghiephoinhap.vn/phuong-lai-thieu-tp-ho-chi-minh-van-hanh-on-dinh-sau-sap-xep-chinh-quyen-dia-phuong-110830.html).
3. Kinh tế và Đô thị, 16/7/2025. [Phường Lái Thiêu giải quyết thủ tục hành chính nhanh gọn, hiệu quả](https://kinhtedothi.vn/phuong-lai-thieu-giai-quyet-thu-tuc-hanh-chinh-nhanh-gon-hieu-qua.772668.html).
4. Đại biểu Nhân dân, 20/8/2025. [Phường Lái Thiêu cải cách hành chính, chuyển đổi số toàn diện phục vụ người dân](https://daibieunhandan.vn/tp-ho-chi-minh-phuong-lai-thieu-cai-cach-hanh-chinh-chuyen-doi-so-toan-dien-phuc-vu-nguoi-dan-10383947.html) — bối cảnh nhiệm kỳ 2025–2030, không có số liệu thực hiện.
