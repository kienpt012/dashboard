# Phần 1. Tổng quan

## 1.1 Giới thiệu hệ thống

Hệ thống Trung tâm điều hành thông minh (IOC) cấp xã giúp Ủy ban nhân dân xã, phường, đặc khu theo dõi việc thực hiện
các chỉ tiêu được giao và quy trách nhiệm cho từng khâu. Nguyên tắc chung là **từ dữ liệu đến trách nhiệm**:

- Mỗi con số trên màn hình đều truy được nguồn: lấy từ kho dữ liệu nghiệp vụ, hoặc do cán bộ báo cáo kèm minh chứng.
- Mỗi chỉ tiêu mở được văn bản giao ngay trong hệ thống, đúng trang và đúng dòng giao chỉ tiêu đó; hệ thống tự tìm
  dòng này trong văn bản tải lên, kể cả phụ lục hàng trăm trang giao cho nhiều xã, phường.
- Mỗi chỉ tiêu có phòng chủ trì, có người phụ trách, có hạn báo cáo theo kỳ.
- Mỗi việc chờ xử lý (duyệt báo cáo, duyệt đề xuất, trả lời giải trình, xử lý phản ánh) đều có thời hạn. Quá hạn,
  hệ thống tự xử lý theo quy định (ví dụ tự thông qua báo cáo) và ghi nhận trách nhiệm của người để chậm.

Hệ thống gồm hai khu vực:

| Khu vực | Địa chỉ | Người dùng |
|---|---|---|
| Cổng thông tin công khai | `http://<địa-chỉ-máy-chủ>` | Người dân: tra cứu thủ tục, điền tờ khai, xem kết quả thực hiện, gửi và tra cứu phản ánh |
| Khu vực quản trị | `http://<địa-chỉ-máy-chủ>/admin` | Cán bộ, công chức có tài khoản |

> Địa chỉ cụ thể do quản trị viên cung cấp. Khi cài trên một máy tính, địa chỉ mặc định là `http://localhost:8080`.

Ảnh trong tài liệu chụp trên dữ liệu mẫu; tên cán bộ và số liệu trong ảnh không phải số liệu của địa phương đang dùng.

## 1.2 Vai trò người dùng

Mỗi tài khoản có một vai trò. Vai trò quyết định menu được thấy và thao tác được làm. Trưởng phòng, chuyên viên và
người xem làm việc trong phạm vi phòng mình; lãnh đạo, văn thư và quản trị làm việc trên toàn địa phương.

Khi thiết lập `Cho xem chỉ tiêu của phòng khác` đang bật (HT-04; mặc định bật), trưởng phòng, chuyên viên và người xem
còn **xem** được chỉ tiêu, nhiệm vụ của các phòng khác bằng công tắc `Phòng tôi` / `Toàn địa phương` ở đầu các màn hình
danh mục, điều hành, báo cáo. Quyền báo cáo, giao việc, duyệt vẫn chỉ trong phòng mình; hồ sơ của phòng khác hiện nhãn
`Chỉ xem`.

| Vai trò | Phạm vi | Công việc chính |
|---|---|---|
| Quản trị hệ thống | Toàn địa phương | Thiết lập địa phương, quản lý tài khoản, cấu hình, ứng dụng công vụ, trang công khai, xem nhật ký và góp ý, báo lỗi; ghi nhận số liệu ban đầu khi cần |
| Lãnh đạo UBND | Toàn địa phương | Theo dõi điều hành, chỉ đạo, phân việc từ văn bản chỉ đạo, đánh giá chỉ tiêu, yêu cầu giải trình, duyệt đề xuất và báo cáo; **không tự ghi số liệu** |
| Văn thư | Toàn địa phương | Tiếp nhận văn bản, rà soát kết quả trích xuất, trình đề xuất chỉ tiêu, quản lý bộ chỉ tiêu và kho dữ liệu, đưa văn bản chỉ đạo vào hệ thống, lập lịch làm việc của lãnh đạo, phân loại và phân công phản ánh |
| Thủ trưởng đơn vị | Phòng mình | Giao chỉ tiêu cho chuyên viên, duyệt số liệu, trả lời giải trình, đánh giá chỉ tiêu của phòng |
| Chuyên viên | Phòng mình | Báo cáo số liệu kèm minh chứng, báo cáo kết quả nhiệm vụ, nhập Excel, đề xuất chỉ tiêu, xử lý phản ánh được giao |
| Người xem | Phòng mình | Chỉ xem, không thay đổi dữ liệu |

> **Lãnh đạo không ghi số liệu.** Lãnh đạo UBND xem, duyệt, chỉ đạo và đánh giá. Khi số liệu đã duyệt chưa đúng, lãnh đạo
> bấm `Yêu cầu cập nhật lại` để người phụ trách gửi lại (CT-06); lãnh đạo không tự sửa con số.
>
> **Người phân việc.** Tuỳ thiết lập `Người phân việc cho phòng` (HT-04), người phân nhiệm vụ từ văn bản chỉ đạo cho các
> phòng là Lãnh đạo UBND hoặc Chánh Văn phòng (trưởng phòng của Văn phòng). Người phân việc cũng duyệt được đề xuất chỉ
> tiêu của mọi phòng.

Bảng sau tóm tắt màn hình nào xuất hiện trong menu của từng vai trò (✓ có, — không có).

| Màn hình | Quản trị | Lãnh đạo | Văn thư | Thủ trưởng đơn vị | Chuyên viên | Người xem |
|---|---|---|---|---|---|---|
| Bàn làm việc, Trung tâm điều hành, Việc của tôi, Trình chiếu | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Văn bản chỉ đạo, Việc theo tháng, Lịch làm việc | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Trách nhiệm | ✓ | ✓ | — | ✓ | — | — |
| Bộ chỉ tiêu, Danh mục chỉ tiêu, Đề xuất chỉ tiêu | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Duyệt báo cáo | — | ✓ | — | ✓ | — | — |
| Báo cáo tổng hợp, Kho dữ liệu, Kho văn bản, Kho thủ tục hành chính | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Nhập số liệu Excel | ✓ | — | — | ✓ | ✓ | — |
| Phản ánh, Phòng ban, Hồ sơ cá nhân | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Rà soát thủ tục | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Mô hình dự báo | ✓ | ✓ | — | — | — | — |
| Kết nối dữ liệu, Trang công khai, Thiết lập địa phương, Tài khoản, Cấu hình, Ứng dụng công vụ, Nhật ký hệ thống, Góp ý – báo lỗi | ✓ | — | — | — | — | — |

> Giao diện chỉ ẩn những nút không có quyền; quyền cuối cùng luôn do máy chủ kiểm tra. Một số thao tác còn phụ thuộc
> vai trò trong từng chỉ tiêu, ví dụ chỉ người đang phụ trách chỉ tiêu mới được chuyển việc hoặc trả việc.

## 1.3 Đăng nhập và đăng xuất

![Màn hình đăng nhập|70](anh/tq-dang-nhap.png)

#### Đăng nhập
1. Mở địa chỉ khu vực quản trị, hoặc bấm `Cán bộ đăng nhập` ở góc phải cổng thông tin công khai.
2. Nhập `Tên đăng nhập` và `Mật khẩu` do quản trị viên cấp.
3. Bấm `Đăng nhập`. Hệ thống mở **Bàn làm việc** (BLV-01, mục 2.1).

Lần đăng nhập đầu tiên, hãy đổi mật khẩu tại **Hồ sơ cá nhân** (HT-07, mục 2.5). Mật khẩu phải có tối thiểu 10 ký tự, gồm chữ
hoa, chữ thường, chữ số và ký tự đặc biệt.

#### Khôi phục mật khẩu khi quên
1. Tại màn hình đăng nhập, bấm `Quên mật khẩu?`.
2. Nhập `Tên đăng nhập hoặc email công vụ`. Nếu màn hình có mục `Nhận mã xác thực qua`, chọn `Thư công vụ` hoặc
   `Tin nhắn điện thoại`. Bấm `Gửi mã xác thực`. Hệ thống gửi mã 6 chữ số tới email công vụ hoặc số điện thoại đã khai
   trong tài khoản.
3. Nhập `Mã xác thực`, bấm `Xác thực`. Nếu chưa nhận được thư, bấm `Gửi lại mã` sau thời gian chờ.
4. Nhập `Mật khẩu mới`, `Nhập lại mật khẩu`, rồi bấm `Đặt mật khẩu` để hoàn tất.

![Khôi phục mật khẩu qua mã xác thực gửi tới email công vụ|70](anh/tq-quen-mat-khau.png)

> Lựa chọn `Tin nhắn điện thoại` chỉ hiện khi đơn vị đã kết nối cổng tin nhắn. Mỗi tài khoản nhận tối đa 5 mã qua tin nhắn
> trong một giờ và mỗi phút một mã. Email công vụ và số điện thoại của tài khoản do quản trị viên khai tại **Tài khoản**
> (HT-03). Tài khoản chưa khai cả hai thì không tự khôi phục được; liên hệ quản trị viên để được đặt lại mật khẩu.

#### Đăng xuất
Bấm vào tên của mình ở góc phải trên cùng, chọn `Đăng xuất`. Trên máy dùng chung, luôn đăng xuất khi rời máy.

## 1.4 Bố cục màn hình quản trị

![Bố cục chung của khu vực quản trị](anh/tq-bo-cuc.png)

1. **Menu chính** — các màn hình xếp theo năm nhóm: Điều hành, Chỉ tiêu, Dữ liệu, Người dân, Hệ thống. Số đỏ cạnh
   `Duyệt báo cáo` là số báo cáo đang chờ duyệt; cạnh `Phản ánh` là số phản ánh mới tiếp nhận và đề nghị xem xét lại.
2. **Thu gọn menu** — ẩn chữ, chỉ giữ biểu tượng để có thêm chỗ cho nội dung.
3. **Tìm kiếm** — tìm nhanh màn hình hoặc chỉ tiêu theo mã, tên (phím tắt `Ctrl K`).
4. **Jarvis** — trợ lý điều hành, trả lời câu hỏi về số liệu (phím tắt `Ctrl J`). Khi Jarvis đang nghe tên gọi, biểu
   tượng chuyển động nhẹ; nói "Hey Jarvis" để gọi mà không cần bấm (xem mục 1.6).
5. **Góp ý, báo lỗi** — gửi góp ý hoặc mô tả lỗi của màn hình đang xem cho quản trị viên.
6. **Thông báo** — việc mới được giao, báo cáo được duyệt hoặc trả lại, yêu cầu giải trình, nhắc hạn.
7. **Tài khoản** — tên và vai trò; mở hồ sơ cá nhân, đổi giao diện sáng/tối, đăng xuất.
8. **Dải định danh** — mã màn hình (ví dụ `DH-01`), tên đơn vị và thời điểm hiện tại. Khi báo lỗi hoặc cần hỗ trợ,
   đọc mã này để người hỗ trợ biết đúng màn hình.

Mỗi phần trong tài liệu này ghi kèm mã màn hình tương ứng để dễ đối chiếu.

#### Tìm kiếm nhanh
1. Bấm ô `Tìm kiếm` trên thanh đầu trang, hoặc nhấn `Ctrl K` ở bất kỳ đâu.
2. Gõ một phần tên màn hình, mã hoặc tên chỉ tiêu; không cần gõ dấu (gõ `bao cao` vẫn tìm được "Báo cáo").
3. Dùng phím mũi tên lên, xuống để chọn, nhấn `Enter` để mở. Nhấn `Esc` để đóng.

![Hộp tìm kiếm nhanh|75](anh/tq-tim-kiem.png)

Hộp tìm kiếm còn có các lệnh: `Mở Jarvis`, `Đổi giao diện sáng/tối`, `Đăng xuất`.

#### Thông báo
Bấm biểu tượng chuông để xem thông báo mới nhất. Bấm vào một thông báo để mở đúng hồ sơ liên quan. Bấm
`Đánh dấu đã đọc` để xoá số đếm trên chuông.

![Danh sách thông báo|60](anh/tq-thong-bao.png)

#### Góp ý, báo lỗi về màn hình đang xem
1. Bấm biểu tượng con bọ trên thanh đầu trang. Hộp `Góp ý, báo lỗi` tự ghi sẵn mã màn hình, thời điểm và địa chỉ trang.
2. Nhập `Mô tả`: đang làm gì, thấy gì, mong đợi điều gì.
3. Đính kèm ảnh chụp màn hình nếu có: bấm `Đính kèm ảnh`, hoặc dán trực tiếp vào ô mô tả bằng `Ctrl V`.
4. Bấm `Gửi`. Quản trị viên xem tại màn hình **Góp ý, báo lỗi** (HT-06, mục 2.5).

![Gửi báo lỗi kèm ảnh chụp|70](anh/tq-bao-loi.png)

#### Giao diện sáng, tối
Bấm vào tên tài khoản › `Giao diện`, chọn `Sáng`, `Tối` hoặc `Theo hệ thống` (theo cài đặt của Windows). Lựa chọn được
ghi nhớ trên máy đang dùng.

## 1.5 Quy ước chung

#### Tình trạng chỉ tiêu
Mỗi chỉ tiêu luôn ở một trong năm tình trạng, dùng cùng một màu trên mọi màn hình:

| Tình trạng | Màu | Khi nào |
|---|---|---|
| Hoàn thành | Xanh lá | Kết quả đã đạt chỉ tiêu giao |
| Đúng tiến độ | Xanh dương | Chưa đạt, chưa quá hạn, tiến độ từ `Ngưỡng có nguy cơ` trở lên (mặc định 70%, HT-04) |
| Có nguy cơ | Cam | Chưa đạt, chưa quá hạn, tiến độ dưới `Ngưỡng có nguy cơ` |
| Quá hạn | Đỏ | Đã qua hạn hoàn thành mà chưa đạt, kể cả khi chưa từng có số liệu |
| Chưa bắt đầu | Xám | Chưa có số liệu, chưa đến hạn hoàn thành |

Chỉ tiêu loại **thống kê** chỉ thu số liệu, không có mục tiêu: hiển thị `Có số liệu` hoặc `Chưa có`.

#### Tiến độ được tính thế nào
- Chỉ tiêu "càng cao càng tốt": tiến độ = kết quả thực hiện ÷ chỉ tiêu giao × 100%, tối đa 100%.
  Ví dụ giao 50 hộ, đã thực hiện 20 hộ: tiến độ 40%.
- Chỉ tiêu "càng thấp càng tốt" (ví dụ số vụ tai nạn): đạt khi kết quả không vượt chỉ tiêu; nếu vượt,
  tiến độ = chỉ tiêu giao ÷ kết quả × 100%.
- **Tiến độ chung** của một bộ chỉ tiêu là bình quân theo trọng số tiến độ các chỉ tiêu cấp trên cùng (trừ chỉ tiêu thống kê).
- Chỉ tiêu **tự tính** lấy kết quả từ kho dữ liệu theo công thức; công thức và các vế (tử số, mẫu số) xem trong hồ sơ
  chỉ tiêu, mục **Cách tính**.

#### Thao tác với bảng
- Bấm tiêu đề cột có mũi tên để sắp xếp; bấm lần nữa để đảo chiều.
- Ô lọc, ô tìm kiếm phía trên bảng thu hẹp danh sách; các bảng nhiều dòng có phân trang ở cuối.
- Dấu `+` đầu dòng mở phần chi tiết của dòng đó.
- Trang dài có nút mũi tên tròn ở góc phải dưới để trở lại đầu trang.

#### In và xuất tệp
Các màn hình có nút `In` hoặc `In báo cáo` tạo bản in theo thể thức văn bản hành chính (khổ A4). Nút `Xuất Excel` tải
bảng số liệu về máy để xử lý tiếp.

## 1.6 Trợ lý Jarvis

Jarvis là trợ lý điều hành tích hợp trong khu vực quản trị. Jarvis trả lời bằng số liệu của hệ thống, trong phạm vi
quyền của người hỏi, ví dụ:

- "Tóm tắt tình hình thực hiện năm 2026."
- "Những chỉ tiêu nào có nguy cơ không đạt?"
- "Chỉ tiêu nào còn thiếu báo cáo kỳ này?"
- "Liệt kê chỉ tiêu của Phòng Văn hóa – Xã hội dưới 50%."
- "Tìm văn bản về chuyển đổi số."
- "Có bao nhiêu đề xuất chỉ tiêu đang chờ xác minh?"

Khi được gọi, Jarvis xuất hiện với hiệu ứng toàn màn hình khoảng 2 giây; bấm chuột hoặc nhấn phím bất kỳ để bỏ qua.
Quản trị viên tắt hiệu ứng này tại **Cấu hình** › `Hiệu ứng khi gọi Jarvis` (HT-04, mục 2.5).

![Jarvis xuất hiện khi được gọi](anh/tq-jarvis-goi.jpg)

#### Hỏi Jarvis
1. Bấm biểu tượng Jarvis trên thanh đầu trang, hoặc nhấn `Ctrl J`.
2. Gõ câu hỏi bằng tiếng Việt, nhấn `Enter`. Muốn nói thay vì gõ, bấm biểu tượng micro (`Nói với Jarvis`) trong ô nhập.
3. Bấm vào tên chỉ tiêu, văn bản trong câu trả lời để mở hồ sơ tương ứng.

#### Gọi Jarvis bằng tên, không cần bấm
1. Tính năng này bật sẵn: lần đầu vào khu vực quản trị, trình duyệt hỏi quyền dùng micro — chọn cho phép. Bật, tắt tại
   khung Jarvis › biểu tượng bánh răng (`Cài đặt giọng nói`) › `Gọi bằng tên “Jarvis”`.
2. Từ đó, ở bất kỳ màn hình nào của khu vực quản trị, nói "Hey Jarvis". Jarvis xuất hiện, chào bằng giọng nói rồi nghe
   câu hỏi trong khoảng 9 giây, ví dụ "tóm tắt tình hình thực hiện năm nay".
3. Jarvis trả lời trên màn hình và đọc to câu trả lời. Tắt đọc to bằng công tắc `Đọc câu trả lời`; chọn giọng tại
   `Giọng đọc` trong cùng bảng cài đặt.
4. Nếu gọi không được, xem dòng `Micro nghe được gần nhất` trong bảng cài đặt để biết micro có nghe rõ không. Tắt
   `Gọi bằng tên “Jarvis”` khi không muốn trình duyệt nghe liên tục.

> [!CANH-BAO] Jarvis có thể chuẩn bị thao tác thay đổi dữ liệu (ví dụ duyệt hàng loạt đề xuất chỉ tiêu của một văn bản),
> nhưng chỉ thực hiện khi bạn bấm nút xác nhận trên màn hình. Lệnh bằng giọng nói không bao giờ tự thay đổi dữ liệu.

Hỏi bằng giọng nói cần trình duyệt Chrome hoặc Edge, micro, kết nối Internet và địa chỉ truy cập HTTPS (hoặc
`localhost`); truy cập bằng địa chỉ IP nội bộ qua `http://` thì micro bị trình duyệt chặn, bảng cài đặt ghi `Micro chỉ
dùng được trên kết nối HTTPS`. Âm thanh được trình duyệt gửi tới dịch vụ nhận dạng giọng nói của hãng trình duyệt.
