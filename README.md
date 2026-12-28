# IOC — Trung tâm điều hành thông minh cấp xã

Hệ thống điều hành cho UBND xã, phường, đặc khu theo hướng **"từ dữ liệu đến trách nhiệm"**: số liệu được lấy từ kho
dữ liệu nghiệp vụ hoặc do cán bộ báo cáo kèm minh chứng, gom thành các bộ chỉ tiêu, hiển thị trên màn hình điều hành,
và mọi việc chờ đều có hạn, có người chịu trách nhiệm. Cài cho địa phương nào cũng được: tên đơn vị, cơ cấu tổ chức
và bộ chỉ tiêu được chọn qua trình thiết lập, không viết cứng trong mã nguồn.

**Nhánh `battle-wars`:** đọc [tài liệu bàn giao](docs/BAN_GIAO_BATTLE_WARS.md) trước khi chạy hoặc sửa.

[Bảng kiểm chung trong 60 phút](docs/KIEM_TRA_CHUNG.md)

## Tính năng

- **Bàn làm việc số**: trang vào của mỗi cán bộ — hôm nay và ngày mai làm gì (lịch lãnh đạo, hạn báo cáo, nhiệm vụ), nhắc
  việc của hệ thống, **giấy note** lãnh đạo và cán bộ dán cho nhau, khay **ứng dụng công vụ** mở đúng phần mềm theo vai trò
  (có số việc mới trên biểu tượng), ghim văn bản/chỉ tiêu, tiện ích và hình nền tuỳ chọn.
- **Trung tâm điều hành**: theo từng bộ chỉ tiêu và từng phòng — đạt, nguy cơ, quá hạn, thiếu báo cáo kỳ, việc bị treo,
  luồng cảnh báo, độ mới dữ liệu; **trình chiếu phòng họp** toàn màn hình tự chuyển trang.
- **Bộ chỉ tiêu** nhiều loại (kế hoạch, chấm điểm, nhiệm vụ, thống kê), nạp từ thư viện mẫu có căn cứ pháp lý:
  55 chỉ tiêu thống kê cấp xã (Thông tư 148/2026/TT-BTC), mẫu KT-XH và chuyển đổi số (DTI) của TP.HCM.
- **Hồ sơ chỉ tiêu ba phần**: chỉ đạo điều hành – thực hiện (số liệu theo kỳ, nguồn, minh chứng, giải trình) – đánh giá;
  chỉ tiêu cha–con; phiếu nguồn số liệu; dòng thời gian trách nhiệm.
- **Kho dữ liệu** và **chỉ tiêu tự tính** bằng công thức khai báo, có dấu vết tới từng dòng dữ liệu; nhập Excel theo mẫu;
  **kết nối dữ liệu ngoài** — lấy số liệu theo chu kỳ từ LGSP (API đại diện, access token), API của hệ thống chuyên ngành
  hoặc tệp JSON, XML, Excel, qua cùng bước kiểm tra với nhập Excel, có nhật ký kết nối.
- **Văn bản chỉ đạo**: chương trình công tác, thông báo kết luận, kế hoạch… được phân rã thành nhiệm vụ giao cho phòng
  (người phân việc là lãnh đạo UBND hoặc Chánh Văn phòng tuỳ địa phương); bảng **việc theo tháng** của từng phòng, in được;
  thống kê thực hiện theo văn bản, phòng, tháng và xuất Excel.
- **Chỉ tiêu do nhiều văn bản giao**: liên kết các chỉ tiêu cùng nội dung, nhập số một lần, mỗi văn bản giữ mức giao riêng.
- **Dự báo khả năng không đạt** từng chỉ tiêu (hồi quy logistic chạy ngay trong hệ thống, huấn luyện lại được khi có
  lịch sử thật) kèm giá trị dự báo cuối kỳ và các yếu tố ảnh hưởng.
- **Xem liên phòng** chỉ đọc; lãnh đạo chỉ xem, duyệt và yêu cầu cập nhật lại, không tự ghi số liệu.
- **Cơ chế trách nhiệm**: giao việc tới chuyên viên, giới hạn số lần chuyển việc, tự thông qua báo cáo/đề xuất khi người
  duyệt để quá hạn (ghi trách nhiệm), nhắc việc, yêu cầu giải trình, thông báo, màn hình trách nhiệm người đứng đầu.
- **Đề xuất chỉ tiêu** từ AI (trích xuất văn bản, OCR, chạy cục bộ) và từ cán bộ; kết quả AI phải có người rà soát và trình.
- **Lịch làm việc của lãnh đạo** theo tuần, công khai cho người dân trên cổng thông tin (kèm bản PDF đã ký).
- **Thủ tục hành chính cho người dân** (`/thu-tuc`, không cần đăng nhập): tìm bằng lời nói hằng ngày, có dấu hoặc không dấu;
  xem nơi nộp, giấy tờ, thời hạn, lệ phí kèm căn cứ; điền tờ khai ngay trên trình duyệt, quét được mã QR căn cước, rồi tải
  tệp Word đúng mẫu ban hành. Công báo được đọc hằng ngày: mẫu hết hiệu lực tự ngừng, thay đổi thành việc rà cho cán bộ.
- Phản ánh của người dân, cổng công khai, Public Dashboard Studio, xuất Excel, nhật ký hệ thống, nút **góp ý, báo lỗi**
  kèm địa chỉ trang trên mọi màn hình; khôi phục mật khẩu qua thư công vụ hoặc tin nhắn (khi đơn vị có cổng SMS).

**Công nghệ:** React, Vite, NestJS, Prisma, PostgreSQL, Ollama (Qwen3, bge-m3), Tesseract, Docker Compose, Nginx.

Tài liệu nghiệp vụ bản 2: [phân tích yêu cầu](docs/requirements/01-phan-tich-yeu-cau-khach-hang.md) ·
[thiết kế](docs/requirements/02-thiet-ke-ioc-v2.md) · [góp ý sau báo cáo 10/2026](docs/requirements/05-gop-y-sau-bao-cao-2026-10.md) ·
[quyết định D-009…D-052](docs/DECISIONS.md). Tài liệu theo mảng: [bàn làm việc số](docs/digital-workspace.md) ·
[văn bản chỉ đạo](docs/van-ban-chi-dao.md) · [dự báo và quyền xem](docs/du-bao-va-quyen-xem.md) ·
[kết nối dữ liệu ngoài](docs/ket-noi-du-lieu.md) · thủ tục hành chính: [nghiệp vụ](docs/nghiep-vu-thu-tuc-hanh-chinh.md),
[kiến trúc](docs/kien-truc-thu-tuc.md), [tra cứu và điền tờ khai](docs/tra-cuu-thu-tuc.md).

## Cài đặt

### Windows

**Yêu cầu:** Windows 10 22H2 hoặc Windows 11, Git, ảo hoá phần cứng bật trong BIOS, RAM 8 GB (16 GB nếu dùng AI), 15 GB dung lượng trống, kết nối Internet ở lần cài đầu.

```powershell
git clone https://github.com/kienpt012/dashboard.git C:\ioc
cd C:\ioc
.\start-ioc.cmd
```

Có thể nhấp đúp `start-ioc.cmd` thay cho lệnh cuối. Clone vào đường dẫn ngắn để tránh lỗi `Filename too long`.

`start-ioc.cmd` lần lượt:

1. Kiểm tra cấu hình máy và mã nguồn.
2. Cài Docker Desktop qua `winget` nếu chưa có (hỏi trước), khởi động Docker Engine.
3. Tạo `.env` với mật khẩu và khoá bí mật ngẫu nhiên.
4. Kiểm tra cổng 8080, 3000, 5432; đề nghị cổng khác nếu bị chiếm.
5. Cài Ollama và tải model AI (tuỳ chọn, khoảng 3,7 GB).
6. Build và khởi động PostgreSQL, API, web; áp dụng migration.
7. Nạp bộ dữ liệu mẫu nếu cơ sở dữ liệu trống (máy đang dùng bộ mẫu đời trước thì thay bằng bộ mới) và in tài khoản đăng nhập.

Lần cài đầu mất khoảng 10 phút, chưa tính thời gian tải model. Nếu script dừng với thông báo **CẦN BẠN XỬ LÝ** (ví dụ phải khởi động lại Windows sau khi cài Docker), làm theo hướng dẫn rồi chạy lại lệnh. Chạy lại không ghi đè `.env` và không tạo lại dữ liệu.

### Linux, macOS

**Yêu cầu:** Docker Engine hoặc Docker Desktop có Compose v2.24 trở lên.

```bash
git clone https://github.com/kienpt012/dashboard.git ioc && cd ioc
cp .env.example .env
```

Trong `.env`, đặt `POSTGRES_PASSWORD`, `JWT_SECRET` (tối thiểu 32 ký tự), `DEMO_ADMIN_PASSWORD` và `DEMO_USER_PASSWORD` (tối thiểu 12 ký tự, gồm chữ hoa, chữ thường, số, ký tự đặc biệt; không dùng `$` và `#`). Sau đó:

```bash
docker compose up -d --build postgres api web
docker compose exec api ./docker-entrypoint.sh seed   # chỉ chạy một lần
```

Hỏi đáp và gợi ý xử lý phản ánh dùng dịch vụ riêng. Khi đã chuẩn bị kho dữ liệu và đặt `TTHC_DATA_DIR`, chạy
`docker compose up -d --build chatbot`. Nếu dịch vụ chưa sẵn sàng, người dân vẫn tra cứu ở `/thu-tuc` và cán bộ vẫn phân loại thủ công.

## Tài khoản mẫu

Bộ dữ liệu mẫu (`apps/api/prisma/demo/`) mô phỏng phường Lái Thiêu (TP.HCM) vận hành từ tháng 01 đến giữa tháng 10/2026:

- **Văn bản thật trong kho**: Quyết định 333/QĐ-UBND ngày 15/01/2026 của UBND Thành phố và 3 phụ lục (phụ lục 2 giao chỉ
  tiêu cho 168 xã, phường, đặc khu — 336 trang). Bộ chỉ tiêu KT-XH gắn với phụ lục 2; mở hồ sơ một chỉ tiêu là xem được
  đúng dòng của nó trong văn bản (hệ thống tự định vị trong phần của phường).
- **Hoạt động mô phỏng**: giao việc đầu năm, gần 300 lượt báo cáo số liệu theo kỳ kèm minh chứng PDF, duyệt/trả lại,
  văn bản chỉ đạo, yêu cầu giải trình, đánh giá 6 tháng và quý III, phản ánh của người dân ở mọi trạng thái xử lý.
  Mọi số liệu thực hiện, văn bản của phường và minh chứng là **mô phỏng** (minh chứng có ghi rõ trên trang).

Tệp gốc (văn bản, minh chứng) nằm trong `prisma/demo/tep/` theo mã băm nội dung; nội dung còn lại trong `du-lieu-mau.json.gz`.
Người phát triển cập nhật bộ mẫu từ một cơ sở dữ liệu demo bằng `npx tsx prisma/demo/export.ts` (thư mục `apps/api`).

| Tài khoản | Vai trò | Dùng để thử |
|---|---|---|
| `admin` | Quản trị hệ thống | Thiết lập địa phương, tài khoản, cấu hình, ứng dụng công vụ, mô hình dự báo, góp ý – báo lỗi |
| `chu.tich`, `pho.chu.tich` | Lãnh đạo UBND | Bàn làm việc, Trung tâm điều hành, phân việc từ văn bản chỉ đạo, duyệt, đánh giá, dán note |
| `van.thu` | Văn thư | Tiếp nhận văn bản, rà soát và trình đề xuất AI, lập lịch làm việc của lãnh đạo |
| `chanh.vp`, `lan.anh`, `manager.vhxh`, `manager.ttcc`, `truong.ca`, `chihuy.qs` | Trưởng phòng, đơn vị | Giao việc, duyệt số liệu, trả lời giải trình |
| `staff.ktht`, `thao.ktht`, `staff.vhxh`, `staff.ttcc`, `staff.vp`, `canbo.ca` | Chuyên viên | Báo cáo số liệu kèm minh chứng, đề xuất chỉ tiêu |
| `viewer.ktht` | Người xem | Chỉ xem số liệu của phòng |

Mật khẩu: `DEMO_ADMIN_PASSWORD` (tài khoản `admin`) và `DEMO_USER_PASSWORD` (các tài khoản khác) trong `.env`.
Đổi mật khẩu quản trị sau lần đăng nhập đầu tiên.

## Mang sang địa phương khác

1. Cài như mục trên nhưng **không** chạy lệnh tạo dữ liệu mẫu; chỉ tạo tài khoản quản trị đầu tiên:
   `docker compose exec -e ADMIN_PASSWORD='<mật-khẩu-mạnh>' api ./docker-entrypoint.sh bootstrap`
   ([hướng dẫn triển khai](docs/DEPLOYMENT.md#0-triển-khai-cho-một-địa-phương-thật-không-dữ-liệu-mẫu)).
2. Đăng nhập quản trị, mở **Thiết lập địa phương** (`/admin/thiet-lap`): khai thông tin đơn vị → chọn mẫu cơ cấu tổ chức
   (xã, phường, đặc khu, trường học… rồi sửa tự do) → chọn bộ chỉ tiêu từ thư viện → đặt thời hạn trách nhiệm → áp dụng.
3. Tạo tài khoản lãnh đạo, văn thư, trưởng phòng, chuyên viên; trưởng phòng giao chỉ tiêu cho chuyên viên.
4. Bộ chỉ tiêu riêng của tỉnh chưa có trong thư viện: tạo bộ mới ở **Bộ chỉ tiêu** rồi nhập chỉ tiêu, hoặc bổ sung một
   mẫu trong `apps/api/src/templates/` (xem các mẫu có sẵn và test `apps/api/test/ioc-v2.test.ts`).

## Kết nối dữ liệu ngoài

Bảng của Kho dữ liệu lấy được số liệu từ LGSP, API của hệ thống chuyên ngành hoặc tệp đặt trong thư mục `du-lieu-ket-noi`
(đổi bằng `CONNECTOR_FILE_HOST_DIR`). Mật khẩu, khoá của tài khoản kết nối ghi trong `.env.connectors` (sao chép từ
`.env.connectors.example`, không đưa vào Git), không lưu trong CSDL. Máy chủ nội bộ hoặc dùng http phải có trong
`CONNECTOR_ALLOWED_HOSTS`. Sửa xong chạy `docker compose up -d api`, rồi khai báo nguồn ở thẻ **Kết nối** của bảng
(quản trị viên); nhật ký các lượt lấy xem ở **Dữ liệu › Kết nối dữ liệu**. Hướng dẫn đầy đủ:
[kết nối dữ liệu ngoài](docs/ket-noi-du-lieu.md).

## Địa chỉ

| Thành phần | URL |
|---|---|
| Cổng thông tin | <http://localhost:8080> |
| Gửi, tra cứu phản ánh | <http://localhost:8080/phan-anh> |
| Lịch làm việc của lãnh đạo | <http://localhost:8080/lich-lam-viec> |
| Quản trị | <http://localhost:8080/admin/login> |
| API health check | <http://localhost:3000/api/health> |

Máy khác trong mạng nội bộ truy cập qua `http://<IP-máy-chủ>:8080`; địa chỉ này phải có trong `CORS_ORIGINS` (`start-ioc.cmd` tự thêm). Để chỉ truy cập được từ máy chủ, đặt `WEB_BIND_ADDRESS=127.0.0.1`.

## Vận hành

Bảng điều khiển `ioc.cmd` gom các thao tác vận hành vào một chỗ: nhấp đúp để mở bảng chọn, hoặc chạy kèm lệnh. Mọi thao
tác chỉ tác động tới bản cài trong thư mục chứa `ioc.cmd`.

| Lệnh | Tác dụng |
|---|---|
| `.\ioc.cmd` | Bảng chọn: khởi động, khởi động lại, dừng, trạng thái, nhật ký, sao lưu, khôi phục, migration, đổi nhánh |
| `.\ioc.cmd status` | Trạng thái chi tiết: nhánh và bản đang chạy, bản mới trên GitHub, từng dịch vụ, dữ liệu, migration, sao lưu, AI, ổ đĩa |
| `.\ioc.cmd restart [api\|web\|db]` | Khởi động lại một dịch vụ hoặc cả hệ thống, chờ tới khi sẵn sàng |
| `.\ioc.cmd logs [api\|web\|db] [-Lines 200] [-Follow]` | Xem nhật ký dịch vụ |
| `.\ioc.cmd backup` | Sao lưu cơ sở dữ liệu vào `backups\` |
| `.\ioc.cmd backups` | Danh sách bản sao lưu |
| `.\ioc.cmd restore [tệp]` | Khôi phục từ bản sao lưu (xem mục Sao lưu bên dưới) |
| `.\ioc.cmd migrations` | Đối chiếu migration của mã nguồn với cơ sở dữ liệu |
| `.\ioc.cmd branch [nhánh] [-NoAI]` | Đổi nhánh mã nguồn rồi dựng lại hệ thống (xem mục Đổi nhánh) |
| `.\ioc.cmd check` · `.\ioc.cmd open` | Kiểm tra máy · mở trang web |

`ioc.cmd start` và `ioc.cmd stop` nhận cùng tham số với `start-ioc.cmd`, `stop-ioc.cmd`:

| Lệnh | Tác dụng |
|---|---|
| `.\start-ioc.cmd` | Khởi động; tự cập nhật bản mới từ GitHub, build lại và áp dụng migration mới |
| `.\start-ioc.cmd -SkipBuild` | Khởi động nhanh bằng image đã build (vẫn build khi vừa có bản mới) |
| `.\start-ioc.cmd -NoUpdate` | Không tự cập nhật từ GitHub trong lần chạy này |
| `.\start-ioc.cmd -CheckOnly` | Chỉ kiểm tra điều kiện, không thay đổi gì |
| `.\start-ioc.cmd -NoAI` | Không dùng Ollama; trích xuất bằng bộ luật |
| `.\start-ioc.cmd -SkipModelPull` | Không tải model AI còn thiếu |
| `.\start-ioc.cmd -Yes` | Tự đồng ý các câu hỏi, trừ xoá dữ liệu |
| `.\start-ioc.cmd -NoBrowser -NoPause` | Không mở trình duyệt, không chờ nhấn phím khi kết thúc |
| `.\start-ioc.cmd -ResetData` | Xoá toàn bộ dữ liệu và khởi tạo lại; yêu cầu gõ tên dự án để xác nhận |
| `.\stop-ioc.cmd` | Dừng toàn bộ: container IOC, tiến trình dev chạy từ thư mục dự án, Ollama, Docker Desktop và máy ảo WSL; một bước không xong vẫn làm tiếp các bước sau, cuối cùng quét lại và báo tên thứ còn sót (mã thoát 1). Dữ liệu được giữ nguyên |
| `.\stop-ioc.cmd -CheckOnly` | Chỉ liệt kê những gì sẽ dừng |
| `.\stop-ioc.cmd -NoAutostart` | Như trên, đồng thời tắt tự chạy cùng Windows của Docker Desktop và Ollama (`start-ioc.cmd` vẫn tự mở khi cần) |
| `.\stop-ioc.cmd -KeepDocker -KeepAI` | Chỉ dừng container IOC và tiến trình dev, để nguyên Docker và Ollama |

Không dùng `docker compose down -v`: lệnh này xoá volume dữ liệu.

### Cập nhật lên bản mới

Chỉ cần chạy lại `start-ioc.cmd`. Mỗi lần khởi động, trình khởi động tự:

1. Kiểm tra GitHub và tải bản mới nhất của nhánh đang dùng (`git pull` dạng tua nhanh) — không ghi đè tệp bạn tự sửa;
2. Bổ sung vào `.env` các cấu hình mới (giữ nguyên mật khẩu, khoá bí mật và giá trị bạn đã đặt);
3. Build lại image và áp dụng migration cơ sở dữ liệu mới — dữ liệu, tài khoản được giữ nguyên;
4. Máy đang dùng bộ dữ liệu mẫu đời trước: hỏi rồi thay bằng bộ mẫu mới (dữ liệu thật của địa phương không bao giờ bị đụng tới).

Không muốn tự cập nhật trong một lần chạy: `.\start-ioc.cmd -NoUpdate`. Máy chỉ dùng thử và muốn có bộ dữ liệu mẫu mới:
`.\start-ioc.cmd -ResetData` (xoá toàn bộ dữ liệu, hỏi xác nhận trước). Sau khi nâng cấp từ bản 1, vào **Thiết lập địa phương**
để khai thông tin đơn vị nếu màn hình điều hành nhắc.

### Sao lưu và chuyển sang máy khác

Dữ liệu (tài khoản, chỉ tiêu, báo cáo, văn bản, minh chứng) nằm trong volume PostgreSQL của Docker, **không** nằm trong
thư mục mã nguồn; tệp `.env` giữ mật khẩu CSDL và khoá bí mật. Sao lưu khi IOC đang chạy:

```powershell
.\ioc.cmd backup
```

Mỗi bản sao lưu gồm tệp `.dump` (`pg_dump` định dạng custom, đã đọc lại để kiểm tra) và tệp `.json` ghi nhánh, commit,
danh sách migration, mã SHA-256. Thư mục `backups\` nằm ngoài Git; bản sao lưu chứa dữ liệu cá nhân nên phải cất giữ như hồ
sơ mật. `ioc.cmd` còn tự sao lưu trước khi khôi phục, đổi nhánh hay áp dụng migration; mỗi thao tác ghi một dòng vào
`backups\nhat-ky-van-hanh.log`.

Khôi phục: `.\ioc.cmd restore` (chọn trong danh sách) hoặc `.\ioc.cmd restore <tệp>`, rồi gõ tên cơ sở dữ liệu để xác nhận.
Trình khôi phục kiểm tra mã SHA-256 và cấu trúc tệp, tự sao lưu dữ liệu hiện tại, nạp bản sao lưu vào một cơ sở dữ liệu tạm,
dừng API rồi mới thay; API không khởi động được với dữ liệu mới thì tự trả lại dữ liệu cũ. Chỉ khôi phục bản sao lưu do chính
hệ thống IOC tạo.

Chuyển sang máy khác:

1. `.\ioc.cmd backup`, rồi chép cả thư mục cài đặt (kèm `backups\`) sang máy mới, **giữ nguyên `.env`**.
2. Trên máy mới chạy `start-ioc.cmd`: trình khởi động cài Docker Desktop nếu thiếu và tạo CSDL có bộ dữ liệu mẫu.
3. `.\ioc.cmd restore <tệp vừa chép>`.

### Đổi nhánh mã nguồn

Nhánh mà hệ thống chạy là nhánh đang mở trong thư mục cài đặt; `start-ioc.cmd` chỉ cập nhật nhánh đó. Đổi nhánh bằng
`.\ioc.cmd branch <nhánh>` (hoặc mục `Đổi nhánh mã nguồn` trong bảng chọn): trình đổi nhánh từ chối khi có tệp mã nguồn
đang sửa hoặc nhánh đang mở ở thư mục khác, báo các migration sẽ áp dụng và các migration cơ sở dữ liệu có mà nhánh đích
không có, sao lưu, `git switch` rồi chạy `start-ioc.cmd`. Migration không tự lùi: muốn về đúng trạng thái cũ thì đổi lại
nhánh cũ và khôi phục bản sao lưu tạo lúc đổi nhánh.

Máy chỉ chạy bộ dữ liệu mẫu thì bỏ qua bước sao lưu, khôi phục: `start-ioc.cmd` tự nạp lại bộ mẫu. Không trỏ Docker Desktop
của máy mới vào thư mục ổ đĩa ảo (`docker_data.vhdx`) của máy cũ; dùng bản sao lưu như trên. Thư mục mã nguồn nằm trên ổ
cắm ngoài thì git trên máy mới có thể báo `dubious ownership`: chạy `git config --global --add safe.directory <đường-dẫn>`.

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `Filename too long` khi clone | Clone vào `C:\ioc`, hoặc chạy `git config --global core.longpaths true` rồi clone lại |
| Docker Desktop không khởi động sau khi cài | Khởi động lại Windows; nếu vẫn lỗi, chạy `wsl --install --no-distribution` bằng quyền quản trị |
| `Access is denied` khi gọi Docker | Thêm tài khoản Windows vào nhóm `docker-users`, đăng xuất rồi đăng nhập lại |
| Cổng đang bị chiếm | Chạy lại `start-ioc.cmd` và đồng ý chuyển cổng, hoặc sửa `WEB_PORT`, `API_PORT`, `POSTGRES_PORT` trong `.env` |
| Docker báo `access permissions` khi mở cổng | Cổng nằm trong dải Hyper-V giữ chỗ: chuyển cổng, hoặc chạy `net stop winnat` rồi `net start winnat` bằng quyền quản trị |
| API báo sai mật khẩu PostgreSQL | `POSTGRES_PASSWORD` phải khớp giá trị lúc tạo dữ liệu; nếu không cần dữ liệu cũ, chạy `start-ioc.cmd -ResetData` |
| Clone lại và mất `.env` | Chạy `start-ioc.cmd`; cấu hình được khôi phục từ container cũ nếu container còn tồn tại |
| Máy khác không đăng nhập được | Thêm `http://<IP>:<cổng>` vào `CORS_ORIGINS` trong `.env` rồi chạy lại |
| Nguồn kết nối báo `HOST_NOT_ALLOWED` | Thêm tên máy chủ nguồn vào `CONNECTOR_ALLOWED_HOSTS` trong `.env`, chạy `docker compose up -d api` |
| Nguồn kết nối báo thiếu biến `CONNECTOR_…` | Điền biến đó trong `.env.connectors`, chạy `docker compose up -d api` |

## Phát triển

**Yêu cầu:** Node.js 22, PostgreSQL. Đặt `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET` (mẫu trong `.env.example`) vào biến môi trường hoặc `apps/api/.env`.

```powershell
npm ci
npm run db:generate      # bắt buộc sau mỗi lần cài gói
npm run dev              # API và web (Vite, cổng 5173)
npm test                 # kiểm thử API
npm run test:workspace   # kiểm thử bàn làm việc, lịch âm, Markdown, Dockerfile
npm run build
```

Các kịch bản `scripts/qa-*.mjs` (`npm run qa:access`, `qa:feedback`, `qa:import`, `qa:documents`, `qa:schedule`, `qa:desk`…)
chạy trên API và PostgreSQL thật, chỉ với CSDL thử. `scripts/dev/` có công cụ tạo CSDL thử trong cụm Docker, nạp biến môi
trường cho API dev và chụp màn hình có đăng nhập — xem [scripts/dev/README.md](scripts/dev/README.md). Trước khi gộp thay
đổi lớn, dựng thử `docker build -f apps/web/Dockerfile .` và `docker build -f apps/api/Dockerfile .` vì CI không dựng image.

Hướng dẫn sử dụng (`docs/huong-dan-su-dung/`) dựng bằng `python docs/huong-dan-su-dung/build.py --strict` (cần Python với
`python-docx`, `Pillow`) rồi `docs/huong-dan-su-dung/xuat-pdf.ps1` để xuất PDF (cần Microsoft Word).

## Cấu trúc

```text
apps/api    NestJS API, Prisma schema, migration, dữ liệu mẫu
apps/web    Ứng dụng React
deploy/     Script và cấu hình triển khai VPS
docs/       Tài liệu kiến trúc, nghiệp vụ, vận hành
scripts/    Trình khởi động Windows, kiểm thử tích hợp, công cụ phát triển (scripts/dev), triển khai
```

Tài liệu: [mục lục](docs/README.md) · [kiến trúc](docs/ARCHITECTURE.md) · [nghiệp vụ](docs/NGHIEP_VU_HE_THONG.md) · [triển khai VPS](docs/DEPLOYMENT_VPS.md)

## Giấy phép

[Apache License 2.0](LICENSE)
