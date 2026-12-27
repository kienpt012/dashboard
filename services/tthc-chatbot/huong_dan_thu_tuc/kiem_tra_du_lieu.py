"""
Script kiểm tra chất lượng toàn bộ kho dữ liệu Markdown & đối chiếu với raw_pdfs
================================================================================
1. Tìm những file PDF trong ./raw_pdfs chưa có file .md tương ứng.
2. Tìm những file .md bị thiếu mục quan trọng (Thành phần hồ sơ, Trình tự thực hiện)
   hoặc ghi "Không có" tài liệu, hoặc bị cắt cụt (quá ngắn).

Usage:
    python kiem_tra_du_lieu.py
"""

import os
from tthc_paths import BASE_DIR
import re
import glob

RAW_DIR = os.path.join(BASE_DIR, "raw_pdfs")
MD_DIR = os.path.join(BASE_DIR, "cleaned_markdown")


def main():
    # 1. Đối chiếu raw_pdfs và cleaned_markdown
    # Bỏ qua bản PDF cũ đã bị thay thế (raw_pdfs/_ban_cu/)
    pdf_files = [
        p for p in glob.glob(os.path.join(RAW_DIR, "**", "*.pdf"), recursive=True)
        if "_ban_cu" not in os.path.normpath(p).split(os.sep)
    ]
    # Bỏ qua file tóm tắt sinh tự động từ tthc.laithieutech.com (không có PDF gốc, không có mục chi tiết)
    md_files = sorted(
        p for p in glob.glob(os.path.join(MD_DIR, "**", "*.md"), recursive=True)
        if os.path.basename(os.path.dirname(p)) != "tthc_tom_tat"
    )

    md_basenames = {os.path.splitext(os.path.basename(p))[0] for p in md_files}
    missing_pdfs = []
    for pdf_p in pdf_files:
        base = os.path.splitext(os.path.basename(pdf_p))[0]
        if base not in md_basenames:
            missing_pdfs.append(os.path.relpath(pdf_p, RAW_DIR))

    print("=" * 75)
    print(f"📊 TỔNG QUAN KHO DỮ LIỆU: Có {len(pdf_files)} file PDF | {len(md_files)} file Markdown")
    print("=" * 75)

    print("\n1️⃣ NHỮNG FILE PDF CHƯA ĐƯỢC CHUYỂN SANG MARKDOWN (.md):")
    if not missing_pdfs:
        print("   ✅ Toàn bộ 100% file PDF trong raw_pdfs đều đã có file .md!")
    else:
        for p in missing_pdfs:
            print(f"   ❌ Chưa có file .md cho: {p}")

    # 2. Kiểm tra nội dung bên trong từng file Markdown
    no_doc_procedures = []       # Thủ tục không yêu cầu nộp/xuất trình giấy tờ hoặc thiếu hẳn mục Hồ sơ
    incomplete_procedures = []   # Thủ tục bị thiếu đề mục hoặc quá ngắn cần bổ sung

    for md_p in md_files:
        rel_path = os.path.relpath(md_p, MD_DIR).replace("\\", "/")
        with open(md_p, "r", encoding="utf-8") as f:
            content = f.read().strip()

        # Lấy tên thủ tục ở dòng đầu tiên
        title_match = re.search(r"^#\s+(.+)$", content, flags=re.MULTILINE)
        title = title_match.group(1).strip() if title_match else "Chưa có tiêu đề #"

        # Lấy mã thủ tục từ tên file
        code_match = re.search(r"chi-tiet-thu-tuc-([\d\.]+)-", os.path.basename(md_p))
        code = code_match.group(1) if code_match else "Không rõ"

        content_upper = content.upper()
        has_thanh_phan = "THÀNH PHẦN HỒ SƠ" in content_upper
        has_trinh_tu = "TRÌNH TỰ THỰC HIỆN" in content_upper
        has_cach_thuc = "CÁCH THỨC THỰC HIỆN" in content_upper

        # Kiểm tra xem mục Thành phần hồ sơ có nội dung thực sự hay không
        if not has_thanh_phan:
            no_doc_procedures.append((rel_path, code, title, "Không có mục '## Thành phần hồ sơ'"))
        else:
            # Tách riêng đoạn Thành phần hồ sơ để kiểm tra độ dài
            tp_split = re.split(r"##\s+THÀNH PHẦN HỒ SƠ", content, flags=re.IGNORECASE)
            if len(tp_split) > 1:
                tp_section = re.split(r"\n##\s+", tp_split[1])[0].strip()
                if len(tp_section) < 50 or "không quy định" in tp_section.lower():
                    no_doc_procedures.append((rel_path, code, title, f"Mục Thành phần hồ sơ trống/không yêu cầu ({len(tp_section)} ký tự)"))

        # Kiểm tra các mục bị thiếu cần bổ sung
        missing_sections = []
        if not has_trinh_tu:
            missing_sections.append("Thiếu 'Trình tự thực hiện'")
        if not has_cach_thuc:
            missing_sections.append("Thiếu 'Cách thức thực hiện'")
        if len(content) < 1200:
            missing_sections.append(f"Nội dung quá ngắn ({len(content)} ký tự - nghi bị cắt cụt)")

        if missing_sections:
            incomplete_procedures.append((rel_path, code, title, ", ".join(missing_sections)))

    print("\n2️⃣ NHỮNG THỦ TỤC CHƯA CÓ TÀI LIỆU / THIẾU MỤC 'THÀNH PHẦN HỒ SƠ':")
    if not no_doc_procedures:
        print("   ✅ Tất cả các file đều có mục Thành phần hồ sơ!")
    else:
        for rel_p, code, title, reason in no_doc_procedures:
            print(f"   ⚠️ [{code}] {title}\n      └─ File: {rel_p} | Lý do: {reason}")

    print("\n3️⃣ NHỮNG THỦ TỤC CẦN BỔ SUNG THÊM TÀI LIỆU / ĐỀ MỤC BỊ THIẾU:")
    if not incomplete_procedures:
        print("   ✅ Tất cả các file đều đầy đủ đề mục và độ dài chuẩn!")
    else:
        for rel_p, code, title, reason in incomplete_procedures:
            print(f"   🔧 [{code}] {title}\n      └─ File: {rel_p} | Cần bổ sung: {reason}")


if __name__ == "__main__":
    main()