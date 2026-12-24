# Đồng bộ thủ tục hành chính

Danh mục lấy từ [Cổng Dịch vụ công Quốc gia](https://dichvucong.gov.vn/tra-cuu-thu-tuc/danh-sach).
Đây là số mục mà cổng cho tra cứu công khai tại thời điểm đồng bộ. Có cả thủ tục đặc thù
địa phương và thủ tục nội bộ. Một việc có thể có nhiều mã theo cấp thực hiện hoặc cơ quan.
Trạng thái `UPDATED` là nhãn của nguồn, không đủ để suy ra hiệu lực của một văn bản pháp luật.

## Chạy từ thư mục gốc dự án

Sau khi cài phụ thuộc bằng `npm ci`, dùng Node.js và `tsx` có sẵn trong dự án.

| Mục đích | Lệnh |
|---|---|
| Tải tiếp các chi tiết còn thiếu của danh mục hiện có | `npx tsx scripts/procedures/sync.ts --details=all` |
| Tải danh mục mới và chi tiết của nhóm 500 thủ tục ưu tiên | `npx tsx scripts/procedures/sync.ts --refresh --details=500` |
| Đồng bộ lại toàn bộ từ cổng | `npx tsx scripts/procedures/sync.ts --refresh --details=all` |
| Kiểm tra bản đã lưu, không gọi mạng | `node --import tsx --test scripts/procedures/source.test.ts` |

Lệnh không tham số tương đương `--details=all`. Để chạy tiếp sau sự cố, gọi lại với cùng
giá trị `--details` và **bỏ** `--refresh`. Khi cập nhật từ cổng bằng `--refresh`, công cụ
lấy lại cả danh mục và chi tiết đã chọn. Nếu chọn số nhỏ hơn số đã tải ở bản cũ, bản mới
sẽ có ít chi tiết lưu sẵn hơn. Khi tải tiếp không dùng `--refresh`, công cụ giữ các mục đã tải.

Mỗi trang tối đa 100 mục, mỗi lần chỉ có một yêu cầu, chờ 420 ms giữa các lần. Cả kho
cần hàng nghìn lượt đọc, có thể chạy hơn một giờ. Nếu cổng giới hạn truy cập, dừng đồng bộ
và chờ theo hướng dẫn của cổng. Các địa chỉ đọc JSON công khai sau do giao diện cổng sử dụng,
có thể thay đổi khi cổng cập nhật.

- Danh mục dùng `POST /api/v1/submitting/formality/list-all-public-formality-by-citizen` với con trỏ `lastId`.
- Chi tiết dùng `POST /api/v1/configuring/formality/get-formality-by-citizen` với `id` của thủ tục.

## Bản lưu và kiểm tra

Công cụ ghi tiến độ trong `work/procedures` sau từng trang và sau mỗi 50 chi tiết. Nếu
bị ngắt đột ngột, tối đa 50 chi tiết có thể phải tải lại. Công cụ dừng khi gặp trang trùng,
số lượng thay đổi, phản hồi sai định dạng, lỗi mạng hoặc lỗi HTTP. Khi danh mục thay đổi
giữa các trang, chạy lại với `--refresh`.

Tệp chạy chính là `apps/api/data/procedures/catalog.json.gz`. Khi tải tiếp, công cụ công bố tiến độ
sau mỗi 250 mục và khi hoàn tất bằng thao tác đổi tên trong cùng thư mục. Khi dùng `--refresh`,
công cụ chỉ thay tệp chính khi tải thành công số mục đã chọn. API cục bộ kiểm tra tệp sau mỗi phút
khi có yêu cầu. Nếu chạy Docker, cần dựng lại image API để nhận dữ liệu mới.

Gói chứa thời điểm bắt đầu lấy danh mục `fetchedAt`, địa chỉ nguồn `source`, tổng số mục mà
cổng trả về `total` và danh sách `items`. Mỗi mục có mã, cơ quan, lĩnh vực, đối tượng, URL gốc
và có thể có `detail` với thời điểm truy xuất riêng. Nội dung giữ theo nhóm hồ sơ và cách nộp.
Phí bằng 0 kèm ghi chú có thể tùy thuộc từng đối tượng, địa phương. Số ngày thiếu đơn vị
không được tự quy đổi. Khi thông tin thiếu hoặc mâu thuẫn, đối chiếu tại nguồn và cơ quan tiếp nhận.

## Nguồn biểu mẫu bổ sung

Một số mục trên cổng chỉ nêu tên tờ khai. Các liên kết dưới đây đã được kiểm tra bằng cách
tải và đọc phần nhận dạng trong tệp Word ngày 22/12/2026 (giờ Việt Nam). Hệ thống chỉ ghép
khi một mục hồ sơ nêu cả tên hoặc mã mẫu và đúng số hiệu văn bản tương ứng.

| Mẫu | Nguồn công bố |
|---|---|
| CT01, CT02 theo 116/2026/TT-BCA | [Công an Cần Thơ](https://congan.cantho.gov.vn/thu-tuc-hanh-chinh/thutuc/xac-nhan-thong-tin-ve-cu-tru-5.html), [Công an An Giang](https://congan.angiang.gov.vn/thu-tuc-hanh-chinh/dang-ky-tam-tru) |
| TK01, TK01a, TK04, TK05 theo 69/2026/TT-BCA | Công an Cần Thơ công bố các mẫu [cấp hộ chiếu](https://congan.cantho.gov.vn/thu-tuc-hanh-chinh/thutuc/thu-tuc-cap-ho-chieu-pho-thong-o-trong-nuoc-3.html), [khôi phục](https://congan.cantho.gov.vn/thu-tuc-hanh-chinh/thutuc/thu-tuc-khoi-phuc-gia-tri-su-dung-ho-chieu-pho-thong-3.html) và [báo mất](https://congan.cantho.gov.vn/thu-tuc-hanh-chinh/thutuc/thu-tuc-trinh-bao-mat-ho-chieu-pho-thong-3.html) |
| Mẫu số 18, 21, 22 theo 151/2025/NĐ-CP | Cổng dịch vụ công Lai Châu công bố mẫu [biến động đất đai](https://dichvucong.laichau.gov.vn/trang-chu/tra-cuu/chi-tiet-thu-tuc?ma-thu-tuc=62061) và [tách, hợp thửa](https://dichvucong.laichau.gov.vn/trang-chu/tra-cuu/chi-tiet-thu-tuc?ma-thu-tuc=43839) |

Đây là đường dẫn tới tệp gốc trên cổng của cơ quan công bố. Việc hỗ trợ điền tự động
phụ thuộc từng mẫu đã được cấu hình ở ứng dụng web.

## Kiểm tra sau khi đồng bộ

Chạy `npm run procedures:audit` tại thư mục gốc để kiểm tra gói dữ liệu cục bộ. Dùng `npm run --silent procedures:audit -- --json` để xuất thống kê và mã mục cần rà soát cho công cụ khác. Tác vụ chỉ đọc các tệp có sẵn. Lỗi cấu trúc, mục trùng ID, dòng trỏ sang nhóm khác và mẫu không thể mở sẽ khiến lệnh trả mã lỗi. Cảnh báo về nhóm chưa tách, dòng bất thường và dữ liệu trùng nội dung cần được đối chiếu với cơ quan công bố.

Bản ngày 22/12/2026 có 7.161 thủ tục và 7.432 phương án kiểm tra khi tính trường hợp và kênh nộp. Có 179 thủ tục đưa ra 442 lựa chọn đơn. Số phương án trên không đếm mọi tổ hợp nhóm có thể chọn.

### Đối chiếu hai danh sách ngày 22/12/2026

Chạy `npm run procedures:review` để tạo `work/doi-chieu-thu-tuc.html` trên máy. Báo cáo dùng `review-baseline.json` để cố định hai tập mã trước khi sửa. Mở tên để xem từng nhóm và nguồn. Liên kết theo mã cần bản xem thử ở cổng 4179. Không thay danh sách mốc bằng kết quả đồng bộ mới.

- Trong 826 mã có nhiều nhóm, 116 có cặp lựa chọn riêng, 708 hỗ trợ người dùng chọn nhiều nhóm và 2 mã giữ nguyên các bước liên tiếp. Trong 708 mã có 30 mã tách thêm lựa chọn người nộp. Đây là hướng dẫn theo dữ liệu công bố. Người dùng cần kiểm tra lại khả năng áp dụng đồng thời.
- Đã gọi lại chi tiết của 111 mã theo đúng ID. Có 89 mã không có nhóm và 22 mã có tiêu đề nhưng không có dòng giấy tờ có tên. Có 57 mã được bổ sung danh sách, 19 mã mới xác định được một phần, 28 mã không quy định một danh sách cố định, 2 mã nhận đơn qua hệ thống quốc tế, 2 mã có căn cứ bãi bỏ hoặc thay thế, 3 mã chưa đủ căn cứ. Mỗi bản ghi bổ sung lưu đường dẫn và vị trí đối chiếu. Hai bản đăng lại trên Luật Việt Nam có ghi rõ nguồn và không mở quyền xác nhận đầy đủ.
- Gói kiểm tra không thay đổi dữ liệu gốc trong `catalog.json.gz`. Tệp `groupVersions.json` gắn với thứ tự nhóm và giấy tờ. `paperEvidence.json` lưu các bản bổ sung, có trường `version` tính bằng `evidenceVersion` trong `paperEvidence.ts`. Nếu cổng công bố danh sách mới hoặc thông tin nhận diện thay đổi, hệ thống dừng dùng dữ liệu bổ sung và báo cần đối chiếu. Đọc lại văn bản, kiểm tra cấp giải quyết và từng điều kiện trước khi thay giá trị này. Trạng thái `listed` mô tả danh sách đọc được tại nguồn, không xác nhận hiệu lực văn bản.
- Kiểm thử `groupReview.test.ts` duyệt riêng từng nhóm, kiểm tra bỏ nhóm cố định, giữ giấy tờ chung, từng phương thức ủy quyền, thay đổi dữ liệu và khôi phục bản lưu. Khi thay đổi danh mục, rà soát riêng các mã mới xuất hiện trong `procedures:audit` và các mã đổi phiên bản trong `procedures:review`.

Khi cập nhật, đối chiếu các tệp `caseGroups.ts` và `scenarios.ts` trong `apps/web/src/pages/procedures/forms`. Cần rà lại tên, quyết định, thứ tự, nội dung, số lượng từng dòng, nhóm chung và nhóm riêng trước khi cập nhật giá trị của `catalogueVersion`. Mã này phục vụ phát hiện thay đổi. Không dùng để xác nhận nguồn hoặc hiệu lực. Chạy `npm run test:procedures` và kiểm tra trên bản xem thử bằng `npm run qa:procedures`.
