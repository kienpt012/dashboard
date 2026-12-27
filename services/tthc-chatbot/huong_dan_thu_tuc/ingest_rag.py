"""
Ingest Cleaned Markdown Files into ChromaDB (Optimized for Focused Retrieval)
=============================================================================
- Automatically extracts Procedure Code (Mã thủ tục) from filename/content.
- Injects [Tên thủ tục | Mã thủ tục | Mục lớn | Mục con] into every chunk.
- Increases chunk_size to 2200 so document tables are not cut in half.
- Incremental mode (sync_vector_db): only re-embeds Markdown files whose content changed.

Usage:
    python ingest_rag.py   # Xóa và nạp lại toàn bộ ChromaDB
"""

import os
from tthc_paths import BASE_DIR
import re
import sys
import glob
import json
import shutil
import hashlib
from langchain_text_splitters import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_chroma import Chroma

MD_DIR = os.path.join(BASE_DIR, "cleaned_markdown")
CHROMA_DIR = os.path.join(BASE_DIR, "chroma_db")
COLLECTION_NAME = "thu_tuc_hanh_chinh"
EMBEDDING_MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
# Lưu mã băm nội dung của từng file đã nạp để chỉ nạp lại file thay đổi
INGEST_INDEX_PATH = os.path.join(BASE_DIR, "data", "ingest_index.json")

headers_to_split_on = [
    ("#", "ten_thu_tuc"),
    ("##", "muc_lon"),
    ("###", "muc_con"),
]
markdown_splitter = MarkdownHeaderTextSplitter(
    headers_to_split_on=headers_to_split_on,
    strip_headers=False,
)
# Tăng chunk_size lên 2200 để giữ trọn vẹn bảng Thành phần hồ sơ không bị đứt đoạn
char_splitter = RecursiveCharacterTextSplitter(
    chunk_size=2200,
    chunk_overlap=300,
)


def extract_procedure_code(file_name: str, content: str) -> str:
    """Trích xuất Mã thủ tục từ tên file (VD: 1.000894) hoặc từ nội dung bài."""
    m_file = re.search(r"chi-tiet-thu-tuc-([\d\.]+)-", file_name)
    if m_file:
        return m_file.group(1)
    m_text = re.search(r"Mã thủ tục[:\*\s]*([\d\.]+)", content)
    if m_text:
        return m_text.group(1)
    return "Không rõ"


def rel_md_path(file_path: str) -> str:
    return os.path.relpath(file_path, MD_DIR).replace("\\", "/")


def split_one_file(file_path: str) -> list:
    """Cắt 1 file Markdown thành các chunk có gắn Metadata và nhãn ngữ cảnh."""
    rel_path = rel_md_path(file_path)
    folder_category = os.path.dirname(rel_path) or "chung"

    with open(file_path, "r", encoding="utf-8") as f:
        content = f.read()

    if not content.strip():
        return []

    # Lấy tên thủ tục ở dòng # đầu tiên và Mã thủ tục
    first_line_match = re.search(r"^#\s+(.+)$", content, flags=re.MULTILINE)
    default_title = first_line_match.group(1).strip() if first_line_match else os.path.basename(file_path)
    ma_thu_tuc = extract_procedure_code(os.path.basename(file_path), content)

    md_header_splits = markdown_splitter.split_text(content)
    final_splits = char_splitter.split_documents(md_header_splits)

    for doc in final_splits:
        ten_tt = doc.metadata.get("ten_thu_tuc", default_title)
        muc_lon = doc.metadata.get("muc_lon", "Thông tin chung")
        muc_con = doc.metadata.get("muc_con", "")

        doc.metadata["ten_thu_tuc"] = ten_tt
        doc.metadata["ma_thu_tuc"] = ma_thu_tuc
        doc.metadata["muc_lon"] = muc_lon
        doc.metadata["muc_con"] = muc_con
        doc.metadata["source_file"] = rel_path
        doc.metadata["nhom_thu_tuc"] = folder_category

        # Gắn nhãn ngữ cảnh rõ ràng ở đầu mỗi đoạn văn để tìm kiếm chính xác tuyệt đối
        context_banner = (
            f"THỦ TỤC: {ten_tt} | MÃ THỦ TỤC: {ma_thu_tuc} | "
            f"CHUYÊN MỤC: {muc_lon}" + (f" - {muc_con}" if muc_con else "")
        )
        doc.page_content = f"{context_banner}\n\n{doc.page_content}"

    return final_splits


def load_and_split_markdown_files(md_dir: str):
    md_files = sorted(glob.glob(os.path.join(md_dir, "**", "*.md"), recursive=True))
    if not md_files:
        print(f"❌ Không tìm thấy file .md nào trong '{md_dir}'.")
        sys.exit(1)

    all_chunks = []
    print(f"📂 Tìm thấy {len(md_files)} file Markdown. Đang xử lý và gắn Metadata...\n")

    for file_path in md_files:
        chunks = split_one_file(file_path)
        if not chunks:
            continue
        all_chunks.extend(chunks)
        print(f"   ├─ 📄 {rel_md_path(file_path)} (Mã: {chunks[0].metadata['ma_thu_tuc']}) → {len(chunks)} chunks")

    print(f"\n✅ Tổng cộng thu được: {len(all_chunks)} chunks từ {len(md_files)} bộ thủ tục.")
    return all_chunks


# ──────────────────────────────────────────────
# Nạp tăng dần (chỉ file mới / thay đổi / bị xóa)
# ──────────────────────────────────────────────
def _file_hash(file_path: str) -> str:
    with open(file_path, "rb") as f:
        return hashlib.sha1(f.read()).hexdigest()


def _load_index() -> dict:
    if os.path.exists(INGEST_INDEX_PATH):
        with open(INGEST_INDEX_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def _save_index(index: dict) -> None:
    os.makedirs(os.path.dirname(INGEST_INDEX_PATH), exist_ok=True)
    with open(INGEST_INDEX_PATH, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)


def _delete_source(vector_db, rel_path: str) -> None:
    ids = vector_db.get(where={"source_file": rel_path}, include=[])["ids"]
    if ids:
        vector_db.delete(ids=ids)


def open_vector_db():
    embeddings = HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL_NAME)
    return Chroma(
        persist_directory=CHROMA_DIR,
        embedding_function=embeddings,
        collection_name=COLLECTION_NAME,
    )


def sync_vector_db(vector_db=None) -> dict:
    """
    Đồng bộ ChromaDB với thư mục cleaned_markdown:
    nạp file mới/đổi nội dung, gỡ chunk của file đã bị xóa. Trả về số file đã xử lý.
    """
    vector_db = vector_db or open_vector_db()
    index = _load_index()

    current = {
        rel_md_path(p): p
        for p in glob.glob(os.path.join(MD_DIR, "**", "*.md"), recursive=True)
    }
    added = updated = removed = 0

    for rel_path, file_path in sorted(current.items()):
        h = _file_hash(file_path)
        if index.get(rel_path) == h:
            continue
        _delete_source(vector_db, rel_path)
        chunks = split_one_file(file_path)
        if chunks:
            ids = [f"{rel_path}::{i}" for i in range(len(chunks))]
            vector_db.add_documents(chunks, ids=ids)
        if rel_path in index:
            updated += 1
        else:
            added += 1
        index[rel_path] = h
        _save_index(index)  # Lưu ngay để nếu bị ngắt giữa chừng lần sau không nạp lại từ đầu

    for rel_path in [r for r in index if r not in current]:
        _delete_source(vector_db, rel_path)
        del index[rel_path]
        removed += 1

    _save_index(index)
    return {"them": added, "cap_nhat": updated, "go": removed}


def main() -> None:
    chunks = load_and_split_markdown_files(MD_DIR)

    if os.path.exists(CHROMA_DIR):
        shutil.rmtree(CHROMA_DIR)

    print(f"\n🧠 Đang khởi tạo mô hình Embedding ({EMBEDDING_MODEL_NAME})...")
    embeddings = HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL_NAME)

    print(f"💾 Đang nạp {len(chunks)} chunks vào ChromaDB tại '{CHROMA_DIR}'...")
    Chroma.from_documents(
        documents=chunks,
        embedding=embeddings,
        persist_directory=CHROMA_DIR,
        collection_name=COLLECTION_NAME,
        ids=[f"{d.metadata['source_file']}::{i}" for i, d in enumerate(chunks)],
    )

    # Ghi lại mã băm để chế độ nạp tăng dần biết các file này đã có trong DB
    _save_index({
        rel_md_path(p): _file_hash(p)
        for p in glob.glob(os.path.join(MD_DIR, "**", "*.md"), recursive=True)
    })
    print("✅ Đã cập nhật thành công Vector Database!")


if __name__ == "__main__":
    main()
