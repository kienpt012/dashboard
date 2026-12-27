"""
Phân loại phản ánh của người dân theo lĩnh vực (không cần train)
================================================================
Cách làm: LLM few-shot + truy xuất ví dụ tương tự.
1. Bảng nhãn (data/nhan_phan_anh.json): tên, định nghĩa, từ khóa, "không phải".
2. Ví dụ mẫu đã gán nhãn (data/vi_du_phan_anh.csv) được nạp vào một ChromaDB riêng
   (thư mục chroma_phan_anh, tách khỏi chroma_db của chatbot để ingest_rag.py không xóa mất).
3. Phản ánh mới -> lấy k ví dụ gần nhất -> đưa cùng bảng nhãn cho Qwen -> trả JSON.
4. Độ tin cậy thấp hoặc nhãn "Khác" -> cần cán bộ duyệt. Nhãn cán bộ sửa được ghi thêm vào
   vi_du_phan_anh.csv (them_vi_du) nên hệ thống tốt dần mà không phải train.

Usage:
    python phan_loai_phan_anh.py "Hàng xóm hát karaoke tới khuya"
    python phan_loai_phan_anh.py            # chế độ nhập liên tục
"""

import os
from phan_anh_paths import BASE_DIR
import re
import sys
import csv
import json
import time
import difflib
import hashlib
from collections import Counter
from threading import Lock

import requests
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_chroma import Chroma


# Cấu hình dùng chung với chatbot_agent.py
EMBEDDING_MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").strip().rstrip("/")
OLLAMA_NATIVE_URL = f"{OLLAMA_BASE_URL}/api/chat"
QWEN_MODEL_NAME = os.environ.get("QWEN_MODEL_NAME", "qwen3.5:4b").strip()

LABELS_PATH = os.path.join(BASE_DIR, "data", "nhan_phan_anh.json")
EXAMPLES_PATH = os.path.join(BASE_DIR, "data", "vi_du_phan_anh.csv")
CHROMA_DIR = os.path.join(BASE_DIR, "chroma_phan_anh")
COLLECTION = "vi_du_phan_anh"
HASH_PATH = os.path.join(CHROMA_DIR, "vi_du_hash.txt")

TOP_K = 6
NGUONG_DUYET = 0.6  # dưới ngưỡng này -> cán bộ duyệt
NHAN_KHAC = "Khác"

_state = {"db": None, "labels": None}
_db_lock = Lock()


# ──────────────────────────────────────────────
# Dữ liệu: nhãn và ví dụ mẫu
# ──────────────────────────────────────────────
def load_labels() -> list[dict]:
    if _state["labels"] is None:
        with open(LABELS_PATH, encoding="utf-8") as f:
            _state["labels"] = json.load(f)
    return _state["labels"]


def label_names() -> list[str]:
    return [item["nhan"] for item in load_labels()]


def load_examples(path: str = EXAMPLES_PATH) -> list[dict]:
    with open(path, encoding="utf-8-sig", newline="") as f:
        return [
            {"noi_dung": r["noi_dung"].strip(), "nhan": r["nhan"].strip()}
            for r in csv.DictReader(f)
            if r.get("noi_dung", "").strip() and r.get("nhan", "").strip()
        ]


def _file_hash(path: str) -> str:
    with open(path, "rb") as f:
        return hashlib.md5(f.read()).hexdigest()


def get_db() -> Chroma:
    """Mở ChromaDB ví dụ mẫu; tự nạp lại khi vi_du_phan_anh.csv thay đổi."""
    # FastAPI có thể nhận nhiều yêu cầu phân loại khi mô hình chưa được nạp.
    with _db_lock:
        return _load_db()


def _load_db() -> Chroma:
    if _state["db"] is not None and _state.get("hash") == _file_hash(EXAMPLES_PATH):
        return _state["db"]

    os.makedirs(CHROMA_DIR, exist_ok=True)
    if _state.get("embeddings") is None:
        _state["embeddings"] = HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL_NAME)
    db = Chroma(
        persist_directory=CHROMA_DIR,
        embedding_function=_state["embeddings"],
        collection_name=COLLECTION,
        collection_metadata={"hnsw:space": "cosine"},
    )

    current = _file_hash(EXAMPLES_PATH)
    saved = open(HASH_PATH, encoding="utf-8").read().strip() if os.path.exists(HASH_PATH) else ""
    if current != saved:
        examples = load_examples()
        valid = set(label_names())
        bad = sorted({e["nhan"] for e in examples} - valid)
        if bad:
            raise ValueError(f"Nhãn không có trong {LABELS_PATH}: {bad}")
        old_ids = db.get(include=[])["ids"]
        if old_ids:
            db.delete(ids=old_ids)
        db.add_texts(
            texts=[e["noi_dung"] for e in examples],
            metadatas=[{"nhan": e["nhan"]} for e in examples],
            ids=[f"vd_{i}" for i in range(len(examples))],
        )
        with open(HASH_PATH, "w", encoding="utf-8") as f:
            f.write(current)
        print(f"✅ Đã nạp {len(examples)} ví dụ mẫu vào {CHROMA_DIR}")

    _state["db"], _state["hash"] = db, current
    return db


def them_vi_du(noi_dung: str, nhan: str) -> None:
    """Lưu nhãn cán bộ đã duyệt/sửa thành ví dụ mẫu mới (lần phân loại sau sẽ tự nạp lại)."""
    if nhan not in label_names():
        raise ValueError(f"Nhãn không hợp lệ: {nhan}")
    with open(EXAMPLES_PATH, "a", encoding="utf-8", newline="") as f:
        csv.writer(f, quoting=csv.QUOTE_MINIMAL).writerow([noi_dung.strip(), nhan])


# ──────────────────────────────────────────────
# Gọi Qwen (cùng cách với chatbot_agent.call_local_qwen)
# ──────────────────────────────────────────────
def call_qwen(user_prompt: str, system_instruction: str) -> str:
    payload = {
        "model": QWEN_MODEL_NAME,
        "messages": [
            {"role": "system", "content": system_instruction},
            {"role": "user", "content": f"{user_prompt}\n/no_think"},
        ],
        "think": False,
        "stream": False,
        "format": "json",
        "options": {"num_ctx": 6144, "num_predict": 400, "temperature": 0.0},
    }
    last_exc = None
    for attempt in range(3):
        try:
            resp = requests.post(OLLAMA_NATIVE_URL, json=payload, timeout=120)
            resp.raise_for_status()
            content = resp.json().get("message", {}).get("content", "")
            return content.split("</think>")[-1].strip()
        except Exception as exc:
            last_exc = exc
            time.sleep(2)
    raise last_exc


def _build_system_prompt() -> str:
    lines = []
    for item in load_labels():
        line = f"- {item['nhan']}: {item['dinh_nghia']}"
        if item.get("khong_phai"):
            line += f" (Lưu ý: {item['khong_phai']})"
        lines.append(line)
    return (
        "Bạn là cán bộ tiếp nhận phản ánh, kiến nghị của người dân tại UBND phường. "
        "Nhiệm vụ: xếp phản ánh vào ĐÚNG MỘT lĩnh vực chính trong danh sách sau, "
        "dựa vào bản chất sự việc và cơ quan cần xử lý:\n"
        + "\n".join(lines)
        + "\n\nPhân biệt An ninh trật tự và Môi trường khi có rác:\n"
        "- An ninh trật tự nếu nội dung mô tả việc cố tình mang, đổ hoặc ném rác nhắm vào "
        "nhà hoặc người cụ thể. Câu 'Có người cố ý xả rác trước cửa nhà tôi' đủ dấu hiệu để gợi ý "
        "An ninh trật tự mà không cần người dân nói thêm động cơ. "
        "Hành vi nhắm vào một hộ là sự việc chính, kể cả khi cũng gây mất vệ sinh. "
        "Áp dụng quy tắc này trước định nghĩa chung về đổ trộm rác và trước ví dụ truy xuất.\n"
        "- Môi trường nếu trọng tâm là rác tồn đọng, thu gom hoặc đổ rác sai nơi, kể cả khi có người đổ "
        "gần nhà dân hoặc ở nơi công cộng. Vị trí trước cửa nhà, đứng riêng, không chứng minh hành vi nhắm vào hộ đó. "
        "Nếu người dân chưa rõ động cơ và chỉ yêu cầu thu gom, chọn Môi trường.\n"
        "- Ví dụ: 'Hàng xóm cố tình đem rác qua đổ ngay trước cửa nhà tôi để gây sự' -> An ninh trật tự. "
        "'Có người ném túi rác qua cổng vào sân nhà người khác' -> An ninh trật tự. "
        "'Rác bị bỏ lộn xộn trước cổng khu dân cư, mong thu dọn' -> Môi trường.\n"
        "\nQuy tắc xác định sự việc chính:\n"
        "1. Sự việc chính là việc người dân YÊU CẦU xử lý, thường nằm sau các cụm "
        "\"đề nghị\", \"mong\", \"nhờ\", \"tôi muốn xử lý việc\", \"tôi phản ánh việc\". "
        "Chọn theo điều đã xảy ra hoặc việc cần xử lý. Phân biệt địa điểm tình cờ với người hoặc nhà "
        "bị nhắm trực tiếp. "
        "Ví dụ, cướp giật tài sản ở giao lộ vẫn là An ninh trật tự.\n"
        "   VD: \"Tiệm tạp hóa để hàng ra lề, chủ tiệm còn hay say xỉn chửi bới người đi đường, "
        "nhờ công an xử lý việc gây rối\" -> An ninh trật tự (yêu cầu là gây rối, để hàng ra lề chỉ là bối cảnh).\n"
        "   VD: \"Cống trước chợ bốc mùi, quanh đó người ta bán cá lấn ra đường, đề nghị nạo vét cống\" "
        "-> Hạ tầng đô thị.\n"
        "2. Khi không có câu yêu cầu rõ, chọn sự việc nghiêm trọng hoặc được nói nhiều nhất.\n"
        "3. Phản ánh về việc hồ sơ chậm, trễ hạn, bị chuyển qua nhiều bộ phận, cán bộ gây khó dễ "
        "-> Thủ tục hành chính, cán bộ, kể cả khi hồ sơ đó là trợ cấp, sổ đỏ, hộ nghèo. "
        "Kênh tiếp nhận của cơ quan không hoạt động cũng thuộc Thủ tục hành chính, cán bộ. "
        "Với phản ánh về chế độ trợ cấp, chọn Văn hóa, xã hội, an sinh khi vấn đề chính là quyền được hưởng.\n"
        "4. Xe (ô tô, xe tải) dừng đỗ sai, đậu dưới lòng đường, gây cản trở hoặc ùn tắc -> Giao thông. "
        "Chiếm lối đi hoặc không gian công cộng để bán hàng, kể cả bán bằng xe đẩy, -> Trật tự đô thị.\n"
        "5. Chỉ gán lĩnh vực cụ thể khi phản ánh nêu được MỘT SỰ VIỆC CỤ THỂ (cái gì xảy ra). "
        "Nếu người dân nói chưa rõ chuyện gì, chưa cung cấp nội dung, chỉ nghe kể lại, "
        "hoặc chỉ nhắc \"như hôm trước\", \"như đã nói\" mà không nêu sự việc -> Khác, "
        "kể cả khi câu có nhắc tới đất, nhà, hồ sơ hay hàng xóm.\n"
        "6. Phản ánh việc đã hoặc đang dựng công trình trên đất chưa được phép xây dựng -> Xây dựng. "
        "Tranh chấp, lấn chiếm hoặc đề nghị giải quyết quyền sử dụng đất -> Đất đai. "
        "Phản ánh nguy cơ dịch bệnh từ lăng quăng, bọ gậy hoặc đề nghị diệt chúng -> Y tế, an toàn thực phẩm. "
        "Hóa chất hoặc phụ gia bị phản ánh là trộn trực tiếp vào đồ ăn -> Y tế, an toàn thực phẩm. "
        "Khói, bụi và nước thải phát tán ra khu dân cư từ cơ sở đó -> Môi trường.\n"
        "Sự việc chính vào linh_vuc, các sự việc thuộc lĩnh vực khác vào linh_vuc_phu; "
        "nếu chỉ một sự việc thì linh_vuc_phu là []. "
        "Chỉ dùng đúng tên lĩnh vực trong danh sách. Trong lý do, nêu chi tiết đã được người dân mô tả. "
        "Khi người dân chưa nêu động cơ, không gán động cơ. Khi họ chỉ nghi ngờ, ghi rõ đó là nghi ngờ. "
        'Trả về JSON duy nhất dạng: {"linh_vuc": "...", "linh_vuc_phu": [], "ly_do": "một câu ngắn"}'
    )


def _normalize_label(value) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    names = label_names()
    v = value.strip()
    if v in names:
        return v
    low = {n.lower(): n for n in names}
    if v.lower() in low:
        return low[v.lower()]
    for n in names:
        if v.lower() in n.lower() or n.lower() in v.lower():
            return n
    match = difflib.get_close_matches(v, names, n=1, cutoff=0.6)
    return match[0] if match else None


def _parse_json(raw: str) -> dict:
    match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
    try:
        data = json.loads(match.group(0) if match else raw)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


# ──────────────────────────────────────────────
# Phân loại
# ──────────────────────────────────────────────
def tim_vi_du(noi_dung: str, k: int = TOP_K) -> list[dict]:
    hits = get_db().similarity_search_with_score(noi_dung, k=k)
    # cosine distance -> similarity
    return [
        {"noi_dung": d.page_content, "nhan": d.metadata["nhan"], "do_giong": round(1 - s, 3)}
        for d, s in hits
    ]


def _knn_shares(examples: list[dict]) -> dict[str, float]:
    """Tỉ trọng (theo độ giống) của từng nhãn trong các ví dụ gần nhất."""
    weights = Counter()
    for e in examples:
        weights[e["nhan"]] += max(e["do_giong"], 0.0)
    total = sum(weights.values()) or 1.0
    return {k: v / total for k, v in weights.items()}


def phan_loai(noi_dung: str) -> dict:
    """
    Trả về {"linh_vuc", "linh_vuc_phu", "do_tin_cay", "ly_do", "can_duyet", "vi_du", "nguon"}.
    nguon = "llm" khi Qwen trả lời hợp lệ, "knn" khi phải dùng bỏ phiếu theo ví dụ gần nhất.
    """
    noi_dung = (noi_dung or "").strip()
    if not noi_dung:
        return {"linh_vuc": NHAN_KHAC, "linh_vuc_phu": [], "do_tin_cay": 0.0,
                "ly_do": "Nội dung trống", "can_duyet": True, "vi_du": [], "nguon": "rule"}

    examples = tim_vi_du(noi_dung)
    shares = _knn_shares(examples)
    knn_label = max(shares, key=shares.get) if shares else NHAN_KHAC

    shots = "\n".join(f'- "{e["noi_dung"]}" -> {e["nhan"]}' for e in examples)
    user_prompt = (
        f"Một số phản ánh tương tự đã được phân loại (chỉ để tham khảo, có thể khác bản chất):\n{shots}\n\n"
        f'Phản ánh cần phân loại: "{noi_dung}"'
    )

    result = {"vi_du": examples}
    try:
        data = _parse_json(call_qwen(user_prompt, _build_system_prompt()))
    except Exception as exc:
        print(f"⚠️  Không gọi được Qwen ({exc}); dùng bỏ phiếu theo ví dụ gần nhất.")
        data = {}

    label = _normalize_label(data.get("linh_vuc"))
    if label:
        # Không dùng độ tin cậy Qwen tự chấm (model 4B trả về tùy tiện, VD 0 dù đúng rõ ràng).
        # Thay vào đó: Qwen chọn nhãn, còn độ tin cậy = mức các ví dụ gần nhất ủng hộ nhãn đó.
        # Nhãn không có ví dụ nào ủng hộ -> 0.45 (dưới ngưỡng, chuyển duyệt).
        conf = 0.45 + 0.55 * shares.get(label, 0.0)
        phu = data.get("linh_vuc_phu") or []
        if isinstance(phu, str):
            phu = [phu]
        phu = [p for p in dict.fromkeys(_normalize_label(x) for x in phu) if p and p != label]
        result.update(linh_vuc=label, linh_vuc_phu=phu, do_tin_cay=round(conf, 2),
                      ly_do=str(data.get("ly_do", "")).strip(), nguon="llm")
    else:
        result.update(linh_vuc=knn_label, linh_vuc_phu=[], do_tin_cay=round(shares.get(knn_label, 0.0) * 0.8, 2),
                      ly_do="Theo các phản ánh tương tự", nguon="knn")

    result["can_duyet"] = result["do_tin_cay"] < NGUONG_DUYET or result["linh_vuc"] == NHAN_KHAC
    return result


def _print_result(r: dict) -> None:
    phu = f" (+ {', '.join(r['linh_vuc_phu'])})" if r["linh_vuc_phu"] else ""
    flag = "  ⚠️ cần cán bộ duyệt" if r["can_duyet"] else ""
    print(f"→ {r['linh_vuc']}{phu} | tin cậy {r['do_tin_cay']:.2f} [{r['nguon']}]{flag}")
    if r.get("ly_do"):
        print(f"  Lý do: {r['ly_do']}")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        _print_result(phan_loai(" ".join(sys.argv[1:])))
    else:
        print("Nhập phản ánh (Enter trống để thoát):")
        while True:
            text = input("> ").strip()
            if not text:
                break
            _print_result(phan_loai(text))
