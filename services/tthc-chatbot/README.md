# Chatbot thủ tục hành chính

Dịch vụ FastAPI tra cứu thủ tục hành chính và phân loại phản ánh. Dịch vụ chạy **một worker** vì Chroma dùng tệp cục bộ và mô hình được nạp vào bộ nhớ của tiến trình.

## Chuẩn bị

Đặt dữ liệu ngoài Git, ví dụ tại `D:\IOC-data`. Dùng **bản sao có quyền ghi** vì Chroma và bộ nhớ đệm có thể ghi tệp ngay cả khi tra cứu. Giữ nguyên cấu trúc sau khi sao chép từ kho nguồn.

```text
D:\IOC-data\
  huong_dan_thu_tuc\
    chroma_db\
    data\
    cleaned_markdown\   (khi nạp lại)
    raw_pdfs\           (khi chuyển đổi tài liệu)
  phan_anh\
    data\
    chroma_phan_anh\
```

Khởi động Ollama và bảo đảm có model `qwen3.5:4b` (kiểm tra bằng `ollama list`). Lần đầu cần mạng để tải thư viện và mô hình embedding `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` nếu chưa có trong bộ nhớ đệm.

## Chạy bằng Docker Compose

Đặt `TTHC_DATA_DIR` trong `.env` ở gốc dự án để trỏ tới bản sao dữ liệu có quyền ghi. Mặc định là `./services/tthc-chatbot`. Trên Windows có thể dùng dạng `TTHC_DATA_DIR=D:/IOC-data`.

```sh
docker compose up -d --build
docker compose logs -f chatbot
```

Compose gắn thư mục dữ liệu vào `/data` của container. Image chỉ chứa mã dịch vụ và thư viện Python. Mô hình embedding được lưu trong volume `tthc_model_cache` của dự án để dùng lại khi tạo container mới. Có thể đặt `TTHC_HF_OFFLINE=1` sau khi volume đã có mô hình. Ollama chạy trên host theo mặc định.

Trong `.env`, URL nội bộ là `CHATBOT_API_URL=http://chatbot:8001`. Khi chuyển từ bản chạy Python trên host, cập nhật URL cũ và dừng tiến trình Windows để chỉ một dịch vụ sử dụng kho Chroma. Kiểm tra `/api/public/tthc-chat/health` qua cổng web. Trạng thái `{"ready":true}` xác nhận dữ liệu, embedding và mô hình Ollama đã sẵn sàng.

## Chạy trực tiếp trên Windows

Từ gốc repo, chạy trong PowerShell. Script tạo môi trường ảo nếu thiếu, cài thư viện và chạy dịch vụ ở tiền cảnh. Dùng Ctrl+C để dừng.

```powershell
$env:TTHC_DATA_DIR = 'D:\IOC-data'
.\scripts\start-chatbot.ps1
```

Hoặc thực hiện thủ công từ thư mục này sau khi đặt biến trên.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
$env:PYTHONUTF8 = '1'
python -m pip install -r requirements.txt
python -m uvicorn api:app --port 8001 --workers 1
```

| Biến môi trường | Ý nghĩa |
| --- | --- |
| `TTHC_DATA_DIR` | Thư mục cha của hai thư mục nghiệp vụ. Mặc định tìm dữ liệu cạnh mã của từng module. |
| `OLLAMA_BASE_URL` | Mặc định `http://127.0.0.1:11434` trên máy chạy Python. |
| `QWEN_MODEL_NAME` | Mặc định `qwen3.5:4b`. |
| `CHATBOT_ALLOWED_ORIGINS` | Các origin được phép gọi trực tiếp từ trình duyệt, phân cách bằng dấu phẩy. Web IOC đi qua NestJS. |

Kiểm tra bằng `Invoke-RestMethod http://127.0.0.1:8001/health`. Khi `ready` là `true`, thử câu “đăng ký khai sinh” trong [danh sách kiểm thử](huong_dan_thu_tuc/DANH_SACH_CAU_HOI_TEST.md).

## Nạp lại kho thủ tục

Trang **Dữ liệu → Kho thủ tục hành chính** ở `/admin/kho-thu-tuc` liệt kê các thủ tục trong kho. Vai trò Quản trị, Lãnh đạo và Văn thư có nút **Cập nhật dữ liệu** để đồng bộ danh mục từ nguồn TTHC và nạp các thay đổi vào ChromaDB.

Để xử lý PDF chi tiết mới, đặt file có tên `chi-tiet-thu-tuc-<mã>-<số>.pdf` vào `huong_dan_thu_tuc/raw_pdfs/` bên trong `TTHC_DATA_DIR`, cấu hình `GEMINI_API_KEY` và tạo lại container nếu vừa thay đổi biến môi trường. Mỗi lượt xử lý tối đa 10 PDF. Giữ bộ `cleaned_markdown` đầy đủ để kho tiếp tục tra cứu được tài liệu đã nạp.

### Dựng lại toàn bộ chỉ mục

Dừng dịch vụ và sao lưu kho hiện tại. Dùng một thư mục dữ liệu làm việc riêng, kiểm tra đã có đủ tệp Markdown trong `huong_dan_thu_tuc/cleaned_markdown`. Lệnh dưới **xoá và dựng lại** `chroma_db`, đồng thời cập nhật `data/ingest_index.json`. Không chạy trên bản nguồn hoặc kho đang phục vụ người dùng.

```powershell
# Từ thư mục dịch vụ, trong venv đã kích hoạt
$env:TTHC_DATA_DIR = 'D:\IOC-data-staging'
python huong_dan_thu_tuc/ingest_rag.py
```

Kiểm tra kho mới, đặt lại `TTHC_DATA_DIR` trỏ tới bản muốn sử dụng rồi khởi động lại dịch vụ.
