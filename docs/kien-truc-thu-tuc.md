# Kiến trúc phần thủ tục hành chính

Cách thực hiện các quy tắc trong [nghiệp vụ thủ tục hành chính](nghiep-vu-thu-tuc-hanh-chinh.md). Mã quy tắc (QT, TK, DL,
HD, AT) dẫn về tài liệu đó.

## 1. Bốn lớp dữ liệu

```
Cơ sở dữ liệu quốc gia ──► 1. Bản công bố     gốc trong ảnh + thay đổi trong CSDL
Quy tắc và người rà    ──► 2. Lớp của phường  phạm vi, nơi nhận, thẻ tóm tắt, cách gọi, việc cần làm
Công báo (tệp Word)    ──► 3. Mẫu tờ khai     tệp gốc + khai báo ô, theo phiên bản
Công báo, Cổng văn bản ──► 4. Văn bản         kho gốc + văn bản mới, sổ theo dõi số thiếu
                                   │
                                   ▼
                    Bản hiển thị dựng trong bộ nhớ, thay nguyên khối
```

Mỗi lớp gồm **phần gốc** đóng trong ảnh Docker và **phần thay đổi** trong PostgreSQL. API đọc phần gốc, phủ phần thay đổi rồi
dựng bản hiển thị. Nhờ vậy:

- máy mới hoặc CSDL trống vẫn chạy được ngay bằng phần gốc;
- cập nhật không phải dựng lại ảnh, không ghi vào hệ thống tệp của container;
- quay lại bản trước chỉ là đổi con trỏ trong CSDL; sao lưu CSDL là sao lưu đủ phần của phường;
- dựng lại ảnh với phần gốc mới hơn thì thay đổi cũ hơn phần gốc tự bị bỏ qua (so `fetchedAt`).

Bộ đếm `ProcedureRevision` tăng sau mỗi lần cập nhật hoặc công bố. Mỗi tiến trình API kiểm bộ đếm 15 giây một lần, dựng bản
mới bên cạnh rồi mới thay, yêu cầu đang chạy không bị ảnh hưởng.

## 2. Cơ sở dữ liệu

| Bảng | Nội dung | Ràng buộc |
| --- | --- | --- |
| `ProcedureVersion` | Bản công bố khác phần gốc: mã, dấu băm, chi tiết, ngày lấy, đang dùng, vắng khỏi nguồn từ khi nào | duy nhất (mã, dấu băm) |
| `ProcedureWard` | Lớp của phường cho một mã: nơi nhận, căn cứ nơi nhận, thẻ tóm tắt bổ sung, cách gọi, ghi chú, dấu băm đã rà, trạng thái nháp hoặc công bố, người soạn, người công bố | khoá chính là mã; `version` chống ghi đè |
| `ProcedureWardVersion` | Các bản đã công bố của lớp phường: số bản, nội dung, dấu băm đã rà, người soạn, người công bố, quay lại từ bản nào, lý do | khoá chính (mã, số bản) |
| `ProcedureFormState` | Trạng thái một phiên bản mẫu: đang dùng, khoá, chờ rà; lý do | duy nhất (mẫu, phiên bản) |
| `ProcedureChange` | Thay đổi phát hiện: mã, từ băm, đến băm, mức, các mục đổi, trạng thái, hạn, người xử lý, kết luận | chỉ mục (trạng thái, mức, hạn) |
| `ProcedureSyncRun` | Một lượt lấy của một nguồn: bắt đầu, kết thúc, kết quả, số liệt kê, số tải, số đổi, số lỗi, mã lỗi | chỉ mục (nguồn, bắt đầu) |
| `LegalNotice` | Văn bản mới: nguồn, số hiệu, tên, ngày ban hành, ngày hiệu lực, tình trạng, địa chỉ, tệp, băm, văn bản bị tác động | duy nhất (nguồn, mã ở nguồn) |
| `LegalGap` | Số còn thiếu: loại, năm, số, trạng thái theo dõi, ghi chú | khoá chính (loại, năm, số) |
| `ProcedureDemand` | Số lượt theo ngày: loại, mã, số đếm | khoá chính (ngày, loại, mã) |
| `ProcedureReport` | Báo nội dung chưa đúng: mã, mục, lý do, ghi chú, trạng thái, người xử lý, ghi chú xử lý | giới hạn theo địa chỉ, không lưu địa chỉ |

Mọi thao tác ghi theo quy ước chung của API: giao dịch `Serializable`, khoá `version`, `audit()` trong cùng giao dịch, lỗi tranh
chấp trả 409 bằng tiếng Việt.

## 3. Thẻ tóm tắt

Dựng từ bản công bố bằng quy tắc cố định, không sinh văn bản tự do. Mỗi ô mang `source` chỉ mục nguồn.

| Ô | Lấy từ | Khi nguồn trống |
| --- | --- | --- |
| Nộp ở đâu | Lớp của phường (QT-04) | "Hỏi tại Trung tâm Phục vụ hành chính công phường" |
| Cần giấy tờ gì | `dossiers`, chia ba nhóm (QT-06) | Hiện nguyên danh sách |
| Bao lâu | `methods[].time`; ô đó trống thì `methods[].description`, sau đó câu có thời hạn trong `steps` | "Hỏi khi nộp hồ sơ" |
| Bao nhiêu tiền | `methods[].fees` theo cách nộp; bảng phí của phường (QT-09) | "Hỏi khi nộp hồ sơ" |
| Nộp qua mạng | Có cách nộp "Trực tuyến" thì dẫn đúng trang của thủ tục | Không hiện nút |

Mức bổ sung nằm ở `data/ward/summary.json`, mỗi mức kèm câu trích của văn bản, hoặc của chính bản công bố (`cong-bo`) khi nguồn ghi
khó đọc. Phần mô tả của cách nộp có nhiều mức mà chưa được bổ sung thì thẻ ghi "Tuỳ trường hợp" và chỉ sang mục Cách thực hiện,
không lấy số của một bước. Mốc trong ngày ("nhận sau 15 giờ"), ngày tháng và hạn đặt cho người nộp không phải thời hạn trả kết quả.

Phường sửa được từng ô. Khi băm của bản công bố khác băm đã rà, các ô phường đã sửa ẩn đi, thẻ lấy lại số của bản công bố mới, ghi rõ
ô nào đang cập nhật (`updating`) và khuyên hỏi nơi tiếp nhận; kết quả tìm và việc cần làm ghi "Đang cập nhật" (`reviewing`).

### Phường sửa nội dung

- **Phần sửa được**: tên gọi ngắn, cách gọi, dễ nhầm, nơi nộp, khi nào làm, thời hạn, lệ phí. Mục không sửa giữ theo `data/ward`;
  thời hạn, lệ phí đặt `null` là bỏ mức bổ sung và dùng bản công bố.
- **Kiểm nội dung** (`procedure-ward-check.ts`) khi lưu và lần nữa khi công bố: số âm, thời hạn quá hai năm, mức tiền sai cách ghi,
  văn bản không có trong kho, đã hết hoặc chưa có hiệu lực, câu trích không có trong văn bản, số giấy tờ và số điện thoại. Số hiệu, tên,
  ngày hết hiệu lực của căn cứ lấy từ kho luật, không nhận từ người gửi.
- **Công bố**: người duyệt khác người soạn; bản công bố của thủ tục đổi sau khi soạn thì phải lưu lại bản nháp. Quay lại bản cũ tạo số
  bản mới, giữ bản nháp đang soạn; bản số 0 là dữ liệu gốc.
- **Nạp lại**: công bố và quay lại đều tăng `ProcedureRevision`. Tiến trình nhận yêu cầu nạp lại ngay, tiến trình khác kiểm 15 giây một
  lần. Câu mới được nhúng véc-tơ lúc nạp; mô hình chưa sẵn sàng thì câu đó tìm bằng từ khoá và mỗi phút thử nhúng lại.

## 4. Tìm kiếm

1. **Đọc câu hỏi** (`procedure-search-words.ts`): mở chữ gõ tắt, đổi từ địa phương và lỗi hay gặp về cách gọi chung. Câu gõ không dấu
   được đoán lại dấu theo các cụm từ có trong câu mẫu; câu còn thiếu dấu thì bỏ phần tìm theo nghĩa.
2. **Phạm vi** (QT-03): thủ tục đã có bản riêng của Thành phố thì mã cũ dẫn sang mã đang dùng. Câu không nhắc người nước ngoài hay việc
   ở nước ngoài thì bản dành cho nước ngoài bị hạ điểm.
3. **Hai cách tìm** trên cùng tập câu (tên chính thức, tên ngắn, cách gọi đời thường, câu hỏi sinh sẵn, tên và câu mẫu của từng việc):
   - từ khoá BM25 với từ đơn và cặp từ;
   - theo nghĩa bằng `bge-m3`; véc-tơ của các câu tính sẵn, đóng gói dạng số nguyên 8 bit, lúc chạy chỉ mã hoá câu hỏi.

   Mỗi thủ tục lấy ba câu gần nhất, câu sau cộng thêm ít hơn câu trước.
4. **Từ điển tình huống** nhận ra các cách nói quen của một việc và đưa ra mã thủ tục; mẫu câu rộng có trọng số bằng một nửa.
5. **Gộp thứ hạng** ba nguồn trên bằng RRF, giữ tối đa 6 thủ tục có điểm sát nhau. Thủ tục do từ điển nhận ra chắc luôn ở trong ba dòng đầu.
6. **Mức chắc chắn** (`match`): `sure` là khớp, `near` là các thủ tục gần nhất, `none` là không có. Câu được từ điển nhận ra mà điểm theo
   nghĩa thấp thì là `near`.
7. **Không chắc thì hỏi lại** (QT-16): câu gần tên một việc hơn mọi thủ tục thì hiện nhóm thủ tục của việc đó, mỗi dòng ghi trường hợp
   áp dụng (`when`); câu dài đã kể rõ hoàn cảnh thì không hỏi. Hai thủ tục đầu nằm trong danh sách dễ nhầm thì hiện câu phân biệt.
8. Toàn bộ danh mục vẫn tìm được ở mục "Thủ tục khác".

Không có Ollama hoặc mã hoá câu hỏi quá 400 ms thì chỉ dùng từ khoá; các lượt sau không chờ cho tới khi mô hình chạy lại.

Trọng số và ngưỡng nằm ở `TUNING` trong `apps/api/src/procedure-ward.ts`. `npm run ward:tune` đo lại bằng cách che từng câu mẫu rồi tìm
lại, không dùng bộ câu hỏi đánh giá. Thủ tục chưa có câu mẫu dùng câu hỏi sinh sẵn trong `questions.json`; các câu này chỉ để tìm,
không hiển thị.

Kết quả đo ngày 27/12/2026, sau khi đã chốt dữ liệu và cấu hình. Cả ba bộ đều đã dùng trong lúc làm: bộ Chỉnh để tìm nguyên nhân sai và
sửa; bộ Kiểm để xem kết quả có giữ được ở câu hỏi khác; bộ Đánh giá, soạn trước khi sửa tìm kiếm, để đo mốc ban đầu, so các cách tìm và
theo dõi thay đổi trong hai ngày 23 và 24/12/2026. Vì vậy không coi bộ nào là bộ kiểm tra độc lập; cần đo lại bằng câu hỏi thật.

| Bộ câu hỏi | Số câu | Có mô hình: đúng ngay / trong ba dòng | Chỉ từ khoá: đúng ngay / trong ba dòng |
| --- | --- | --- | --- |
| Đánh giá | 140 | 89,3% / 95,7% | 81,4% / 92,1% |
| Kiểm | 102 | 90,2% / 98,0% | 81,4% / 90,2% |
| Chỉnh | 284 | 96,1% / 98,9% | 87,3% / 97,9% |

Mốc ban đầu của bộ Đánh giá, đo ngày 23/12/2026 trên bản tìm thẳng trong danh mục quốc gia: 41,4% / 42,9% (58 và 60 câu).

Bộ Đánh giá còn 10 câu ngoài phạm vi: có mô hình thì 5 câu trả lời không có, 4 câu báo gần đúng, 1 câu vẫn báo khớp; chỉ từ khoá thì
2 câu trả lời không có, 8 câu báo gần đúng. Thời gian mỗi câu, gồm cả mã hoá câu hỏi trên máy phát triển: giữa 36 ms, 95% dưới 79 ms,
lâu nhất 328 ms; chỉ từ khoá là 12, 15 và 16 ms.

Sau lần đo này có sửa hai quy tắc từ khoá (hỏi ly hôn, đổi thông tin hộ kinh doanh). Đo lại hai bộ Kiểm và Chỉnh khi chỉ dùng từ khoá,
kết quả không đổi; bộ Đánh giá không chạy lại.

Sửa dữ liệu trong `apps/api/data/ward` thì chạy lần lượt `ward:scope`, `ward:questions`, `ward:vectors`, `ward:check`, `test:ward`. Đổi
cách tính điểm thì chạy thêm `ward:tune`.

## 5. Mẫu tờ khai dạng khai báo

Mỗi mẫu một thư mục `apps/api/data/forms/<mã mẫu>/<ngày hiệu lực>/`:

| Tệp | Nội dung |
| --- | --- |
| `source.*` | Trang mẫu trích nguyên chữ từ tệp Công báo hoặc cổng của cơ quan ban hành, bỏ đầu trang Công báo |
| `template.docx` | Trang mẫu đã đặt khoá `{{…}}` vào chỗ chấm; chữ của mẫu không đổi |
| `form.json` | Khai báo |
| `samples.json` | Ít nhất hai bộ dữ liệu giả để kiểm thử và in thử |

```jsonc
{
  "id": "hkd-1", "version": "2025-07-01",
  "title": "Giấy đề nghị đăng ký hộ kinh doanh", "number": "Mẫu số 1",
  "issuedBy": { "code": "68/2025/TT-BTC", "annex": "Phụ lục II", "url": "https://congbao.chinhphu.vn/…" },
  "validFrom": "2025-07-01", "validTo": null,
  "files": { "source": "<sha256>", "template": "<sha256>" },
  "uses": [{ "procedure": "1.001612", "title": "Đăng ký thành lập hộ kinh doanh", "row": "Giấy đề nghị đăng ký hộ kinh doanh theo Mẫu số 1, …" }],
  "people": [{ "key": "owner", "label": "Chủ hộ kinh doanh", "card": true, "primary": true }],
  "sections": [{
    "id": "owner", "title": "Chủ hộ kinh doanh", "person": "owner",
    "fields": [
      { "key": "ownerName", "label": "Họ và tên", "kind": "name", "required": true },
      { "key": "ownerIssued", "label": "Ngày cấp", "kind": "date", "when": { "filled": "ownerId" } }
    ]
  }],
  "checks": [{ "field": "ownerDate", "unless": { "ageAtLeast": ["ownerDate", 18] }, "message": "…" }],
  "fill": { "ownerNameUpper": { "upper": "ownerName" }, "male": { "tick": { "eq": ["ownerGender", "Nam"] } } }
}
```

- Điều kiện: `eq`, `in`, `filled`, `before`, `ageAtLeast`, `atLeast`, `all`, `any`, `not`. Hàm điền: `text`, `upper`, `date`, `dateText`,
  `dateWords`, `datePart`, `namePart`, `digits`, `money`, `moneyWords`, `tick`, `join`, `from`, `index`. Không có biểu thức tự do, không `eval`.
- Loại ô: `text`, `name`, `long`, `date`, `month`, `year`, `time`, `id`, `phone`, `email`, `count`, `money`, `choice`, `address`.
  `month` lưu `2020-07`, in `07/2020` bằng hàm `date`; `year` lưu bốn chữ số.
- `{"atLeast": ["income", 1500000]}` so sánh số của ô `money` hoặc `count`. Ô trống coi như chưa đạt.
- `"partial": true` cho ô `date` nhận thêm tháng, năm hoặc chỉ năm (lưu `1950-02`, `1950`), dùng cho ngày sinh trên giấy tờ
  cũ. Hàm `date` in `02/1950` hoặc `1950`; `datePart` để nguyên chỗ trống của mẫu ở phần không có. `share` chỉ nối hai ô
  ngày có cùng cờ này.
- `namePart` tách họ với chữ đệm và tên khi mẫu có hai chỗ ghi, họ lấy một chữ đầu hoặc số chữ người khai chọn cho họ ghép.
- `ageAtLeast` và `before` chỉ kết luận khi mọi ngày có thể đều cho cùng kết quả. Chưa kết luận được thì ô hoặc mục phụ
  thuộc vẫn hiện nhưng không bắt buộc, `checks` không báo sai. Nghị định 335/2026/NĐ-CP và 176/2025/NĐ-CP không quy định cách
  tính tuổi khi chỉ có năm sinh nên trang điền không tự lấy ngày 01 tháng 01.
- `people[].scope` là phần thông tin lấy từ thẻ căn cước, luôn có họ tên và số định danh:

  | Phạm vi | Ngày sinh | Giới tính | Ngày cấp | Địa chỉ |
  | --- | --- | --- | --- | --- |
  | `owner` | | | | |
  | `birth` | có | | | |
  | `address` | | | | có |
  | `issued` | | | có | có |
  | `parent` | có | | có | có |
  | `resident` (mặc định) | có | có | | |
  | `passport` | có | có | | có |
  | `civil` | có | | có | |
  | `civilGender` | có | có | có | |
  | `all` | có | có | có | có |

  Chọn phạm vi hẹp nhất đủ cho các ô của người đó.
- Mục lặp (thành viên, người cùng đi) khai bằng `repeat` có số tối đa theo mẫu.
- `people[].list` tách các danh sách người. Chỉ báo trùng số định danh trong cùng một danh sách, vì chủ hộ cũ vẫn có thể
  nằm trong danh sách thành viên sau khi thay đổi. `share` dùng lại thông tin của người đã khai.
- `collapsed` là mục hiếm gặp, trang điền gập sẵn.
- `row` là toàn văn dòng giấy tờ trong bản công bố, không kể gạch đầu dòng, chữ hoa và khoảng trắng. Trong một trường hợp
  mà không khớp đúng một dòng thì mẫu bị khoá (TK-07).
- Nhiều mẫu cho cùng một dòng thì mỗi `uses` có `option`, tên loại việc tối đa 60 chữ và không trùng nhau trên dòng đó. Người dân
  chọn loại việc rồi mới điền; thứ tự theo chỗ tên loại việc xuất hiện trong dòng. Thiếu `option` thì dòng bị khoá vì không rõ dùng mẫu nào.
- `limits` thu hẹp lựa chọn của ô theo thủ tục, ví dụ `{ "ask": ["Điều chỉnh giấy phép xây dựng"] }`. Ô bắt buộc chỉ còn một lựa chọn
  thì điền sẵn và hiện dạng chữ. Bản lưu cũ có giá trị nay không còn được chọn thì báo ngay tại ô.
- API chỉ trả mẫu đang dùng. Trình duyệt tải khai báo và tệp mẫu, điền tại chỗ (TK-03).
- Bản điền so được với mẫu gốc: bỏ các giá trị đã điền thì chữ còn lại phải trùng tệp gốc (TK-02).
- Trang điền dùng chung cho mẫu khai báo và mười mẫu ánh xạ bằng mã, khác nhau ở bộ nối trong `forms/editor.ts`. Tệp `.hoso`
  ghi thêm mã và phiên bản của mẫu khai báo; mẫu đổi phiên bản thì không mở lại bản nháp cũ.
- Mười mẫu ánh xạ bằng mã khai số hiệu văn bản ban hành ở `apps/api/data/mapped-forms.json` để theo dõi văn bản mới và khoá như mẫu
  khai báo (D-051). Danh sách `forms/for/:code` chỉ nhắc tới mẫu ánh xạ khi mẫu đó đang bị khoá.

**Khoá mẫu khi người dân đang dùng.** API hỏi trạng thái ở mọi lần gọi và trả 423 kèm lý do; trình duyệt phải hỏi lại trước khi dùng bản
đã lưu đệm (`no-cache`). Trang điền hỏi lại khi mở tờ khai và khi tạo tệp Word:

| Lúc bị khoá | Trang xử lý |
| --- | --- |
| Chưa điền | Dòng giấy tờ ghi lý do, không có nút điền, vẫn gắn được tệp |
| Đang điền | Giữ nguyên nội dung, hiện lý do, chỉ còn xem lại; không tạo tệp Word |
| Đã lưu nháp | Dòng giấy tờ có nút "Xem nội dung đã điền"; mẫu mở lại thì điền tiếp được từ chỗ đó |
| Đã tạo tệp Word | Giữ tệp, ghi rõ tệp tạo trước khi mẫu ngừng dùng, chỉ đối chiếu khi nơi tiếp nhận còn nhận mẫu này |
| Mở tệp `.hoso` | Mở phần còn lại của hồ sơ, nêu tờ khai chưa mở được; chỉ có tờ khai đó thì báo giữ tệp để mở lại sau |

Mất mạng khác với khoá: trang giữ nội dung, báo kiểm tra kết nối và có nút tải lại tờ khai.

Mỗi nhóm mẫu có một tập lệnh dựng `scripts/forms/<nhóm>/template.py` (Python có lxml): `business` hộ kinh doanh, `civil` hộ tịch,
`land` xây dựng và giao thông, `residence` cư trú và xuất nhập cảnh, `social` trợ giúp xã hội, người khuyết tật, hộ nghèo. Tệp
Công báo do `npm run forms:fetch` tải về, không ghi đè tệp đã có. Sau khi sửa khai báo hoặc tập lệnh dựng, chạy lại tập lệnh để
cập nhật mã băm, dựng ở máy nào cũng ra cùng mã băm, rồi `npm run forms:fill -- <thư mục>` để in thử. `npm run qa:forms` điền trọn từng mẫu trên trình duyệt với máy chủ
riêng ở cổng trống và kiểm tra dữ liệu không rời trang; `npm run qa:forms -- <mẫu>[@<mã thủ tục>][#<bộ mẫu thử>] [<thư mục ảnh>]` chạy một mẫu.

## 6. Cập nhật

`apps/api/src/procedure-updates/`: mỗi nguồn một bộ đọc trả về cùng một dạng; phần so sánh, xếp mức, ghi CSDL dùng chung.

| Nguồn | Nhịp | Cách đọc |
| --- | --- | --- |
| Cơ sở dữ liệu quốc gia về thủ tục hành chính | 01:30 hằng ngày | Danh sách theo trang; chi tiết của mã mới, mã đổi, mã thiết yếu; một phần bảy còn lại |
| Công báo Chính phủ | 6 giờ một lần | RSS văn bản mới và số công báo; trang chi tiết; tệp Word để lấy phần chữ |
| Công báo Thành phố | 6 giờ một lần | RSS số công báo; danh sách theo cơ quan ban hành; trang chi tiết có tình trạng; tệp PDF để lấy phần chữ |
| Cổng văn bản Chính phủ | hằng ngày | Danh sách, so theo mã văn bản; trang chi tiết có ngày hiệu lực |

- **Chuẩn hoá trước khi băm**: bỏ `fetchedAt`, mã nội bộ, khoảng trắng, thứ tự không có nghĩa.
- **So từng mục**: giấy tờ, thời hạn, phí, cách nộp, nơi nhận, trình tự, điều kiện, kết quả, mẫu, căn cứ, tên, trạng thái.
- **Xếp mức** theo bảng ở mục 6.3 của tài liệu nghiệp vụ; thủ tục thiết yếu là thủ tục có trong lớp của phường.
- **Chốt an toàn**: danh sách giảm hơn 5%, chi tiết lỗi hơn 3%, thiếu trường bắt buộc thì dừng, không áp dụng phần đã lấy.
- **Nhịp đọc**: tối đa 2 yêu cầu mỗi giây mỗi nguồn, thời gian chờ 20 giây, thử lại có giãn cách, theo `Retry-After`. Chỉ gọi máy
  chủ trong danh sách cho phép, kiểm lại sau mỗi lần chuyển hướng; tệp tải về giới hạn dung lượng và kiểm đúng loại.
- **Khoá chạy**: một lượt cho mỗi nguồn trong toàn hệ thống; lượt bị ngắt được đóng khi khởi động lại.
- **Đếm số văn bản**: với nghị định, thông tư từng bộ, quyết định của Thủ tướng và của UBND Thành phố, liệt kê số từ 1 đến số lớn
  nhất đã thấy trong năm và ghi số còn thiếu.

### Văn bản

- **Đọc phần mới, quét dần phần thiếu**: mỗi lượt đọc danh sách mới trước. Lượt đầu, và mỗi tuần khi còn số thiếu, đọc thêm danh
  sách từ mới về đầu năm, tối đa 40 trang và 150 trang chi tiết mỗi lượt. Chỗ đang đọc nằm ở `ProcedureSyncRun.cursor`; lượt sau
  đọc tiếp. Văn bản kho gốc đã có thì không tải lại. Quý I quét cả năm trước.
- **Ghi một lần**: đọc xong cả lượt mới mở giao dịch ghi văn bản, số thiếu, việc rà và bộ đếm. Bị cắt giữa chừng thì không có gì
  được ghi; lượt sau đọc lại từ chỗ của lượt thành công gần nhất. Trang lẻ bị lỗi được thử lại ở các lượt sau, tối đa 5 lần.
  Máy chủ tệp báo lỗi thì văn bản vẫn được ghi, thiếu phần chữ; tệp được lấy lại ở các lượt sau, tối đa 28 lần vì kho tệp có khi
  ngừng nhiều ngày.
- **Tra cứu thấy ngay**: `LawLibrary` dựng phần thêm từ bảng `LegalNotice` ở một luồng riêng khi `ProcedureRevision` tăng (kiểm 15
  giây một lần), dựng xong mới thay cả khối. Bản cũ vẫn trả lời trong lúc dựng. Mã `cb-` là Công báo Chính phủ, `tp-` là Công báo
  Thành phố, `cp-` là Cổng văn bản. Trùng số hiệu thì gộp vào mục đã có, giữ phần chữ sẵn có, thiếu mới lấy phần chữ của nguồn
  mới kèm liên kết và ngày lấy của nguồn đó. Không có CSDL thì chỉ dùng kho gốc.
- **Quan hệ văn bản** (`relations.ts`): lấy từ tên và điều khoản thi hành. Bản chữ từ PDF ngắt dòng theo khổ giấy được nối lại thành
  đoạn trước khi đọc. Bãi bỏ một điều, chương, mục, danh mục, hoặc câu không rõ phạm vi, ghi là cần kiểm (`CHECK`). Văn bản chỉ được
  nhắc trong tên của văn bản khác thì không tính. Văn bản hợp nhất không sinh quan hệ.
- **Mở việc rà** (`changes.ts`): mỗi thủ tục có tối đa một việc đang mở do văn bản, phần mới được gộp vào. Văn bản đã có trong căn
  cứ của thủ tục, hoặc đã nêu trong `issuedBy` của mẫu, thì bỏ qua. Việc đã đóng không mở lại vì cùng một lý do. Mẫu dùng cho cả thủ
  tục nơi khác thì chỉ mở việc ở thủ tục của phường.

| Tác động | Mức | Hạn |
| --- | --- | --- |
| Văn bản ban hành mẫu bị thay thế, bãi bỏ và văn bản mới đã có hiệu lực | Khoá | 1 ngày làm việc |
| Văn bản ban hành mẫu bị thay thế, bãi bỏ từ một ngày sắp tới | Rà gấp, tới ngày đó chuyển thành Khoá | 2 ngày làm việc |
| Căn cứ của thủ tục trong lớp của phường bị sửa đổi, thay thế, bãi bỏ | Rà gấp | 2 ngày làm việc |
| Sửa đổi văn bản ban hành mẫu, bãi bỏ một phần, chưa rõ ngày hiệu lực | Xác minh | 2 ngày làm việc |

- **Người dân báo sai**: ba lượt báo độc lập cùng một mục của một thủ tục (cùng nơi gửi trong 72 giờ chỉ tính một) mở một việc Rà gấp,
  hạn 2 ngày làm việc. Kết luận việc này đóng luôn các lượt báo của mục đó.
- **Khoá mẫu theo việc rà**: tác động mức Khoá hoặc Rà gấp vào văn bản ban hành mẫu chuyển mẫu sang chờ rà soát trong cùng giao dịch
  mở việc rà; người dân thấy lý do thay nút điền từ yêu cầu kế tiếp. Kết luận việc rà không tự mở mẫu: người duyệt mở riêng, chỉ
  khi mọi việc rà chạm mẫu đã có kết luận. Mẫu đã mở lại chỉ ngừng khi có văn bản khác, hoặc khi việc Rà gấp tới ngày hiệu lực.
- **Ngày làm việc** (`workdays.ts`): bỏ thứ Bảy, Chủ nhật, 01/01, 30/4, 01/5, 02/9. Tết Âm lịch, Giỗ Tổ, ngày liền kề Quốc khánh, nghỉ
  bù khai ở `PROCEDURE_HOLIDAYS`; ngày làm bù khai ở `PROCEDURE_WORKDAYS`.

### Nhu cầu tra cứu

`procedure-demand.ts` đếm theo ngày: lượt tìm, lượt tìm chỉ ra thủ tục gần đúng, lượt không ra, lượt mở từng thủ tục, lượt lấy mẫu để tạo tờ
khai. Bộ đếm cộng dồn trong bộ nhớ, ghi xuống `ProcedureDemand` 30 giây một lần bằng một câu lệnh; mất kết nối thì giữ lại cho lượt
sau. Chỉ lưu loại, mã thủ tục và số đếm (DL-03). Số từ 1 đến 4 trả về là "dưới 5".

## 7. API

Công khai, không đăng nhập. Lượt gọi giới hạn theo địa chỉ mạng, mỗi việc một mức riêng (`procedure-public.ts`): mỗi phút 600 lượt tìm thủ
tục, 240 lượt tìm văn bản, 2.500 lượt đọc, 300 lượt lấy mẫu, 120 lượt tải trọn tệp gốc. Mức này tính cho khoảng 100 người cùng ra mạng
bằng một địa chỉ. Quá mức trả 429 kèm `Retry-After`. Trình duyệt giữ thủ tục, tình huống, văn bản 60 giây, số liệu danh mục 300 giây, sau
đó hỏi lại bằng ETag; khai báo tờ khai luôn hỏi lại để mẫu vừa khoá là thấy ngay; kết quả tìm và API rà soát không lưu.

| Đường dẫn | Nội dung |
| --- | --- |
| `POST /public/procedures/search` | Kết quả kèm `event`, `clarify`, `confident` |
| `GET /public/procedures/:id` (định danh của Cổng hoặc mã thủ tục) | Bản công bố kèm lớp của phường: `short`, `place`, `placeNote`, `summary`, `reviewing`, `updating`, `replacedBy`, `confuse`, `events` |
| `GET /public/procedures/events` và `/events/:id` | Các việc cần làm; thủ tục của một việc theo thứ tự làm |
| `GET /public/procedures/forms/for/:code` | Mẫu ứng với từng dòng giấy tờ của thủ tục, kèm lý do nếu đang khoá |
| `GET /public/procedures/forms/:id` và `/template` | Khai báo và tệp mẫu đang dùng; mẫu khoá trả 423 |
| `POST /public/procedures/laws`, `GET /public/procedures/laws/:id` | Tìm và đọc văn bản |
| `GET /public/procedures/pdf/:hash` và `/attachment/:hash/:đuôi` | Tệp gốc của văn bản |
| `POST /public/procedures/reports` | Báo nội dung chưa đúng |

Nội bộ, dưới `/procedure-admin`, `JwtAuthGuard` và `RolesGuard`:

| Đường dẫn | Vai trò |
| --- | --- |
| `GET changes`, `GET changes/:id`, `GET forms`, `GET runs`, `GET gaps` | `procedures:read` dành cho Chuyên viên, Văn thư, Thủ trưởng đơn vị, Lãnh đạo UBND, Quản trị hệ thống |
| `POST changes/:id/approve`, `POST changes/:id/reject` | `procedures:review` dành cho Thủ trưởng đơn vị và Lãnh đạo UBND |
| `GET wards`, `GET wards/:code`, `PUT wards/:code` | `procedures:read` |
| `POST wards/:code/publish`, `POST wards/:code/restore` | `procedures:review`. Người soạn không được tự công bố bản nháp. |
| `GET reports`, `POST reports/:id/resolve` | `procedures:read` |
| `POST forms/:id/state` | `procedures:review` |
| `GET demand` | `procedures:read` |

Chưa đăng nhập hoặc tài khoản bị khoá trả 401 từ yêu cầu kế tiếp; vai trò thiếu quyền, kể cả Người xem, trả 403. Chưa làm: chạy lấy dữ
liệu bằng tay, quay lại một bản công bố, ghi chú số văn bản thiếu.

## 8. Màn hình

- **Trang chính** `/thu-tuc`: ô tìm, việc cần làm, thủ tục hay làm. Kết quả hiện nơi nộp ngay trên dòng.
- **Trang thủ tục** `/thu-tuc?ho-so=<mã thủ tục>`: thẻ tóm tắt đứng đầu; dưới là chọn trường hợp, giấy tờ, tờ khai. Câu hỏi về người đi nộp
  thay chỉ hiện khi người dân chọn "Tôi làm thay người khác". Mọi liên kết tới thủ tục dùng mã (`/thu-tuc?ho-so=1.001193`), không dùng định danh
  của Cổng vì Cổng đổi định danh mỗi lần công bố lại; mở bằng định danh thì địa chỉ được đổi sang mã.
- **Trang việc cần làm** `/thu-tuc?viec=<mã>`: các bước theo thứ tự, mỗi bước một nơi nộp.
- **Chế độ tại quầy** `/thu-tuc?quay=1` (`Desk.tsx`): chữ lớn, thanh `Xong, người tiếp theo` ở cuối màn hình. Kết thúc phiên hoặc 3 phút không
  thao tác thì tải lại trang để bỏ mọi dữ liệu trong bộ nhớ và xoá `sessionStorage` của thẻ, kể cả phần của trang khác. Máy riêng của người dân giữ hồ sơ 30 phút.
- **Phiếu hướng dẫn** in từ trang thủ tục: nơi nộp, hạn, lệ phí, giấy tờ của trường hợp đã chọn, mã QR về trang thủ tục; không có dữ liệu cá nhân.
- **Rà soát thủ tục** `/admin/ra-soat-thu-tuc` (nội bộ, mã ND-03), thẻ chọn bằng `?muc=`: việc cần rà theo hạn (`id` mở một việc) và
  so từng mục; `to-khai` khoá, mở mẫu; `phuong` nội dung của phường (`ma` mở một thủ tục); `nguon` lần cập nhật và số văn bản thiếu;
  `bao-sai` nội dung người dân báo; `nhu-cau` số lượt tra cứu, mở thủ tục, tạo tờ khai. Lỗi 409 giữ nguyên phần đang nhập và hiện nút
  tải lại.

## 9. Kiểm thử

| Lớp | Cách kiểm |
| --- | --- |
| Tìm kiếm | Bộ Chỉnh (`scripts/ward/spoken.txt`) chạy trong CI bằng từ khoá; bộ Đánh giá để ngoài kho, chạy tay; ngưỡng ở mục 8 tài liệu nghiệp vụ |
| Mẫu tờ khai | Lược đồ JSON; băm tệp; mọi khoá trong tệp Word đều có nguồn; bản điền bỏ giá trị trùng mẫu gốc; bản điền mới trùng bản cũ của 10 mẫu đã có |
| Cập nhật | Bản ghi nguồn lưu sẵn: đổi giấy tờ, đổi phí, đổi mẫu, vắng khỏi nguồn, bãi bỏ, danh sách bị cắt, lỗi 30%, chuyển hướng ra ngoài |
| Quyền riêng tư | Chạy trọn luồng tờ khai trên trình duyệt với giá trị đánh dấu; không yêu cầu mạng, nhật ký hay bộ nhớ trình duyệt nào chứa giá trị đó |
| Giao diện | 12 kịch bản ở mục 8 tài liệu nghiệp vụ; sáng, tối, 390 px; bàn phím; quét lỗi trợ năng tự động |
