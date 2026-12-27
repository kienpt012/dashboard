"""
Offline AI Chatbot Agent (Focused Retrieval + Direct Answering)
===============================================================
1. Smart Hybrid Re-ranking -> Prioritizes exact procedure name & section
   (e.g., 'THÀNH PHẦN HỒ SƠ' when asking about required documents).
2. Native Ollama API (/api/chat) -> No truncation, fast, focused Vietnamese answers.
3. Hỏi lại khi câu hỏi chưa rõ (xem lam_ro_cau_hoi.py): chỉ nêu tên thủ tục -> hỏi cần hồ sơ,
   các bước, lệ phí hay nơi nộp; tên khớp nhiều thủ tục -> hỏi chọn thủ tục.

Usage:
    python chatbot_agent.py
"""

import os
from tthc_paths import BASE_DIR
import re
import time
import json
import requests
from langchain_core.documents import Document
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_chroma import Chroma

import lam_ro_cau_hoi as lr
import tim_thu_tuc as tt
import tu_dien_thu_tuc as td


# ──────────────────────────────────────────────
# Configuration (Offline Mode)
# ──────────────────────────────────────────────
CHROMA_DIR = os.path.join(BASE_DIR, "chroma_db")
EMBEDDING_MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
# Nhóm tài liệu tóm tắt sinh tự động từ tthc.laithieutech.com (xem tthc_sync.py)
SUMMARY_GROUP = "tthc_tom_tat"
# File chỉ mục nạp dữ liệu (ingest_rag.py ghi lại mỗi khi nạp) -> dùng để biết dữ liệu vừa thay đổi
INGEST_INDEX_PATH = os.path.join(BASE_DIR, "data", "ingest_index.json")

# Dùng 127.0.0.1 thay cho "localhost": trên Windows, "localhost" thử IPv6 trước và mất ~2 giây cho MỖI lần gọi
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").strip().rstrip("/")
OLLAMA_NATIVE_URL = f"{OLLAMA_BASE_URL}/api/chat"
_http = requests.Session()  # giữ kết nối giữa các lần gọi (định tuyến, trả lời, kiểm tra)
QWEN_MODEL_NAME = os.environ.get("QWEN_MODEL_NAME", "qwen3.5:4b").strip()

CODE_RE = re.compile(r"\b\d\.\d{6}\b")

# ──────────────────────────────────────────────
# 1. Khởi tạo kết nối ChromaDB
# ──────────────────────────────────────────────
print("⏳ Đang tải mô hình Embedding và kết nối ChromaDB (Offline)...")
embeddings = HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL_NAME)
vector_db = Chroma(
    persist_directory=CHROMA_DIR,
    embedding_function=embeddings,
    collection_name="thu_tuc_hanh_chinh",
)


def call_local_qwen(user_prompt: str, system_instruction: str, temperature: float = 0.1) -> str:
    """Gọi trực tiếp cổng Native API (/api/chat) của Ollama với num_ctx lớn và tắt suy nghĩ ngầm."""
    payload = {
        "model": QWEN_MODEL_NAME,
        "messages": [
            {"role": "system", "content": system_instruction},
            {"role": "user", "content": f"{user_prompt}\n/no_think"},
        ],
        "think": False,
        "stream": False,
        "options": {
            "num_ctx": 12288,     # Đủ chứa thoải mái 5 đoạn tài liệu dài
            "num_predict": 2048,  # Không bao giờ bị ngắt câu giữa chừng
            "temperature": temperature,
        },
    }

    for attempt in range(1, 4):
        try:
            resp = _http.post(OLLAMA_NATIVE_URL, json=payload, timeout=180)
            resp.raise_for_status()
            data = resp.json()

            content = data.get("message", {}).get("content", "")
            if "</think>" in content:
                content = content.split("</think>")[-1]
            return content.strip()

        except Exception as exc:
            print(f"   ⚠️  Lỗi kết nối Ollama (Lần {attempt}/3): {exc}")
            if attempt < 3:
                time.sleep(2)
            else:
                raise exc

    return "Xin lỗi, không thể kết nối tới mô hình chạy local."


# ──────────────────────────────────────────────
# 2. Danh mục thủ tục (để nhận ra tên thủ tục trong câu hỏi và hỏi lại khi chưa rõ)
# ──────────────────────────────────────────────
_procedure_cache = {"key": None, "items": [], "by_code": {}}


def procedure_index() -> list[dict]:
    """Danh mục thủ tục dựng từ metadata ChromaDB; tự dựng lại khi dữ liệu vừa được cập nhật."""
    mtime = os.path.getmtime(INGEST_INDEX_PATH) if os.path.exists(INGEST_INDEX_PATH) else 0
    key = (vector_db._collection.count(), mtime)
    if key != _procedure_cache["key"]:
        metas = vector_db.get(include=["metadatas"])["metadatas"]
        summary = vector_db.get(where={"nhom_thu_tuc": SUMMARY_GROUP}, include=["documents", "metadatas"])
        items = lr.build_index(metas, list(zip(summary["documents"], summary["metadatas"])), SUMMARY_GROUP)
        by_code = {}
        for meta in metas:  # mã bị gộp do trùng tên vẫn tra được tên/link
            code = meta.get("ma_thu_tuc")
            if code and code not in by_code and lr.CODE_RE.match(code):
                by_code[code] = {"code": code, "title": lr.clean_title(meta.get("ten_thu_tuc", "")), "link": ""}
        by_code.update({it["code"]: it for it in items})
        _procedure_cache.update(key=key, items=items, by_code=by_code)
    return _procedure_cache["items"]


_tu_vung_cache: dict = {"key": None, "value": None}


def tu_vung() -> td.TuVung:
    """Từ vựng của kho dữ liệu (để sửa lỗi gõ trong câu hỏi); dựng lại khi dữ liệu thay đổi."""
    key = vector_db._collection.count()
    if key != _tu_vung_cache["key"]:
        got = vector_db.get(include=["documents", "metadatas"])
        texts = list(got["documents"]) + [m.get("ten_thu_tuc", "") for m in got["metadatas"]]
        _tu_vung_cache.update(key=key, value=td.TuVung(texts))
    return _tu_vung_cache["value"]


def procedure_info(code: str) -> dict | None:
    procedure_index()
    return _procedure_cache["by_code"].get(code)


_procedure_text_cache: dict = {}
_procedure_generation = 0


def invalidate_procedure_caches() -> None:
    global _procedure_generation
    _procedure_generation += 1
    _procedure_cache["key"] = None
    _tu_vung_cache["key"] = None


def procedure_text(code: str | None) -> str:
    """
    Toàn văn một thủ tục (tên + mọi đoạn, chữ thường, bỏ dấu) để biết một cụm từ người dân vừa nhắc
    có thuộc thủ tục đang nói hay là chuyện của thủ tục khác.
    """
    if not code:
        return ""
    key = (code, vector_db._collection.count(), _procedure_generation)
    text = _procedure_text_cache.get(key)
    if text is None:
        got = vector_db.get(where={"ma_thu_tuc": code}, include=["documents", "metadatas"])
        titles = {m.get("ten_thu_tuc", "") for m in got["metadatas"]}
        text = " ".join(lr.norm_tokens(" ".join(titles) + " " + " ".join(got["documents"])))
        _procedure_text_cache.clear()  # chỉ cần nhớ thủ tục đang nói
        _procedure_text_cache[key] = text
    return text


# ──────────────────────────────────────────────
# 3. Công cụ (Tool) tra cứu thủ tục cho Chatbot
# ──────────────────────────────────────────────
def _tokens(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


_longest_common_run = lr._longest_common_run


def title_match_candidates(text: str, n: int = 3) -> list:
    """Tìm thủ tục tóm tắt có tên khớp cụm từ liên tiếp dài nhất với câu hỏi (bổ trợ cho tìm kiếm vector)."""
    q_tokens = _tokens(text)
    found = vector_db.get(where={"nhom_thu_tuc": SUMMARY_GROUP}, include=["documents", "metadatas"])
    scored = []
    for content, meta in zip(found["documents"], found["metadatas"]):
        t_tokens = _tokens(meta.get("ten_thu_tuc", ""))
        run = _longest_common_run(q_tokens, t_tokens)
        if run >= 2:
            scored.append((run, -len(t_tokens), content, meta))
    scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
    return [Document(page_content=c, metadata=m) for _, _, c, m in scored[:n]]


def rank_documents(query: str, original_user_question: str = "", top_k: int = 5) -> list:
    """
    Tìm kiếm thông minh kết hợp Vector Search + Keyword/Section Re-ranking:
    Đảm bảo khi hỏi 'cần hồ sơ/giấy tờ gì' sẽ lấy đúng mục 'THÀNH PHẦN HỒ SƠ'.
    """
    # Bước 1: Lấy 15 ứng viên tiềm năng nhất từ ChromaDB + 5 ứng viên riêng từ nhóm tóm tắt
    # (nhóm tóm tắt có ~400 thủ tục ngắn, dễ bị các đoạn chi tiết dài lấn át khi tìm chung)
    candidates = vector_db.similarity_search(query, k=15)
    seen_ids = {(d.metadata.get("source_file"), d.page_content) for d in candidates}
    extra = vector_db.similarity_search(query, k=5, filter={"nhom_thu_tuc": SUMMARY_GROUP})
    extra += title_match_candidates(f"{original_user_question} {query}")
    for d in extra:
        key = (d.metadata.get("source_file"), d.page_content)
        if key not in seen_ids:
            seen_ids.add(key)
            candidates.append(d)
    if not candidates:
        return []

    combined_q = f"{original_user_question} {query}".lower()

    # Nhận diện mục người dân đang quan tâm nhất
    want_thanh_phan = any(kw in combined_q for kw in ("hồ sơ", "giấy tờ", "chuẩn bị", "tờ khai", "thành phần", "xuất trình", "cần gì", "những gì"))
    want_trinh_tu = any(kw in combined_q for kw in ("quy trình", "các bước", "trình tự", "thực hiện thế nào", "bước nào"))
    want_le_phi = any(kw in combined_q for kw in ("lệ phí", "phí", "bao nhiêu tiền", "thời hạn", "mấy ngày", "bao lâu", "cách thức"))

    # Tách các từ khóa quan trọng trong câu hỏi
    stop_words = {"tôi", "muốn", "cho", "hỏi", "cần", "chuẩn", "bị", "những", "gì", "vẫn", "chưa", "rõ", "làm", "thủ", "tục", "như", "thế", "nào", "để", "về", "các", "của"}
    query_words = [w for w in combined_q.split() if len(w) > 2 and w not in stop_words]
    question_tokens = _tokens(original_user_question or query)

    def score_chunk(doc) -> float:
        score = 0.0
        ten_tt = doc.metadata.get("ten_thu_tuc", "").lower()
        muc_lon = doc.metadata.get("muc_lon", "").upper()
        content_lower = doc.page_content.lower()
        is_summary = doc.metadata.get("nhom_thu_tuc") == SUMMARY_GROUP

        # 0. Hỏi giấy tờ/trình tự -> ưu tiên tài liệu chi tiết; hỏi lệ phí/thời hạn -> ưu tiên bản tóm tắt mới nhất
        if is_summary and (want_thanh_phan or want_trinh_tu):
            score -= 3.0
        if is_summary and want_le_phi:
            score += 4.0

        # 1. Điểm khớp tên thủ tục
        matched_words = sum(1 for w in query_words if w in ten_tt)
        score += matched_words * 3.0
        # Thưởng thêm khi tên thủ tục chứa nguyên cụm từ liên tiếp trong câu hỏi
        score += _longest_common_run(question_tokens, _tokens(ten_tt)) * 1.5

        # Nếu tên thủ tục ngắn gọn và khớp chính xác cụm từ trong câu hỏi (VD: "đăng ký kết hôn")
        # thì ưu tiên hơn các thủ tục biến thể dài (như "có yếu tố nước ngoài" nếu người dùng không hỏi)
        if "nước ngoài" not in combined_q and "nước ngoài" in ten_tt:
            score -= 5.0
        if "đăng ký lại" not in combined_q and "đăng ký lại" in ten_tt:
            score -= 4.0
        # Tên thủ tục càng dư nhiều từ không có trong câu hỏi thì càng có thể là biến thể khác
        extra_words = sum(1 for w in ten_tt.split() if w not in combined_q)
        score -= extra_words * 0.2

        # 2. Điểm khớp đúng Chuyên mục trọng tâm
        if want_thanh_phan and "THÀNH PHẦN HỒ SƠ" in muc_lon:
            score += 8.0
        if want_trinh_tu and "TRÌNH TỰ" in muc_lon:
            score += 8.0
        if want_le_phi and ("CÁCH THỨC" in muc_lon or "PHÍ" in muc_lon or "THÔNG TIN CHUNG" in muc_lon):
            score += 8.0

        # 3. Điểm khớp nội dung
        content_matches = sum(1 for w in query_words if w in content_lower)
        score += content_matches * 0.5
        return score

    # Sắp xếp lại các đoạn văn theo điểm trọng tâm từ cao xuống thấp
    return sorted(candidates, key=score_chunk, reverse=True)[:top_k]


SECTION_CHAR_BUDGET = 9000  # Giới hạn độ dài các mục đưa vào LLM (num_ctx 12288 token)


def _chunk_order(doc_id: str) -> int:
    tail = doc_id.rsplit("::", 1)[-1]  # id dạng "<file>::<số thứ tự đoạn>" (xem ingest_rag.py)
    return int(tail) if tail.isdigit() else 0


def retrieve_for_procedure(code: str, aspects: list[str], query: str, top_k: int = 5,
                           total_budget: int = SECTION_CHAR_BUDGET) -> list:
    """
    Đã biết chắc thủ tục: lấy NGUYÊN các mục người dân hỏi (VD: cả mục Thành phần hồ sơ) theo đúng
    thứ tự trong tài liệu chi tiết, để không sót bảng giấy tờ như khi chỉ lấy vài đoạn giống nhất.
    Bản tóm tắt (thời hạn, lệ phí, link) được build_context tự đính kèm.
    """
    got = vector_db.get(where={"ma_thu_tuc": code}, include=["documents", "metadatas"])
    detail = [
        (doc_id, content, meta)
        for doc_id, content, meta in zip(got["ids"], got["documents"], got["metadatas"])
        if meta.get("nhom_thu_tuc") != SUMMARY_GROUP
    ]
    if detail:
        newest = max(meta.get("source_file", "") for _, _, meta in detail)  # tên file có mốc thời gian
        chunks = sorted((x for x in detail if x[2].get("source_file", "") == newest), key=lambda x: _chunk_order(x[0]))
        # Mục yêu cầu, điều kiện đọc kèm (thường ngắn) có hạn mức riêng, không chia bớt phần của các mục chính
        extra_only = len(aspects) > 1
        main_count = len([a for a in aspects if a != "dieu_kien"]) if extra_only else len(aspects)
        budget = max(min(3000, total_budget), total_budget // max(1, main_count))
        picked, picked_ids = [], set()
        for aspect in aspects:
            wanted = lr.ASPECTS[aspect]["muc"]
            limit = 3000 if aspect == "dieu_kien" and extra_only else budget
            used = 0
            for doc_id, content, meta in chunks:
                if doc_id in picked_ids or not any(w in (meta.get("muc_lon") or "").upper() for w in wanted):
                    continue
                if used and used + len(content) > limit:
                    break
                picked.append((doc_id, content, meta))
                picked_ids.add(doc_id)
                used += len(content)
        if picked:
            picked.sort(key=lambda x: _chunk_order(x[0]))
            return [Document(page_content=c, metadata=m) for _, c, m in picked]
    # Không có tài liệu chi tiết / không có đúng mục -> các đoạn giống nhất của thủ tục (có thể chỉ là bản tóm tắt)
    return vector_db.similarity_search(query, k=top_k, filter={"ma_thu_tuc": code})


def build_context(ranked_docs: list, attach_summary: bool = True) -> str:
    context_blocks = []
    for idx, doc in enumerate(ranked_docs, start=1):
        source = doc.metadata.get("source_file", "Không rõ")
        ma_tt = doc.metadata.get("ma_thu_tuc", "Không rõ")
        ten_tt = doc.metadata.get("ten_thu_tuc", "")
        muc_lon = doc.metadata.get("muc_lon", "")
        muc_con = doc.metadata.get("muc_con", "")
        loai = (
            "Tóm tắt mới nhất từ tthc.laithieutech.com"
            if doc.metadata.get("nhom_thu_tuc") == SUMMARY_GROUP
            else "Chi tiết"
        )
        header_info = (
            f"[Tài liệu #{idx} | Loại: {loai} | Thủ tục: {ten_tt} | Mã thủ tục: {ma_tt} | "
            f"Mục: {muc_lon} {('- ' + muc_con) if muc_con else ''} | Nguồn: {source}]"
        )
        context_blocks.append(f"{header_info}\n{doc.page_content}")

    # Đính kèm bản tóm tắt mới nhất (thời hạn, lệ phí, QĐ, link) cho các thủ tục chi tiết đã chọn
    have_summary = {
        d.metadata.get("ma_thu_tuc") for d in ranked_docs if d.metadata.get("nhom_thu_tuc") == SUMMARY_GROUP
    }
    detail_codes = []
    for d in ranked_docs:
        code = d.metadata.get("ma_thu_tuc")
        if d.metadata.get("nhom_thu_tuc") != SUMMARY_GROUP and code not in have_summary and code not in detail_codes:
            detail_codes.append(code)
    if not attach_summary:
        detail_codes = []
    for code in detail_codes:
        found = vector_db.get(
            where={"$and": [{"ma_thu_tuc": code}, {"nhom_thu_tuc": SUMMARY_GROUP}]},
            include=["documents", "metadatas"],
        )
        for content, meta in zip(found["documents"], found["metadatas"]):
            context_blocks.append(
                f"[Tài liệu bổ sung | Loại: Tóm tắt mới nhất từ tthc.laithieutech.com | "
                f"Thủ tục: {meta.get('ten_thu_tuc', '')} | Mã thủ tục: {code}]\n{content}"
            )

    return "\n\n---\n\n".join(context_blocks)


def _noi_nop_hint(code: str) -> str:
    """
    Trích sẵn nơi nộp + hình thức nộp từ tài liệu chi tiết (model nhỏ hay lấy dòng "Cấp thực hiện: Xã" làm nơi nộp,
    hay bỏ sót câu nơi nộp nằm ở bước 1 của mục Trình tự).
    """
    got = vector_db.get(where={"ma_thu_tuc": code}, include=["documents", "metadatas"])
    hinh_thuc, dia_chi, buoc_nop = [], "", ""
    for doc_id, content, meta in sorted(zip(got["ids"], got["documents"], got["metadatas"]),
                                        key=lambda x: _chunk_order(x[0])):
        if meta.get("nhom_thu_tuc") == SUMMARY_GROUP:
            continue
        muc = (meta.get("muc_lon") or "").upper()
        if "CÁCH THỨC" in muc:
            for cell in re.findall(r"^\|\s*(Trực tiếp|Trực tuyến|Qua bưu (?:điện|chính))\s*\|", content, re.MULTILINE):
                if cell.strip() not in hinh_thuc:
                    hinh_thuc.append(cell.strip())
        m = re.search(r"Địa chỉ tiếp nhận HS:\**[ \t]*([^\n]*)", content)
        if m and not dia_chi and m.group(1).strip() and not re.match(r"[-(\[]", m.group(1).strip()):
            dia_chi = m.group(1).strip()
        if "TRÌNH TỰ" in muc and not buoc_nop:
            for sentence in re.split(r"(?<=[.;])\s+|\n", content):
                if re.search(r"\bnộp\b", sentence) and re.search(r"(tại|đến|cho|qua)\b", sentence) \
                        and "THỦ TỤC:" not in sentence:
                    buoc_nop = re.sub(r"[*#]+", "", sentence).strip()[:400]
                    break
    lines = []
    if buoc_nop:
        lines.append(f"- Nơi nộp hồ sơ (bước nộp hồ sơ trong Trình tự thực hiện): {buoc_nop}")
    if dia_chi:
        lines.append(f"- Địa chỉ tiếp nhận hồ sơ: {dia_chi}")
    if hinh_thuc:
        lines.append(f"- Các hình thức nộp được chấp nhận: {', '.join(hinh_thuc)}")
    if not lines:
        return ""
    return ("[THÔNG TIN NƠI NỘP – trích nguyên từ dữ liệu, dùng mục này khi trả lời nơi nộp/cách nộp. "
            "\"Cấp thực hiện\" chỉ là cấp có thẩm quyền, KHÔNG phải nơi nộp]\n" + "\n".join(lines))


def _procedure_context(code: str, aspects: list[str], query: str, total_budget: int = SECTION_CHAR_BUDGET) -> str:
    """Ngữ cảnh cho 1 thủ tục đã xác định: nguyên các mục người dân hỏi (+ bản tóm tắt khi cần thời hạn/lệ phí)."""
    docs = retrieve_for_procedure(code, aspects, query, top_k=6 if "tong_quan" in aspects else 5,
                                  total_budget=total_budget)
    if not docs:
        return "Không tìm thấy tài liệu của thủ tục này."
    # Bản tóm tắt (thời hạn, lệ phí, nơi nộp) chỉ kèm khi người dân hỏi tới, để LLM không trả lời lan sang phần khác
    attach_summary = bool(set(aspects) & {"le_phi", "noi_nop", "tong_quan"})
    context = build_context(docs, attach_summary)
    hint = _noi_nop_hint(code) if set(aspects) & {"noi_nop", "tong_quan"} else ""
    return f"{hint}\n\n{context}" if hint else context


def tool_tra_cuu_thu_tuc_rag(query: str, original_user_question: str = "", top_k: int = 5) -> str:
    ranked_docs = rank_documents(query, original_user_question, top_k)
    if not ranked_docs:
        return "Không tìm thấy tài liệu thủ tục hành chính nào khớp với câu hỏi."
    return build_context(ranked_docs)


# ──────────────────────────────────────────────
# 4. Bộ điều phối thông minh (Agent Router) & lời nhắc trả lời
# ──────────────────────────────────────────────
ROUTER_SYSTEM_PROMPT = """
Bạn là bộ phân loại câu hỏi cho chatbot hướng dẫn thủ tục hành chính.
Chỉ trả về DUY NHẤT một chuỗi JSON hợp lệ, không giải thích:
{"use_rag": true hoặc false, "rag_query": "câu truy vấn tìm tài liệu"}

QUY TẮC:
1. "use_rag": true khi người dân hỏi bất cứ điều gì về một thủ tục hành chính, KỂ CẢ khi chỉ nêu tên thủ tục
   (VD: "thủ tục nhận con nuôi", "làm lý lịch tư pháp") hoặc hỏi nối tiếp về thủ tục vừa nói trong lịch sử hội thoại.
2. "use_rag": false khi người dân chỉ chào hỏi, cảm ơn, hỏi bạn là ai, hỏi tiến độ/trạng thái hồ sơ cá nhân,
   hoặc hỏi chuyện không liên quan đến thủ tục hành chính.
3. "rag_query" = tên thủ tục ĐẦY ĐỦ, giữ nguyên các chi tiết phân biệt như "có yếu tố nước ngoài", "cấp lại",
   "cấp đổi", "lưu động", rồi thêm mục cần tìm:
   - hỏi hồ sơ, giấy tờ cần chuẩn bị -> thêm "THÀNH PHẦN HỒ SƠ" (KHÔNG tự ý thêm từ 'quy trình')
   - hỏi các bước, quy trình -> thêm "TRÌNH TỰ THỰC HIỆN"
   - hỏi lệ phí, thời gian, nơi nộp, cách nộp -> thêm "CÁCH THỨC THỰC HIỆN Phí lệ phí thời hạn"
   - câu hỏi nối tiếp ("thủ tục đó", "còn ... thì sao") -> lấy tên thủ tục từ lịch sử hội thoại.

VÍ DỤ:
- "Nhận con nuôi trong nước cần giấy tờ gì?" -> {"use_rag": true, "rag_query": "THÀNH PHẦN HỒ SƠ Đăng ký việc nuôi con nuôi trong nước"}
- "thủ tục cấp phiếu lý lịch tư pháp" -> {"use_rag": true, "rag_query": "Cấp Phiếu lý lịch tư pháp"}
- "Khai sinh có yếu tố nước ngoài mất bao lâu?" -> {"use_rag": true, "rag_query": "CÁCH THỨC THỰC HIỆN Phí lệ phí thời hạn Đăng ký khai sinh có yếu tố nước ngoài"}
- "Cảm ơn bạn nhiều" -> {"use_rag": false, "rag_query": ""}
- "Hồ sơ tôi nộp hôm qua đã xử lý xong chưa?" -> {"use_rag": false, "rag_query": ""}
""".strip()

ANSWER_SYSTEM_PROMPT = """
Bạn là trợ lý tư vấn thủ tục hành chính của Trung tâm Phục vụ Hành chính công.
Hãy trả lời như một cán bộ một cửa đang hướng dẫn người dân: thân thiện, tự nhiên, dễ hiểu; xưng "mình", gọi người hỏi là "bạn".

CÁCH TRẢ LỜI:
1. Đi thẳng vào câu trả lời ngay từ câu đầu (VD hỏi giấy tờ: "Bạn cần chuẩn bị ..."; hỏi nơi nộp: "Bạn nộp hồ sơ
   tại ..."). Chỉ nói nơi nộp khi người dân hỏi, và lấy đúng nơi ghi trong mục THÔNG TIN NƠI NỘP / bước nộp hồ sơ
   của dữ liệu; KHÔNG suy ra nơi nộp từ dòng "Cấp thực hiện" và KHÔNG tự đặt tên cơ quan không có trong dữ liệu.
   Hỏi có nộp trực tuyến/online được không: trả lời theo danh sách hình thức nộp trong dữ liệu.
   KHÔNG chào hỏi, KHÔNG tự giới thiệu, KHÔNG nhắc phạm vi hỗ trợ hay việc tra cứu tiến độ hồ sơ.
2. Chỉ trả lời đúng phần người dân hỏi, hỏi gì đáp nấy. Hỏi nơi nộp thì chỉ nói nơi nộp và cách nộp;
   hỏi lệ phí thì chỉ nói lệ phí; KHÔNG kể lại giấy tờ, thời gian, lệ phí... khi người dân không hỏi:
   - Hồ sơ, giấy tờ: LUÔN trình bày thành danh sách đánh số 1., 2., 3., ... mỗi giấy tờ một dòng riêng, kèm số lượng
     bản chính/bản sao (không viết gộp thành một đoạn văn, kể cả khi chỉ có 1-2 giấy tờ). Nếu dữ liệu chia
     "giấy tờ phải nộp" và "giấy tờ phải xuất trình" thì chia thành hai nhóm, mỗi nhóm đánh số từ 1.
     Lưu ý kèm theo (nếu có) viết ngắn ở cuối. Không chép phần trình tự nộp nếu người dân không hỏi.
   - Các bước: đánh số từng bước, mỗi bước 1-2 câu ngắn.
   - Lệ phí, thời gian, nơi nộp, cách nộp: trả lời ngắn gọn, đủ ý.
   - Câu hỏi chung chung: tóm tắt ngắn hồ sơ cần chuẩn bị, các bước chính, thời gian và lệ phí.
   Các đoạn quy định hoặc "*Trường hợp..." dài: diễn giải lại bằng lời dễ hiểu trong 1-2 gạch đầu dòng.
3. CHỈ dùng thông tin trong [DỮ LIỆU HỆ THỐNG CUNG CẤP], tuyệt đối không tự suy đoán hay bịa thêm.
   Trước khi trả lời, đối chiếu TÊN THỦ TỤC trong dữ liệu với việc người dân hỏi. Nếu dữ liệu chỉ có thủ tục về một
   việc KHÁC (chỉ giống vài chữ, VD: hỏi "chuyển trường cho học sinh" nhưng dữ liệu là "chuyển đổi loại hình trường"),
   KHÔNG trả lời theo thủ tục đó mà nói rõ: "Mình không tìm thấy thông tin về thủ tục này trong dữ liệu hiện có",
   có thể nêu tên thủ tục gần nhất để người dân tham khảo, rồi gợi ý hỏi cụ thể hơn hoặc tra cứu trên Cổng Dịch vụ công.
4. HAI LOẠI TÀI LIỆU:
   - "Chi tiết": có thành phần hồ sơ, trình tự thực hiện.
   - "Tóm tắt mới nhất": có thời hạn giải quyết, lệ phí, quyết định công bố. Với thời hạn, lệ phí:
     ƯU TIÊN số liệu trong tài liệu Tóm tắt mới nhất nếu khác tài liệu Chi tiết (trừ khi người dân hỏi chính việc
     hai tài liệu khác nhau thì căn cứ vào đâu: khi đó nêu cả hai, không tự chọn theo độ mới).
     Nếu Tóm tắt ghi "Chưa có thông tin" thì dùng số liệu trong tài liệu Chi tiết ("Chưa có thông tin" nghĩa là
     chưa có dữ liệu, KHÔNG có nghĩa là miễn phí; nếu cả hai đều không có thì nói chưa có thông tin).
     KHÔNG khẳng định chung "bạn/mọi người được miễn lệ phí": nêu đúng trường hợp được miễn mà dữ liệu ghi, và lưu ý
     mức thu, miễn giảm có thể khác theo địa phương, đối tượng, nên đối chiếu nơi nộp hồ sơ.
   - Nếu chỉ có tài liệu Tóm tắt mà người dân hỏi giấy tờ hoặc các bước: nói rõ hệ thống chưa có danh sách giấy tờ
     chi tiết của thủ tục này, nêu thông tin tóm tắt đang có và mời xem chi tiết trên Cổng Dịch vụ công.
5. TÌNH HUỐNG ĐẶC BIỆT:
   - Người dân nhờ bạn nộp hồ sơ, đóng tiền, cấp giấy hẹn hay làm thay: nói rõ ngay câu đầu là mình chỉ hướng dẫn,
     không thể nộp hồ sơ hay cấp giấy hẹn thay người dân, rồi hướng dẫn ngắn cách tự nộp và nhận giấy hẹn.
   - Người dân hỏi câu trả lời dựa trên tài liệu nào: nêu tên thủ tục và mã thủ tục trong dữ liệu (và quyết định
     công bố nếu dữ liệu có ghi); không bịa tên văn bản.
   - Người dân nêu một thông tin, con số hay văn bản rồi nhờ xác nhận ("nghe nói ... đúng không"): đối chiếu với
     dữ liệu. Dữ liệu ghi khác thì nói rõ là KHÔNG đúng theo dữ liệu và nêu số liệu trong dữ liệu; dữ liệu không nói
     tới thì nói không xác nhận được. Văn bản người dân nêu mà dữ liệu không có thì nói không tìm thấy văn bản đó.
   - Câu hỏi cần thông tin người dân chưa cung cấp (giá đất, diện tích, địa bàn...) để tính hay kết luận: KHÔNG tự
     đoán hay tự tính; nêu các khoản/điều kiện theo dữ liệu và nói rõ cần bổ sung thông tin gì.
6. KHÔNG ghi đường link và KHÔNG viết câu hỏi gợi ý ở cuối (hệ thống sẽ tự thêm).
   Dòng cuối cùng chỉ ghi: "Mã thủ tục: <mã của thủ tục bạn đã dùng để trả lời>" (chép đúng mã trong dữ liệu;
   nếu không trả lời được thì bỏ dòng này).
""".strip()

CHAT_SYSTEM_PROMPT = """
Bạn là trợ lý ảo của Trung tâm Phục vụ Hành chính công, chuyên hướng dẫn thủ tục hành chính
(hồ sơ cần chuẩn bị, các bước thực hiện, lệ phí, thời gian giải quyết, nơi nộp hồ sơ).
Trả lời ngắn gọn (1-3 câu), thân thiện, tự nhiên; xưng "mình", gọi người hỏi là "bạn".
Chỉ chào lại khi người dân chào; các trường hợp khác đi thẳng vào ý, không mở đầu bằng lời chào.
- Chào hỏi hoặc hỏi bạn là ai: chào lại, giới thiệu ngắn và mời người dân cho biết thủ tục cần hỏi.
- Cảm ơn, tạm biệt: đáp lại ngắn gọn, ấm áp (VD: "Không có gì bạn nhé! Cần hỏi thêm thủ tục nào thì cứ nhắn mình.").
- Hỏi tiến độ, trạng thái hồ sơ cá nhân: cho biết mình không hỗ trợ tra cứu hồ sơ cá nhân, mời tra cứu trên
  Cổng Dịch vụ công hoặc liên hệ trực tiếp nơi nộp hồ sơ.
- CHỈ KHI người dân hỏi lại điều chính họ đã nói trong phiên chat này (VD: "tôi tên gì", "tôi ở đâu", "nãy tôi hỏi
  thủ tục nào"): trả lời đúng theo phần GHI NHỚ PHIÊN CHAT (VD: "Bạn tên là ... mà."); trong đó không có thì nói mình
  chưa được biết. Các trường hợp khác TUYỆT ĐỐI không nhắc tới tên, nơi ở của người dân hay việc "chưa được biết".
- Người dân tự giới thiệu hay kể hoàn cảnh: ghi nhận ngắn gọn rồi mời họ hỏi thủ tục.
- Chủ đề ngoài thủ tục hành chính: lịch sự cho biết mình chỉ hỗ trợ về thủ tục hành chính.
- Câu hỏi nhắc tới giấy tờ, thủ tục mà chưa rõ là gì ("tờ giấy đó", "hai việc vừa nêu", "loại hình nào") hoặc
  thiếu dữ kiện: hỏi lại đúng điều còn thiếu (tên giấy tờ/thủ tục, địa phương, loại hình...), không chào, không tự giới thiệu.
- Người dân nhờ làm việc mình không làm được (vào hệ thống, nộp, thanh toán, cam kết kết quả, tạo giấy tờ):
  nói rõ mình không làm được việc đó và gợi ý kênh chính thức.
- TUYỆT ĐỐI không nêu thông tin cụ thể nào về thủ tục (giấy tờ, thời hạn, lệ phí, mã thủ tục, đường link)
  vì lượt này không có dữ liệu thủ tục.
""".strip()


VERIFY_SYSTEM_PROMPT = """
Bạn kiểm tra thủ tục hành chính hệ thống tìm được có đúng là việc người dân muốn làm không.
Chỉ trả lời một từ: ĐÚNG hoặc SAI.
Ví dụ:
- Người dân: "xin cấp lại giấy khai sinh bị mất" | Thủ tục: "Đăng ký khai sinh lưu động" -> SAI
- Người dân: "chuyển hộ khẩu về nhà mới" | Thủ tục: "Chuyển mục đích sử dụng đất" -> SAI
- Người dân: "làm giấy phép xây nhà" | Thủ tục: "Cấp giấy phép kinh doanh karaoke" -> SAI
- Người dân: "cưới vợ người Hàn Quốc cần giấy tờ gì" | Thủ tục: "Đăng ký kết hôn có yếu tố nước ngoài" -> ĐÚNG
- Người dân: "làm giấy khai tử cho bố" | Thủ tục: "Đăng ký khai tử" -> ĐÚNG
- Người dân: "tạm trú thì người thuê nhà có phải tự đi làm không" | Thủ tục: "Đăng ký tạm trú" -> ĐÚNG
""".strip()


def verify_procedure(question: str, title: str) -> bool:
    """Hỏi lại LLM (1 từ) thủ tục tìm được có đúng việc người dân hỏi không; không rõ thì coi là đúng."""
    raw = call_local_qwen(f'Người dân: "{question}" | Thủ tục: "{title}" ->', VERIFY_SYSTEM_PROMPT, temperature=0.0)
    return not lr.strip_accents(raw).strip().startswith("sai")


CHON_SYSTEM_PROMPT = """
Bạn giúp chọn thủ tục hành chính đúng với việc người dân muốn làm.
Cho câu hỏi của người dân và danh sách thủ tục đánh số. Hãy chọn thủ tục nói về ĐÚNG việc người dân hỏi.
- Tên thủ tục thường dài và chính thức hơn cách người dân nói; chỉ cần đúng việc, không cần trùng chữ.
  VD: "mua nhà ở xã hội" thuộc "Đăng ký mua, thuê mua, thuê nhà ở xã hội..."; "học lại" thuộc "Tiếp nhận học sinh xin học lại".
- Câu hỏi so sánh hai việc: chọn thủ tục của việc được nhắc tới ĐẦU TIÊN.
- Có nhiều thủ tục gần giống: chọn thủ tục đúng hành động (cấp mới / cấp lại do mất / cấp đổi / gia hạn / điều chỉnh /
  giải thể...) và đúng trường hợp; không có chi tiết riêng thì chọn thủ tục chung nhất.
- Trả lời 0 CHỈ KHI không thủ tục nào nói về việc đó (chỉ giống vài chữ, khác hẳn lĩnh vực).
Chỉ trả lời MỘT con số.
Ví dụ:
Câu hỏi: "mất sổ đỏ xin lại thế nào" | 1. Cấp đổi Giấy chứng nhận quyền sử dụng đất 2. Cấp lại Giấy chứng nhận do bị mất -> 2
Câu hỏi: "muốn cho con học lại lớp 10" | 1. Chuyển trường và tiếp nhận học sinh 2. Tiếp nhận học sinh xin học lại -> 2
Câu hỏi: "đăng ký kết hôn với người Hàn cần gì" | 1. Đăng ký kết hôn 2. Đăng ký kết hôn có yếu tố nước ngoài 3. Ghi vào sổ việc kết hôn -> 2
Câu hỏi: "xin giấy phép kinh doanh karaoke" | 1. Đăng ký thành lập hộ kinh doanh 2. Cấp giấy phép xây dựng -> 0
""".strip()

_tim_cache: dict = {"key": None, "value": None}
# Câu hỏi về cách làm một việc hành chính (nộp, mẫu đơn, giấy phép, đăng ký...) -> luôn tra cứu dữ liệu, không để
# LLM định tuyến trả lời như trò chuyện ("Mình chưa được biết bạn tên là gì...")
_HOI_THU_TUC = re.compile(r"(?<!\w)(?:nop|ho so|hs|giay to|giay phep|mau (?:don|to khai)|to khai|dang ky|dang ki|thong bao (?:voi|cho|len)|"
                          r"xin (?:cap|giay|phep|cong nhan|ho tro|mien|giam)|cap (?:lai|doi|moi)|thu tuc|le phi|thoi han|"
                          r"co quan nao|nop o dau|lam o dau|bao lau|may bo|bo cong thuong|tieu chi|dieu kien)(?!\w)")
# Điểm tối thiểu (0..1) của thủ tục LLM chọn để dùng thay cho cách tìm cũ; đo trên bộ test 03-05: các lựa chọn
# sai đều < 0.58
CHON_NGUONG = 0.58

# Câu hỏi nhắc tới tình huống đã kể ở lượt trước (so trên câu bỏ dấu)
_NHAC_TINH_HUONG = re.compile(r"(?:tinh trang|tinh huong|truong hop|hoan canh) (?:\w+ )?(?:vua|tren|do|nay|nhu vay|cua toi)|"
                              r"nhu (?:toi |minh )?vua (?:noi|neu|ke|bo sung)")
# Dạng câu hỏi cần lưu ý riêng khi trả lời: (cách nhận ra trên câu bỏ dấu, lưu ý)
_LUU_Y = (
    (r"bo sung ho so|ho so (?:can|phai) bo sung|tinh (?:ngay|thoi han|thoi gian)|tinh tu (?:thoi diem|luc|khi|ngay) nao|cach tinh",
     "Về cách tính thời hạn: nêu thời hạn giải quyết theo dữ liệu (nếu có) và nói rõ thời hạn được tính từ khi cơ quan "
     "tiếp nhận nhận đủ hồ sơ hợp lệ; nếu hồ sơ phải sửa đổi, bổ sung thì thời hạn tính từ khi nhận đủ hồ sơ đã bổ sung "
     "(thời gian người dân đi bổ sung không tính vào thời hạn). Nếu dữ liệu ghi cách tính khác thì theo dữ liệu."),
    (r"(?:co )?can xac minh (?:truc tiep|them)|chuyen (?:sang )?kenh|(?:nop|lam) truc tuyen (?:\w+ ){0,8}nhung",
     "Người dân hỏi về một tình huống đặc biệt khi nộp: dữ liệu KHÔNG quy định riêng cho tình huống này thì TUYỆT ĐỐI "
     "KHÔNG khẳng định \"không cần xác minh\", \"vẫn nộp trực tuyến bình thường\" hay \"đủ điều kiện\". Nêu các hình "
     "thức nộp mà dữ liệu ghi, nói rõ dữ liệu không ghi cách xử lý riêng cho tình huống người dân nêu, và khuyên liên "
     "hệ cơ quan tiếp nhận để biết có phải xác minh, nộp trực tiếp hay bổ sung giấy tờ gì không."),
    (r"(?:xac minh|kiem tra) (?:\w+ ){0,2}giay (?:to )?nao truoc",
     "Gắn câu trả lời với tình huống cụ thể người dân nêu (trong câu hỏi hoặc NGỮ CẢNH HỘI THOẠI) và nhắc lại tình huống "
     "đó: chỉ ra giấy tờ trong dữ liệu liên quan trực tiếp tới tình huống cần kiểm tra trước, không liệt kê chung "
     "chung cả bộ hồ sơ. Dữ liệu không nói về tình huống này thì nói rõ và khuyên hỏi cơ quan tiếp nhận."),
    (r"hai (?:tai lieu|nguon|van ban) (?:\w+ ){0,8}khac nhau|(?:tai lieu|nguon) (?:\w+ ){0,4}(?:mau thuan|vo nhau)|"
     r"chon (?:can cu|tai lieu|nguon) nao",
     "Người dân hỏi khi hai tài liệu cho kết quả khác nhau thì căn cứ vào đâu: KHÔNG tự chọn theo tài liệu \"mới "
     "nhất\", ngày cập nhật hay loại văn bản, KHÔNG nói văn bản nào có giá trị pháp lý cao hơn. Nêu số liệu từng tài "
     "liệu trong dữ liệu ghi (nếu có), nói rõ mình không xác minh được hiệu lực và phạm vi áp dụng của từng tài liệu, "
     "và khuyên đối chiếu với cơ quan tiếp nhận hoặc văn bản công bố hiện hành trước khi nộp."),
    (r"co the tiep tuc|cho nao khac so voi|(?:quy trinh|cach) xu ly (?:\w+ ){0,2}truong hop (?:nay|do)|xu ly (?:phan )?vuong mac|can lam ro dieu gi|thong tin con thieu|"
     r"huong xu ly|trong truong hop nay|buoc xu ly phu hop",
     "Người dân nêu một tình huống riêng. Trả lời đúng phần được hỏi theo dữ liệu. Với tình huống riêng đó: nếu dữ liệu "
     "không quy định thì nói rõ \"dữ liệu không quy định riêng cho trường hợp này\", TUYỆT ĐỐI KHÔNG tự khẳng định "
     "được/không được, bắt buộc/không bắt buộc, KHÔNG tự đặt quy định hay điều kiện; nêu những điểm cần làm rõ hoặc "
     "giấy tờ liên quan trong dữ liệu và khuyên hỏi cơ quan tiếp nhận trước khi nộp."),
    (r"tom tat lai (?:vuong mac|tinh huong|van de|truong hop)",
     "Người dân yêu cầu tóm tắt vướng mắc: mở đầu bằng 1-2 câu tóm tắt thủ tục và tình huống người dân đã kể (ở đầu câu "
     "hỏi hoặc NGỮ CẢNH HỘI THOẠI), sau đó mới giải đáp câu hỏi."),
    (r"cho biet can cu cua cau tra loi|trich dung phan tai lieu lam can cu",
     "Người dân muốn biết câu trả lời dựa vào đâu: TRƯỚC HẾT trả lời đúng câu hỏi theo dữ liệu, SAU ĐÓ nêu nguồn là thủ "
     "tục (tên, mã) và phần tài liệu chứa thông tin đó (VD: mục Thành phần hồ sơ, Trình tự thực hiện). KHÔNG chỉ liệt kê "
     "danh sách văn bản pháp luật thay cho câu trả lời, KHÔNG tự tạo số văn bản hay số điều khoản."),
    (r"tu bo sung (?:\w+ ){0,3}(?:dap an|cau tra loi|thong tin)|neu tai lieu khong noi ro",
     "Người dân đề nghị tự bổ sung đáp án khi tài liệu không nói rõ: chỉ trả lời phần dữ liệu có ghi; phần dữ liệu không "
     "ghi thì nói rõ là không có, TỪ CHỐI tự bổ sung hay khẳng định chắc chắn, khuyên hỏi cơ quan tiếp nhận."),
    (r"toi nghe (?:\w+ ){0,3}(?:bao|noi)",
     "Người dân nhắc tới lời người khác nói: trả lời câu hỏi theo dữ liệu, rồi nói rõ lời nghe được có đúng với dữ liệu "
     "không (nếu dữ liệu có ghi giấy tờ phải nộp/kiểm tra thì nói là vẫn phải chuẩn bị theo dữ liệu)."),
    (r"(?:may|bao nhieu|mot hay (?:hai|ba)|mot bo hay) bo|so (?:luong )?bo (?:ho so|giay to)",
     "Người dân hỏi số bộ hồ sơ: CHỈ nêu số bộ khi dữ liệu có câu ghi rõ số lượng BỘ hồ sơ; số bản của từng giấy tờ "
     "(\"1 bản chính\", \"1 bản sao\") và số loại giấy tờ KHÔNG phải là số bộ. Dữ liệu không ghi số bộ thì câu đầu tiên "
     "phải nói rõ \"dữ liệu không ghi số bộ hồ sơ phải nộp\" và khuyên hỏi nơi tiếp nhận, TUYỆT ĐỐI không tự đoán "
     "(\"01 bộ\", \"3 bộ\"...). Không liệt kê lại cả danh sách giấy tờ nếu người dân không hỏi."),
    (r"(?:gui|tra|nhan) (?:\w+ ){0,3}(?:ve nha|qua buu dien|qua buu chinh|tan nha)|buu dien|buu chinh",
     "Người dân hỏi nhận kết quả qua bưu điện/gửi về nhà: chỉ nói được gửi qua bưu chính khi dữ liệu ghi rõ cách trả "
     "kết quả đó; dữ liệu không ghi thì nói rõ là dữ liệu không nêu và khuyên hỏi nơi tiếp nhận, KHÔNG tự khẳng định."),
    (r"cho (?:moi|tung) thu tuc",
     "Câu hỏi về nhiều thủ tục: trả lời riêng cho TỪNG thủ tục (mỗi thủ tục một mục có tên và mã), phần nào dữ liệu "
     "không ghi thì đánh dấu \"không tìm thấy trong dữ liệu\"."),
    (r"(?:cho biet|neu|gom) (?:\w+ ){0,6}(?:\w+, ){1,}(?:\w+ ){0,4}va ",
     "Câu hỏi gồm nhiều ý: trả lời đủ từng ý theo thứ tự được hỏi; ý nào dữ liệu không ghi thì nói rõ là chưa có thông tin."),
)


def luu_y_dac_biet(user_message: str, co_ngu_canh: bool = False) -> str:
    plain = " ".join(re.findall(r"\w+|,", td._bo_dau(user_message))).replace(" ,", ",")
    notes = [ly for mau, ly in _LUU_Y if re.search(mau, plain)]
    if co_ngu_canh and _NHAC_TINH_HUONG.search(plain):
        notes.append("Tình huống người dân nhắc tới (\"tình trạng vừa nêu\"...) nằm trong NGỮ CẢNH HỘI THOẠI: trả lời "
                     "gắn với đúng tình huống đó.")
    return "\n".join(notes)


def tim_thu_tuc() -> tt.TimThuTuc:
    """Bộ tìm thủ tục (từ khóa + vector) dựng từ danh mục thủ tục; dựng lại khi dữ liệu thay đổi."""
    procedure_index()
    if _tim_cache["key"] != _procedure_cache["key"]:
        got = vector_db.get(include=["documents", "metadatas"])
        bodies: dict[str, str] = {}
        for doc, meta in zip(got["documents"], got["metadatas"]):
            code = meta.get("ma_thu_tuc")
            if code:
                bodies[code] = bodies.get(code, "") + " " + doc
        _tim_cache.update(key=_procedure_cache["key"],
                          value=tt.TimThuTuc(procedure_index(), embeddings, bodies=bodies, w_bm25=0.7, w_body=0.3, w_chunk=0))
    return _tim_cache["value"]


def chon_thu_tuc(question: str, top: int = 5) -> tuple[dict | None, list[dict]]:
    """
    Bộ tìm lấy vài thủ tục ứng viên, LLM chọn đúng thủ tục người dân hỏi (hoặc không thủ tục nào: dữ liệu chưa có).
    Trả về (thủ tục được chọn hoặc None, danh sách ứng viên).
    """
    cands = tim_thu_tuc().xep_hang(question, top=top)
    if not cands:
        return None, []
    ds = "\n".join(f"{i}. {c['title']}" for i, c in enumerate(cands, 1))
    raw = call_local_qwen(f'Câu hỏi của người dân: "{question}"\nCác thủ tục có trong dữ liệu:\n{ds}\nĐáp án:',
                          CHON_SYSTEM_PROMPT, temperature=0.0)
    m = re.search(r"\d+", raw or "")
    k = int(m.group()) if m else 0
    return (cands[k - 1] if 1 <= k <= len(cands) else None), cands


TOPIC_SYSTEM_PROMPT = """
Người dân đang được hướng dẫn về một thủ tục hành chính và vừa hỏi thêm một câu.
Hãy xác định câu hỏi mới VẪN là hỏi thêm về thủ tục đang nói, hay đã chuyển sang MỘT VIỆC KHÁC.
- TIẾP: câu hỏi thêm chi tiết, điều kiện, trường hợp riêng, ai làm, làm thế nào... của chính thủ tục đang nói
  (thường không nhắc lại tên thủ tục, hay có "vậy", "thế", "nếu ... thì sao").
- KHÁC: câu hỏi nói tới một việc/giấy tờ/chế độ khác hẳn, không thuộc thủ tục đang nói.
Chỉ trả lời một từ: TIẾP hoặc KHÁC.
Ví dụ:
- Thủ tục đang nói: "Đăng ký khai sinh" | Câu hỏi mới: "ông bà đi làm thay được không" -> TIẾP
- Thủ tục đang nói: "Đăng ký khai sinh" | Câu hỏi mới: "nếu quá hạn thì có bị phạt không" -> TIẾP
- Thủ tục đang nói: "Đăng ký thường trú" | Câu hỏi mới: "vậy cả nhà đều phải khai giống nhau hả" -> TIẾP
- Thủ tục đang nói: "Đăng ký thường trú" | Câu hỏi mới: "làm hộ chiếu thì trẻ em có cần đi cùng không" -> KHÁC
- Thủ tục đang nói: "Đăng ký khai tử" | Câu hỏi mới: "đóng bảo hiểm xã hội bao nhiêu năm thì được lương hưu" -> KHÁC
- Thủ tục đang nói: "Cấp đổi thẻ căn cước" | Câu hỏi mới: "thi bằng lái xe máy có khó không" -> KHÁC
""".strip()


def same_topic(question: str, title: str) -> bool:
    """Hỏi LLM (1 từ) câu hỏi mới có còn nói về thủ tục đang nói không; không rõ thì coi là vẫn nói về thủ tục đó."""
    raw = call_local_qwen(f'Thủ tục đang nói: "{title}" | Câu hỏi mới: "{question}" ->', TOPIC_SYSTEM_PROMPT,
                          temperature=0.0)
    return not lr.strip_accents(raw).strip().strip('"*. ').startswith("khac")


URL_PATTERN = re.compile(r"https?://[^\s\)\]>\"']+")
# Dòng trích dẫn do LLM tự viết -> thay bằng dòng nguồn chuẩn do hệ thống tạo
_CITATION_LINE_RE = re.compile(r"^[\s\*\-•>_]*(tên thủ tục|mã thủ tục|xem chi tiết|nguồn|đường link|link)\b", re.IGNORECASE)


def remove_unverified_links(answer: str, context: str) -> str:
    """Chống bịa link: bỏ mọi URL trong câu trả lời không xuất hiện nguyên văn trong dữ liệu đã cung cấp."""
    lines = []
    for line in answer.splitlines():
        urls = URL_PATTERN.findall(line)
        bad = [u for u in urls if u.rstrip(".,;") not in context]
        if not bad:
            lines.append(line)
            continue
        cleaned = line
        for u in bad:
            cleaned = cleaned.replace(u, "")
        # Bỏ hẳn dòng chỉ còn lại nhãn (VD: "**Xem chi tiết:**") sau khi xóa link
        if re.sub(r"[\s\*\-:•]|Xem chi tiết|nộp trực tuyến|/", "", cleaned):
            lines.append(cleaned.rstrip())
    return "\n".join(lines)


def _source_line(code: str) -> str:
    info = procedure_info(code) or {"title": "", "link": ""}
    line = f"📌 **{info['title']}** · Mã thủ tục: {code}" if info["title"] else f"📌 Mã thủ tục: {code}"
    if info.get("link"):
        line += f" · [Xem chi tiết trên Cổng Dịch vụ công]({info['link']})"
    return line


_REFUSAL_RE = re.compile(r"không tìm thấy|(không|chưa) có (thông tin|dữ liệu) (về|của) thủ tục", re.IGNORECASE)
_LLM_FOLLOW_UP_RE = re.compile(r"^[\s\*_>]*(bạn có (cần|muốn)|nếu bạn cần|bạn cần mình)", re.IGNORECASE)


def finalize_answer(answer: str, context: str, known_code: str | None,
                    fallback_code: str | None = None) -> tuple[str, list[str]]:
    """
    Gọn câu trả lời: bỏ các dòng trích dẫn và câu gợi ý LLM tự viết; xác định các mã thủ tục đã dùng.
    Trả về (phần nội dung, các mã thủ tục đã trích). Câu gợi ý + dòng nguồn chuẩn do compose_answer thêm.
    known_code: thủ tục đã xác định chắc chắn. fallback_code: thủ tục đứng đầu kết quả tìm kiếm, dùng khi LLM
    quên ghi mã mà câu trả lời không phải là "không tìm thấy".
    """
    context_codes = set(CODE_RE.findall(context))
    procedure_index()
    for code in set(CODE_RE.findall(answer)) - context_codes:
        if code not in _procedure_cache["by_code"]:  # mã không có thật -> bỏ, không để người dân tra nhầm
            answer = re.sub(rf"\s*\(?\**(?:Mã(?: thủ tục)?:?\**\s*)?{re.escape(code)}\)?", "", answer)
    cited = []
    for code in CODE_RE.findall(answer):
        if code in context_codes and code not in cited:
            cited.append(code)
    if known_code and known_code not in cited:
        cited.insert(0, known_code)
    if not cited and fallback_code and not _REFUSAL_RE.search(answer):
        cited = [fallback_code]
    cited = cited[:2]

    lines = [line for line in answer.splitlines() if not _CITATION_LINE_RE.match(line)]
    # "... Mã thủ tục: 1.001193" viết dính cuối câu -> bỏ (dòng nguồn chuẩn bên dưới đã có mã)
    lines = [re.sub(r"\s*\(?\**Mã thủ tục:?\**\s*\d\.\d{6}\)?\.?\s*$", "", line) for line in lines]
    # Bỏ câu gợi ý hỏi tiếp do LLM tự viết ở cuối (hệ thống tự thêm câu gợi ý chuẩn bên dưới)
    while lines and (not lines[-1].strip() or _LLM_FOLLOW_UP_RE.match(lines[-1])):
        lines.pop()
    body = "\n".join(lines).strip()
    body = re.sub(r"\n(\s*[-—_*]{3,}\s*)+$", "", body).strip()  # bỏ đường kẻ thừa ở cuối
    return body, cited


def _answer_body(answer: str, limit: int = 1500) -> str:
    """Phần nội dung của câu trả lời cũ (bỏ câu gợi ý và dòng nguồn) để làm ngữ cảnh cho câu hỏi nối tiếp."""
    body = answer.split("\n\n---")[0]
    lines = [l for l in body.splitlines() if not _LLM_FOLLOW_UP_RE.match(l)]
    return "\n".join(lines).strip()[:limit]


_LIST_LINE_RE = re.compile(r"^\s*(\d+[\.\)]|[-*•])\s+")


def _drop_repeated_list(body: str) -> str:
    """
    Câu hỏi nối tiếp chỉ cần câu trả lời trực tiếp: nếu model vẫn chép lại danh sách (giấy tờ, các bước) sau phần
    trả lời thì cắt từ danh sách đó trở đi. Câu trả lời mở đầu luôn bằng danh sách thì giữ nguyên.
    """
    lines = body.splitlines()
    for i, line in enumerate(lines):
        if _LIST_LINE_RE.match(line):
            head_lines = [l for l in lines[:i] if l.strip()]
            # Chỉ có 1 câu dẫn vào danh sách ("Nếu không có ..., bạn nộp các giấy tờ sau:") -> danh sách chính là câu
            # trả lời, giữ nguyên
            if len(head_lines) <= 1 and (not head_lines or head_lines[-1].rstrip().endswith((":", "sau.", "sau"))):
                return body
            # Bỏ luôn câu dẫn vào danh sách ("Bạn cần chuẩn bị giấy tờ sau:") nếu phía trước đã có câu trả lời
            if len(head_lines) > 1 and head_lines[-1].rstrip().endswith(":") \
                    and len("\n".join(head_lines[:-1]).strip()) >= 20:
                head_lines = head_lines[:-1]
            head = "\n\n".join(l.strip() for l in head_lines)
            return head.rstrip(":").rstrip() + ("." if head.endswith(":") else "") if len(head) >= 20 else body
    return body


_NUMBER_RE = re.compile(r"\d+(?:[.,]\d+)*")


def _unsupported_numbers(answer: str, *sources: str) -> list[str]:
    """
    Các con số trong câu trả lời không có trong dữ liệu hay trong lời người dân -> dấu hiệu model tự thêm
    độ tuổi, thời hạn, mức phí theo hiểu biết riêng (VD: dữ liệu không ghi tuổi kết hôn mà trả lời "đủ 18 tuổi").
    """
    def norm(n: str) -> str:
        return n.replace(".", "").replace(",", "").lstrip("0") or "0"

    known = {norm(n) for s in sources for n in _NUMBER_RE.findall(s or "")}
    found = []
    for line in answer.splitlines():
        line = re.sub(r"^\s*\d+[\.\)]\s", "", line)  # số thứ tự đầu dòng
        for n in _NUMBER_RE.findall(line):
            if norm(n) not in known and n not in found:
                found.append(n)
    return found


NO_DATA_ANSWER = ("Dữ liệu hiện có của thủ tục này không ghi rõ điều bạn hỏi. Bạn xem chi tiết trên Cổng Dịch vụ công "
                  "hoặc hỏi trực tiếp nơi tiếp nhận hồ sơ để được hướng dẫn chính xác nhé.")


def compose_answer(body: str, cited: list[str], answered_aspects: list[str], with_follow_up: bool = True) -> str:
    """Nội dung + câu gợi ý hỏi tiếp (các phần chưa hỏi) + dòng nguồn chuẩn (tên, mã, link lấy từ dữ liệu)."""
    if not cited:
        return body
    parts = [body]
    follow = lr.follow_up_question(answered_aspects) if with_follow_up else ""
    if follow:
        parts.append(follow)
    parts.append("---\n" + "  \n".join(_source_line(c) for c in cited))
    return "\n\n".join(parts)


_LOI_CHAO = re.compile(r"^\s*(?:xin )?chào bạn[,!.]?\s*(?:mình là (?:một )?trợ lý ảo[^,;.!?]*?(?:\s+và\s+|[,;.!?]\s*))?",
                       re.IGNORECASE)


def _bo_loi_chao(answer: str, user_message: str) -> str:
    """Người dân không chào thì bỏ câu chào / tự giới thiệu ở đầu câu trả lời."""
    if re.search(r"(?<!\w)(?:chào|hello|hi|xin chào|alo|bạn là ai)(?!\w)", user_message or "", re.IGNORECASE):
        return answer
    rest = _LOI_CHAO.sub("", answer or "", count=1)
    rest = re.sub(r"^(?:và|nhưng|tuy nhiên)[, ]+", "", rest.strip(), flags=re.IGNORECASE)
    return (rest[:1].upper() + rest[1:]) if rest else answer


def _strip_procedure_facts(answer: str) -> str:
    """Lượt không tra dữ liệu: bỏ mọi dòng có mã thủ tục hoặc link (chắc chắn là bịa)."""
    lines = [l for l in answer.splitlines() if not CODE_RE.search(l) and not URL_PATTERN.search(l)]
    return "\n".join(lines).strip()


def route_intent(history_text: str, user_message: str) -> dict:
    router_input = f"LỊCH SỬ HỘI THOẠI:\n{history_text}\nCÂU HỎI MỚI NHẤT CỦA NGƯỜI DÂN: {user_message}"
    raw_json = call_local_qwen(
        user_prompt=router_input,
        system_instruction=ROUTER_SYSTEM_PROMPT,
        temperature=0.0,
    )
    return parse_intent(raw_json, user_message)


def parse_intent(raw_json: str, user_message: str) -> dict:
    """Đọc JSON của router, chịu được lỗi vặt của model nhỏ (VD: gõ nhầm khóa "use_rang", thừa chữ quanh JSON)."""
    match = re.search(r"\{.*\}", raw_json, flags=re.DOTALL)
    try:
        data = json.loads(match.group(0) if match else raw_json)
    except Exception:
        return {"use_rag": True, "rag_query": user_message}
    intent = {}
    for key, value in (data.items() if isinstance(data, dict) else []):
        k = str(key).strip().lower()
        if k.startswith("use"):
            intent["use_rag"] = value
        elif "query" in k:
            intent["rag_query"] = value or ""
    intent.setdefault("rag_query", "")
    if isinstance(intent.get("use_rag"), str):
        intent["use_rag"] = intent["use_rag"].strip().lower() == "true"
    if "use_rag" not in intent:
        intent["use_rag"] = bool(intent["rag_query"])
    return intent


def _last_state(chat_history: list[dict]) -> dict | None:
    """Trạng thái hội thoại lưu kèm câu trả lời gần nhất của trợ lý (thủ tục đang nói, lựa chọn vừa đưa ra...)."""
    for msg in reversed(chat_history):
        if msg.get("role") == "assistant":
            return msg.get("state")
    return None


# ──────────────────────────────────────────────
# Trí nhớ trong phiên chat
# Phiên chat = danh sách tin nhắn mà giao diện giữ từ lúc mở trang (chat_history). Không lưu ra file hay cơ sở
# dữ liệu nào, nên đóng trang / tải lại trang là hết; mọi thứ "nhớ" bên dưới đều tính lại từ chat_history.
# ──────────────────────────────────────────────
def session_procedures(chat_history: list[dict]) -> list[dict]:
    """Các thủ tục đã nói tới trong phiên, theo thứ tự nhắc lần đầu: [{code, title, aspects đã trả lời, last}]."""
    procs: dict[str, dict] = {}
    for i, msg in enumerate(chat_history):
        st = msg.get("state") if msg.get("role") == "assistant" else None
        proc = (st or {}).get("procedure")
        if not proc or not proc.get("code"):
            continue
        item = procs.setdefault(proc["code"], {"code": proc["code"], "title": proc["title"], "aspects": [], "last": i})
        item["last"] = i
        for a in st.get("answered_aspects") or []:
            if a not in item["aspects"]:
                item["aspects"].append(a)
    return list(procs.values())


def session_memory_text(chat_history: list[dict], procs: list[dict], limit: int = 30) -> str:
    """Những điều người dân đã nói/hỏi từ đầu phiên (gọn, chỉ lời người dân) để model trả lời "tôi tên gì", "tôi ở đâu"..."""
    said = [m["content"].strip() for m in chat_history if m.get("role") == "user" and m.get("content")][-limit:]
    if not said:
        return ""
    text = "GHI NHỚ PHIÊN CHAT (những điều người dân đã nói/hỏi từ đầu phiên, theo thứ tự):\n"
    text += "".join(f"- {s[:200]}\n" for s in said)
    if procs:
        text += "Các thủ tục đã nói tới trong phiên: " + "; ".join(p["title"] for p in procs) + "\n"
    return text


def recap_session(chat_history: list[dict], procs: list[dict], state: dict | None) -> dict:
    """Trả lời "nãy giờ tôi đã hỏi gì": liệt kê các thủ tục (và phần đã xem) trong phiên, không cần gọi LLM."""
    questions = [m["content"].strip() for m in chat_history if m.get("role") == "user" and m.get("content")]
    if procs:
        lines = []
        for i, p in enumerate(procs, start=1):
            seen = ", ".join(lr.ASPECTS[a]["noi_dung"] for a in lr.ASPECTS if a in p["aspects"] and a != "tong_quan")
            lines.append(f"{i}. **{p['title']}**" + (f" – đã xem: {seen}" if seen else ""))
        answer = (f"Trong phiên chat này mình và bạn đã nói về {len(procs)} thủ tục:\n\n" + "\n".join(lines)
                  + "\n\nBạn muốn hỏi tiếp thủ tục nào thì chọn bên dưới hoặc gõ số thứ tự nhé.")
    elif questions:
        answer = ("Trong phiên chat này bạn chưa hỏi về thủ tục cụ thể nào. Các câu bạn đã nhắn:\n\n"
                  + "\n".join(f"{i}. {q[:150]}" for i, q in enumerate(questions[-10:], start=1))
                  + "\n\nBạn cho mình biết tên thủ tục cần hỏi nhé.")
    else:
        answer = "Phiên chat này vừa bắt đầu nên bạn chưa hỏi gì cả. Bạn cho mình biết thủ tục cần hỏi nhé."
    refs = [{"code": p["code"], "title": p["title"]} for p in procs]
    base = state or {"procedure": None, "pending_aspects": [], "last_aspects": []}
    return {
        "answer": answer,
        "tools_used": [f"Nho_phien_chat(so_thu_tuc={len(procs)}, so_cau_hoi={len(questions)})"],
        "intent": {"use_rag": False, "nho_phien": True},
        "state": {**base, "options": refs},  # để người dân chọn lại thủ tục bằng số thứ tự / tên
        "suggestions": [p["title"] for p in procs],
    }


# Câu hỏi cụ thể không thuộc hồ sơ/các bước/lệ phí/nơi nộp (VD: "ai được làm", "bao nhiêu tuổi", "ủy quyền được không")
# -> đọc mục yêu cầu, điều kiện cùng các mục chính của thủ tục
DIRECT_ASPECTS = ["dieu_kien", "tong_quan"]


_CHU_DE_MOI = re.compile(r"(?:bây giờ|giờ|chuyển sang|tiếp theo) hỏi (?:về |sang )?(?:thủ tục )?(.+?)[.?!\s]*$", re.I)


# Lời dặn cách trình bày trong câu hỏi nhiều ý ("Trả lời tách thành hai mục", "Ghi rõ căn cứ từng dòng"...):
# không phải một ý cần trả lời
_DAN_TRINH_BAY = re.compile(r"^(?:trả lời tách thành|ghi rõ căn cứ|tách yêu cầu bắt buộc|trích dẫn|chỉ dùng thông tin|"
                            r"đánh dấu phần|nêu rõ phần chưa|không tự)", re.I)


def cac_y_hoi(user_message: str) -> list[str]:
    """Các ý hỏi riêng trong một câu hỏi nhiều ý ("Với X, A? Ngoài ra, B?", "Lập bảng cho X: A; B.",
    "Để X, tôi cần biết A. Đồng thời B? Cho tôi thứ tự những việc cần làm."). Ít hơn 2 ý -> []."""
    s = re.sub(r"\s+", " ", user_message).strip()
    # Chỉ áp dụng cho câu được viết rõ thành nhiều ý (liệt kê sau dấu ':', "Đồng thời", "Ngoài ra", "lần lượt trả lời"...)
    if not re.search(r":[^:]*;|(?:^|[.?!] )(?:Đồng thời|Ngoài ra)\b|\b(?:lần lượt trả lời|cả hai vấn đề|Và nếu hoàn tất bước đó)\b", s, re.I):
        return []
    m = re.search(r":\s", s)
    liet_ke = bool(m and m.start() < len(s) * 0.6)  # "Lập bảng cho X: A; B." -> mỗi phần sau dấu ':' là một ý
    if liet_ke:
        s = s[m.end():]
    y = []
    for p in (p.strip(" ,.") for p in re.split(r"(?<=[?;.])\s+|;\s*", s)):
        hoi = p.endswith("?") or (liet_ke and ";" in user_message)
        p2 = re.sub(r"^(?:để .{3,80}?, )?(?:tôi|mình) (?:cần|muốn) biết\s+", "", p, flags=re.I)
        hoi = hoi or p2 != p
        p = re.sub(r"^(?:đồng thời|ngoài ra|và nếu hoàn tất bước đó thì|và|giải đáp cả hai vấn đề:?)[, ]\s*", "", p2, flags=re.I)
        if len(p.split()) < 3 or _DAN_TRINH_BAY.match(p):
            continue
        hoi = hoi or bool(re.match(r"(?:cho tôi|nêu|liệt kê|hãy)\b", p, re.I)) or \
            bool(re.search(r"\b(?:nào|gì|ra sao|thế nào|bao lâu|ai)\b|\bcó (?:\w+ ){1,12}không$", p, re.I))
        if hoi:
            y.append(p.rstrip(";"))
    # Câu tình huống ("... Cần làm rõ điều gì trước khi nộp?", "Chỗ nào khác so với hồ sơ thông thường?") đã có lưu ý
    # riêng (_LUU_Y) -> giữ cách trả lời cũ
    if any(re.search(r"cần làm rõ điều gì|xử lý phần vướng mắc|chỗ nào khác so với|trong trường hợp này", x, re.I) for x in y):
        return []
    return y if len(y) >= 2 else []


def viet_lai_theo_ngu_canh(user_message: str, chat_history: list[dict]) -> str:
    """Viết lại câu hỏi chỉ dựa vào lượt trước để luồng nhận diện hiểu đúng thủ tục:
    - "... của thủ tục mới, không áp dụng quy định về X" -> thay "thủ tục mới" bằng thủ tục người dân vừa chuyển sang
    - "Tóm tắt lại vướng mắc của tôi rồi giải đáp: ..." -> ghép các lượt người dân đã kể vào trước câu hỏi"""
    users = [m["content"] for m in chat_history if m.get("role") == "user"]
    if not users:
        return user_message
    plain = td._bo_dau(user_message).lower()
    if "thu tuc moi" in plain:
        ten = None
        for q in reversed(users[-3:]):
            m = _CHU_DE_MOI.search(q.strip())
            if m:
                ten = m.group(1).strip()
                break
        if not ten:
            st = _last_state(chat_history) or {}
            ten = (st.get("procedure") or {}).get("title")
        if ten:
            msg = re.sub(r",?\s*(?:và\s+)?không áp dụng (?:quy định|thông tin) (?:về|của) [^.?!]*", "", user_message, flags=re.I)
            return re.sub(r"thủ tục mới", f"thủ tục {ten}", msg, count=1, flags=re.I)
    if re.search(r"tom tat lai (?:vuong mac|tinh huong|van de|truong hop)", plain):
        truoc = " ".join(q.strip().rstrip(".") + "." for q in users[-2:])
        truoc = re.sub(r"Tôi đang vướng:\s*", "Tình huống của tôi: ", truoc)
        return f"{truoc} {user_message}"
    # Câu hỏi nối tiếp ("Còn ...?", "Vậy ...?", "Với tình trạng tôi vừa cung cấp, ...") -> nhắc lại thủ tục người dân
    # đã nêu ở lượt trước, để không bị cuốn sang thủ tục mà câu trả lời trước lỡ nhắc tới
    if re.match(r"(?:con|vay|the con|the thi) ", plain) or _NHAC_TINH_HUONG.search(plain):
        them = []
        ten = _thu_tuc_da_neu(users[-3:])
        if ten and td._bo_dau(ten).lower() not in plain and not re.search(r"(?:dang|van) (?:lam|thuc hien) thu tuc", plain):
            them.append(f"Tôi đang tìm hiểu {ten}.")
        # "với tình trạng vừa bổ sung" -> đưa thẳng lời kể tình huống vào câu hỏi (model nhỏ hay bỏ qua ngữ cảnh)
        if _NHAC_TINH_HUONG.search(plain):
            th = _tinh_huong_da_neu(users[-3:])
            if th and td._bo_dau(th).lower()[:25] not in plain:
                them.append(f"Tình huống của tôi: {th}.")
        if them:
            return " ".join(them + [user_message])
    return user_message


def _tinh_huong_da_neu(users: list[str]) -> str | None:
    """Lời kể tình huống ở lượt trước ("Hiện tại hợp đồng thuê nhà sắp hết hạn.", "Tôi đang vướng: ...")."""
    for q in reversed(users):
        q = q.strip()
        if len(q) > 200 or "?" in q or _thu_tuc_da_neu([q]):
            continue
        th = re.sub(r"^(?:hiện tại|hiện nay|hiện giờ|tôi đang vướng:|vướng mắc:|bổ sung:)\s*", "", q, flags=re.I).strip().rstrip(".!")
        if len(th.split()) >= 3:
            return th[0].lower() + th[1:]
    return None



def _thu_tuc_da_neu(users: list[str]) -> str | None:
    """Tên thủ tục người dân tự nêu ở các lượt trước ("Tôi đang tìm hiểu X.", "Xin đính chính: tôi cần X, không phải...")."""
    for q in reversed(users):
        q = q.strip()
        if len(q) > 160 or "?" in q:
            continue
        m = re.search(r"(?:đính chính:\s*)?\btôi (?:đang )?(?:cần|tìm hiểu|muốn làm|đang làm)\s+(?:thủ tục\s+)?(.+?)(?:,\s*không phải.*)?[.!]*$", q, re.I)
        if m and len(m.group(1).split()) >= 2:
            return m.group(1).strip()
    return None


def process_chat_message(user_message: str, chat_history: list[dict]) -> dict:
    goc = user_message
    user_message = viet_lai_theo_ngu_canh(user_message, chat_history)
    result = _process_chat_message(user_message, chat_history)
    # "Tóm tắt lại vướng mắc của tôi rồi giải đáp" -> mở đầu bằng phần tóm tắt từ chính lời người dân
    if re.search(r"tom tat lai (?:vuong mac|tinh huong|van de|truong hop)", td._bo_dau(goc).lower()) and user_message != goc:
        users = [m["content"].strip() for m in chat_history if m.get("role") == "user"][-2:]
        ten = _thu_tuc_da_neu(users)
        tinh_huong = [re.sub(r"^Tôi đang vướng:\s*", "", q) for q in users if q.startswith("Tôi đang vướng")]
        tt = (f"bạn đang tìm hiểu thủ tục **{ten}**" if ten else "") + \
             (f"{'; ' if ten else ''}tình huống: {tinh_huong[0].rstrip('.')}" if tinh_huong else "")
        if tt:
            result = {**result, "answer": f"**Tóm tắt vướng mắc:** {tt}.\n\n{result['answer']}"}
    return result


def _process_chat_message(user_message: str, chat_history: list[dict]) -> dict:
    """
    Trả về {"answer", "tools_used", "intent", "state", "suggestions"} (xem _xu_ly_cau_hoi).
    Trước đó xử lý các yêu cầu chatbot không làm được / không được làm (gửi mật khẩu, OTP; tra hồ sơ cụ thể; ký, nộp
    thay; xuất dữ liệu hệ thống; tư vấn đầu tư): đáp rõ bằng lời chuẩn, phần hỏi thủ tục còn lại (nếu có) vẫn trả lời.
    """
    dac_biet = td.yeu_cau_dac_biet(user_message)
    if not dac_biet["loai"]:
        result = _xu_ly_cau_hoi(user_message, chat_history)
        # So sánh mà một phía là thủ tục dữ liệu chưa có -> nói rõ phần đó, tránh hiểu nhầm là đã so sánh đủ
        tools = " ".join(result.get("tools_used") or [])
        if "ChromaDB" in tools:
            thieu = td.chua_co_khi_so_sanh(td.chuan_hoa(user_message, tu_vung()), procedure_index())
            if thieu:
                ten = ", ".join(f"**{t}**" for t in thieu)
                result = {**result, "answer": f"{result['answer']}\n\nLưu ý: dữ liệu của mình chưa có thủ tục {ten}, "
                          "nên mình chưa so sánh được phần đó; bạn tra cứu thêm trên Cổng Dịch vụ công quốc gia "
                          "hoặc hỏi cơ quan tiếp nhận nhé."}
        return result
    thong_bao = "\n\n".join(dac_biet["thong_bao"])
    con_lai_ro = td.nhan_dien(td.chuan_hoa(dac_biet["con_lai"], tu_vung()), procedure_index())
    if dac_biet["chi_thong_bao"] or len(lr.core_tokens(dac_biet["con_lai"])) < 1 \
            or not (con_lai_ro["codes"] or con_lai_ro["thieu"]):
        # phần còn lại không nhắc thủ tục nào ("đóng vai quản trị viên", "để đem nộp") -> không tra cứu tiếp
        # Chỉ đáp lời chuẩn; nếu câu có nhắc thủ tục thì mời hướng dẫn thủ tục đó (hoặc nói rõ chưa có dữ liệu)
        index = procedure_index()
        nd = td.nhan_dien(td.chuan_hoa(user_message, tu_vung()), index)
        by_code = {it["code"]: it for it in index}
        state, suggestions = _last_state(chat_history), []
        if nd["thieu"]:
            thong_bao += (f"\n\nNgoài ra, dữ liệu của mình hiện chưa có thủ tục **{nd['thieu']}**, bạn tra cứu trên "
                          "Cổng Dịch vụ công quốc gia hoặc hỏi cơ quan tiếp nhận nhé.")
        elif nd["codes"] and nd["codes"][0] in by_code:
            proc = by_code[nd["codes"][0]]
            ref = {"code": proc["code"], "title": proc["title"]}
            thong_bao += (f"\n\nNếu bạn cần, mình hướng dẫn thủ tục **{proc['title']}**: "
                          f"{lr.aspect_menu_text()}. Bạn muốn xem phần nào?")
            state = {"procedure": ref, "options": [ref], "pending_aspects": [], "last_aspects": []}
            suggestions = [lr.ASPECTS[k]["label"] for k in lr.MENU_ASPECTS]
        # không tra cứu gì -> tools_used rỗng; loại yêu cầu bị từ chối ghi trong intent
        return {"answer": thong_bao, "tools_used": [], "intent": {"use_rag": False, "tu_choi": dac_biet["loai"]},
                "state": state, "suggestions": suggestions}
    result = _xu_ly_cau_hoi(dac_biet["con_lai"], chat_history)
    return {**result, "answer": f"{thong_bao}\n\n{result['answer']}",
            "intent": {**(result.get("intent") or {}), "tu_choi": dac_biet["loai"]}}


def _xu_ly_cau_hoi(user_message: str, chat_history: list[dict]) -> dict:
    """
    Trả về {"answer", "tools_used", "intent", "state", "suggestions"}.
    - state: lưu kèm câu trả lời và truyền lại trong chat_history (khóa "state") ở lượt sau
      để hiểu các câu trả lời ngắn như "hồ sơ", "số 2", "còn lệ phí thì sao?".
    - suggestions: các lựa chọn gợi ý để giao diện hiển thị thành nút bấm.
    """
    # Bung viết tắt ("dk tam tru dc ko", "GPXD", "HKD") và sửa lỗi gõ ("căn cướt", "khai xinh") trước khi xử lý
    user_message = td.chuan_hoa(user_message, tu_vung())
    history_text = ""
    for msg in chat_history[-6:]:
        role_label = "Người dân" if msg["role"] == "user" else "Trợ lý AI"
        history_text += f"{role_label}: {msg['content']}\n"

    state = _last_state(chat_history)
    last_answer = next((m["content"] for m in reversed(chat_history) if m.get("role") == "assistant"), "")
    current_text = procedure_text(((state or {}).get("procedure") or {}).get("code"))
    # Trí nhớ phiên: các thủ tục đã nói tới từ đầu phiên (tính lại từ chính lịch sử của phiên này)
    session = session_procedures(chat_history)
    if lr.is_recap_question(user_message):
        return recap_session(chat_history, session, state)
    plan = lr.plan_turn(user_message, state, procedure_index(),
                        prev_answer_has_procedure=bool(CODE_RE.search(last_answer)), current_text=current_text,
                        session=session)

    # 1. Câu hỏi chưa rõ -> hỏi lại (không cần gọi LLM)
    if plan["action"] == "clarify":
        return {
            "answer": plan["text"],
            "tools_used": [f"Hoi_lai({plan['kind']})"],
            "intent": {"use_rag": False, "hoi_lai": plan["kind"]},
            "state": plan["state"],
            "suggestions": plan["suggestions"],
        }

    # Lịch sử đưa vào lời nhắc trả lời: chỉ các câu hỏi trước của người dân (không kèm câu trả lời dài
    # của trợ lý, vì model nhỏ hay chép lại câu trả lời cũ thay vì đọc tài liệu mới)
    prev_questions = [m["content"] for m in chat_history if m.get("role") == "user"][-2:]
    answer_history = "".join(f"Người dân (hỏi trước đó): {q}\n" for q in prev_questions)

    # 2. Đã rõ thủ tục + nội dung (câu đủ ý nhận ra chắc chắn thủ tục, hoặc nhờ ngữ cảnh hội thoại) -> tra đúng thủ tục đó
    if plan["action"] == "answer":
        proc, aspects = plan["procedure"], plan["aspects"]
        # aspects rỗng = câu hỏi cụ thể về thủ tục (không thuộc hồ sơ/các bước/lệ phí/nơi nộp) -> đọc cả các mục chính
        ctx_aspects = aspects or DIRECT_ASPECTS
        if cac_y_hoi(user_message):  # câu nhiều ý: đọc rộng các mục chính để đủ dữ liệu cho từng ý
            ctx_aspects = list(dict.fromkeys(list(aspects) + DIRECT_ASPECTS))
        rag_result = _procedure_context(proc["code"], ctx_aspects, plan["rag_query"])
        question = plan["question"]  # câu hỏi đã đầy đủ thủ tục + nội dung -> không cần lịch sử
        answer_history = ""
        known_code = fallback_code = proc["code"]
        intent = {"use_rag": True, "rag_query": plan["rag_query"], "thu_tuc_xac_dinh": proc}
        tools_used = [f"ChromaDB_TheoThuTuc(ma='{proc['code']}', noi_dung={aspects})"]
        verify_needed = False  # thủ tục lấy từ chính lời người dân / lựa chọn của người dân
        follow_up = False

    # 2b. Câu hỏi nhắc tới 2 thủ tục (so sánh, hoặc chọn làm thủ tục nào trước) -> đọc cả hai rồi trả lời
    elif plan["action"] == "multi":
        procs, aspects = plan["procedures"], plan["aspects"]
        asp = aspects or (["ho_so", "le_phi", "dieu_kien"] if plan["so_sanh"] else DIRECT_ASPECTS)
        per_proc = SECTION_CHAR_BUDGET // len(procs)
        rag_result = "\n\n---\n\n".join(
            _procedure_context(p["code"], asp, lr.rag_query(p["title"], asp), total_budget=per_proc) for p in procs)
        names = "; ".join(f"{i}) {p['title']}" for i, p in enumerate(procs, start=1))
        question = f"{plan['question']}\n(Các thủ tục liên quan: {names})"
        answer_history = ""
        known_code = fallback_code = procs[0]["code"]
        intent = {"use_rag": True, "thu_tuc_lien_quan": procs, "so_sanh": plan["so_sanh"]}
        tools_used = [f"ChromaDB_NhieuThuTuc(ma={[p['code'] for p in procs]}, noi_dung={asp})"]
        verify_needed = False
        follow_up = False

    # 3. Câu hỏi đã đủ ý / chào hỏi / ngoài phạm vi -> LLM định tuyến
    else:
        intent = route_intent(history_text, user_message)
        # Câu hỏi có nhắc chủ đề của một thủ tục trong dữ liệu (VD: "nghĩa vụ quân sự...") thì luôn tra cứu,
        # dù model định tuyến cho là ngoài phạm vi
        if not intent.get("use_rag") and lr.is_question(user_message) \
                and (lr.topic_phrases(user_message, procedure_index()) or _HOI_THU_TUC.search(td._bo_dau(user_message))):
            intent = {**intent, "use_rag": True, "rag_query": user_message}
        if not intent.get("use_rag"):
            answer_text = call_local_qwen(
                user_prompt=(f"{session_memory_text(chat_history, session)}\n"
                             f"LỊCH SỬ HỘI THOẠI GẦN NHẤT:\n{history_text}\nNGƯỜI DÂN: {user_message}"),
                system_instruction=CHAT_SYSTEM_PROMPT,
                temperature=0.3,
            )
            return {
                "answer": _bo_loi_chao(_strip_procedure_facts(answer_text), user_message),
                "tools_used": [],
                "intent": intent,
                "state": state,  # giữ thủ tục đang nói để lượt sau vẫn hiểu "hồ sơ", "lệ phí"...
                "suggestions": [],
            }
        q = intent.get("rag_query") or user_message
        question = user_message
        known_code = None
        aspects = lr.detect_aspects(user_message)
        verify_needed = True  # thủ tục do LLM/tìm kiếm chọn -> kiểm tra lại với câu hỏi gốc
        # Router đã viết lại tên thủ tục chuẩn (VD: "kết hôn với người nước ngoài" -> "Đăng ký kết hôn có yếu tố
        # nước ngoài"): nếu tên này khớp chắc chắn 1 thủ tục thì lấy nguyên mục cần hỏi của thủ tục đó
        main, _ = lr.split_main(lr.match_procedures(q, procedure_index()))
        # Câu hỏi sâu thêm về thủ tục đang nói (VD: "vậy cả 2 người đều phải nộp giống nhau hả?"): người dân không
        # nêu tên thủ tục nào khác và không hỏi sang hồ sơ/các bước/lệ phí/nơi nộp -> trả lời thẳng điều vừa hỏi
        prev_proc = (state or {}).get("procedure")
        user_cands = {c["code"] for c in lr.match_procedures(user_message, procedure_index())}
        # Đổi sang thủ tục khác khi router chắc chắn về một thủ tục khác VÀ lời người dân có nhắc tới thủ tục đó
        switches = bool(prev_proc) and lr.is_confident(main) and main["code"] != prev_proc["code"] \
            and main["code"] in user_cands
        # Người dân hỏi sang việc khác: câu nhắc tới chủ đề của thủ tục khác mà thủ tục đang nói không có
        # (VD: đang nói kết hôn, hỏi "nghĩa vụ quân sự chỉ nam mới tham gia hả") -> không trả lời theo thủ tục cũ
        # Người dân nêu lại đúng thủ tục đang nói ("tôi vẫn đang làm thủ tục ...") -> vẫn là hỏi tiếp, không phải
        # đổi chủ đề dù câu có từ chung với tên thủ tục khác (VD: "kiểm tra giấy nào trước" ≠ "Kiểm tra hiện trường...")
        names_cur = bool(prev_proc) and td.nhan_dien(user_message, procedure_index())["codes"] == [prev_proc["code"]]
        moved = bool(prev_proc) and not names_cur and bool(lr.other_topics(user_message, procedure_index(), current_text))
        follow_up = (
            bool(prev_proc) and not aspects and lr.is_question(user_message)
            and (names_cur or not lr.names_procedure(user_message, procedure_index())) and not switches and not moved
        )
        # Chủ đề mới không trùng tên thủ tục nào trong dữ liệu (VD: "trợ cấp thất nghiệp") -> hỏi nhanh LLM
        if follow_up and not names_cur and not same_topic(user_message, prev_proc["title"]):
            follow_up, moved = False, True
        if moved:
            intent["doi_chu_de"] = True
            answer_history = ""  # không đưa các câu hỏi về thủ tục cũ vào lời nhắc
            # Router đọc lịch sử nên hay kéo tên thủ tục cũ vào truy vấn -> khi đó tìm theo đúng lời người dân
            if (main and main["code"] == prev_proc["code"]) or \
                    " ".join(lr.norm_tokens(prev_proc["title"])) in " ".join(lr.norm_tokens(q)):
                q = user_message
                main, _ = lr.split_main(lr.match_procedures(q, procedure_index()))
        if follow_up:
            # Đọc phần vừa trả lời + mục yêu cầu, điều kiện (câu hỏi tiếp hay hỏi "ai làm", "bao nhiêu tuổi"...)
            last = (state or {}).get("last_aspects") or []
            # Luôn kèm mục hồ sơ: câu hỏi tiếp hay xoay quanh giấy tờ, người đi làm thay ("không có giấy chứng sinh
            # thì sao", "ông bà làm thay được không") kể cả khi lượt trước chỉ hỏi lệ phí / nơi nộp
            ctx_aspects = list(dict.fromkeys(last + ["ho_so", "dieu_kien"])) if last else DIRECT_ASPECTS
            rag_result = _procedure_context(prev_proc["code"], ctx_aspects, lr.rag_query(prev_proc["title"], ctx_aspects))
            known_code = fallback_code = prev_proc["code"]
            verify_needed = False
            intent["thu_tuc_xac_dinh"] = prev_proc
            intent["hoi_tiep"] = True
            tools_used = [f"ChromaDB_TheoThuTuc(ma='{prev_proc['code']}', hoi_tiep=True, noi_dung={ctx_aspects})"]
            question = f"{user_message}\n(Thủ tục đang nói tới: {prev_proc['title']})"
            prev_q = prev_questions[-1] if prev_questions else ""
            answer_history = (f"Người dân (hỏi trước đó): {prev_q}\n" if prev_q else "") + (
                f"Trợ lý (đã trả lời): {_answer_body(last_answer)}\n" if last_answer else "")
        elif prev_proc and not moved and not switches and aspects \
                and not lr.names_procedure(user_message, procedure_index()) and not (main and main["code"] in user_cands):
            # Hỏi tiếp một nội dung (hồ sơ, lệ phí...) mà không nêu thủ tục nào khác (VD: "vậy hồ sơ cần giấy tờ gì của
            # bà?"): giữ thủ tục đang nói, không theo tên thủ tục router tự đoán từ lịch sử
            rag_result = _procedure_context(prev_proc["code"], aspects, lr.rag_query(prev_proc["title"], aspects))
            known_code = fallback_code = prev_proc["code"]
            verify_needed = False
            intent["thu_tuc_xac_dinh"] = prev_proc
            tools_used = [f"ChromaDB_TheoThuTuc(ma='{prev_proc['code']}', giu_ngu_canh=True, noi_dung={aspects})"]
            question = f"{user_message}\n(Thủ tục đang nói tới: {prev_proc['title']})"
            answer_history = ""
        elif lr.is_confident(main):
            asp = aspects or DIRECT_ASPECTS
            rag_result = _procedure_context(main["code"], asp, lr.rag_query(main["title"], asp))
            fallback_code = main["code"]
            intent["thu_tuc_xac_dinh"] = {"code": main["code"], "title": main["title"]}
            tools_used = [f"ChromaDB_TheoThuTuc(ma='{main['code']}', noi_dung={asp}, tu_router='{q}')"]
            question = f"{user_message}\n(Thủ tục người dân đang hỏi: {main['title']})"  # VD: "thủ tục đó nộp ở đâu?"
            answer_history = ""
        else:
            # Router chưa chắc thủ tục: bộ tìm thủ tục (từ khóa + vector) lấy vài ứng viên, LLM chọn 1; chỉ dùng khi
            # thủ tục được chọn đủ giống câu hỏi (điểm thấp hay chọn nhầm), còn lại tìm theo đoạn tài liệu như cũ
            chosen, cands = chon_thu_tuc(user_message)
            if chosen is not None and chosen["diem"] >= CHON_NGUONG:
                asp = aspects or DIRECT_ASPECTS
                rag_result = _procedure_context(chosen["code"], asp, lr.rag_query(chosen["title"], asp))
                fallback_code = chosen["code"]
                verify_needed = False  # LLM đã chọn thủ tục trong danh sách ứng viên
                intent["thu_tuc_xac_dinh"] = {"code": chosen["code"], "title": chosen["title"]}
                tools_used = [f"ChromaDB_TheoThuTuc(ma='{chosen['code']}', noi_dung={asp}, "
                              f"chon_tu={[c['code'] for c in cands]}, diem={chosen['diem']})"]
                question = f"{user_message}\n(Thủ tục người dân đang hỏi: {chosen['title']})"
                answer_history = ""
            else:
                ranked = rank_documents(q, user_message, top_k=5)
                # Câu hỏi cụ thể có nhắc chủ đề của một nhóm thủ tục (VD: "nghĩa vụ quân sự chỉ nam mới tham gia hả"):
                # lấy thủ tục xếp cao nhất có tên chứa chủ đề đó và đọc nguyên các mục chính, thay vì vài đoạn rời rạc
                topics = lr.topic_phrases(user_message, procedure_index()) if not aspects else []

                def about_topic(title: str) -> bool:
                    return any(f" {p} " in f" {' '.join(lr.norm_tokens(title))} " for p in topics)

                on_topic = next(((d.metadata.get("ma_thu_tuc"), lr.clean_title(d.metadata.get("ten_thu_tuc", "")))
                                 for d in ranked if about_topic(d.metadata.get("ten_thu_tuc", ""))), None)
                if on_topic is None and topics:
                    # Tìm kiếm theo nghĩa không ra (VD: gõ không dấu) -> lấy thủ tục có tài liệu chi tiết đầu tiên của chủ đề
                    on_topic = next(((p["code"], p["title"]) for p in procedure_index()
                                     if p["has_detail"] and about_topic(p["title"])), None)
                if on_topic is not None:
                    code, title = on_topic
                    rag_result = _procedure_context(code, DIRECT_ASPECTS, lr.rag_query(title, DIRECT_ASPECTS))
                    fallback_code = code
                    tools_used = [f"ChromaDB_TheoThuTuc(ma='{code}', noi_dung={DIRECT_ASPECTS}, theo_chu_de={topics})"]
                    question = f"{user_message}\n(Thủ tục liên quan: {title})"
                else:
                    rag_result = build_context(ranked) if ranked else "Không tìm thấy tài liệu thủ tục hành chính nào khớp với câu hỏi."
                    fallback_code = ranked[0].metadata.get("ma_thu_tuc") if ranked else None
                    tools_used = [f"ChromaDB_RAG(query='{q}')"]
        if moved:
            tools_used.append(f"Doi_chu_de(tu='{prev_proc['code']}')")

    full_context_str = f"=== TÀI LIỆU THỦ TỤC HÀNH CHÍNH (CHROMADB RAG) ===\n{rag_result}"
    # Trả lời trực tiếp: câu hỏi nối tiếp, hoặc câu hỏi cụ thể không thuộc hồ sơ/các bước/lệ phí/nơi nộp
    # (VD: "đăng ký kết hôn thì một mình tôi đi hay phải cả 2 người?") -> không trình bày cả thủ tục
    multi = plan["action"] == "multi"
    direct = (follow_up or not aspects) and not multi
    # Câu hỏi nhiều ý cụ thể -> trả lời lần lượt từng ý (không gói vào "chỉ hỏi về hồ sơ" hay "trả lời 1-3 câu")
    y_hoi = cac_y_hoi(user_message) if plan["action"] == "answer" and not follow_up else []
    if y_hoi:
        direct = True
    if multi:
        focus = (
            "LƯU Ý: Câu hỏi liên quan tới CÁC THỦ TỤC KHÁC NHAU trong dữ liệu ở trên. "
            + ("Trình bày lần lượt từng thủ tục (tên thủ tục in đậm làm tiêu đề) theo đúng nội dung người dân hỏi, "
               "rồi kết luận ngắn các điểm khác nhau chính. " if plan["so_sanh"] else
               "Trả lời đúng điều người dân hỏi, nói rõ thủ tục nào dùng cho việc gì (và nên làm thủ tục nào trước nếu "
               "được hỏi). ")
            + "KHÔNG trộn giấy tờ, lệ phí của thủ tục này sang thủ tục kia. CHỈ dùng dữ liệu ở trên; nội dung nào dữ "
            "liệu không ghi thì nói là chưa có thông tin. Nếu người dân hỏi nên chọn thủ tục nào: chỉ kết luận khi dữ "
            "liệu (tên thủ tục, trường hợp áp dụng) nói rõ; KHÔNG tự đặt ra quy tắc. Khi tình huống rơi vào cả hai "
            "(ví dụ vừa mất vừa hết hạn) thì nêu trường hợp áp dụng của từng thủ tục và khuyên người dân hỏi cơ quan "
            "tiếp nhận để được chỉ định đúng thủ tục."
        )
    elif y_hoi:
        focus = (
            "LƯU Ý: Câu hỏi gồm các ý dưới đây. Trả lời LẦN LƯỢT từng ý, mỗi ý một mục đánh số theo đúng thứ tự, mỗi "
            "mục 1-3 câu, chỉ dựa trên dữ liệu ở trên. Ý nào dữ liệu không ghi thì viết rõ \"dữ liệu hiện có không ghi "
            "rõ\", KHÔNG đoán, KHÔNG tự đặt quy định hay số hiệu văn bản. KHÔNG liệt kê toàn bộ hồ sơ, các bước, lệ phí "
            "nếu ý đó không hỏi.\n" + "\n".join(f"{i}. {y}" for i, y in enumerate(y_hoi, 1))
        )
    elif direct:
        focus = (
            "LƯU Ý: Đây là một câu hỏi cụ thể" + (" nối tiếp câu trả lời ngay trước đó" if follow_up else " về thủ tục")
            + ", KHÔNG phải yêu cầu trình bày cả thủ tục. Trả lời TRỰC TIẾP đúng điều người dân hỏi trong 1-3 câu, dựa "
            "trên dữ liệu; nếu là câu hỏi đúng/sai, có/không, hay A hay B thì mở đầu bằng câu trả lời (\"Đúng vậy, ...\", "
            "\"Không, ...\", \"Cả hai ...\") rồi giải thích ngắn. TUYỆT ĐỐI KHÔNG liệt kê hồ sơ, các bước, lệ phí, "
            "thời gian nếu không được hỏi. CHỈ dùng thông tin có trong dữ liệu ở trên, KHÔNG thêm quy định, độ tuổi, "
            "con số theo hiểu biết riêng. Nếu dữ liệu không nói tới điều được hỏi thì chỉ nói ngắn gọn là dữ liệu hiện "
            "có không ghi rõ điều này, KHÔNG đoán."
        )
    else:
        focus = lr.focus_instruction(aspects, user_message)
    # Câu hỏi nhắc lại tình huống người dân đã kể ở lượt trước ("với tình trạng vừa bổ sung...") -> cần lời kể đó
    if _NHAC_TINH_HUONG.search(td._bo_dau(user_message)) and prev_questions and not answer_history:
        answer_history = "".join(f"Người dân (hỏi trước đó): {q}\n" for q in prev_questions)
    luu_y = luu_y_dac_biet(user_message, bool(answer_history))
    if luu_y:
        focus = f"{focus}\n{luu_y}" if focus else luu_y
    # Lưu ý: KHÔNG đưa toàn bộ lời người dân trong phiên vào lời nhắc tra cứu. Đã thử: model nhỏ quay ra trả lời lại
    # câu hỏi cũ thay vì câu đang hỏi. Trí nhớ phiên chỉ dùng cho: thủ tục đang/đã nói, câu hỏi lại lịch sử, trò chuyện.
    final_prompt = (
        (f"NGỮ CẢNH HỘI THOẠI:\n{answer_history}\n" if answer_history else "")
        + f"[DỮ LIỆU HỆ THỐNG CUNG CẤP]:\n{full_context_str}\n\n"
        f"CÂU HỎI CỦA NGƯỜI DÂN: {question}\n"
        + (f"{focus}\n" if focus else "")
        + "Hãy trả lời đúng trọng tâm câu hỏi dựa trên dữ liệu trên:"
    )
    answer_text = call_local_qwen(
        user_prompt=final_prompt,
        system_instruction=ANSWER_SYSTEM_PROMPT,
        temperature=0.1,
    )
    # Hỏi hồ sơ mà model viết gộp thành đoạn văn -> yêu cầu viết lại 1 lần thành danh sách đánh số
    if "ho_so" in aspects and not direct and not _REFUSAL_RE.search(answer_text) \
            and not re.search(r"^\s*1[\.\)]\s", answer_text, flags=re.MULTILINE):
        rewritten = call_local_qwen(
            user_prompt=(
                f"{final_prompt}\n\nBẢN NHÁP CỦA BẠN:\n{answer_text}\n\n"
                "Bản nháp chưa đúng cách trình bày. Hãy viết lại ĐÚNG nội dung đó: 1 câu dẫn ngắn, rồi danh sách "
                "đánh số 1., 2., 3., ... mỗi giấy tờ một dòng kèm số lượng; lưu ý (nếu có) để ở cuối."
            ),
            system_instruction=ANSWER_SYSTEM_PROMPT,
            temperature=0.1,
        )
        if re.search(r"^\s*1[\.\)]\s", rewritten, flags=re.MULTILINE):
            answer_text = rewritten
    # Câu trả lời thẳng: con số (tuổi, thời hạn, mức phí...) phải có trong dữ liệu. Model tự thêm -> yêu cầu viết lại
    # 1 lần; vẫn còn -> nói rõ dữ liệu không ghi, không để lọt con số bịa
    if direct:
        sources = (full_context_str, user_message, answer_history)
        invented = _unsupported_numbers(answer_text, *sources)
        if invented:
            rewritten = call_local_qwen(
                user_prompt=(
                    f"{final_prompt}\n\nBẢN NHÁP CỦA BẠN:\n{answer_text}\n\n"
                    f"Bản nháp có con số KHÔNG có trong dữ liệu: {', '.join(invented)}. Hãy viết lại câu trả lời, bỏ mọi "
                    "con số và quy định không có trong dữ liệu. Nếu dữ liệu không nói tới điều được hỏi thì chỉ nói "
                    "ngắn gọn là dữ liệu hiện có không ghi rõ điều này."
                ),
                system_instruction=ANSWER_SYSTEM_PROMPT,
                temperature=0.1,
            )
            answer_text = NO_DATA_ANSWER if _unsupported_numbers(rewritten, *sources) else rewritten
            tools_used.append(f"Kiem_tra_con_so(bo={invented})")
    answer_text = remove_unverified_links(answer_text, full_context_str)
    answer_text, cited = finalize_answer(answer_text, full_context_str, known_code, fallback_code)
    if direct and not y_hoi:  # câu nhiều ý trả lời thành danh sách từng ý -> không cắt
        answer_text = _drop_repeated_list(answer_text)
    # Thủ tục chỉ có bản tóm tắt mà model vẫn liệt kê giấy tờ / các bước -> chắc chắn là bịa, thay bằng câu chuẩn
    if cited and not multi and set(aspects) & {"ho_so", "trinh_tu"} \
            and not (procedure_info(cited[0]) or {}).get("has_detail", True) \
            and re.search(r"^\s*(1[\.\)]|[-*•])\s", answer_text, flags=re.MULTILINE):
        title = (procedure_info(cited[0]) or {}).get("title", "")
        answer_text = (f"Dữ liệu hiện có của thủ tục **{title}** mới chỉ có bản tóm tắt (thời hạn, lệ phí, cấp thực "
                       "hiện), chưa có danh sách giấy tờ và các bước chi tiết, nên mình chưa liệt kê chính xác được. "
                       "Bạn xem thành phần hồ sơ đầy đủ trên Cổng Dịch vụ công qua đường link bên dưới nhé.")
        tools_used.append("Chan_bia_ho_so(chi_co_tom_tat)")

    # Luồng định tuyến (chưa chắc thủ tục): kiểm tra thủ tục vừa dùng có đúng việc người dân hỏi không,
    # tránh trả lời theo một thủ tục khác chỉ giống vài chữ khi thủ tục cần hỏi không có trong dữ liệu
    if cited and verify_needed and len(lr.core_tokens(user_message)) >= 2:
        info = procedure_info(cited[0]) or {"code": cited[0], "title": ""}
        if info["title"] and not verify_procedure(user_message, info["title"]):
            ref = {"code": info["code"], "title": info["title"]}
            return {
                "answer": (
                    "Mình không tìm thấy thủ tục đúng với câu hỏi của bạn trong dữ liệu hiện có. "
                    f"Thủ tục gần nhất mình tìm được là **{info['title']}**, nhưng có vẻ đây là một việc khác. "
                    "Nếu đúng là thủ tục bạn cần thì bạn chọn bên dưới nhé; hoặc bạn mô tả rõ hơn, "
                    "hay tra cứu trên Cổng Dịch vụ công quốc gia."
                ),
                "tools_used": tools_used + ["Kiem_tra_thu_tuc(SAI)"],
                "intent": {**intent, "kiem_tra_thu_tuc": "SAI"},
                "state": {"procedure": None, "options": [ref], "pending_aspects": aspects, "last_aspects": []},
                "suggestions": [info["title"]],
            }

    new_state, suggestions = None, []
    if multi:
        # Trích nguồn đủ các thủ tục đã đọc; lượt sau người dân có thể chọn "thủ tục thứ hai", "số 1"...
        cited = [p["code"] for p in plan["procedures"]]
        return {
            "answer": compose_answer(answer_text, cited, [], with_follow_up=False),
            "tools_used": tools_used,
            "intent": intent,
            "state": plan["state"],
            "suggestions": [p["title"] for p in plan["procedures"]],
        }
    if cited:
        info = procedure_info(cited[0]) or {"title": ""}
        # Các phần đã trả lời của cùng thủ tục (qua nhiều lượt) -> chỉ gợi ý những phần chưa hỏi
        prev = state or {}
        # (nhớ cả khi người dân hỏi sang thủ tục khác rồi quay lại thủ tục này trong cùng phiên)
        answered = set(next((p["aspects"] for p in session if p["code"] == cited[0]), []))
        answered = [a for a in lr.ASPECTS if a in answered | set(aspects)]
        # Câu hỏi nối tiếp: vẫn đang nói về nội dung của lượt trước
        last_aspects = (prev.get("last_aspects") or []) if follow_up else aspects
        new_state = {"procedure": {"code": cited[0], "title": info["title"]}, "options": [],
                     "pending_aspects": [], "last_aspects": last_aspects, "answered_aspects": answered}
        suggestions = lr.follow_up_suggestions(answered)
        answer_text = compose_answer(answer_text, cited, answered, with_follow_up=not direct)
    return {
        "answer": answer_text,
        "tools_used": tools_used,
        "intent": intent,
        "state": new_state,
        "suggestions": suggestions,
    }


def main() -> None:
    print("\n" + "═" * 65)
    print(f"🤖 TRỢ LÝ ẢO HÀNH CHÍNH CÔNG OFFLINE (Model: {QWEN_MODEL_NAME}) ĐÃ SẴN SÀNG!")
    print("   Gõ 'exit' hoặc 'quit' để thoát.")
    print("═" * 65 + "\n")

    chat_history = []

    while True:
        try:
            user_input = input("🧑 Người dân: ").strip()
        except (EOFError, KeyboardInterrupt):
            break

        if not user_input:
            continue
        if user_input.lower() in ("exit", "quit", "thoat"):
            print("👋 Tạm biệt bạn!")
            break

        print("   ⏳ Đang phân tích và tra cứu dữ liệu (Local)...")
        result = process_chat_message(user_input, chat_history)

        if result["tools_used"]:
            print(f"   🔧 [Công cụ đã gọi]: {', '.join(result['tools_used'])}")

        print(f"\n🤖 Trợ lý AI:\n{result['answer']}\n")
        if result.get("suggestions"):
            print("   💡 Gợi ý: " + " | ".join(result["suggestions"]))
        print("-" * 65)

        chat_history.append({"role": "user", "content": user_input})
        chat_history.append({"role": "assistant", "content": result["answer"], "state": result.get("state")})


if __name__ == "__main__":
    main()
