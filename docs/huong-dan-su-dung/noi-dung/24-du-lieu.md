## 2.3 Nhóm Dữ liệu

Nhóm `Dữ liệu` gồm kho số liệu nghiệp vụ để chỉ tiêu tự tính, kho văn bản (văn bản giao, chỉ đạo, minh chứng) có AI đọc và đề xuất chỉ tiêu, màn hình nhập số liệu hàng loạt bằng Excel, và kết nối dữ liệu ngoài để bảng dữ liệu tự lấy số liệu từ LGSP, API của hệ thống chuyên ngành hoặc tệp.

### DL-01 · Kho dữ liệu

**Đường dẫn:** menu `Dữ liệu` › `Kho dữ liệu` (`/admin/kho-du-lieu`) · **Vai trò:** tất cả xem được; quản trị, lãnh đạo, văn thư tạo bảng mới.

Kho dữ liệu lưu số liệu nghiệp vụ theo dòng — ví dụ số hồ sơ thủ tục hành chính từng tháng, các cuộc họp, tin bài. Chỉ tiêu tự tính lấy số từ các bảng này theo công thức, nên cập nhật bảng là cập nhật chỉ tiêu.

![Kho dữ liệu](anh/dl-01.png)

1. **`Tạo bảng dữ liệu`** — khai báo bảng mới: tên, mã bảng, phòng quản lý, chu kỳ cập nhật, cách thu thập và các cột.
2. **Ô tìm kiếm** — theo tên, mã bảng hoặc phòng quản lý.
3. **Lọc loại bảng** — `Tất cả`, `Dữ liệu hệ thống` (hệ thống tự ghi, ví dụ phản ánh của người dân), `Tự khai báo` (cán bộ nhập).
4. **Tên và mã bảng** — bấm để mở **Bảng dữ liệu** (DL-05).
5. **`Số dòng, Dữ liệu mới nhất, Chu kỳ`** — kiểm tra bảng có được cập nhật đúng chu kỳ không.
6. **`Chỉ tiêu dùng`** — số chỉ tiêu tự tính từ bảng; rê chuột để xem danh sách.
7. **`Loại`** — `Hệ thống`, `Tự khai báo`, hoặc loại nguồn kết nối (`LGSP`, `API trực tiếp`, `Tệp`) khi bảng lấy dữ liệu từ nguồn ngoài.

### DL-05 · Bảng dữ liệu

**Đường dẫn:** bấm tên bảng ở DL-01 (`/admin/kho-du-lieu/<mã bảng>`) · **Vai trò:** tất cả xem được; trưởng phòng, chuyên viên của phòng quản lý cùng quản trị, lãnh đạo, văn thư thêm, sửa dòng.

![Bảng dữ liệu](anh/dl-05.png)

1. **Tên bảng và loại** — `Tự khai báo` hoặc `Dữ liệu hệ thống`; bảng có nguồn kết nối có thêm nhãn loại nguồn (`LGSP`, `API trực tiếp`, `Tệp`).
2. **Mã bảng, phòng quản lý, số dòng, thời điểm có dữ liệu mới nhất.**
3. **`Sửa cấu trúc`** — đổi thông tin bảng, thêm, sửa cột (quản trị, lãnh đạo, văn thư).
4. **`Tải mẫu Excel, Nhập Excel`** — tải tệp mẫu đúng cột của bảng, điền nhiều dòng rồi nhập một lần.
5. **`Thêm dòng`** — nhập một dòng dữ liệu.
6. **Các thẻ** — `Dữ liệu`, `Cấu trúc` (mã cột, nhãn, kiểu, bắt buộc, giá trị danh mục), `Chỉ tiêu dùng` (chỉ tiêu tự tính từ bảng, bấm để mở CT-06), `Kết nối` (nguồn kết nối của bảng, chỉ quản trị thấy), `Thông tin` (hệ thống nguồn, chu kỳ cập nhật, cách thu thập, mô tả).
7. **Sửa, xoá dòng** — biểu tượng bút và thùng rác ở cuối dòng; xoá có hỏi xác nhận. Dòng lấy từ nguồn kết nối không sửa, xoá được: sửa tại hệ thống nguồn rồi lấy lại.

#### Cập nhật số liệu cho chỉ tiêu tự tính

1. Mở bảng nguồn — từ DL-01, hoặc bấm liên kết `Nguồn` trong khung `Cách tính` của hồ sơ chỉ tiêu (CT-06).
2. Bấm `Thêm dòng`, nhập các cột (cột bắt buộc có dấu \*), bấm `Lưu`. Sửa dòng sai bằng biểu tượng bút.
3. Nhiều dòng một lúc: bấm `Tải mẫu Excel`, điền tệp, bấm `Nhập Excel` và kéo tệp vào.
4. Hệ thống tính lại ngay các chỉ tiêu dùng bảng này và ghi một báo cáo tự tính vào hồ sơ từng chỉ tiêu, nêu người đã cập nhật dữ liệu.

> Bảng `Dữ liệu hệ thống` do hệ thống tự ghi (ví dụ phản ánh của người dân), không thêm, sửa tay được.

#### Lấy dữ liệu từ nguồn kết nối

Bảng tự khai báo gắn được một nguồn kết nối để hệ thống tự lấy số liệu theo `Chu kỳ cập nhật` của bảng: `LGSP` (dữ liệu chia sẻ của Thành phố, gọi bằng tài khoản kết nối được cấp), `API trực tiếp` (hệ thống chuyên ngành có API riêng) hoặc `Tệp` (tệp JSON, XML, Excel đơn vị gửi, đặt trong thư mục nguồn trên máy chủ). Số liệu lấy về được kiểm tra từng dòng như khi nhập Excel; chỉ cần một bản ghi lỗi là không ghi gì. Quản trị viên khai báo nguồn ở thẻ `Kết nối`. Mật khẩu, khoá của tài khoản kết nối do người quản trị máy chủ đặt trong tệp cấu hình của máy chủ, không nhập trên giao diện (cách đặt xem tài liệu `docs/ket-noi-du-lieu.md`).

![Thẻ Kết nối của bảng dữ liệu](anh/dl-05-ket-noi.png)

1. **Nhãn loại nguồn** — mọi người xem bảng đều thấy bảng lấy dữ liệu từ đâu.
2. **Thẻ `Kết nối`** — chỉ quản trị thấy; bảng chưa có nguồn thì có nút `Khai báo nguồn`.
3. **`Chạy thử`, `Lấy và ghi`** — `Chạy thử` đọc nguồn và kiểm tra, không ghi gì vào bảng; `Lấy và ghi` lấy và ghi ngay, có hỏi xác nhận.
4. **`Sửa nguồn`, `Gỡ nguồn`** — gỡ nguồn có hỏi xác nhận; dữ liệu đã lấy được giữ lại và sửa được như dòng nhập tay.
5. **Thông tin nguồn** — loại nguồn, định dạng, địa chỉ, cách xác thực, ánh xạ. `Tài khoản kết nối` ghi tên các biến môi trường cần đặt trên máy chủ: màu xanh là đã đặt, màu đỏ là chưa đặt (giá trị không bao giờ hiện).
6. **`Lấy theo lịch`, `Lần tới`** — bật, tắt lấy dữ liệu tự động; lịch suy từ `Chu kỳ cập nhật` của bảng (ví dụ `Hằng tháng, trước ngày 20` lấy mỗi tháng từ ngày 20). Chu kỳ không có lịch cố định (`Sau mỗi cuộc họp`…) thì chỉ chạy tay.
7. **`Lần gần nhất`, `Thành công gần nhất`.**
8. **`Nhật ký kết nối`** — mỗi lượt lấy một dòng: thời điểm, cách chạy (`Theo lịch`, `Chạy tay`, `Chạy thử`), kết quả, số bản ghi nhận, số dòng ghi, số bản ghi lỗi, mã lỗi (rê chuột để xem chi tiết), người chạy. Bấm dấu `+` đầu dòng để xem nguồn, kết quả ghi và lỗi từng bản ghi.

Khai báo nguồn (bấm `Khai báo nguồn` hoặc `Sửa nguồn`):

![Khai báo nguồn kết nối](anh/dl-05-khai-bao-nguon.png)

1. **`Loại nguồn`** — `LGSP`, `API trực tiếp` hoặc `Tệp`.
2. **`Địa chỉ API đại diện`** (với API là `Địa chỉ API`, với tệp là `Tệp nguồn`) — dùng được các biến ngày tháng như `{{nam}}`, `{{thang}}`, `{{hom_nay}}`, `{{dau_thang}}`, `{{lan_truoc}}`; rê chuột vào dấu `?` để xem.
3. **Cách lấy token** — `Địa chỉ cấp token`, `Cách lấy token`, `Gửi mã ứng dụng` theo đặc tả dịch vụ LGSP cấp; mục `Tuỳ chỉnh theo đặc tả dịch vụ` dùng khi tên trường token khác mặc định. Với API trực tiếp là `Xác thực`: không, token, khoá hoặc tài khoản.
4. **`Mã tài khoản kết nối`** — tự đặt, ví dụ `LGSP_HCM`; dòng dưới ghi tên biến môi trường người quản trị máy chủ cần đặt.
5. **`Yêu cầu gửi đi`** — phương thức, thân yêu cầu, tiêu đề bổ sung, lấy theo trang; chỉ mở khi đặc tả dịch vụ yêu cầu.
6. **Ánh xạ vào bảng** — `Đường dẫn danh sách bản ghi` (ví dụ `data.items`), `Cách ghi` (`Thay toàn bộ` dữ liệu đã lấy lần trước, hoặc `Cập nhật theo khoá`) và `Cột khoá` (ví dụ tháng).
7. **Bảng ánh xạ** — mỗi cột của bảng lấy từ `Trường nguồn` nào hoặc một `Giá trị cố định`; `Bảng mã` đổi mã của nguồn ra giá trị của bảng, ví dụ `1=Đúng hạn; 2=Trễ hạn`. Chọn `Tự khớp tên trường với nhãn hoặc mã cột` khi tên trường ở nguồn trùng tên cột.

Bấm `Lưu`, rồi `Chạy thử`:

![Kết quả chạy thử](anh/dl-05-chay-thu.png)

1. **Kết quả kiểm tra** — số bản ghi hợp lệ trên tổng số; có lỗi thì liệt kê lỗi của từng bản ghi. Khi có cột khoá, dòng thông báo cho biết số dòng nhập tay cùng khoá sẽ được thay bằng số liệu nguồn.
2. **Dòng mẫu** — số liệu sau khi chuẩn hoá, đúng như sẽ ghi vào bảng.
3. **`Trường của bản ghi đầu tiên`** — tên các trường đọc được ở nguồn, dùng để điền `Trường nguồn` ở bảng ánh xạ.

Không còn lỗi thì bấm `Lấy và ghi` một lần, kiểm tra thẻ `Dữ liệu`, rồi bật `Lấy theo lịch`. Mỗi lần ghi, hệ thống tính lại các chỉ tiêu dùng bảng như khi cập nhật bằng tay.

> Khi có `Cột khoá`, dòng nhập tay trùng khoá với một bản ghi của nguồn (ví dụ cùng tháng) được thay bằng số liệu nguồn và chuyển sang chỉ đọc, để mỗi kỳ chỉ có một dòng. Các dòng nhập tay khác giữ nguyên.

### DL-02 · Kho văn bản

**Đường dẫn:** menu `Dữ liệu` › `Kho văn bản` (`/admin/documents`) · **Vai trò:** tất cả xem được; quản trị, lãnh đạo, văn thư, trưởng phòng, chuyên viên tải lên và sửa thông tin; chỉ quản trị xoá.

Kho văn bản lưu văn bản giao chỉ tiêu, văn bản chỉ đạo và minh chứng. Văn bản tải lên được hệ thống đọc chữ (cả bản quét), ghi vị trí từng dòng để mở đúng chỗ khi tra cứu, và — nếu được bật — AI đọc để đề xuất chỉ tiêu.

![Kho văn bản](anh/dl-02.png)

1. **`Tải văn bản lên`.**
2. **Tìm kiếm và lọc** — theo trích yếu, số hiệu, mã, tên tệp; lọc `Trạng thái` và `Phòng liên quan`.
3. **Văn bản** — trích yếu; dòng dưới ghi mã văn bản (VB-năm-số), số hiệu và tên tệp. Bấm để mở **Xác minh trích xuất** (DL-04).
4. **`Trạng thái`** — `Chờ xử lý`, `Đang xử lý`, `Đã xử lý` hoặc `Lỗi xử lý` (rê chuột để xem lỗi).
5. **`Đề xuất`** — số chỉ tiêu AI đề xuất từ văn bản.
6. **`Tải lên`** — người tải và thời điểm.
7. **Menu dòng** — `Xác minh trích xuất`, `Tải tệp gốc`, `Sửa thông tin`, `Xoá` (chỉ quản trị).

#### Tải văn bản lên

1. Bấm `Tải văn bản lên`.
2. Kéo tệp vào khung hoặc bấm để chọn: PDF (kể cả bản quét), Word (.docx), Excel (.xlsx) hoặc ảnh chụp JPEG, PNG, WEBP; tối đa 25 MB mỗi tệp.
3. Nhập `Trích yếu` (bỏ trống thì hệ thống lấy theo tên tệp) và các thông tin còn lại.
4. Chọn bật hoặc tắt `Đề xuất chỉ tiêu từ văn bản`.
5. Bấm `Tải lên`. Hệ thống mở **Xác minh trích xuất** (DL-04) của văn bản vừa tải; văn bản ở trạng thái `Chờ xử lý`, rồi `Đang xử lý` trong lúc hệ thống đọc; văn bản dài, bản quét cần vài phút.

![Hộp tải văn bản lên](anh/dl-02-tai-len.png)

1. **Khung chọn tệp.**
2. **`Trích yếu`** — từ 3 đến 300 ký tự.
3. **`Loại văn bản`, `Số hiệu`, `Cơ quan ban hành`, `Ngày ban hành`.**
4. **`Năm áp dụng`, `Phòng liên quan`.**
5. **`Ghi chú`.**
6. **`Đề xuất chỉ tiêu từ văn bản`** — bật với văn bản giao chỉ tiêu mới. Tắt khi văn bản chỉ để lưu, tra cứu và định vị nguồn (ví dụ phụ lục giao chỉ tiêu cho nhiều xã, phường đã có chỉ tiêu trong hệ thống); vẫn chạy trích xuất sau được tại DL-04.
7. **`Tải lên`.**

#### Sửa thông tin văn bản

Ở menu cuối dòng, chọn `Sửa thông tin`; sửa trích yếu, loại, số hiệu, cơ quan, ngày ban hành, năm, phòng liên quan, ghi chú rồi bấm `Lưu`. Tệp đã tải không thay được — muốn thay tệp, tải văn bản mới. Mọi lần sửa được ghi vào **Nhật ký hệ thống** (HT-05).

> Văn bản đã tải vào kho dùng được ở nhiều nơi: làm `Văn bản giao` của bộ chỉ tiêu (CT-01) hoặc chỉ tiêu, làm văn bản chỉ đạo, minh chứng báo cáo (CT-06).

### DL-04 · Xác minh trích xuất

**Đường dẫn:** bấm tên văn bản ở DL-02 (`/admin/documents/<mã hồ sơ>`) · **Vai trò:** tất cả xem được; xử lý đề xuất theo quyền ở mục 3.4.

Màn hình đặt bản gốc của văn bản cạnh các chỉ tiêu AI đề xuất, để cán bộ đối chiếu từng đề xuất trước khi trình, duyệt. Đề xuất của AI không bao giờ tự thành chỉ tiêu chính thức.

![Xác minh trích xuất](anh/dl-04.png)

1. **`Tệp gốc, Trích xuất lại`** — tải tệp; yêu cầu AI đọc lại văn bản (có hỏi xác nhận). Khi AI đang chạy, nút `Dừng trích xuất` hiện thay; kết quả chưa hoàn tất sẽ không được áp dụng.
2. **`Bản gốc / Chữ đã đọc`** — `Bản gốc` hiện văn bản như khi mở bằng phần mềm gốc (PDF, Word, ảnh chụp); `Chữ đã đọc` hiện phần chữ hệ thống đọc được, trình bày theo đề mục, mục đánh số và bảng, dùng để kiểm tra bản quét có đọc đúng không. Tệp Excel chỉ có chế độ chữ, các ô hiện thành bảng.
3. **`Về dòng tô sáng`** — đưa khung xem về đoạn của đề xuất đang chọn.
4. **Đoạn tô sáng "Đề xuất lấy từ đây"** — bấm vào một thẻ đề xuất, bản gốc tự chuyển đúng trang và tô đoạn văn AI đã dựa vào.
5. **Lọc đề xuất** — `Chờ xử lý`, `Đã duyệt`, `Từ chối`, `Tất cả`.
6. **Thẻ đề xuất** — tên chỉ tiêu, mục tiêu, kỳ báo cáo, phòng chủ trì, năm, hạn, căn cứ; góc phải ghi trạng thái (`Chưa trình`, `Chờ duyệt`…).
7. **Nhãn của thẻ** — độ tin cậy, `Chỉ tiêu mới` hoặc `Cập nhật số liệu`, trang lấy đề xuất.
8. **Nút xử lý** — `Sửa` (hiệu chỉnh trước khi trình), `Trình`, `Từ chối` (kèm lý do), `Duyệt`; nút hiện theo vai trò.
9. **`Có thể trùng`** — đề xuất giống một chỉ tiêu đã có; kiểm tra kỹ trước khi duyệt để tránh tạo trùng.

#### Đối chiếu và xử lý đề xuất

1. Bấm từng thẻ đề xuất; đọc đoạn tô sáng ở bản gốc, so với tên, mục tiêu, kỳ báo cáo, phòng chủ trì trên thẻ.
2. Sai hoặc thiếu: bấm `Sửa`, chỉnh rồi lưu (thẻ có nhãn `Đã hiệu chỉnh`).
3. Đúng: bấm `Trình` để gửi lãnh đạo, hoặc `Duyệt` nếu có quyền; không phải chỉ tiêu: bấm `Từ chối` và ghi lý do.
4. Chỉ tiêu được duyệt xuất hiện ở **Danh mục chỉ tiêu** (CT-02), có liên kết về đúng dòng của văn bản này. Toàn bộ quy trình xem mục 3.4.

> Văn bản giao chỉ tiêu cho nhiều xã, phường (mỗi đơn vị một phần mở đầu bằng "ĐƠN VỊ: …"): AI chỉ đọc phần của địa phương mình; khung `Lượt xử lý` cuối trang ghi rõ các trang đã đọc. Nếu không nhận ra phần của địa phương, AI đọc toàn văn bản và khung `Lượt xử lý` cũng ghi lại điều này — kiểm tra `Tên ngắn` tại **Thiết lập địa phương** (HT-01).

### DL-07 · Kho thủ tục hành chính

Mở `Dữ liệu` › `Kho thủ tục hành chính` (`/admin/kho-thu-tuc`). Mọi tài khoản nội bộ được tìm theo mã, tên hoặc lĩnh vực và lọc tình trạng tài liệu. Quản trị hệ thống, Lãnh đạo UBND và Văn thư được bấm `Cập nhật dữ liệu`. Theo dõi số thủ tục mới, thay đổi và bị gỡ.

Kho này phục vụ hỏi đáp. Khi dịch vụ tạm dừng, bấm `Thử lại` sau khi có kết nối. Để kiểm tra hồ sơ người dân hoặc rà soát mẫu tờ khai, mở `/thu-tuc` hoặc ND-03.

### DL-03 · Nhập số liệu Excel

**Đường dẫn:** menu `Dữ liệu` › `Nhập số liệu Excel` (`/admin/imports`); với trưởng phòng, chuyên viên menu ghi `Nộp báo cáo Excel` · **Vai trò:** quản trị, trưởng phòng, chuyên viên (lãnh đạo UBND không ghi số liệu nên không có màn hình này).

Dùng khi cần cập nhật số liệu nhiều chỉ tiêu của một phòng cùng lúc bằng phiếu Excel do hệ thống phát hành. Các bước chi tiết, cách điền phiếu và xử lý lỗi xem mục 3.5.

![Nhập số liệu Excel](anh/dl-03.png)

1. **Bước 1** `Tải phiếu hiện trạng` — chọn năm (quản trị chọn thêm `Phòng ban`), bấm `Tải phiếu Excel`.
2. **Bước 2** `Tải lên và đối soát` — kéo phiếu đã điền vào khung, bấm `Đối soát`. Đối soát chỉ kiểm tra, chưa đổi số liệu.
3. **Bước 3** `Ghi nhận` (với trưởng phòng, chuyên viên là `Gửi duyệt`) — quản trị bấm `Ghi nhận số liệu` (số liệu chính thức ngay); trưởng phòng, chuyên viên bấm `Gửi số liệu` (mỗi dòng thành một báo cáo chờ duyệt ở CT-04).
4. **`Kết quả đối soát`** — `Tổng dòng`, `Có thay đổi`, `Không đổi`, `Lỗi` và bảng số cũ → số mới hoặc nội dung lỗi từng dòng.
5. **`Lịch sử nhập`** — các lượt nhập với tệp, phòng, người nộp, số dòng, trạng thái, thời gian.

### DL-06 · Kết nối dữ liệu

**Đường dẫn:** menu `Dữ liệu` › `Kết nối dữ liệu` (`/admin/ket-noi-du-lieu`) · **Vai trò:** quản trị.

Màn hình gom mọi nguồn kết nối của các bảng dữ liệu và nhật ký lấy dữ liệu chung, để theo dõi nguồn nào đang lấy theo lịch, nguồn nào lỗi.

![Kết nối dữ liệu](anh/dl-06.png)

1. **Số nguồn, số nguồn lấy theo lịch, số nguồn lỗi ở lần gần nhất.**
2. **`Bảng dữ liệu`** — tên bảng và loại nguồn; bấm để mở thẻ `Kết nối` của bảng (DL-05).
3. **`Nguồn`** — loại và địa chỉ nguồn (không hiện tham số trên địa chỉ); rê chuột để xem đủ.
4. **`Lịch`, `Lần tới`** — chu kỳ lấy theo lịch và lần chạy kế tiếp, hoặc `Chạy tay`.
5. **`Lần gần nhất`** — kết quả và thời điểm của lượt lấy gần nhất.
6. **`Tài khoản`** — `Đủ` khi máy chủ đã đặt đủ biến môi trường của tài khoản kết nối, `Thiếu` khi chưa (báo người quản trị máy chủ).
7. **Lọc nhật ký** — theo bảng dữ liệu, kết quả, cách chạy.
8. **`Nhật ký kết nối`** — các lượt lấy của mọi nguồn, mới nhất trước; bấm dấu `+` để xem chi tiết.

Mã lỗi thường gặp: `Vượt hạn mức gọi` (nguồn báo quá số lần gọi; khi bật `Lấy theo lịch`, hệ thống tự thử lại sau), `Không lấy được token` hoặc `Từ chối xác thực` (tài khoản kết nối sai hoặc hết hiệu lực), `Máy chủ chưa được phép` (người quản trị máy chủ cần thêm máy chủ nguồn vào danh sách cho phép), `Có bản ghi lỗi` (sửa ánh xạ hoặc báo đơn vị quản lý nguồn). Lượt lỗi không làm thay đổi dữ liệu của bảng.

> Hình ở mục này chụp trên máy thử, nguồn là máy chủ giả lập (địa chỉ `localhost`).
