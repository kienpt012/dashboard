# Kết nối dữ liệu ngoài

Mỗi bảng tự khai báo trong **Kho dữ liệu** gắn được một nguồn kết nối để hệ thống tự lấy số liệu thay cho nhập tay:

| Loại nguồn | Dùng khi | Xác thực |
|---|---|---|
| **LGSP** | Dữ liệu chia sẻ của Thành phố qua nền tảng tích hợp, chia sẻ dữ liệu (LGSP): gọi API đại diện bằng access token của tài khoản kết nối được cấp | Lấy access token tại địa chỉ cấp token (OAuth 2.0 hoặc đăng nhập JSON), gửi kèm mỗi lời gọi |
| **API trực tiếp** | Hệ thống chuyên ngành có API riêng | Không, token cố định, khoá API (tiêu đề hoặc tham số), tài khoản và mật khẩu (Basic) |
| **Tệp** | Đơn vị gửi tệp JSON, XML hoặc Excel định kỳ, đặt vào thư mục nguồn trên máy chủ | Không |

Dữ liệu lấy về đi đúng đường nhập Excel của Kho dữ liệu (`apps/api/src/datasets.ts`), không có đường xử lý thứ hai:

1. **Tiếp nhận**: lấy token (LGSP), gọi nguồn, đọc các trang nếu có phân trang. Mỗi phản hồi tối đa 10 MB, không theo
   chuyển hướng.
2. **Chuẩn hoá và kiểm tra**: đọc JSON, XML hoặc Excel thành danh sách bản ghi, ánh xạ trường nguồn về cột của bảng
   (`connectors/mapping.ts`), rồi chuẩn hoá và kiểm tra từng dòng bằng `checkRecords` — cùng hàm nhập Excel dùng: kiểu
   số, ngày, danh mục, cột bắt buộc. Chỉ một bản ghi lỗi là không ghi gì; nhật ký giữ lỗi của 20 bản ghi đầu.
3. **Nạp trong một giao dịch có lưu nguồn gốc**: `writeRecords` ghi trong giao dịch `Serializable`; mỗi dòng mang
   `sourceRunId` (lượt lấy) và `sourceKey` (khoá nguồn), ghi nhật ký hệ thống `DATASET_SYNCED` trong cùng giao dịch, rồi
   tính lại các chỉ tiêu tự tính dùng bảng. Lỗi khi ghi thì hoàn tác toàn bộ, bảng giữ nguyên.

Quản trị viên chạy thử được bất cứ lúc nào: hệ thống làm bước 1 và 2, trả số bản ghi hợp lệ, lỗi từng bản ghi, dòng
mẫu, tên các trường đọc được ở nguồn và số dòng nhập tay cùng khoá sẽ được nguồn nhận về; không ghi gì vào bảng.

## Khai báo một nguồn LGSP

Cần có trước: tài khoản kết nối do Trung tâm Chuyển đổi số Thành phố cấp, và đặc tả dịch vụ của nguồn (địa chỉ cấp token,
cách cấp token, địa chỉ API đại diện, tham số, cấu trúc dữ liệu trả về, bảng mã).

1. **Đặt bí mật** ở máy chủ: sao chép `.env.connectors.example` thành `.env.connectors` (không đưa vào Git), điền
   `CONNECTOR_LGSP_HCM_CLIENT_ID`, `CONNECTOR_LGSP_HCM_CLIENT_SECRET` — hoặc `..._USERNAME`, `..._PASSWORD` nếu LGSP cấp
   tài khoản, mật khẩu. `LGSP_HCM` là mã tài khoản kết nối, tự đặt, dùng lại ở bước 4.
2. **Cho phép máy chủ LGSP** trong `.env`: `CONNECTOR_ALLOWED_HOSTS=<tên máy chủ LGSP>` khi LGSP nằm trong mạng nội bộ,
   mạng truyền số liệu chuyên dùng, dùng http hoặc cổng khác 443. Máy chủ dùng chứng chỉ của CA trong nước chưa có trong
   kho chứng chỉ của Node.js thì đặt tệp PEM vào thư mục tệp nguồn và khai `NODE_EXTRA_CA_CERTS` trong `.env.connectors`.
3. **Khởi động lại API**: `docker compose up -d api` (hoặc chạy lại `start-ioc.cmd`).
4. **Khai báo nguồn**: quản trị viên mở bảng ở **Kho dữ liệu**, thẻ `Kết nối`, bấm `Khai báo nguồn`, chọn `LGSP`, điền
   địa chỉ API đại diện, địa chỉ cấp token, cách lấy token, mã tài khoản kết nối `LGSP_HCM`, đường dẫn tới danh sách bản
   ghi và trường nguồn của từng cột. Thẻ `Kết nối` ghi từng biến môi trường cần có là đã đặt hay chưa (chỉ ghi có hay
   không, không bao giờ hiện giá trị).
5. **Chạy thử**, sửa ánh xạ tới khi không còn bản ghi lỗi.
6. **Lấy và ghi** một lần, kiểm tra thẻ `Dữ liệu`.
7. **Bật lấy theo lịch**. Lịch theo `Chu kỳ cập nhật` của bảng.

Cấu hình tương ứng mà API lưu (`PUT /api/datasets/<mã bảng>/connector`), với địa chỉ minh hoạ:

```json
{
  "kind": "LGSP",
  "endpoint": "https://lgsp.example.gov.vn/dvc/v1/thong-ke-ho-so?maDonVi=25747&tuNgay={{dau_thang:vn}}&denNgay={{hom_nay:vn}}",
  "format": "auto",
  "request": { "method": "GET", "timeoutSeconds": 30 },
  "auth": {
    "type": "lgsp",
    "tokenUrl": "https://lgsp.example.gov.vn/token",
    "grant": "client_credentials",
    "clientAuth": "basic"
  },
  "credentialKey": "LGSP_HCM",
  "mapping": {
    "recordsPath": "data.items",
    "fields": [
      { "column": "thang", "source": "kyBaoCao" },
      { "column": "linh_vuc", "source": "tenLinhVuc" },
      { "column": "so_ho_so", "source": "tongSoHoSo" },
      { "column": "tinh_trang", "source": "trangThai", "map": { "1": "Đúng hạn", "2": "Trễ hạn" } }
    ],
    "mode": "upsert",
    "keyColumns": ["thang", "linh_vuc"]
  }
}
```

## Bí mật của tài khoản kết nối

Mật khẩu, khoá, token không lưu trong CSDL và không ghi ra nhật ký. Cấu hình nguồn chỉ giữ **mã tài khoản kết nối**; giá
trị đọc từ biến môi trường `CONNECTOR_<MÃ>_<TRƯỜNG>` lúc chạy. Bản Docker nạp các biến này từ `.env.connectors`
(`env_file` của dịch vụ `api`, không bắt buộc có tệp); chạy API ngoài Docker thì đặt trong `.env` hoặc `.env.connectors`
ở thư mục chạy API.

| Xác thực | Biến cần có |
|---|---|
| LGSP, mã ứng dụng (`client_credentials`) | `CLIENT_ID`, `CLIENT_SECRET` |
| LGSP, tài khoản kết nối (`password`) | `USERNAME`, `PASSWORD`; thêm `CLIENT_ID`, `CLIENT_SECRET` nếu LGSP yêu cầu |
| LGSP, đăng nhập JSON (`json`) | `USERNAME`, `PASSWORD` |
| API, token cố định (`bearer`) | `TOKEN` |
| API, khoá trong tiêu đề (`header`) hoặc trên địa chỉ (`query`) | `API_KEY` |
| API, tài khoản và mật khẩu (`basic`) | `USERNAME`, `PASSWORD` |

Mã tài khoản gồm chữ in hoa không dấu, số, gạch dưới (2–41 ký tự), ví dụ `LGSP_HCM`. Giá trị có ký tự `$` thì đặt trong
dấu nháy đơn. Access token LGSP chỉ giữ trong bộ nhớ của tiến trình API tới 30 giây trước khi hết hạn (không có thời hạn
trong phản hồi thì 10 phút); máy chủ báo 401 thì xin token mới và gọi lại đúng một lần. Tiêu đề bổ sung không được mang
thông tin xác thực (`Authorization`, `X-API-Key`, `Cookie`…): phải đi qua mã tài khoản kết nối.

## Cấu hình nguồn

**Địa chỉ** của API (`https://` hoặc `http://`), hoặc đường dẫn tương đối của tệp trong thư mục nguồn
(`CONNECTOR_FILE_DIR`; bản Docker gắn thư mục `CONNECTOR_FILE_HOST_DIR` vào `/data/ket-noi`, chỉ đọc). Địa chỉ và thân
yêu cầu dùng được các biến, tính theo giờ Việt Nam:

| Biến | Giá trị |
|---|---|
| `{{nam}}`, `{{thang}}` | Năm, tháng hiện tại (`2026`, `12`) |
| `{{hom_nay}}`, `{{dau_thang}}`, `{{dau_nam}}` | Ngày hôm nay, ngày đầu tháng, ngày đầu năm |
| `{{lan_truoc}}` | Ngày của lần lấy thành công gần nhất (chưa có thì ngày đầu năm) |

Ngày mặc định viết `2026-12-18`; thêm `:vn` để có `18/12/2026`, `:so` để có `20261218`.

**Định dạng**: tự nhận (theo nội dung), JSON, XML hoặc Excel `.xlsx`.

**Yêu cầu gửi đi**: `GET` hoặc `POST`; thân yêu cầu JSON, XML hoặc form (khuôn có biến, tối đa 20.000 ký tự); tối đa 10
tiêu đề bổ sung; thời gian chờ 5–120 giây (mặc định 30). Phân trang: tham số số trang, trang đầu 0 hoặc 1, tham số và cỡ
trang (tối đa 2.000), số trang tối đa (mặc định 20, tối đa 100). Trang rỗng hoặc ít bản ghi hơn cỡ trang là trang cuối;
còn dữ liệu sau số trang tối đa thì lượt lấy báo lỗi `TOO_MANY_PAGES` thay vì ghi thiếu.

**Xác thực LGSP**: địa chỉ cấp token; cách lấy token `client_credentials` (mặc định), `password` (OAuth 2.0, gửi dạng
form) hoặc `json` (gửi `{"username": …, "password": …}`, tên hai trường đổi được); mã ứng dụng gửi qua tiêu đề Basic
(mặc định) hoặc trong thân; `scope` nếu LGSP yêu cầu; trường chứa token và thời hạn trong phản hồi (mặc định
`access_token`, `expires_in`; viết `data.token` nếu nằm sâu hơn); tiêu đề gửi token (mặc định `Authorization: Bearer …`).

**Ánh xạ**:

- `recordsPath`: đường dẫn tới danh sách bản ghi, viết `data.items` hoặc `data/items`; để trống khi cả phản hồi JSON là
  một danh sách. Phản hồi chỉ có một bản ghi (XML một phần tử lặp) vẫn được đọc như danh sách một phần tử.
- `fields`: mỗi cột của bảng lấy từ một trường nguồn (`source`) hoặc một giá trị cố định (`value`), kèm bảng mã nếu nguồn
  dùng mã (`"1" → "Đúng hạn"`, tối đa 200 giá trị). Để trống thì hệ thống tự khớp tên trường với mã cột hoặc nhãn cột,
  như dòng tiêu đề khi nhập Excel. Có ánh xạ thì phải đủ các cột bắt buộc.
- Định dạng máy được đổi trước khi kiểm tra: số viết dấu chấm thập phân (`1234.5`), ngày ISO (có múi giờ thì đổi về
  ngày Việt Nam), `yyyymmdd` (chuỗi hoặc số), `dd/mm/yyyy`, mốc thời gian mili giây.
- `mode`: `replace` thay toàn bộ dòng do nguồn ghi lần trước bằng dữ liệu lần này; `upsert` cập nhật dòng trùng cột khoá
  (1–3 cột), thêm dòng mới, giữ dòng cũ không còn ở nguồn.
- `keyColumns`: bắt buộc với `upsert`, không bắt buộc với `replace`. Khi có cột khoá, dòng nhập tay trùng khoá với một bản
  ghi nguồn (ví dụ cùng tháng) được nguồn nhận về: cập nhật theo số liệu nguồn và chuyển sang chỉ đọc, thay vì thêm một
  dòng thứ hai cho cùng kỳ. Chạy thử báo trước số dòng như vậy; nhật ký kết nối và nhật ký hệ thống ghi số dòng đã nhận.
  Dòng nhập tay khác giữ nguyên. Không có cột khoá thì nguồn không đụng tới dòng nhập tay.
- `sheet`: trang tính của tệp Excel (để trống lấy trang đầu); dòng 1 là tiêu đề như mẫu nhập Excel.

**XML** đọc bằng `saxes`: bỏ tiền tố không gian tên (`ns2:HoSo` → `HoSo`), thuộc tính là `@ten`, phần tử lặp thành danh
sách, phần tử có cả thuộc tính và chữ thì phần chữ là `#text`, `xsi:nil="true"` là ô trống. Tài liệu có `<!DOCTYPE>`
bị từ chối (chặn XXE, bom thực thể); tối đa 100 cấp lồng nhau và 500.000 phần tử. Phản hồi có chữ ký số XML (`Signature`) được nhận
biết và ghi `Có chữ ký số` ở nhật ký và bản xem trước, **nhưng chữ ký chưa được kiểm tra** (xem phần cuối).

## Lịch chạy

Lịch suy từ `Chu kỳ cập nhật` của bảng (chữ tự do), mỗi kỳ lấy một lần:

| Chu kỳ ghi | Lịch |
|---|---|
| `Mỗi 30 phút` (15–720 phút), `Mỗi 2 giờ`, `Hằng giờ` (1–168 giờ) | Cách lần lấy thành công gần nhất đúng khoảng đó |
| `Hằng ngày`, `Hằng tuần` | Từ 0 giờ mỗi ngày, từ thứ Hai mỗi tuần |
| `Hằng tháng`, `Hằng quý`, `6 tháng`, `Hằng năm` | Từ ngày đầu kỳ |
| `Hằng tháng, ngày 20`, `Hằng quý, trước ngày 20`… | Từ ngày 20 của tháng cuối kỳ — cùng cách tính hạn báo cáo, vì tới lúc đó số liệu của kỳ mới đủ |
| `Sau mỗi cuộc họp`, `Khi ban hành văn bản`… | Không có lịch cố định: chỉ chạy tay |

Tiến trình nền trong API quét các nguồn đến lịch mỗi `CONNECTOR_POLL_MS` (mặc định 60 giây), tối đa 5 nguồn một lượt.
Lấy lỗi thì thử lại sau 15 phút, 30 phút, 1 giờ… tối đa 6 giờ; máy chủ trả 429 kèm `Retry-After` thì chờ ít nhất chừng
đó (tối đa 24 giờ). Mỗi nguồn chỉ một lượt chạy một lúc (khoá thuê 30 phút trên dòng `DatasetConnector`); API khởi động
lại giữa chừng thì lượt dở được ghi `INTERRUPTED`. Nguồn mới khai báo chưa chạy theo lịch cho tới khi quản trị viên bật.
`DISABLE_CONNECTOR_WORKER=true` tắt tiến trình nền (vẫn chạy tay được).

## Nhật ký kết nối

Mỗi lượt lấy (theo lịch, chạy tay, chạy thử) ghi một dòng `ConnectorRun`: thời điểm bắt đầu, kết thúc, nguồn (địa chỉ
đã điền biến, bỏ phần tham số), số bản ghi nhận, ghi, lỗi, mã lỗi, thông báo, mã HTTP, người chạy. Không lưu phần thân
phản hồi, token, mật khẩu. Giữ 300 lượt gần nhất của mỗi nguồn (cộng các lượt còn dòng dữ liệu tham chiếu). Xem ở thẻ
`Kết nối` của bảng và màn hình **Kết nối dữ liệu** (DL-06).

| Mã lỗi | Nghĩa |
|---|---|
| `CONFIG` | Cấu hình không còn hợp lệ (cấu trúc bảng đã đổi), thiếu biến môi trường, thiếu `CONNECTOR_FILE_DIR` |
| `HOST_NOT_ALLOWED` | Máy chủ nội bộ, http hoặc cổng khác 443 mà chưa có trong `CONNECTOR_ALLOWED_HOSTS` |
| `NETWORK`, `TIMEOUT` | Không kết nối được, hết thời gian chờ |
| `TOKEN_FAILED` | Máy chủ cấp token từ chối tài khoản kết nối, hoặc phản hồi không có token |
| `UNAUTHORIZED`, `FORBIDDEN` | 401 sau khi đã thử token mới; 403 — tài khoản chưa được cấp quyền dùng dịch vụ |
| `NOT_FOUND` | 404, hoặc không có tệp trong thư mục nguồn |
| `RATE_LIMITED` | 429 — vượt hạn mức gọi |
| `SOURCE_ERROR` | Máy chủ nguồn lỗi (5xx) |
| `REQUEST_REJECTED`, `REDIRECT` | Mã 4xx khác; nguồn chuyển hướng (khai báo thẳng địa chỉ cuối) |
| `TOO_LARGE`, `TOO_MANY_PAGES`, `TOO_MANY_ROWS` | Quá 10 MB; còn trang sau số trang tối đa; quá 2.000 bản ghi một lượt |
| `BAD_FORMAT`, `MAPPING` | Không đọc được dữ liệu; không tìm thấy danh sách bản ghi hoặc ánh xạ không lấy được giá trị |
| `ROW_ERRORS` | Có bản ghi sai kiểu, thiếu cột bắt buộc, trùng khoá: không ghi bản ghi nào |
| `DATASET_FULL` | Bảng sẽ vượt 20.000 dòng: hoàn tác |
| `WRITE_FAILED`, `CONFLICT` | Ghi không thành công, giao dịch xung đột: hoàn tác, lần sau thử lại |
| `INTERRUPTED` | API khởi động lại giữa lượt lấy |

## An toàn

- Chỉ quản trị viên khai báo, chạy, xem nhật ký kết nối (`/api/connectors`, `/api/connector-runs`,
  `/api/datasets/:code/connector…`); vai trò khác xem dữ liệu và nhãn nguồn của bảng. Chạy tay, chạy thử giới hạn 30 lượt
  mỗi 10 phút cho mỗi người. Khai báo, sửa, gỡ, bật tắt lịch đều kiểm tra `expectedVersion` và ghi nhật ký hệ thống (`DATASET_CONNECTOR_*`).
- Máy chủ ngoài `CONNECTOR_ALLOWED_HOSTS` chỉ được gọi qua HTTPS cổng 443 tới địa chỉ công cộng; tên miền được phân giải
  trước và kết nối đúng địa chỉ đã kiểm tra (không gọi được vào mạng nội bộ qua DNS). Không theo chuyển hướng. Phản hồi
  nén được giải nén có giới hạn.
- Nguồn tệp chỉ đọc trong `CONNECTOR_FILE_DIR`: không `..`, không đường dẫn tuyệt đối, liên kết tượng trưng được giải rồi
  kiểm tra lại.
- Dữ liệu nguồn là dữ liệu không đáng tin: chỉ đi vào các cột đã khai báo qua cùng bước kiểm tra với nhập Excel; tên
  trường `__proto__`, `constructor`, `prototype` bị từ chối.
- Dòng do nguồn ghi chỉ đọc trên giao diện và API (sửa tại hệ thống nguồn rồi lấy lại). Gỡ nguồn thì dòng đã lấy được giữ
  lại và trở thành dòng nhập tay.

## Kiểm thử

`apps/api/test/dataset-connector-parsing.test.ts` (đọc XML, ánh xạ, lịch, chính sách máy chủ, kiểm tra cấu hình) và
`apps/api/test/dataset-connectors.test.ts` (máy chủ giả lập chạy trên `127.0.0.1`): cấp token, dùng lại token, token hết
hạn và 401, trả JSON và XML có chữ ký, lỗi 401/429/500 và thử lại theo lịch, API trực tiếp với khoá, POST có khuôn, phân
trang, ánh xạ và bảng mã, lỗi từng dòng, hoàn tác khi ghi lỗi hoặc vượt giới hạn, khoá thuê, nguồn tệp JSON/XML/Excel,
tiến trình nền, API quản trị, nhập Excel qua đường dùng chung. Chưa gọi thử hệ thống LGSP thật.

## Chưa có

- Kiểm tra chữ ký số XML (XML-DSig) của phản hồi: hiện chỉ nhận biết có chữ ký. Cần chứng thư của bên ký và quy định
  kiểm tra cụ thể của từng dịch vụ.
- Đặc tả dịch vụ cụ thể của từng nguồn LGSP (Y tế, Nội vụ…): cấu hình ở trên là khung chung, phải điền theo đặc tả khi được
  cấp tài khoản.
- Nhận dữ liệu do nguồn đẩy sang (webhook): hiện chỉ lấy chủ động theo lịch hoặc chạy tay.
- Token LGSP giữ trong bộ nhớ từng tiến trình API; chạy nhiều bản API thì mỗi bản xin token riêng (khoá thuê vẫn bảo đảm
  mỗi nguồn chỉ một lượt chạy một lúc).
