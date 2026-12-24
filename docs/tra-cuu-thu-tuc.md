# Tra cứu thủ tục, văn bản pháp luật và điền tờ khai

## Thử trên máy tính

Mở [trang tra cứu trên máy này](http://127.0.0.1:4179/thu-tuc). Khi chưa có máy chủ xem thử, chạy `start-thu-tuc.cmd` ở thư mục gốc dự án. Phiên này chỉ phục vụ mô-đun công khai trên máy hiện tại, độc lập với dữ liệu cán bộ và PostgreSQL. Trong IOC đầy đủ, chọn **Tra cứu thủ tục** trên trang chủ.

1. Gõ **tôi mới thuê trọ** hoặc **xin giay doc than**. Có thể thử **hộ chiếu báo mất rồi tìm lại được**, **bé mới sinh cần làm khai sinh và bảo hiểm y tế**, **sổ đỏ ghi sai tên** hoặc **muon dk tam truu**. Tìm kiếm ưu tiên mã chính xác, sau đó dùng các nhóm từ đồng nghĩa, ngữ cảnh và sửa hạn chế lỗi gõ. Mở một kết quả và kiểm tra cơ quan, đối tượng, điều kiện áp dụng.
2. Với đăng ký tạm trú hoặc thường trú, chọn đúng trường hợp. Ví dụ với người thuê trọ, chọn mục có cụm **do thuê, mượn, ở nhờ**. Với thủ tục hộ tịch có cả hai loại tờ khai, chọn nộp trực tiếp hoặc trực tuyến. Với tám mẫu hộ tịch đã liên kết, mục **Tờ khai trực tuyến** chỉ cho tự xác nhận đã kê khai tại cổng. Giấy tờ đã chuẩn bị và ghi chú cá nhân không chứng minh cơ quan đã tiếp nhận hồ sơ. Kiểm tra các hướng dẫn và biểu mẫu gốc cuối danh sách.
3. Chọn **Điền tờ khai** ngay dưới giấy tờ tương ứng. Tại đúng người cần điền, chọn **Quét QR căn cước** và dùng camera, ảnh mã QR hoặc đầu đọc USB mô phỏng bàn phím. Có thể tự gõ. Kiểm tra thông tin trước khi đồng ý. QR chỉ giúp nhập liệu, chưa xác thực danh tính hoặc giá trị pháp lý của giấy tờ.
4. Bổ sung nội dung riêng của hồ sơ. Chọn **Lưu nháp và quay lại** để tiếp tục trong phiên này. Trong **Kiểm tra và tải Word**, dùng đường dẫn đến từng mục còn thiếu để sửa, hoặc **Tải bản nháp Word** để bổ sung sau. Cả hai cách lưu nháp đều không tăng tiến độ.
5. Sau khi kiểm tra thông tin chính và xác nhận đúng mẫu, bấm **Tạo và gắn vào hồ sơ**. Hệ thống tạo tệp Word và cập nhật đúng một dòng thuộc trường hợp đang mở. Nếu cần, dùng **Sửa tờ khai**. Lưu lại dưới dạng nháp sẽ mở lại mục đó. Nếu tờ khai thay đổi, các tệp đã đối chiếu cần kiểm tra lại và các xác nhận bản giấy hoặc bỏ qua cũng phải làm lại. Chương trình đối chiếu các mốc ngày, tên, vai trò, trùng số định danh và một số dữ liệu liên quan trước khi gắn tờ khai. Luôn đối chiếu mẫu đang áp dụng, bổ sung các mục còn thiếu, ảnh, chữ ký và xác nhận cần thiết.
6. Với giấy tờ khác, chọn **Gắn tệp**, mở xem và bấm **Đối chiếu tệp**. Hệ thống chỉ kiểm tra giới hạn dung lượng, định dạng cơ bản và tệp trùng. Người kê khai kiểm tra nội dung, bản chính và số lượng. Có thể xác nhận đã có bản giấy. Các mục có lựa chọn **Không áp dụng** yêu cầu lý do. Dòng hướng dẫn không tính vào tiến độ.
7. **Rà soát hồ sơ** hiển thị mục còn thiếu, mục bỏ qua và tệp đính kèm. Chọn **Đến mục cần xử lý** để quay về đúng giấy tờ. Chỉ có thể xác nhận đã rà soát khi còn ít nhất một mục áp dụng và đã chuẩn bị hết các mục đó. Gỡ tệp hoặc thay đổi trạng thái sẽ yêu cầu rà soát lại. Dùng **In danh sách** hoặc **Tải bộ hồ sơ** để lấy ZIP chứa các tệp đã gắn và danh sách. Gói ZIP có thể bao gồm tệp chờ đối chiếu. Hệ thống chưa nộp hồ sơ cho cơ quan nhà nước.
8. Chọn **Xóa dữ liệu hồ sơ** trước khi đổi người. Dữ liệu trong trang tự xóa sau 5 phút không thao tác, khi đổi trường hợp, rời thủ tục hoặc tải lại trang. Tệp đã tải, ảnh có sẵn, hàng đợi in và lịch sử tải về vẫn thuộc thiết bị. Không để lại tệp cá nhân trên máy dùng chung.

### Chọn đúng trường hợp và giấy tờ thay thế

Bản danh mục ngày 22/12/2026 có 179 thủ tục với 442 lựa chọn đơn và 708 thủ tục cho phép kết hợp các nhóm. Gợi ý được đưa lên đầu khi khớp từ khóa. Người dùng chọn trường hợp và có thể đối chiếu mô tả gốc. Đổi trường hợp sẽ yêu cầu xác nhận nếu đã có tệp hoặc tiến độ.

- Với [sổ BHXH và thẻ BHYT](http://127.0.0.1:4179/thu-tuc?ho-so=019d2bfb-df35-76fe-b9f6-886f8a133b5c), thử tìm **mất thẻ BHYT** rồi so sánh với **gộp sổ** hay **đổi nơi khám**. Khi điều chỉnh quyền lợi, xem danh sách tham khảo theo nhóm đối tượng.
- Với [đăng ký hộ kinh doanh](http://127.0.0.1:4179/thu-tuc?ho-so=019d2bfb-d76d-737f-81b9-69258b07240b), chọn tự thực hiện hoặc một hình thức ủy quyền. Các mục chung được giữ nguyên. Kiểm tra cả nội dung ủy quyền của thành viên hộ gia đình khi có liên quan.
- Với [hồ sơ ốm đau](http://127.0.0.1:4179/thu-tuc?ho-so=019d2bfb-d7a1-70cd-b177-166039682b48), thử chọn điều trị nội trú. Trong nhóm cho phép dùng một giấy tờ thay thế, chọn đúng loại rồi gắn tệp hoặc xác nhận bản giấy. Chỉ chọn tên chưa được tính là hoàn tất. Phiếu in ghi rõ lựa chọn cùng lưu ý từ nguồn. Để thay loại giấy tờ, gỡ tệp hoặc bỏ xác nhận trước.
- Với [định danh điện tử cấp xã](http://127.0.0.1:4179/thu-tuc?ho-so=019d2bf7-b5a6-76fd-a4b1-49c93d86d9d6), dữ liệu thành phần hồ sơ có một dòng liên quan tới con dấu cơ quan. Dòng này được giữ ở phần đối chiếu. Xem **Cách thực hiện** và [thông tin thủ tục trên Cổng Dịch vụ công](https://vpcp.dichvucong.gov.vn/p/home/dvc-tthc-thu-tuc-hanh-chinh-chi-tiet.html?ma_thu_tuc=314873) trước khi sử dụng. Các bản công bố có thể khác ngày và số quyết định.
- Với [cấp lại, cấp đổi đăng ký hộ kinh doanh](http://127.0.0.1:4179/thu-tuc?ho-so=019d2bfc-d9d1-7475-8e58-1aa4479901eb), tìm **cấp lại bản giấy**, mở nhóm để xem điều kiện và chọn người nộp. Kiểm tra các nhóm loại ra và ghi lý do ngắn gọn. Không nhập số căn cước hay thông tin riêng tư. Lý do sẽ có trong phiếu in và tệp ZIP. Nút **Đổi nhóm** giữ tệp của các mục còn áp dụng. Thao tác loại mục đã có dữ liệu cần được xác nhận.
- Với [cấp lại Giấy chứng nhận tại Điện Biên](http://127.0.0.1:4179/thu-tuc?ho-so=019fb7a1-91cb-7084-88a5-378dedb1ae79), đối chiếu phụ lục nguồn ở ngay trên danh sách và so sánh mất giấy với mất trang bổ sung. Hồ sơ có dữ liệu một phần cho phép chuẩn bị từng mục nhưng chưa thể xác nhận đủ.
- Các nhóm chưa được tách theo trường hợp vẫn hiển thị theo nguồn. Dùng **Lọc theo nhóm giấy tờ** hoặc **Tìm giấy tờ** để thu hẹp danh sách. Bộ lọc giữ nguyên tiến độ tổng và tất cả mục trong bản rà soát. Mục chưa có tên rõ ràng không được đánh dấu hoàn tất.

### Lưu và mở lại hồ sơ

- **Lưu hồ sơ có mật khẩu** có trong tờ khai đã liên kết hoặc bảng tiến độ khi có dữ liệu. Dùng mật khẩu riêng từ 12 ký tự. Tệp `.hoso` được tạo trên thiết bị, chứa giá trị các ô đang hiện trên tờ khai, tệp người dùng gắn và lý do bỏ qua. Tờ khai do ứng dụng tạo được lưu dưới dạng dữ liệu để điền lại. Không lưu chuỗi QR hoặc vùng đối chiếu thẻ riêng. Tệp đính kèm được giữ nguyên nội dung nên có thể chứa thông tin cá nhân và dữ liệu ảnh. Phiếu chuẩn bị cho thủ tục chưa có mẫu chỉ hỗ trợ in.
- Tại trang tra cứu, chọn **Mở hồ sơ đã lưu**, chọn tệp và nhập mật khẩu. Cần kết nối để lấy thủ tục theo mã định danh. Đối chiếu tên thủ tục và trường hợp rồi chọn **Tiếp tục hồ sơ**. Khi yêu cầu, quyết định, danh sách tệp mẫu hoặc các dòng giấy tờ không còn khớp, hệ thống từ chối gắn dữ liệu cũ. Chỉ thông tin có sẵn trong danh mục của hệ thống được dùng để đối chiếu.
- Tờ khai trở lại dạng nháp. Tệp đã gắn phải được đối chiếu lại, các ghi chú về giấy tờ, mục bỏ qua và xác nhận trên cổng cũng cần xác nhận lại. Không khôi phục trạng thái hoàn tất. Luôn kiểm tra phần địa chỉ đã chọn trước khi tạo Word.
- Dùng HTTPS hoặc localhost. Bản lưu phiên bản 1 dùng Web Crypto với PBKDF2-SHA-256, 600.000 vòng, salt ngẫu nhiên 16 byte và AES-GCM 256 bit với IV mới 12 byte mỗi lần lưu. Kiểm tra tính toàn vẹn trước khi tra cứu thủ tục. Không có chức năng lấy lại mật khẩu. Tệp ZIP, Word, ảnh gốc và bản in vẫn có thể đọc được độc lập với mật khẩu bản lưu.

### Đọc văn bản và phụ lục

- Mở **Căn cứ pháp lý**, chọn số hiệu rồi kiểm tra tên văn bản và cơ quan ban hành. Dùng **Về hồ sơ đang chuẩn bị** để quay lại thủ tục trong cùng phiên. Thao tác này giữ tiến độ khi phiên còn hiệu lực.
- [Ví dụ có hai PDF](http://127.0.0.1:4179/thu-tuc?luat=1&van-ban=cp-220739). Chọn tệp trong danh sách **Tài liệu** để xem tại chỗ, chuyển trang, phóng to, tìm từ không dấu, mở toàn màn hình hoặc tải bản gốc. Nút sao chép tạo liên kết đến vị trí trong tài liệu, không kèm dữ liệu hồ sơ hoặc từ khóa tìm kiếm. Thử [trang 41 của phụ lục](http://127.0.0.1:4179/thu-tuc?luat=1&van-ban=cp-220739&tep=2&trang-pdf=41) và [Điều 14 của bản chữ](http://127.0.0.1:4179/thu-tuc?luat=1&van-ban=46746&muc=dieu-14). Với tài liệu là ảnh quét, chức năng tìm kiếm có thể không có kết quả.
- Chọn **Đọc bản chữ** nếu có. Hỗ trợ chuyển chương, điều, thay đổi cỡ chữ và tìm trong nội dung. Bản đọc nhanh DOCX chỉ trích đoạn chữ để đối chiếu. Kiểm tra bản gốc khi cần bảng biểu, ảnh, ngày ký và bố cục. Tệp RAR chỉ hỗ trợ tải về.
- Giấy tờ cá nhân được đọc cục bộ. Mỗi tệp tối đa 15 MiB, tổng tối đa 50 MiB, định dạng PDF, DOCX, JPG hoặc PNG. Mỗi hồ sơ nhận tối đa 100 tệp, ảnh không quá 52 triệu điểm ảnh hoặc 32.768 điểm ảnh mỗi chiều. Trang kiểm tra định dạng, cấu trúc, dung lượng và nội dung trùng. Với PDF, kiểm tra khả năng mở cây trang cùng trang đầu và cuối. Các bước này không thẩm định nội dung, chữ ký, danh tính hoặc chất lượng mọi trang. Việc kiểm tra DOCX nén yêu cầu trình duyệt hỗ trợ `DecompressionStream('deflate-raw')`. Tệp ZIP tải xuống có chứa thông tin cá nhân và không đặt mật khẩu.

### Đối chiếu nơi cư trú sau khi quét

Màn hình đối chiếu hiển thị họ tên, số căn cước, số giấy tờ cũ nếu có, ngày sinh, giới tính, **nơi cư trú** và ngày cấp khi đọc được từ QR. Dùng **Xem đầy đủ số giấy tờ** để kiểm tra số đang bị che. Những giá trị bổ sung chưa xác định được tên trường chỉ được xem trên thiết bị quét. Nếu mã không chứa địa chỉ, hệ thống báo thiếu và không tự suy ra địa chỉ.

Sau khi đồng ý, khung **Nơi cư trú trên căn cước** vẫn ở bên dưới đúng người vừa quét. Phiếu chuẩn bị tự điền địa chỉ. Mẫu CT01 chỉ thêm địa chỉ vào **Nội dung đề nghị** khi bạn bấm **Dùng địa chỉ này trong đề nghị**. Nếu đăng ký tại địa chỉ khác, hãy nhập địa chỉ mới. Một số mẫu hộ tịch yêu cầu để trống ô cư trú khi có đủ thông tin định danh. Hãy kiểm tra phần xem trước để biết nội dung sẽ ghi ra Word.

Khi sửa số định danh đã quét, các trường lấy từ lần quét đó sẽ được xóa. Khi đổi người, hãy đóng tờ khai rồi dùng **Xóa dữ liệu hồ sơ** để xóa cả nội dung đã lưu trong phiên.

Với **TK01**, chọn **Nơi thường trú**, **Nơi tạm trú** hoặc **Nơi ở hiện tại** dưới địa chỉ trên thẻ. Có thể chọn nhiều ô nếu đúng cùng địa chỉ. Chương trình giữ các ô đã có nội dung. Kiểm tra phần họ và chữ đệm, nhất là với họ ghép. Bản Word để người kê khai bổ sung ảnh, lựa chọn gắn chíp, tài khoản hoàn lệ phí nếu có và chữ ký. Với người chưa đủ 14 tuổi, dùng mẫu TK01a trong thành phần hồ sơ.

### Tờ khai đã ánh xạ

| Mẫu | Thủ tục |
|---|---|
| [TK01 do Công an Cần Thơ công bố](https://congan.cantho.gov.vn/thu-tuc-hanh-chinh/thutuc/thu-tuc-cap-ho-chieu-pho-thong-o-trong-nuoc-3.html) | Cấp hộ chiếu phổ thông ở trong nước cho người từ đủ 14 tuổi, thực hiện tại cấp tỉnh hoặc cấp trung ương |
| [Tám mẫu hộ tịch do UBND xã Lê Ích Mộc công bố](https://leichmoc.haiphong.gov.vn/quy-trinh-va-bieu-mau-giai-quyet-tthc/to-khai-dang-ky-ho-tich-duoc-dang-tai-tren-cong-thong-tin-dien-tu-cua-bo-tu-phap-co-quan-dang-ky-997931) | Đăng ký khai sinh, kết hôn, khai tử và đăng ký lại ba loại trên, cấp bản sao trích lục hộ tịch hoặc bản sao giấy khai sinh, cấp giấy xác nhận tình trạng hôn nhân |
| [CT01 do Công an Cần Thơ công bố](https://congan.cantho.gov.vn/uploads/thu-tuc-hanh-chinh/mau-ct01-to-khai-thay-doi-thong-tin-cu-tru.docx) | Đăng ký tạm trú, thường trú, xác nhận thông tin về cư trú, khai báo thông tin về cư trú đối với người chưa đủ điều kiện đăng ký thường trú hoặc tạm trú |
| [Mẫu số 1 đến Mẫu số 5, Phụ lục II, Thông tư 68/2025/TT-BTC](https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-28-2026-vbhn-tt-btc-470421.htm) | Đăng ký thành lập, thay đổi nội dung đăng ký, tạm ngừng hoặc tiếp tục kinh doanh, chấm dứt hoạt động, cấp lại và cấp đổi giấy chứng nhận đăng ký hộ kinh doanh |

Ứng dụng chỉ mở mẫu khi mã và tên thủ tục khớp. Mẫu hộ kinh doanh còn được đối chiếu ngày hiệu lực và đúng dòng giấy tờ, mẫu bị khóa thì không có nút điền và ghi rõ lý do. Mẫu số 2 chỉ hỏi các nội dung được chọn, bản Word vẫn giữ đủ trang của mẫu. Một số trường hợp cần mẫu khác, ví dụ CT02. Với thủ tục chưa ánh xạ, **Lập phiếu chuẩn bị** cho phép in thông tin đối chiếu và chọn giấy tờ cần mang. Phiếu này không thay thế tờ khai của cơ quan tiếp nhận.

## Điện thoại và bảo vệ thông tin

Trong triển khai IOC, cả hai thiết bị phải mở được cùng địa chỉ HTTPS với chứng chỉ được tin cậy. Đặt `VITE_API_URL=/api` khi dựng giao diện, cho phép đúng nguồn trong `CORS_ORIGINS` và chuyển tiếp các yêu cầu của một phiên đến cùng một tiến trình API. Bản xem thử trên 127.0.0.1 chỉ dùng quét trực tiếp. Không nhập căn cước vào ô tìm kiếm.

1. Trên máy nhận, chọn **Dùng điện thoại**. Trên điện thoại, mở liên kết trong QR bằng trình duyệt và đối chiếu sáu chữ số trên cả hai màn hình.
2. Chỉ khi mã trùng và máy nhận thuộc quyền kiểm soát của mình, quét QR in trên thẻ. Chọn **Gửi để đối chiếu** nếu cần xem cả nơi cư trú trên máy nhận. Chọn **Chỉ gửi để điền mẫu** để giới hạn dữ liệu theo vai trò. Danh sách trường gửi hiển thị bên dưới mỗi lựa chọn. Xác nhận trên điện thoại, sau đó đối chiếu và đồng ý điền trên máy nhận.
3. Mỗi phiên dùng một lần, hết hạn sau 3 phút. Máy chủ trung chuyển lưu tạm gói mã hóa trong RAM. Trình duyệt đọc ảnh cục bộ. Không lưu bản rõ vào hồ sơ IOC, nhật ký hay bộ nhớ trình duyệt lâu dài. Không bật ghi nội dung yêu cầu hay công cụ ghi lại phiên trên các trang này.

Đọc chip cần tích hợp đầu đọc hoặc ứng dụng tương thích và thử nghiệm với thẻ thật. [Web NFC chỉ cung cấp NDEF](https://developer.chrome.com/docs/capabilities/nfc). [Bộ Công an phân biệt đọc QR và đọc chíp](https://bocongan.gov.vn/chinh-sach-phap-luat/bai-viet/tao-dieu-kien-thuan-loi-giam-phien-ha-cho-cong-dan-trong-thuc-hien-cac-thu-tuc-hanh-chinh-giao-dich-dan-su-d3-t801). Chưa kết nối VNeID hoặc dữ liệu dân cư.

## Dữ liệu và vận hành

- [Cổng Dịch vụ công quốc gia](https://dichvucong.gov.vn/tra-cuu-thu-tuc/danh-sach) cung cấp 7.161 mã tại lần lấy danh mục ngày 22/12/2026 theo giờ Việt Nam. Mặc định ẩn 549 thủ tục nội bộ. Ở bản này có 6.612 kết quả mặc định. Ưu tiên thủ tục phổ biến, chấp nhận từ không dấu, từ đồng nghĩa, một số lỗi đảo chữ. Đây là gợi ý có thể nhầm ý định. Không kết luận điều kiện được hưởng từ câu hỏi.
- Chi tiết thiếu trong bản lưu được tải theo mã từ cổng khi mở. Khi nguồn không sẵn sàng, giao diện vẫn có liên kết gốc. Xem [quy trình tải tiếp](../scripts/procedures/README.md). Từ thư mục gốc chạy `npm run procedures:sync -- --details=all` để tiếp tục hoặc thêm `--refresh` để lấy danh mục mới. Bản chạy cục bộ kiểm tra thay đổi sau mỗi phút khi có yêu cầu. Với Docker cần dựng lại API sau khi cập nhật tệp đóng gói.
- Chỉ mục pháp luật sử dụng [Vietnamese Legal Documents của Thịnh Ngô](https://huggingface.co/datasets/th1nhng0/vietnamese-legal-documents/tree/8977887f17be2defae4c5171d55562e1cde7d695/data), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), tổng hợp từ [VBPL](https://vbpl.vn/), đợt ngày 23/07/2026. Đã chuyển đổi Parquet, loại thẻ HTML, chuẩn hóa dấu để tìm kiếm, tạo chỉ mục FTS5 và liên kết theo số hiệu. Bản chụp gồm 171.556 bản ghi, bao gồm cả bản dịch và lịch sử, 170.824 dòng nội dung nguồn, 158.485 dòng trích được ít nhất 100 ký tự và 1.033.255 quan hệ. Liên kết đến thủ tục chỉ dựa trên các căn cứ có số hiệu đối chiếu được trong chi tiết đã tải. Nội dung có thể thiếu bảng, phụ lục hoặc văn bản chỉ có PDF. Hiệu lực là trạng thái tại ngày lấy dữ liệu. Cần kiểm tra văn bản gốc và các sửa đổi mới hơn.
- Danh mục nén nằm trong `apps/api/data/laws`. Tệp `legal-data/content.sqlite` khoảng 1,49 GB nằm ngoài Git, được gắn chỉ đọc trong Compose. Khi thiếu tệp này, có thể tra theo tiêu đề và số hiệu. Muốn dựng lại, dùng Python 3.11 trở lên có SQLite FTS5, curl và chạy các lệnh bên dưới tại gốc dự án. Dừng bản xem thử trước khi thay tệp trên Windows. Công cụ chỉ đọc ba tệp dữ liệu đã chốt phiên bản, kiểm tra SHA-256 và kiểm tra SQLite trước khi thay tệp. Khi cập nhật phiên bản, đối chiếu nguồn, số dòng, cấu trúc và mẫu trước khi thay các hằng trong `scripts/legal/build.py`.

```powershell
python -m pip install -r scripts/legal/requirements.txt
python scripts/legal/build.py
python scripts/legal/government.py
python scripts/legal/attachments.py
python scripts/legal/extract.py
```

### Bổ sung văn bản mới

Tệp `government.json.gz` có thêm 665 bản ghi từ [Hệ thống văn bản của Chính phủ](https://vanban.chinhphu.vn/he-thong-van-ban?classid=1&mode=1), lấy ngày 22/12/2026 cho khoảng ngày ban hành từ 24/07 đến 20/12/2026. Tổng hai nguồn là 172.221 bản ghi. Có thể trùng số hiệu, kể cả giữa các loại văn bản. Từng kết quả giữ định danh và liên kết nguồn. Không tự kết luận hiệu lực khi nguồn danh mục không nêu.

Công cụ `government.py` tải từng trang theo ngày ban hành. Công cụ `attachments.py` tải tệp từ tên miền của Chính phủ vào `legal-data/government`. Tệp đã tải được giữ lại khi chạy tiếp. Chương trình kiểm tra dấu hiệu định dạng, không mở tệp Word hoặc giải nén RAR. Giao diện cho tải PDF cục bộ. Với định dạng khác và tệp vượt giới hạn 150 MiB, giao diện dẫn tới nguồn gốc.

Đợt ngày 22/12/2026 lưu được 861 tệp riêng biệt gồm 857 PDF, ba RAR và một DOCX. Trong 665 tệp đầu tiên của từng văn bản, 176 tệp có lớp chữ qua bước lọc. Khi gắn cả kho nội dung VBPL, có 158.661 bản ghi tìm được theo nội dung chữ.

Công cụ `extract.py` dùng PDFium để lấy lớp chữ của tệp đầu tiên khi có đủ văn bản tiếng Việt. Bản quét chỉ có hình, bản thiếu nội dung và các phụ lục riêng có thể chỉ tra được theo tiêu đề hoặc số hiệu. Kết quả được lưu ở `government-text.json.gz` kèm SHA-256 của từng PDF và của danh mục. Máy chủ chỉ dùng phần chữ khớp phiên bản danh mục. Khi thay các tệp danh mục này, khởi động lại API để lập lại chỉ mục. Phần chữ tự động có thể mất dấu, thiếu bảng, số hiệu và ngày ký. Luôn kiểm tra PDF gốc trước khi sử dụng.

### Tự lấy văn bản mới

Đặt `PROCEDURE_UPDATES_ENABLED=true` để API tự đọc Công báo Chính phủ và Công báo Thành phố 6 giờ một lần, Cổng văn bản Chính phủ mỗi ngày. Mặc định tắt. Văn bản lấy được nằm trong bảng `LegalNotice`, tìm và mở được sau khoảng nửa phút, không cần khởi động lại.

- Lần đầu, mỗi nguồn quét dần từ mới về đầu năm, mỗi lượt tối đa 150 văn bản. Với nhịp 6 giờ, việc quét kéo dài nhiều ngày. Phần mới trong ngày luôn được đọc trước.
- Mỗi lượt có một dòng ở `ProcedureSyncRun`: số mục đã liệt kê, đã tải, thay đổi, lỗi, số thiếu đã bù. Lượt lỗi báo cho quản trị và giữ nguyên dữ liệu đang dùng. Mã lỗi thường gặp: `NETWORK`, `TIMEOUT` là đứt mạng; `HOST_NOT_ALLOWED` là nguồn chuyển sang máy chủ lạ; `BAD_FORMAT`, `TOO_MANY_ERRORS` là nguồn đổi cấu trúc trang hoặc hỏng nhiều trang; `FILES_UNAVAILABLE` là máy chủ tệp hỏng; `INTERRUPTED` là máy chủ tắt giữa chừng.
- Số hiệu còn thiếu của năm nằm ở `LegalGap`. Số còn thiếu không có nghĩa là văn bản không tồn tại: có văn bản không đăng công khai.
- Đầu năm, khai ngày nghỉ Tết Âm lịch, Giỗ Tổ, ngày liền kề Quốc khánh và nghỉ bù vào `PROCEDURE_HOLIDAYS`, ngày làm bù vào `PROCEDURE_WORKDAYS`, dạng `YYYY-MM-DD`, cách nhau bằng dấu phẩy. Thiếu phần này thì hạn rà sớm hơn thực tế.

### Dựng và kiểm thử

Dùng Node 22.13 trở lên có node:sqlite và FTS5. Từ thư mục gốc trong PowerShell, chạy lần lượt các lệnh sau trên bản sao mới.

```powershell
npm ci
npm run db:generate
$env:VITE_API_URL='/api'
npm run build
npm test
npm run test:workspace
npm run test:procedures
npm run procedures:audit
npm run procedures:preview
```

Chạy `npm run procedures:audit` để kiểm tra cấu trúc danh mục, từng trường hợp, từng kênh và mẫu Word nội bộ. Xem chi tiết trong [hướng dẫn kiểm tra danh mục](../scripts/procedures/README.md).

Để kiểm thử trình duyệt, giữ bản xem thử chạy và mở cửa sổ dòng lệnh khác tại thư mục gốc. Chạy `npm run qa:procedures`. Kịch bản dùng Edge trên Windows hoặc Chrome trên hệ điều hành khác. Có thể đặt `QA_CHROMIUM_PATH` trỏ đến tệp thực thi trình duyệt. Bài thử dùng QR giả lập, kiểm tra tiến độ, tải tệp, nhập lại hồ sơ, xóa dữ liệu sau khi hết phiên và xác nhận trực tuyến ở chiều rộng 1440 và 390 px.

Trước khi mở cho người dân, đối chiếu mẫu đang dùng tại nơi tiếp nhận, cập nhật dữ liệu, kiểm tra luồng với thiết bị thật, chính sách thông tin cá nhân, cấu hình HTTPS, thời gian hết phiên và việc xóa tệp tại máy dùng chung.
