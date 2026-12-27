"""
PDF-to-Markdown Cleaner for Vietnamese Administrative Procedures
================================================================
Strictly uses 'gemma-4-31b-it'.
Automatically splits long PDFs (> 5,500 chars) into smaller segments
so each API call stays well below the 16K TPM limit and never triggers
Google Server 500 INTERNAL timeouts, then merges the cleaned Markdown.
"""

import os
from tthc_paths import BASE_DIR
import re
import sys
import time
import pymupdf
from google import genai  # type: ignore[reportMissingModuleSource]
from google.genai import types  # type: ignore[reportMissingModuleSource]


# ──────────────────────────────────────────────
# Configuration
# ──────────────────────────────────────────────
INPUT_DIR = os.path.join(BASE_DIR, "raw_pdfs")
OUTPUT_DIR = os.path.join(BASE_DIR, "cleaned_markdown")
# Bản PDF/Markdown cũ bị thay thế bởi bản tải mới hơn của cùng mã thủ tục (giữ lại, không xóa)
OLD_PDF_DIR = os.path.join(INPUT_DIR, "_ban_cu")
OLD_MD_DIR = os.path.join(BASE_DIR, "data", "ban_cu_md")
UNKNOWN_CATEGORY_DIR = "khac"
PDF_NAME_RE = re.compile(r"chi-tiet-thu-tuc-([\d\.]+?)-(\d+)\.pdf$", re.IGNORECASE)
# Tên model phải viết thường, có đuôi "-it" (xem danh sách bằng client.models.list())
MODEL_NAME = "gemma-4-31b-it"
# Model dự phòng: dùng xen kẽ khi model chính báo quá tải (503 UNAVAILABLE)
FALLBACK_MODEL_NAME = "gemma-4-31b-it"
FATAL_ERROR_PREFIX = "Lỗi request không thể tự khắc phục"
MAX_CHARS_PER_CHUNK = 5500

SLEEP_BETWEEN_CHUNKS = 35  # Nghỉ giữa các phần của cùng 1 file dài
SLEEP_BETWEEN_FILES = 40   # Nghỉ giữa các file PDF
MAX_RETRIES = 20            # Số lần thử lại mỗi đoạn
RETRY_WAIT_SECONDS = 35    # Thời gian chờ khi gặp lỗi tạm thời

# ──────────────────────────────────────────────
# System instructions cho đoạn đầu và đoạn nối tiếp
# ──────────────────────────────────────────────
SYSTEM_INSTRUCTION_FIRST = """
Bạn là một chuyên gia xử lý dữ liệu hành chính công Việt Nam. Nhiệm vụ của bạn là nhận văn bản thô được trích xuất từ file PDF thủ tục hành chính và chuyển đổi nó thành file Markdown (.md) sạch, có cấu trúc rõ ràng.

### QUY TẮC BẮT BUỘC:
1. BẢO TOÀN 100% DỮ LIỆU: Giữ nguyên toàn bộ thông tin pháp lý, mã thủ tục, số văn bản, phí, lệ phí, thời gian xử lý. KHÔNG tóm tắt hay lược bỏ bất kỳ chi tiết nào.
2. SỬA LỖI NGẮT TỪ TIẾNG VIỆT DO PDF: Tự động nối lại các từ bị ngắt đôi do ngắt trang/dòng (ví dụ: "chứng min\\nh" → "chứng minh", "qu\\nản lý" → "quản lý"). Xóa các ký tự phân cách bảng rỗng như "| |".
3. TÁI CẤU TRÚC BẢNG: Chuyển các bảng trong phần "THÀNH PHẦN HỒ SƠ" và "CÁCH THỨC THỰC HIỆN" thành bullet points hoặc bảng Markdown sạch theo từng Trường hợp.
4. CẤP BẬC HEADER:
   - `#` cho tên thủ tục hành chính ở dòng đầu tiên.
   - `##` cho các mục lớn (Thông tin chung, Trình tự thực hiện, Thành phần hồ sơ, Cách thức thực hiện, Căn cứ pháp lý...).
   - `###` cho các mục con (Bước 1, Trường hợp 1...).
   - KHÔNG dùng `####` trở lên. Chỉ trả về nội dung Markdown sạch, không thêm lời bình luận.
""".strip()

SYSTEM_INSTRUCTION_CONTINUE = """
Bạn là một chuyên gia xử lý dữ liệu hành chính công Việt Nam. Đây là PHẦN TIẾP THEO của một văn bản thủ tục hành chính dài đang được chuyển đổi dở dang sang Markdown.

### QUY TẮC BẮT BUỘC:
1. BẢO TOÀN 100% DỮ LIỆU: Tiếp tục chuyển đổi toàn bộ nội dung trong đoạn văn bản này sang Markdown sạch. KHÔNG tóm tắt hay lược bỏ bất kỳ chi tiết nào.
2. KHÔNG LẶP LẠI TIÊU ĐỀ CHÍNH: KHÔNG tạo lại tiêu đề `# [Tên thủ tục]` hay mục `## Thông tin chung` ở đầu đoạn này. Hãy viết nối tiếp ngay vào cấu trúc hiện tại.
3. SỬA LỖI NGẮT TỪ & BẢNG: Nối lại các từ tiếng Việt bị đứt đoạn, xóa ký tự "| |" rỗng, chuyển các bảng thành danh sách bullet points hoặc bảng Markdown sạch.
4. CẤP BẬC HEADER: Dùng `##` cho các đề mục lớn (nếu xuất hiện trong đoạn này như Cách thức thực hiện, Căn cứ pháp lý, Kết quả xử lý...) và `###` cho các mục con (Trường hợp..., Bước...). Chỉ trả về nội dung Markdown sạch.
""".strip()


def extract_text_from_pdf(pdf_path: str) -> str:
    """Trích xuất văn bản từ PDF và dọn sơ bộ các dòng rác."""
    doc = pymupdf.open(pdf_path)
    pages_text = []
    for page_num in range(len(doc)):
        page = doc.load_page(page_num)
        text = page.get_text("text")
        if text:
            pages_text.append(text)
    doc.close()

    raw = "\n\n".join(pages_text)
    raw = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]", "", raw)
    raw = re.sub(r"^\s*(?:\|\s*)+$", "", raw, flags=re.MULTILINE)
    raw = re.sub(r"[ \t]+", " ", raw)
    raw = re.sub(r"\n{3,}", "\n\n", raw)
    return raw.strip()


def split_raw_text_into_safe_chunks(raw_text: str, max_chars: int = MAX_CHARS_PER_CHUNK) -> list[str]:
    """
    Chia văn bản PDF dài thành các đoạn <= max_chars tại các vị trí xuống dòng
    hoặc trước các đề mục lớn để gemma-4-31b-it xử lý nhẹ nhàng, không bị lỗi 500.
    """
    if len(raw_text) <= max_chars:
        return [raw_text]

    lines = raw_text.split("\n")
    chunks: list[str] = []
    current_lines: list[str] = []
    current_len = 0

    # Các từ khóa đầu dòng ưu tiên ngắt đoạn mới
    section_markers = (
        "TRÌNH TỰ THỰC HIỆN",
        "THÀNH PHẦN HỒ SƠ",
        "Trường hợp ",
        "CÁCH THỨC THỰC HIỆN",
        "CĂN CỨ PHÁP LÝ",
        "CƠ QUAN THỰC HIỆN",
        "YÊU CẦU, ĐIỀU KIỆN",
        "KẾT QUẢ XỬ LÝ",
        "*Lưu ý:",
    )

    for line in lines:
        line_len = len(line) + 1
        is_marker = any(line.strip().startswith(m) for m in section_markers)

        # Nếu độ dài đã vượt 60% ngưỡng và gặp đề mục mới, hoặc vượt ngưỡng tối đa -> ngắt chunk
        if current_lines and (
            (current_len + line_len > max_chars)
            or (current_len > int(max_chars * 0.6) and is_marker)
        ):
            chunks.append("\n".join(current_lines).strip())
            current_lines = [line]
            current_len = line_len
        else:
            current_lines.append(line)
            current_len += line_len

    if current_lines:
        chunks.append("\n".join(current_lines).strip())

    return [c for c in chunks if c]


def call_gemma_single_chunk(
    client: genai.Client,
    chunk_text: str,
    sys_instruction: str,
    chunk_label: str,
) -> str:
    """
    Gửi 1 đoạn văn bản nhỏ (<= 5500 chars) lên Gemma kèm Auto-Retry.
    Lỗi do request sai (400/403/404: sai tên model, sai key...) báo ngay, không thử lại.
    Khi model chính quá tải (503) thì lần thử sau chuyển sang model dự phòng.
    """
    model = MODEL_NAME
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            response = client.models.generate_content(
                model=model,
                contents=chunk_text,
                config=types.GenerateContentConfig(
                    system_instruction=sys_instruction,
                    temperature=0.1,
                ),
            )

            result = (response.text or "").strip()
            if not result:
                raise RuntimeError("Empty response from model")

            if result.startswith("```markdown"):
                result = result[len("```markdown"):].strip()
            if result.startswith("```"):
                result = result[3:].strip()
            if result.endswith("```"):
                result = result[:-3].strip()

            return result

        except Exception as exc:
            err_str = str(exc)
            if any(code in err_str[:20] for code in ("400", "401", "403", "404")):
                # Thử lại cũng không hết lỗi -> dừng ngay để không tốn thời gian chờ
                raise RuntimeError(f"{FATAL_ERROR_PREFIX} (model '{model}'): {err_str[:200]}") from exc
            if attempt < MAX_RETRIES:
                wait_s = 50 if ("429" in err_str or "RESOURCE_EXHAUSTED" in err_str) else RETRY_WAIT_SECONDS
                if "503" in err_str[:20] and FALLBACK_MODEL_NAME:
                    model = FALLBACK_MODEL_NAME if model == MODEL_NAME else MODEL_NAME
                print(f"      ⚠️  Lỗi ở {chunk_label} (Lần {attempt}/{MAX_RETRIES}): {err_str[:75]}...")
                print(f"      🔄 Chờ {wait_s}s rồi thử lại {chunk_label} bằng {model} ...")
                time.sleep(wait_s)
            else:
                raise exc

    raise RuntimeError("Unreachable")


def clean_text_with_gemini(
    client: genai.Client,
    raw_text: str,
    filename: str,
) -> str:
    """Xử lý toàn bộ văn bản (tự động chia nhỏ nếu file quá dài rồi ghép lại)."""
    chunks = split_raw_text_into_safe_chunks(raw_text, MAX_CHARS_PER_CHUNK)
    total_chunks = len(chunks)

    if total_chunks > 1:
        print(f"   ├─ 📦 File dài ({len(raw_text):,} chars) → Chia làm {total_chunks} phần nhỏ để tránh lỗi 500.")

    cleaned_parts: list[str] = []

    for c_idx, chunk in enumerate(chunks, start=1):
        label = f"Phần {c_idx}/{total_chunks}"
        print(f"   ├─ 🚀 Sending {label} ({len(chunk):,} chars) to {MODEL_NAME} …")

        if c_idx == 1:
            prompt = (
                f'Dưới đây là phần mở đầu của văn bản thủ tục hành chính từ file "{filename}". '
                f"Hãy làm sạch và cấu trúc sang Markdown theo đúng quy tắc:\n\n"
                f"--- BẮT ĐẦU VĂN BẢN ---\n{chunk}\n--- KẾT THÚC VĂN BẢN ---"
            )
            sys_inst = SYSTEM_INSTRUCTION_FIRST
        else:
            prompt = (
                f'Dưới đây là {label} (phần tiếp theo) của file "{filename}". '
                f"Hãy tiếp tục làm sạch và chuyển sang Markdown nối tiếp phần trước:\n\n"
                f"--- BẮT ĐẦU PHẦN TIẾP THEO ---\n{chunk}\n--- KẾT THÚC PHẦN TIẾP THEO ---"
            )
            sys_inst = SYSTEM_INSTRUCTION_CONTINUE

        part_md = call_gemma_single_chunk(client, prompt, sys_inst, label)
        cleaned_parts.append(part_md)

        # Nếu còn phần tiếp theo trong cùng 1 file thì nghỉ 35s để làm mới hạn mức 16K token/phút
        if c_idx < total_chunks:
            print(f"   ├─ ⏳ Đã xong {label}. Nghỉ {SLEEP_BETWEEN_CHUNKS}s trước khi xử lý phần tiếp theo …")
            time.sleep(SLEEP_BETWEEN_CHUNKS)

    return "\n\n".join(cleaned_parts)


def get_already_converted(output_dir: str) -> set[str]:
    done = set()
    if os.path.isdir(output_dir):
        for _root, _dirs, files in os.walk(output_dir):
            for f in files:
                if f.lower().endswith(".md"):
                    done.add(os.path.splitext(f)[0])
    return done


def convert_one_pdf(client: genai.Client, pdf_path: str, subdir_name: str) -> str | None:
    """Chuyển 1 file PDF thành Markdown sạch. Trả về đường dẫn file .md, hoặc None nếu PDF không có chữ."""
    file_name = os.path.basename(pdf_path)
    base_name = os.path.splitext(file_name)[0]

    output_subdir = os.path.join(OUTPUT_DIR, subdir_name)
    os.makedirs(output_subdir, exist_ok=True)
    output_path = os.path.join(output_subdir, f"{base_name}.md")

    print("   ├─ Extracting & pre-cleaning text from PDF …")
    raw_text = extract_text_from_pdf(pdf_path)

    if not raw_text.strip():
        print("   └─ ⚠️  PDF contains no extractable text. Skipped.")
        return None

    print(f"   ├─ Cleaned text length: {len(raw_text):,} characters.")
    cleaned_md = clean_text_with_gemini(client, raw_text, file_name)

    with open(output_path, "w", encoding="utf-8") as f:
        f.write(cleaned_md)

    print(f"   └─ ✅ Saved → {output_path}")
    return output_path


def _parse_pdf_name(file_name: str) -> tuple[str, int] | None:
    """'chi-tiet-thu-tuc-1.000894-1791988533667.pdf' -> ('1.000894', 1791988533667)."""
    m = PDF_NAME_RE.search(file_name)
    return (m.group(1), int(m.group(2))) if m else None


def _retire(pdf_path: str) -> None:
    """Chuyển 1 PDF cũ (và file .md tương ứng nếu có) sang thư mục lưu trữ bản cũ."""
    os.makedirs(OLD_PDF_DIR, exist_ok=True)
    base = os.path.splitext(os.path.basename(pdf_path))[0]
    os.replace(pdf_path, os.path.join(OLD_PDF_DIR, os.path.basename(pdf_path)))
    for root, _dirs, files in os.walk(OUTPUT_DIR):
        if f"{base}.md" in files:
            os.makedirs(OLD_MD_DIR, exist_ok=True)
            os.replace(os.path.join(root, f"{base}.md"), os.path.join(OLD_MD_DIR, f"{base}.md"))


def sort_inbox_pdfs(code_categories: dict[str, str], category_slug) -> dict:
    """
    Phân loại các PDF đặt thẳng trong raw_pdfs/ (chưa có thư mục lĩnh vực) vào raw_pdfs/<lĩnh vực>/,
    tra lĩnh vực theo mã thủ tục. Nếu 1 mã có nhiều bản thì giữ bản tải mới nhất
    (số thời gian trong tên file lớn nhất), các bản cũ chuyển sang raw_pdfs/_ban_cu/.
    """
    result = {"da_phan_loai": 0, "ban_cu": 0, "khong_ro_linh_vuc": [], "sai_ten": []}
    if not os.path.isdir(INPUT_DIR):
        return result

    inbox = [f for f in os.listdir(INPUT_DIR)
             if f.lower().endswith(".pdf") and os.path.isfile(os.path.join(INPUT_DIR, f))]
    if not inbox:
        return result

    # Các PDF đã phân loại, gom theo mã thủ tục
    existing: dict[str, list[tuple[int, str]]] = {}
    for subdir_name in os.listdir(INPUT_DIR):
        subdir_path = os.path.join(INPUT_DIR, subdir_name)
        if not os.path.isdir(subdir_path) or os.path.abspath(subdir_path) == os.path.abspath(OLD_PDF_DIR):
            continue
        for f in os.listdir(subdir_path):
            parsed = _parse_pdf_name(f)
            if parsed:
                existing.setdefault(parsed[0], []).append((parsed[1], os.path.join(subdir_path, f)))

    for f in sorted(inbox, key=lambda name: (_parse_pdf_name(name) or ("", 0))[1]):
        src = os.path.join(INPUT_DIR, f)
        parsed = _parse_pdf_name(f)
        if not parsed:
            result["sai_ten"].append(f)  # Không đọc được mã thủ tục: để nguyên cho người dùng xem lại
            continue
        code, stamp = parsed

        versions = existing.get(code, [])
        if versions and max(v[0] for v in versions) >= stamp:
            _retire(src)  # Đã có bản mới hơn hoặc trùng
            result["ban_cu"] += 1
            continue
        for _stamp, old_path in versions:
            _retire(old_path)
            result["ban_cu"] += 1

        category = code_categories.get(code)
        if not category:
            result["khong_ro_linh_vuc"].append(f)
        dest_dir = os.path.join(INPUT_DIR, category_slug(category) if category else UNKNOWN_CATEGORY_DIR)
        os.makedirs(dest_dir, exist_ok=True)
        dest = os.path.join(dest_dir, f)
        os.replace(src, dest)
        existing[code] = [(stamp, dest)]
        result["da_phan_loai"] += 1
    return result


def find_unconverted_pdfs() -> list[tuple[str, str]]:
    """Liệt kê (đường dẫn PDF, tên thư mục nhóm) của các PDF trong raw_pdfs/ chưa có file .md."""
    already_done = get_already_converted(OUTPUT_DIR)
    result: list[tuple[str, str]] = []
    if not os.path.isdir(INPUT_DIR):
        return result
    for subdir_name in sorted(os.listdir(INPUT_DIR)):
        subdir_path = os.path.join(INPUT_DIR, subdir_name)
        if not os.path.isdir(subdir_path) or os.path.abspath(subdir_path) == os.path.abspath(OLD_PDF_DIR):
            continue
        for f in sorted(os.listdir(subdir_path)):
            if f.lower().endswith(".pdf") and os.path.splitext(f)[0] not in already_done:
                result.append((os.path.join(subdir_path, f), subdir_name))
    return result


def main() -> None:
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print("❌ Error: GEMINI_API_KEY not found in .env")
        sys.exit(1)

    os.makedirs(INPUT_DIR, exist_ok=True)
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    # PDF đặt thẳng trong raw_pdfs/ -> tự phân vào thư mục lĩnh vực theo mã thủ tục
    import tthc_sync
    sorted_info = sort_inbox_pdfs(tthc_sync.load_code_categories(), tthc_sync.category_slug)
    if sorted_info["da_phan_loai"] or sorted_info["ban_cu"]:
        print(f"🗂️  Đã phân loại {sorted_info['da_phan_loai']} PDF, chuyển {sorted_info['ban_cu']} bản cũ sang _ban_cu/.")
    for f in sorted_info["sai_ten"]:
        print(f"⚠️  Không đọc được mã thủ tục từ tên file, bỏ qua: {f}")

    to_process = find_unconverted_pdfs()
    if not to_process:
        print("✅ All files have already been converted. Nothing to do.")
        sys.exit(0)

    print(f"\n📂 {len(to_process)} PDF(s) remaining to process.\n")

    client = genai.Client(api_key=api_key)

    success_count = 0
    fail_count = 0

    for idx, (pdf_path, subdir_name) in enumerate(to_process, start=1):
        print(f"[{idx}/{len(to_process)}] 📄 Processing: {subdir_name}/{os.path.basename(pdf_path)}")

        try:
            if convert_one_pdf(client, pdf_path, subdir_name) is None:
                fail_count += 1
                continue
            success_count += 1

        except Exception as exc:
            print(f"   └─ ❌ Error: {exc}")
            fail_count += 1
            if str(exc).startswith(FATAL_ERROR_PREFIX):
                print("   ⛔ Lỗi cấu hình Gemini (sai tên model / API key) — dừng toàn bộ.")
                break

        if idx < len(to_process):
            print(f"   ⏳ Waiting {SLEEP_BETWEEN_FILES}s before next file …")
            time.sleep(SLEEP_BETWEEN_FILES)

    print("\n" + "═" * 50)
    print(f"🏁 Done!  ✅ {success_count} succeeded  |  ❌ {fail_count} failed")
    print("═" * 50)


if __name__ == "__main__":
    main()