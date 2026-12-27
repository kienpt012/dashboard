"""
Làm rõ câu hỏi & giữ ngữ cảnh hội thoại cho chatbot thủ tục hành chính
=====================================================================
- Người dân chỉ nêu tên thủ tục ("thủ tục đăng ký kết hôn") mà chưa nói cần biết gì
  -> hỏi lại: cần hồ sơ, các bước, lệ phí - thời gian hay nơi nộp.
- Tên thủ tục khớp nhiều thủ tục ("làm căn cước" -> cấp đổi / cấp lại ...) -> hỏi chọn thủ tục.
- Người dân trả lời ngắn ("hồ sơ", "số 2", "nước ngoài", "còn lệ phí thì sao?")
  -> ghép với thủ tục đang nói ở lượt trước để trả lời đúng.

Toàn bộ là luật (không gọi LLM) để phản hồi tức thì và ổn định với model nhỏ.
Trạng thái hội thoại (state) là dict nhỏ, được lưu kèm mỗi câu trả lời của trợ lý:
    {"procedure": {"code", "title"} | None,   # thủ tục đang nói tới
     "options": [{"code", "title"}, ...],     # các thủ tục vừa đưa ra cho người dân chọn
     "pending_aspects": [...],                # nội dung người dân đã hỏi nhưng chưa rõ thủ tục
     "last_aspects": [...]}                   # nội dung vừa trả lời (cho câu "còn ... thì sao?")
"""

import math
import re
import unicodedata

import tu_dien_thu_tuc as td

# ──────────────────────────────────────────────
# Chuẩn hóa văn bản (bỏ dấu để khớp được cả khi gõ không dấu)
# ──────────────────────────────────────────────
def strip_accents(text: str) -> str:
    text = unicodedata.normalize("NFD", (text or "").lower())
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return text.replace("đ", "d")


def norm_tokens(text: str) -> list[str]:
    return re.findall(r"\w+", strip_accents(text))


# ──────────────────────────────────────────────
# Các nội dung (khía cạnh) người dân hay hỏi về một thủ tục
# ──────────────────────────────────────────────
ASPECTS = {
    "ho_so": {
        "label": "Hồ sơ cần chuẩn bị",
        "khong_nhac": "giấy tờ, hồ sơ cần chuẩn bị",
        "noi_dung": "hồ sơ cần chuẩn bị",
        "cau_hoi": "cần chuẩn bị hồ sơ, giấy tờ gì",
        "truy_van": "THÀNH PHẦN HỒ SƠ giấy tờ phải nộp phải xuất trình",
        "muc": ("THÀNH PHẦN HỒ SƠ", "GIẤY TỜ"),
        "tu_khoa": ("ho so", "giay to", "can chuan bi", "chuan bi", "to khai", "thanh phan", "xuat trinh", "nop gi", "nop nhung gi",
                    "mang theo", "mang gi", "can gi", "can nhung gi", "nhung gi", "mau don", "don de nghi",
                    "bieu mau", "giay gi", "checklist", "mang di nop", "mang di"),
    },
    "trinh_tu": {
        "label": "Các bước thực hiện",
        "khong_nhac": "các bước thực hiện",
        "noi_dung": "các bước thực hiện",
        "cau_hoi": "thực hiện theo các bước nào",
        "truy_van": "TRÌNH TỰ THỰC HIỆN các bước",
        "muc": ("TRÌNH TỰ",),
        "tu_khoa": ("quy trinh", "cac buoc thuc hien", "cac buoc", "may buoc", "buoc nao", "buoc",
                    "trinh tu thuc hien", "trinh tu", "thuc hien the nao", "thuc hien nhu the nao",
                    "lam the nao", "lam nhu the nao", "lam sao", "cach lam", "tien hanh",
                    "den khi nhan ket qua", "tu luc chuan bi"),
    },
    "le_phi": {
        "label": "Lệ phí, thời gian giải quyết",
        "khong_nhac": "lệ phí, thời gian giải quyết",
        "noi_dung": "lệ phí – thời gian giải quyết",
        "cau_hoi": "lệ phí bao nhiêu (nếu không mất phí thì nói là miễn phí) và thời gian giải quyết bao lâu",
        "truy_van": "CÁCH THỨC THỰC HIỆN phí lệ phí thời hạn giải quyết",
        "muc": ("CÁCH THỨC", "PHÍ", "THỜI HẠN", "THỜI GIAN"),
        "tu_khoa": ("le phi", "mat le phi", "mat phi", "ton phi", "phi", "chi phi", "bao nhieu tien", "ton tien",
                    "mat tien", "het bao nhieu", "thoi gian giai quyet", "thoi han giai quyet", "thoi han",
                    "thoi gian", "may ngay", "bao nhieu ngay", "mat bao lau", "bao lau", "khi nao co ket qua",
                    "lau khong"),
    },
    "noi_nop": {
        "label": "Nơi nộp, cách nộp",
        "khong_nhac": "nơi nộp, cách nộp hồ sơ",
        "noi_dung": "nơi nộp hồ sơ",
        "cau_hoi": "nộp hồ sơ ở đâu và bằng cách nào",
        "truy_van": "CÁCH THỨC THỰC HIỆN hình thức nộp cơ quan thực hiện địa chỉ tiếp nhận",
        "muc": ("CÁCH THỨC", "CƠ QUAN", "THÔNG TIN CHUNG"),
        "tu_khoa": ("o dau", "noi nop", "nop o", "nop tai", "co quan nao", "cho nao", "truc tuyen", "online",
                    "qua mang", "buu dien", "buu chinh", "cach nop", "nop bang", "hinh thuc", "cach thuc",
                    "nop truc tiep", "kenh nop", "co quan tiep nhan"),
    },
    "dieu_kien": {
        "label": "Điều kiện thực hiện",
        "noi_dung": "điều kiện thực hiện",
        "cau_hoi": "cần đáp ứng điều kiện gì",
        "truy_van": "YÊU CẦU, ĐIỀU KIỆN THỰC HIỆN đối tượng",
        "muc": ("ĐIỀU KIỆN", "ĐỐI TƯỢNG"),
        "tu_khoa": ("dieu kien", "yeu cau", "doi tuong", "ai duoc", "ai co the"),
    },
    "ket_qua": {
        "label": "Kết quả nhận được",
        "noi_dung": "kết quả nhận được",
        "cau_hoi": "nhận được kết quả gì",
        "truy_van": "KẾT QUẢ XỬ LÝ",
        "muc": ("KẾT QUẢ",),
        "tu_khoa": ("ket qua", "nhan duoc gi", "nhan duoc giay"),
    },
    "can_cu": {
        "label": "Căn cứ pháp lý",
        "noi_dung": "căn cứ pháp lý",
        "cau_hoi": "dựa trên căn cứ pháp lý nào",
        "truy_van": "CĂN CỨ PHÁP LÝ",
        "muc": ("CĂN CỨ",),
        "tu_khoa": ("can cu", "van ban phap ly", "co so phap ly", "nghi dinh", "thong tu", "luat nao",
                    "quy dinh nao"),
    },
    "tong_quan": {
        "label": "Tổng quan thủ tục",
        "noi_dung": "tổng quan thủ tục",
        "cau_hoi": "cần chuẩn bị gì, thực hiện thế nào, lệ phí và thời gian ra sao (hướng dẫn tổng quan)",
        "truy_van": "THÀNH PHẦN HỒ SƠ TRÌNH TỰ THỰC HIỆN CÁCH THỨC THỰC HIỆN",
        "muc": ("THÀNH PHẦN HỒ SƠ", "TRÌNH TỰ", "CÁCH THỨC"),
        "tu_khoa": ("nhu the nao", "the nao", "ra sao", "huong dan", "tong quan", "tat ca", "toan bo",
                    "day du", "chi tiet", "tom tat lai", "tom tat"),
    },
}
# Các nội dung đưa ra cho người dân chọn khi câu hỏi chưa rõ
MENU_ASPECTS = ("ho_so", "trinh_tu", "le_phi", "noi_nop")

# Từ/cụm từ chung chung, không giúp nhận ra tên thủ tục
_GENERIC_PHRASES = ("thu tuc hanh chinh", "thu tuc", "hanh chinh", "thong tin", "bao nhieu", "thuc hien",
                    "xin chao", "cho hoi", "cho minh hoi", "cho toi hoi")
# Từ dừng viết CÓ DẤU (so trên từ gốc để không nhầm "đang"/"đăng", "cần"/"căn", "bạn"/"bản"...)
_STOPWORDS = {
    "tôi", "mình", "em", "anh", "chị", "bạn", "muốn", "cho", "hỏi", "về", "làm", "như", "thế", "nào", "gì",
    "những", "các", "của", "là", "thì", "và", "để", "có", "không", "được", "à", "ạ", "nhé", "nha", "ơi",
    "với", "vậy", "ở", "xin", "giúp", "dùm", "giùm", "biết", "xem", "này", "đó", "đi", "rồi", "sao", "còn",
    "nhiều", "mấy", "ai", "kia", "một", "phải", "nên", "hay", "hoặc", "đang", "sẽ", "đã", "cái", "chào",
    "ok", "oke", "vui", "lòng", "ra", "cần", "hả", "nhỉ", "vâng", "dạ", "thưa", "giờ", "bây",
    "tại", "từ", "theo", "gấp", "nhanh", "ngay", "luôn", "liền", "thôi", "lắm", "rất", "quá", "nữa", "thêm",
    "mà", "nếu", "khi", "bị", "chưa", "nộp",
}
# Cách nói thường ngày -> tên gọi trong thủ tục (để nhận ra đúng thủ tục, VD: "làm giấy khai sinh cho con")
_SYNONYMS = (
    ("làm giấy khai sinh", "đăng ký khai sinh"), ("làm khai sinh", "đăng ký khai sinh"),
    ("làm giấy khai tử", "đăng ký khai tử"), ("làm khai tử", "đăng ký khai tử"),
    ("làm giấy đăng ký kết hôn", "đăng ký kết hôn"), ("làm giấy kết hôn", "đăng ký kết hôn"),
    ("cưới vợ", "đăng ký kết hôn"), ("cưới chồng", "đăng ký kết hôn"),
    ("lấy vợ", "đăng ký kết hôn"), ("lấy chồng", "đăng ký kết hôn"),
    ("làm căn cước", "cấp thẻ căn cước"), ("làm cccd", "cấp thẻ căn cước"), ("cccd", "thẻ căn cước"),
    ("chứng minh nhân dân", "thẻ căn cước"), ("cmnd", "thẻ căn cước"),
    ("nhập hộ khẩu", "đăng ký thường trú"), ("làm hộ khẩu", "đăng ký thường trú"),
    ("chuyển hộ khẩu", "đăng ký thường trú"), ("hộ khẩu", "thường trú"),
    ("sổ đỏ", "giấy chứng nhận quyền sử dụng đất"), ("sổ hồng", "giấy chứng nhận quyền sử dụng đất"),
    ("hộ kinh doanh cá thể", "hộ kinh doanh"), ("kinh doanh hộ cá thể", "hộ kinh doanh"),
)
# Từ không có trong tên thủ tục nào: coi là quan trọng vừa phải (thiếu nó -> thủ tục tìm được có thể là việc khác)
_UNSEEN_IDF = 2.5
# Người dân gõ không dấu: dùng bản bỏ dấu, trừ các từ trùng với từ quan trọng trong tên thủ tục
_STOPWORDS_NO_ACCENT = {strip_accents(w) for w in _STOPWORDS} - {"dang", "can"}
# Cụm từ là một phần tên thủ tục dù chứa từ dừng (VD: "bản sao" có "bạn"/"sao" khi bỏ dấu)
_PROTECTED_PHRASES = ("ban sao", "ban chinh", "ban dich")
# Câu hỏi tiến độ hồ sơ / lời cảm ơn, tạm biệt -> để LLM định tuyến như bình thường
_ROUTER_ONLY = ("tien do", "trang thai", "xong chua", "duyet chua", "ma ho so", "tra cuu ho so",
                "ho so cua toi", "ho so cua minh", "kiem tra ho so", "cam on", "tam biet", "hieu roi")
# Dấu hiệu câu nối tiếp kiểu "còn khai sinh thì sao?"
_CARRY_OVER = ("thi sao", "the con", "tuong tu", "cung vay", "con thu tuc")

_ASPECT_PHRASES = sorted(
    {kw for a in ASPECTS.values() for kw in a["tu_khoa"]} | set(_GENERIC_PHRASES),
    key=lambda p: -len(p),
)


_WEAK_HO_SO = ("ho so", "giay to")  # danh từ chung, chỉ tính là hỏi hồ sơ khi không đi kèm nội dung hỏi khác


def _has(norm_text: str, phrase: str) -> bool:
    return re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", norm_text) is not None


def detect_aspects(text: str) -> list[str]:
    """Các nội dung người dân hỏi trong câu (VD: 'cần giấy tờ gì' -> ['ho_so'])."""
    n = " ".join(norm_tokens(text))
    # "nộp hồ sơ/giấy tờ bằng cách nào / ở đâu" là hỏi cách nộp, không phải hỏi thành phần hồ sơ
    n = re.sub(r"(?<!\w)(nop|gui) (ho so|giay to)(?!\w)", r"\1", n)
    # Lời dặn kèm câu hỏi ("cho biết căn cứ của câu trả lời", "tôi nghe người quen bảo không cần giấy tờ nào"...)
    # không phải nội dung được hỏi
    n = re.sub(r"(?<!\w)(?:cho biet can cu cua cau tra loi|trich dung phan tai lieu lam can cu|dung tu tao so van ban|"
               r"neu tai lieu khong noi ro (?:\w+ ){0,12}|toi nghe (?:\w+ ){0,3}(?:bao|noi) (?:\w+ ){0,10}|"
               r"trong tai lieu co (?:\w+ ){0,20}|chi dung thong tin phu hop (?:\w+ ){0,6}|danh dau phan khong tim thay)", " ", n)
    # "chỗ nào khác so với hồ sơ thông thường", "đồng ý thể hiện dưới hình thức nào" không phải hỏi nơi nộp, cách nộp
    n = re.sub(r"(?<!\w)(?:cho nao |diem )?khac (?:\w+ ){0,2}so voi ho so thong thuong(?!\w)|(?<!\w)cho nao khac(?!\w)|(?<!\w)(?:the hien |duoi )(?:\w+ )?hinh thuc(?: nao)?(?!\w)", " ", n)
    # "chưa đủ căn cứ", "căn cứ cải chính", "được xác định theo căn cứ nào" là hỏi cơ sở/điều kiện, không phải hỏi
    # danh sách văn bản pháp luật
    n = re.sub(r"(?<!\w)(?:(?:chua |khong )?du can cu|can cu (?:va |de )?(?:xac dinh|cai chinh|xac lap|dia phuong|chung minh|tinh)|"
               r"(?:duoc )?xac dinh (?:\w+ ){0,4}theo can cu nao(?: \w+){0,4})(?!\w)", " ", n)
    # "xử lý khi hồ sơ cần bổ sung", "hồ sơ phải sửa đổi, bổ sung" là hỏi cách xử lý/thời hạn, không phải hỏi danh sách giấy tờ
    n = re.sub(r"(?<!\w)(?:khi |neu )?ho so (?:can |phai |bi |chua du,? (?:phai |can )?)(?:sua doi,? )?bo sung(?!\w)", " bosunghs ", n)
    # "thời điểm tiếp nhận hồ sơ chuyển trường" là hỏi mốc thời gian, không phải hỏi danh sách hồ sơ
    n = re.sub(r"(?<!\w)(thoi diem|moc thoi gian|thoi gian) (?:\w+ ){0,2}(?:tiep nhan|nhan|nop) ho so(?!\w)", r"\1 tiepnhanhs", n)
    # "chuyển mục đích cho toàn bộ (thửa)", "tất cả giấy tờ" là phạm vi của việc làm, không phải xin trình bày cả thủ tục
    n = re.sub(r"(?<!\w)(?:toan bo|tat ca)(?= (?:thua|dien tich|dat|phan|nha|cong trinh|cac|giay|ho so|nguoi|thanh vien|so|ma|khong)(?!\w)|$)", " ", n)
    # "hỗ trợ kinh phí chăm sóc", "phí bảo trì" là tên chế độ / khoản tiền, không phải hỏi lệ phí thủ tục
    n = re.sub(r"(?<!\w)kinh phi(?!\w)", "kinhphi", n)
    # "so sánh ... về chứng cứ và cơ quan tiếp nhận": chứng cứ là giấy tờ phải nộp (bỏ dấu dễ lẫn với "chung cư")
    if re.search(r"(?<!\w)về chứng cứ(?!\w)", text.lower()):
        n += " can chuan bi"
    found = [key for key, a in ASPECTS.items() if any(_has(n, kw) for kw in a["tu_khoa"])]
    # "hồ sơ"/"giấy tờ" đứng trơ trọi trong câu hỏi về việc khác ("giấy tờ nộp ở đâu", "hồ sơ giải quyết bao lâu")
    # chỉ là vật được nhắc tới, không phải hỏi cần giấy tờ gì -> không tính là hỏi hồ sơ
    if "ho_so" in found and any(a not in ("ho_so", "tong_quan") for a in found):
        strong = any(_has(n, kw) for kw in ASPECTS["ho_so"]["tu_khoa"] if kw not in _WEAK_HO_SO)
        asks_which = re.search(r"(?<!\w)(ho so|giay to) (gi|nao|gom|can)(?!\w)|(?<!\w)ho so (\w+ ){0,10}gom(?!\w)|(?<!\w)(nhung|cac|va) (ho so|giay to)(?!\w)"
                               r"|(?<!\w)(ho so|giay to) va(?!\w)", n)
        if not strong and not asks_which:
            found.remove("ho_so")
    # "nhận giấy gì sau khi đăng ký", "kết quả thể hiện trên giấy gì" là hỏi kết quả, không phải hỏi hồ sơ
    if re.search(r"(?<!\w)(?:nhan (?:duoc )?(?:giay|loai giay|giay to|van ban)|(?:ket qua|giay phep|noi dung) (?:\w+ ){0,6}"
                 r"(?:the hien|ghi nhan|duoc ghi)|duoc ghi nhan (?:tren|o|tai|vao)|ghi vao (?:loai )?(?:so|giay))(?!\w)", n):
        if "ket_qua" not in found:
            found.append("ket_qua")
        if "ho_so" in found and not re.search(r"(?<!\w)(?:can chuan bi|chuan bi|phai nop|mang theo|ho so (?:gi|gom|can))(?!\w)", n):
            found.remove("ho_so")
    # "các bước thế nào", "lệ phí ra sao": "thế nào/ra sao" chỉ là cách hỏi, không phải hỏi tổng quan cả thủ tục
    if "tong_quan" in found and (len(found) > 1 or "tiepnhanhs" in n):
        found.remove("tong_quan")
    return found


def _mark_phrases(tokens: list[str], phrases) -> list[bool]:
    marked = [False] * len(tokens)
    for phrase in phrases:
        p = phrase.split()
        for i in range(len(tokens) - len(p) + 1):
            if tokens[i:i + len(p)] == p:
                for j in range(i, i + len(p)):
                    marked[j] = True
    return marked


def _is_stopword(original: str, stripped: str) -> bool:
    if original != stripped:  # từ có dấu -> so đúng từ có dấu
        return original in _STOPWORDS
    return stripped in _STOPWORDS_NO_ACCENT


def apply_synonyms(text: str) -> str:
    """Đổi cách nói thường ngày sang tên gọi trong thủ tục (cả khi gõ không dấu)."""
    t = unicodedata.normalize("NFC", (text or "").lower())
    for src, dst in _SYNONYMS:
        for pattern in {src, strip_accents(src)}:
            t = re.sub(rf"(?<!\w){re.escape(pattern)}(?!\w)", dst, t)
    return t


def core_tokens(text: str) -> list[str]:
    """Các từ còn lại sau khi bỏ cụm từ chỉ nội dung hỏi và từ chung chung -> phần 'tên thủ tục'."""
    originals = re.findall(r"\w+", apply_synonyms(text))
    tokens = [strip_accents(t) for t in originals]
    removed = _mark_phrases(tokens, _ASPECT_PHRASES)
    kept = _mark_phrases(tokens, _PROTECTED_PHRASES)
    core = []
    for orig, tok, rm, keep in zip(originals, tokens, removed, kept):
        if keep or not (rm or _is_stopword(orig, tok)):
            if not tok.isdigit() and tok not in core:
                core.append(tok)
    return core


def _longest_common_run(a: list[str], b: list[str]) -> int:
    best = 0
    prev = [0] * (len(b) + 1)
    for x in a:
        cur = [0] * (len(b) + 1)
        for j, y in enumerate(b, start=1):
            if x == y:
                cur[j] = prev[j - 1] + 1
                best = max(best, cur[j])
        prev = cur
    return best


# ──────────────────────────────────────────────
# Danh mục thủ tục (dựng từ metadata của ChromaDB)
# ──────────────────────────────────────────────
CODE_RE = re.compile(r"^\d\.\d{6}$")
_LINK_RE = re.compile(r"Xem chi tiết thủ tục[^:]*:\**\s*(https?://\S+)")


def clean_title(title: str) -> str:
    title = re.sub(r"^\s*thủ tục\s+", "", (title or "").strip(), flags=re.IGNORECASE).strip().rstrip(".")
    return title[:1].upper() + title[1:]


class ProcedureIndex(list):
    """Danh sách thủ tục + bảng độ hiếm (idf) của từng từ trong tên thủ tục."""
    idf: dict = {}


def build_index(metadatas: list[dict], summary_docs: list[tuple[str, dict]], summary_group: str) -> "ProcedureIndex":
    """
    Danh mục thủ tục: [{code, title, tokens, has_detail, link}], mỗi mã 1 mục.
    Ưu tiên tên trong bản tóm tắt (tên chính thức mới nhất); link lấy từ bản tóm tắt.
    """
    by_code: dict[str, dict] = {}
    for meta in metadatas:
        code = (meta.get("ma_thu_tuc") or "").strip()
        if not CODE_RE.match(code):
            continue
        item = by_code.setdefault(code, {"code": code, "title": "", "has_detail": False, "link": ""})
        is_summary = meta.get("nhom_thu_tuc") == summary_group
        if not is_summary:
            item["has_detail"] = True
        if meta.get("ten_thu_tuc") and (is_summary or not item["title"]):
            item["title"] = clean_title(meta["ten_thu_tuc"])
    for content, meta in summary_docs:
        code = (meta.get("ma_thu_tuc") or "").strip()
        m = _LINK_RE.search(content or "")
        if code in by_code and m:
            by_code[code]["link"] = m.group(1)

    index, seen_titles = ProcedureIndex(), {}
    for item in sorted(by_code.values(), key=lambda x: (not x["has_detail"], x["code"])):
        key = " ".join(norm_tokens(item["title"]))
        if not key or key in seen_titles:  # trùng tên (VD: cùng thủ tục ở 2 cấp) -> giữ 1 mục
            continue
        seen_titles[key] = True
        item["tokens"] = key.split()
        index.append(item)
    # Độ hiếm của từ trong tên thủ tục: "kết hôn" hiếm (quan trọng) hơn "người nước ngoài", "đăng ký"
    df: dict[str, int] = {}
    for item in index:
        for w in set(item["tokens"]):
            df[w] = df.get(w, 0) + 1
    index.idf = {w: math.log((len(index) + 1) / (n + 0.5)) for w, n in df.items()}
    return index


def match_procedures(text: str, index: list[dict], limit: int = 8) -> list[dict]:
    """Các thủ tục có tên khớp phần 'tên thủ tục' trong câu, xếp từ khớp nhất."""
    core = core_tokens(text)
    if len(core) < 2:
        return []
    q_all = set(norm_tokens(apply_synonyms(text)))
    idf = getattr(index, "idf", {})
    found = []
    for item in index:
        t = item["tokens"]
        tset = set(t)
        overlap = sum(1 for w in core if w in tset)
        if overlap < 2 or overlap / len(core) < 0.5:
            continue
        run = _longest_common_run(core, t)
        if run < 2:
            continue
        extra = sum(1 for w in t if w not in q_all)
        # Điểm = độ hiếm các từ khớp + độ dài cụm khớp liên tiếp, chia theo độ thừa chữ của tên
        # (tên rất dài dễ "tình cờ" chứa nhiều từ của câu hỏi nên bị giảm điểm)
        weight = sum(idf.get(w, _UNSEEN_IDF) for w in core if w in tset)
        score = (weight + 2 * run) / (1 + 0.15 * math.log1p(extra))
        found.append({**item, "overlap": overlap, "run": run, "extra": extra, "matched": {w for w in core if w in tset},
                      "coverage": overlap / len(core),
                      # độ phủ theo độ hiếm: thiếu từ quan trọng (VD: "thất nghiệp") thì thấp dù khớp nhiều từ phụ
                      "wcov": weight / sum(idf.get(w, _UNSEEN_IDF) for w in core),
                      "score": round(score, 3)})
    found.sort(key=lambda c: (-c["score"], c["extra"]))
    return found[:limit]


def split_main(cands: list[dict]) -> tuple[dict | None, list[dict]]:
    """
    (thủ tục chính, các thủ tục gần giống).
    Thủ tục chính = thủ tục điểm cao nhất rõ rệt (VD: 'Đăng ký kết hôn' so với 'Đăng ký kết hôn lưu động').
    Hai thủ tục đồng điểm (VD: 'Cấp đổi thẻ căn cước' / 'Cấp lại thẻ căn cước') -> (None, danh sách để chọn).
    """
    if not cands:
        return None, []
    top = cands[0]
    close = [c for c in cands[1:] if c["score"] >= 0.75 * top["score"]]
    if len(cands) == 1 or top["score"] > cands[1]["score"]:
        # Chỉ gợi ý biến thể cùng chủ đề (chứa đủ các từ thủ tục chính đã khớp), điểm gần, tên không quá dài
        variants = [c for c in close if c["matched"] >= top["matched"] and c["extra"] <= top["extra"] + 6]
        return top, variants[:3]
    return None, ([top] + close)[:4]


def is_confident(main: dict | None) -> bool:
    """
    Khớp chắc chắn -> tra thẳng thủ tục, không cần LLM định tuyến: tên thủ tục chứa >= 80% từ của câu hỏi và
    khớp liên tiếp >= 3 từ, hoặc khớp liên tiếp >= 4 từ (VD: "đăng ký khai tử") và chứa >= 60% từ của câu hỏi.
    Không chắc (VD: thủ tục không có trong dữ liệu) -> để luồng định tuyến + RAG xử lý.
    """
    if not main:
        return False
    return (main["run"] >= 3 and main["coverage"] >= 0.8) or (main["run"] >= 4 and main["coverage"] >= 0.6)


_QUESTION_WORDS = {"hay", "khong", "ha", "a", "sao", "chua", "nhi", "u", "the", "gi", "nao", "ai", "dau", "may",
                   "bao"}  # "bao nhiêu tuổi", "bao lâu", "bao giờ"


def is_question(text: str) -> bool:
    """Câu có dạng câu hỏi (có dấu ? hoặc từ để hỏi), không phải chỉ là tên thủ tục."""
    if "?" in (text or "") or any(t in _QUESTION_WORDS for t in norm_tokens(text)):
        return True
    # câu yêu cầu: "Cho tôi biết mẫu biểu...", "Hãy giải thích...", "Giải đáp giúp..."
    return bool(re.match(r"(?:cho (?:toi|minh|em) (?:biet|hoi)|hay (?:cho biet|giai thich|neu|liet ke|tra loi)|"
                         r"giai thich (?:\w+ ){0,3}(?:cho|ve|vi sao|tai sao))(?!\w)", " ".join(norm_tokens(text))))


def names_procedure(text: str, index: list[dict]) -> bool:
    """Câu có nêu rõ tên một thủ tục (khớp đủ các từ quan trọng), không chỉ giống vài chữ."""
    q_all = set(norm_tokens(apply_synonyms(text)))
    for c in match_procedures(text, index)[:4]:
        # phần lớn tên thủ tục (không tính chú thích trong ngoặc) phải có trong câu: "người nước ngoài" không đủ
        # để coi là nêu tên "Tiếp nhận học sinh người nước ngoài"
        title = norm_tokens(re.sub(r"\(.*?\)", "", c["title"]))
        if c["wcov"] >= 0.75 and title and sum(w in q_all for w in title) / len(title) >= 0.6:
            return True
    return False


_MAX_PHRASE = 6        # cụm chủ đề dài tối đa (số từ)
_TOPIC_SHARE = 0.4     # cụm phải chiếm >= 40% "sức nặng" của một tên thủ tục thì mới coi là nói tới chủ đề đó


def _title_phrases(index: list[dict]) -> dict:
    """{cụm từ liền nhau trong tên thủ tục: tỉ trọng lớn nhất của cụm trong một tên thủ tục} (dựng 1 lần / danh mục)."""
    cached = getattr(index, "_phrases", None)
    if cached is not None:
        return cached
    idf = getattr(index, "idf", {})
    phrases: dict[tuple, float] = {}
    for item in index:
        t = norm_tokens(re.sub(r"\(.*?\)", "", item["title"]))  # không tính chú thích "(thực hiện tại cấp xã)"
        total = sum(idf.get(w, _UNSEEN_IDF) for w in t) or 1.0
        for n in range(2, _MAX_PHRASE + 1):
            for i in range(len(t) - n + 1):
                gram = tuple(t[i:i + n])
                share = sum(idf.get(w, _UNSEEN_IDF) for w in gram) / total
                if share > phrases.get(gram, 0.0):
                    phrases[gram] = share
    try:
        index._phrases = phrases
    except AttributeError:  # danh mục là list thường (khi test) -> không lưu lại
        pass
    return phrases


def topic_phrases(text: str, index: list[dict]) -> list[str]:
    """
    Các cụm từ trong câu là "chủ đề" của một thủ tục nào đó: >= 2 từ liền nhau, trùng một đoạn tên thủ tục và
    chiếm phần đáng kể của tên đó (VD: "nghĩa vụ quân sự", "tạm trú", "khai sinh"; không tính "đăng ký", "tham gia").
    """
    originals = re.findall(r"\w+", apply_synonyms(text))
    tokens = [strip_accents(t) for t in originals]
    removed = _mark_phrases(tokens, _ASPECT_PHRASES)
    kept = _mark_phrases(tokens, _PROTECTED_PHRASES)
    usable = [keep or not (rm or _is_stopword(o, t) or t.isdigit())
              for o, t, rm, keep in zip(originals, tokens, removed, kept)]
    known = _title_phrases(index)
    found, i = [], 0
    while i < len(tokens):
        length = 0
        for n in range(min(_MAX_PHRASE, len(tokens) - i), 1, -1):  # cụm dài nhất bắt đầu từ vị trí i đủ là chủ đề
            if all(usable[i:i + n]) and known.get(tuple(tokens[i:i + n]), 0.0) >= _TOPIC_SHARE:
                length = n
                break
        if not length:  # không có -> thử từ từ kế tiếp (VD: "cấp thẻ căn cước" -> "thẻ căn cước")
            i += 1
            continue
        found.append(" ".join(tokens[i:i + length]))
        i += length
    return [f for f in found if f not in _CHU_DE_CHUNG]


# Cụm trùng tên một thủ tục nhưng dùng chung cho nhiều loại giấy tờ, một mình không đủ chỉ ra thủ tục đó
# ("có phải trình báo mất nữa không" khi đang nói sổ đỏ không phải là hỏi "Trình báo mất hộ chiếu")
_CHU_DE_CHUNG = {"trinh bao mat", "bao mat"}


def named_by_topic(text: str, proc: dict, index: list[dict]) -> bool:
    """
    Người dân gọi thủ tục bằng phần chính của tên (VD: "khai tử" cho "Đăng ký khai tử"): cụm chủ đề trong câu
    chiếm >= 60% sức nặng của tên thủ tục, phần còn thiếu chỉ là từ chung như "đăng ký", "cấp".
    """
    idf = getattr(index, "idf", {})
    title = norm_tokens(re.sub(r"\(.*?\)", "", proc["title"]))
    total = sum(idf.get(w, _UNSEEN_IDF) for w in title) or 1.0
    joined = f" {' '.join(title)} "
    return any(
        f" {p} " in joined and sum(idf.get(w, _UNSEEN_IDF) for w in p.split()) / total >= 0.6
        for p in topic_phrases(text, index)
    )


def _matched_share(cand: dict, index: list[dict]) -> float:
    """Các từ của câu hỏi khớp được chiếm bao nhiêu phần sức nặng của tên thủ tục (không tính chú thích trong ngoặc)."""
    idf = getattr(index, "idf", {})
    title = norm_tokens(re.sub(r"\(.*?\)", "", cand["title"]))
    total = sum(idf.get(w, _UNSEEN_IDF) for w in title) or 1.0
    return sum(idf.get(w, _UNSEEN_IDF) for w in title if w in cand["matched"]) / total


def other_topics(text: str, index: list[dict], current_text: str) -> list[str]:
    """
    Các chủ đề thủ tục được nhắc trong câu mà KHÔNG có trong nội dung thủ tục đang nói (current_text: toàn văn
    thủ tục đó, đã bỏ dấu). Có -> người dân đã hỏi sang việc khác (VD: đang nói kết hôn mà hỏi "nghĩa vụ quân sự").
    """
    if not current_text:
        return []
    padded = f" {current_text} "
    return [p for p in topic_phrases(text, index) if f" {p} " not in padded]


def _ref(item: dict) -> dict:
    return {"code": item["code"], "title": item["title"]}


def pick_option(text: str, options: list[dict]) -> dict | None:
    """Người dân chọn 1 thủ tục trong danh sách vừa đưa ra (theo số thứ tự, theo tên, hoặc theo từ khác biệt)."""
    if not options:
        return None
    n = " ".join(norm_tokens(text))
    m = re.match(r"(?:so|thu|cai|chon|muc|thu tuc)?\s*(\d)\b", n)  # "2", "số 2", "số 1 cần giấy tờ gì"
    if m and 1 <= int(m.group(1)) <= len(options):
        return options[int(m.group(1)) - 1]
    words = {"thu nhat": 1, "dau tien": 1, "thu hai": 2, "thu ba": 3, "thu tu": 4}
    for w, i in words.items():
        if _has(n, w) and i <= len(options):
            return options[i - 1]
    for o in options:  # bấm nút gợi ý = gửi đúng tên thủ tục
        if " ".join(norm_tokens(o["title"])) == n:
            return o
    if _has(n, "trong nuoc"):  # "trong nước" -> thủ tục không có yếu tố nước ngoài (ưu tiên thủ tục chính)
        domestic = [o for o in options if "nuoc ngoai" not in " ".join(norm_tokens(o["title"]))]
        if domestic:
            return domestic[0]
    token_sets = [set(norm_tokens(o["title"])) for o in options]
    common = set.intersection(*token_sets) if token_sets else set()
    core = set(core_tokens(text))
    if len(core - set.union(*token_sets)) > 1:
        return None  # câu nói tới thủ tục khác (VD: "cấp lại giấy khai sinh" khi đang chọn thẻ căn cước)
    scores = [len(core & (ts - common)) for ts in token_sets]
    best = max(scores)
    if best >= 1 and scores.count(best) == 1:
        return options[scores.index(best)]
    return None


# ──────────────────────────────────────────────
# Trí nhớ trong phiên chat (các thủ tục đã nói tới từ đầu phiên)
# ──────────────────────────────────────────────
_PAST_RE = re.compile(r"(?<!\w)(da|vua|nay gio|tu nay|tu dau|luc nay|vua nay|truoc gio|nho)(?!\w)")
_ASKED_RE = re.compile(
    r"(?<!\w)(hoi|noi|chat|trao doi)( voi ban| ban| minh)?( ve)?( nhung| cac)? "
    r"(gi|thu tuc (nao|gi)|cau( hoi)? (nao|gi)|van de (nao|gi))(?!\w)"
)
_SUMMARY_RE = re.compile(r"(?<!\w)(tom tat|liet ke|nhac lai|xem lai)(?!\w)")
_SESSION_RE = re.compile(r"(?<!\w)((da|vua|nay gio) (hoi|noi|chat|trao doi)|phien chat|cuoc tro chuyen|lich su)(?!\w)")


def is_recap_question(text: str) -> bool:
    """Người dân hỏi lại chính phiên chat: "nãy giờ tôi đã hỏi những thủ tục nào", "tóm tắt lại những gì tôi đã hỏi"."""
    n = " ".join(norm_tokens(text))
    return bool((_PAST_RE.search(n) and _ASKED_RE.search(n)) or (_SUMMARY_RE.search(n) and _SESSION_RE.search(n)))


_REF_FIRST_RE = re.compile(r"(?<!\w)thu tuc (dau tien|luc dau|ban dau|thu nhat)(?!\w)")
_REF_NTH_RE = re.compile(r"(?<!\w)thu tuc thu (hai|ba|2|3)(?!\w)")
_REF_PREV_RE = re.compile(r"(?<!\w)thu tuc (truoc do|truoc|luc nay|vua nay|ban nay|hoi nay|khi nay|kia)(?!\w)(?! khi)")


def session_reference(text: str, state: dict | None, session: list[dict]) -> dict | None:
    """
    Người dân nhắc lại một thủ tục đã nói trong phiên mà không nêu tên: "thủ tục đầu tiên", "thủ tục thứ hai",
    "thủ tục lúc nãy / trước đó" (= thủ tục nói tới gần nhất, khác thủ tục đang nói).
    session: [{code, title, last}] theo thứ tự nhắc tới lần đầu; last = vị trí lần nhắc gần nhất.
    """
    if not session:
        return None
    n = " ".join(norm_tokens(text))
    if _REF_FIRST_RE.search(n):
        return session[0]
    m = _REF_NTH_RE.search(n)
    if m:
        i = {"hai": 1, "2": 1, "ba": 2, "3": 2}[m.group(1)]
        return session[i] if i < len(session) else None
    if _REF_PREV_RE.search(n):
        current = ((state or {}).get("procedure") or {}).get("code")
        others = [p for p in session if p["code"] != current]
        return max(others, key=lambda p: p.get("last", 0)) if others else None
    return None


# ──────────────────────────────────────────────
# Câu hỏi lại & câu hỏi viết lại đầy đủ
# ──────────────────────────────────────────────
def _join_vi(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " hay " + items[-1]


def aspect_menu_text() -> str:
    return _join_vi([ASPECTS[k]["noi_dung"] for k in MENU_ASPECTS])


def full_question(title: str, aspects: list[str]) -> str:
    return f"Thủ tục {title}: " + "; ".join(ASPECTS[a]["cau_hoi"] for a in aspects) + "?"


def rag_query(title: str, aspects: list[str]) -> str:
    return " ".join(ASPECTS[a]["truy_van"] for a in aspects) + f" {title}"


def _clarify_aspect(main: dict, variants: list[dict]) -> dict:
    text = (f"Bạn đang hỏi về thủ tục **{main['title']}** phải không? "
            f"Bạn muốn mình hướng dẫn phần nào: {aspect_menu_text()}?")
    if variants:
        names = ", ".join(f"**{v['title']}**" for v in variants)
        text += (f"\n\nNgoài ra còn có thủ tục gần giống: {names}. "
                 "Nếu bạn đang cần một trong các thủ tục này thì cho mình biết nhé.")
    return {
        "action": "clarify",
        "kind": "hoi_noi_dung",
        "text": text,
        "suggestions": [ASPECTS[k]["label"] for k in MENU_ASPECTS] + [v["title"] for v in variants],
        "state": {"procedure": _ref(main), "options": [_ref(main)] + [_ref(v) for v in variants],
                  "pending_aspects": [], "last_aspects": []},
    }


def _clarify_procedure(options: list[dict], pending: list[str], tentative: bool = False) -> dict:
    """tentative: không thủ tục nào khớp đủ tên người dân hỏi -> nói rõ là chỉ tìm được thủ tục gần nhất."""
    hoi = f" (về {ASPECTS[pending[0]]['noi_dung']})" if pending else ""
    lines = "\n".join(f"{i}. {o['title']}" for i, o in enumerate(options, start=1))
    if tentative:
        text = ("Mình chưa tìm thấy thủ tục đúng với tên bạn hỏi trong dữ liệu hiện có. "
                f"Đây là các thủ tục gần nhất mình tìm được, bạn xem có thủ tục nào bạn cần không:\n\n{lines}\n\n"
                "Nếu không có, bạn mô tả rõ hơn giúp mình, hoặc tra cứu trên Cổng Dịch vụ công quốc gia nhé.")
    else:
        text = (f"Mình tìm thấy một vài thủ tục có tên gần với câu hỏi của bạn{hoi}. Bạn đang cần thủ tục nào?\n\n"
                f"{lines}\n\nBạn chọn số thứ tự hoặc gõ tên thủ tục giúp mình nhé. "
                "Nếu không có thủ tục bạn cần, bạn mô tả rõ hơn để mình tìm lại.")
    return {
        "action": "clarify",
        "kind": "goi_y_gan_nhat" if tentative else "hoi_thu_tuc",
        "text": text,
        "suggestions": [o["title"] for o in options],
        "state": {"procedure": None, "options": [_ref(o) for o in options],
                  "pending_aspects": list(pending), "last_aspects": []},
    }


def _clarify_name(aspects: list[str]) -> dict:
    noi_dung = _join_vi([ASPECTS[a]["noi_dung"] for a in aspects])
    return {
        "action": "clarify",
        "kind": "hoi_ten_thu_tuc",
        "text": (f"Bạn đang hỏi {noi_dung} của thủ tục nào vậy? Bạn cho mình biết tên thủ tục "
                 "(ví dụ: đăng ký khai sinh, đăng ký thường trú, cấp đổi thẻ căn cước...) nhé."),
        "suggestions": [],
        "state": {"procedure": None, "options": [], "pending_aspects": list(aspects), "last_aspects": []},
    }


def _answer(proc: dict, aspects: list[str], question: str | None = None) -> dict:
    """question: câu gốc nếu đã đủ ý; bỏ trống -> tự viết lại đầy đủ từ thủ tục + nội dung (VD: trả lời ngắn "hồ sơ")."""
    aspects = [a for a in ASPECTS if a in aspects]  # giữ thứ tự chuẩn
    return {
        "action": "answer",
        "procedure": _ref(proc),
        "aspects": aspects,
        "question": question or full_question(proc["title"], aspects),
        "rag_query": rag_query(proc["title"], aspects),
    }


def _missing(label: str) -> dict:
    return {
        "action": "clarify",
        "kind": "chua_co_du_lieu",
        "text": td.tra_loi_chua_co(label),
        "suggestions": [],
        "state": {"procedure": None, "options": [], "pending_aspects": [], "last_aspects": [], "thieu_du_lieu": label},
    }


def _plan_from_dictionary(text: str, state: dict, index: list[dict], msg_aspects: list[str],
                          pending: list[str]) -> dict | None:
    """Nhận ra thủ tục qua từ điển (tu_dien_thu_tuc); None -> để các bước khớp tên thủ tục xử lý như cũ."""
    by_code = {it["code"]: it for it in index}
    cur = state.get("procedure")
    nd = td.nhan_dien(text, index)
    if not nd["codes"] and not nd["thieu"] and cur:
        # Câu bổ sung chi tiết cho thủ tục đang nói: "người yêu tôi là người nước ngoài" (đang nói kết hôn),
        # "thẻ không bị mất mà bị hỏng" (đang nói cấp lại căn cước) -> chuyển sang đúng thủ tục mới
        # Cả câu đính chính / đổi ý: "bé đã có giấy khai sinh rồi", "thực ra tôi chưa chuyển đi, muốn ở thêm"
        # (chỉ nhận thủ tục do câu mới tạo ra, không lấy thủ tục mà riêng tên thủ tục đang nói đã gợi tới)
        tu_ten = set(td.nhan_dien(cur["title"], index)["codes"])
        new = [c for c in td.nhan_dien(f"{cur['title']} . {text}", index)["codes"] if c != cur["code"] and c not in tu_ten]
        if len(new) == 1:
            nd = {**nd, "codes": new}
    if nd["thieu"]:
        return _missing(nd["thieu"])
    codes = [c for c in nd["codes"] if c in by_code]
    if not codes:
        # Đang nói về thủ tục chưa có dữ liệu mà người dân hỏi tiếp ("làm cho con 7 tuổi thì sao?")
        if state.get("thieu_du_lieu") and (is_question(text) or any(_has(" ".join(norm_tokens(text)), k)
                                                                      for k in _CARRY_OVER)) \
                and not is_confident(split_main(match_procedures(text, index))[0]):
            return _missing(state["thieu_du_lieu"])
        return None
    # Hỏi so sánh với thủ tục đang nói: "còn chứng thực chữ ký thì sao, hồ sơ có giống vậy không?"
    if len(codes) == 1 and nd["so_sanh"] and cur and codes[0] != cur["code"] and cur["code"] in by_code:
        codes = [cur["code"], codes[0]]
    procs = [_ref(by_code[c]) for c in codes]
    if len(procs) >= 2:
        return {
            "action": "multi",
            "procedures": procs,
            "aspects": [a for a in ASPECTS if a in msg_aspects],
            "so_sanh": nd["so_sanh"],
            "question": text,
            "state": {"procedure": None, "options": procs, "pending_aspects": [], "last_aspects": msg_aspects},
        }
    proc = procs[0]
    if cur and proc["code"] == cur["code"] and not msg_aspects:
        return None  # hỏi tiếp về đúng thủ tục đang nói -> luồng hỏi nối tiếp (đọc kèm câu trả lời trước)
    aspects = msg_aspects or pending
    if aspects:
        return _answer(proc, aspects, question=f"{text.strip()}\n(Thủ tục người dân đang hỏi: {proc['title']})")
    if is_question(text):
        return _answer(proc, [], question=f"{text.strip()}\n(Thủ tục người dân đang hỏi: {proc['title']})")
    return _clarify_aspect(proc, [])


def plan_turn(text: str, state: dict | None, index: list[dict], prev_answer_has_procedure: bool = False,
              current_text: str = "", session: list[dict] | None = None) -> dict:
    """
    Quyết định cách xử lý lượt hỏi:
      {"action": "clarify", ...}  -> hỏi lại người dân (không cần gọi LLM)
      {"action": "answer", ...}   -> đã rõ thủ tục + nội dung: tra đúng thủ tục đó rồi trả lời
      {"action": "router"}        -> câu hỏi đã đủ ý / chào hỏi / ngoài phạm vi: để LLM định tuyến như cũ
    current_text: toàn văn (bỏ dấu) của thủ tục đang nói, để nhận ra người dân đã hỏi sang thủ tục khác.
    session: các thủ tục đã nói tới trong phiên chat, để hiểu "thủ tục đầu tiên", "thủ tục lúc nãy".
    """
    state = state or {}
    n = " ".join(norm_tokens(text))
    n_ro = re.sub(r"(?<!\w)(?:khong nho|quen|mat|that lac) ma ho so(?!\w)", " ", n)
    # "trạng thái của tờ khai hải quan" là hỏi quy định, không phải tra cứu tình trạng hồ sơ
    n_ro = re.sub(r"(?<!\w)trang thai (?:\w+ ){0,2}cua to khai(?!\w)", " ", n_ro)  # "không nhớ mã hồ sơ" không phải tra hồ sơ
    if not n or any(_has(n_ro, k) for k in _ROUTER_ONLY):
        # "kiểm tra tiến độ qua kênh nào", "nơi nào kiểm tra hồ sơ lưu" trong câu hỏi về một thủ tục cụ thể (không
        # phải tra hồ sơ của chính người dân - đã chặn ở yêu cầu đặc biệt) -> vẫn xử lý theo thủ tục
        hoi_chung = any(_has(n_ro, k) for k in _ROUTER_ONLY if k not in ("tien do", "trang thai", "kiem tra ho so"))
        nd0 = td.nhan_dien(text, index) if n and not hoi_chung else {"codes": [], "thieu": None}
        if not (nd0["thieu"] or nd0["codes"]) or td.yeu_cau_dac_biet(text)["loai"]:
            return {"action": "router"}

    msg_aspects = detect_aspects(text)
    pending = state.get("pending_aspects") or []

    # 1. Người dân chọn một thủ tục trong danh sách vừa đưa ra
    chosen = pick_option(text, state.get("options") or [])
    if chosen:
        aspects = msg_aspects or pending
        return _answer(chosen, aspects) if aspects else _clarify_aspect(chosen, [])

    # 1b. Người dân nhắc lại một thủ tục đã nói trong phiên: "thủ tục đầu tiên", "thủ tục lúc nãy"
    earlier = session_reference(text, state, session or [])
    if earlier:
        aspects = msg_aspects or pending
        if aspects or is_question(text):
            # giữ nguyên lời người dân để chỉ trả lời đúng ý được hỏi (VD: chỉ thời gian, không kể lệ phí)
            return _answer(earlier, aspects, question=f"{text.strip()}\n(Thủ tục người dân đang hỏi: {earlier['title']})")
        return _clarify_aspect(earlier, [])

    # 1b'. Câu hỏi quá chung (chưa rõ chuyển quyền gì, giấy gì, nhắc phiên chat cũ) -> hỏi lại, không tự chọn thủ tục
    if not state.get("procedure"):
        hoi_lai = td.hoi_lai_mo_ho(text)
        if hoi_lai:
            return {"action": "clarify", "kind": "cau_hoi_chung", "text": hoi_lai, "suggestions": [],
                    "state": {"procedure": None, "options": [], "pending_aspects": msg_aspects, "last_aspects": []}}

    # 1c. Từ điển cách nói của người dân (viết tắt, đời thường, thủ tục tên gần giống, thủ tục chưa có dữ liệu)
    tu_dien = _plan_from_dictionary(text, state, index, msg_aspects, pending)
    if tu_dien:
        return tu_dien

    # 2. Câu hỏi có nêu tên thủ tục
    cands = match_procedures(text, index)
    # Đang nói về một thủ tục mà câu mới chỉ "na ná" tên thủ tục khác (VD: "không có giấy chứng sinh thì sao"
    # khớp vài chữ với "giấy chứng nhận...") -> coi là câu hỏi tiếp về thủ tục đang nói, không hỏi lại
    # Trừ khi câu nhắc tới chủ đề của thủ tục khác mà thủ tục đang nói không hề có (VD: đang nói kết hôn, hỏi
    # "nghĩa vụ quân sự...") -> người dân đã hỏi sang việc khác, xử lý như một câu hỏi mới
    carry_over = any(_has(n, k) for k in _CARRY_OVER) or n.startswith(("con ", "vay ", "nhu vay ", "the thi "))
    if cands and state.get("procedure") and (is_question(text) or carry_over) and not names_procedure(text, index) \
            and not other_topics(text, index, current_text):
        return {"action": "router"}
    if cands:
        main, others = split_main(cands)
        # Câu hỏi cụ thể về một thủ tục được nêu đủ tên (VD: "đăng ký kết hôn thì chỉ một mình tôi hay phải 2 người
        # mới đăng ký được?"): có đủ tên thủ tục + nhiều từ khác + là câu hỏi -> trả lời thẳng điều được hỏi
        # Tên thủ tục có thể được gọi tắt bằng phần chính ("khai tử ai làm?" -> Đăng ký khai tử)
        specific = not msg_aspects and is_question(text)
        if specific and main and len(core_tokens(text)) - main["overlap"] >= 2 \
                and (main["extra"] <= 1 or named_by_topic(text, main, index)):
            return _answer(main, [], question=text)
        # Câu hỏi cụ thể về một chủ đề có nhiều thủ tục ngang nhau (VD: "nghĩa vụ quân sự thì nữ có phải đi không")
        # -> không bắt chọn thủ tục: để luồng tìm kiếm lấy thủ tục sát nhất của chủ đề đó rồi trả lời thẳng
        if specific and main is None and topic_phrases(text, index) \
                and len(core_tokens(text)) - max(c["overlap"] for c in others) >= 1:
            return {"action": "router"}
        # Câu hỏi chỉ trùng vài từ chung với một tên thủ tục dài (VD: "bao nhiêu tuổi thì phải đăng ký" với "Đăng ký
        # khai sinh, cấp Thẻ bảo hiểm y tế cho trẻ em dưới 6 tuổi") -> không phải nêu tên thủ tục, để LLM xử lý
        if specific and main and _matched_share(main, index) < 0.4 and not any(
                f" {p} " in f" {' '.join(main['tokens'])} " for p in topic_phrases(text, index)):
            return {"action": "router"}
        if msg_aspects:
            if is_confident(main):
                return _answer(main, msg_aspects, question=text)  # câu đủ ý, nhận ra chắc chắn thủ tục -> tra thẳng
            if main is None and len(others) >= 2:
                return _clarify_procedure(others, msg_aspects)  # VD: "làm căn cước cần giấy tờ gì?"
            return {"action": "router"}  # chưa chắc thủ tục -> để LLM định tuyến + RAG như cũ
        if main and main["wcov"] < 0.75:  # thiếu từ quan trọng của tên thủ tục -> chỉ là thủ tục gần nhất
            return _clarify_procedure([main] + others, msg_aspects or pending, tentative=True)
        inherited = pending or (
            state.get("last_aspects") if any(_has(n, k) for k in _CARRY_OVER) or n.startswith("con ") else []
        )
        if inherited:
            return _answer(main, inherited) if main else _clarify_procedure(others, inherited)
        return _clarify_aspect(main, others) if main else _clarify_procedure(others, [])

    # 3. Câu trả lời ngắn chỉ nói nội dung cần hỏi ("hồ sơ", "lệ phí bao nhiêu?") -> dùng thủ tục đang nói
    if msg_aspects and len(core_tokens(text)) <= 1:
        if state.get("procedure"):
            # Giữ nguyên lời người dân (VD: "mất bao lâu?") để chỉ trả lời đúng ý đó; câu quá ngắn ("hồ sơ") thì viết lại đầy đủ
            own_words = f"Thủ tục {state['procedure']['title']}: {text.strip()}" if len(norm_tokens(text)) >= 3 else None
            return _answer(state["procedure"], msg_aspects, question=own_words)
        if not prev_answer_has_procedure:  # trước đó chưa nói thủ tục nào -> hỏi tên thủ tục
            return _clarify_name(msg_aspects)
    return {"action": "router"}  # VD: hỏi nối tiếp câu trả lời cũ không có state -> LLM đọc lịch sử


_TIME_WORDS = ("thoi gian", "thoi han", "bao lau", "may ngay", "bao nhieu ngay", "khi nao", "lau khong")
_FEE_WORDS = ("le phi", "phi", "chi phi", "tien", "het bao nhieu")


def focus_instruction(aspects: list[str], text: str = "") -> str:
    """Nhắc LLM chỉ trả lời đúng phần được hỏi (model nhỏ hay tóm tắt lan sang phần khác)."""
    if not aspects or "tong_quan" in aspects:
        return ""
    names = {a: ASPECTS[a]["noi_dung"] for a in aspects}
    khong_nhac = [ASPECTS[k]["khong_nhac"] for k in MENU_ASPECTS if k not in aspects]
    # Chỉ hỏi thời gian ("mất bao lâu?") hoặc chỉ hỏi lệ phí -> không kể phần còn lại
    n = " ".join(norm_tokens(text))
    if "le_phi" in names and n:
        asks_time, asks_fee = any(_has(n, w) for w in _TIME_WORDS), any(_has(n, w) for w in _FEE_WORDS)
        if asks_time and not asks_fee:
            names["le_phi"] = "thời gian giải quyết"
            khong_nhac.append("lệ phí")
        elif asks_fee and not asks_time:
            names["le_phi"] = "lệ phí"
            khong_nhac.append("thời gian giải quyết")
    noi_dung = _join_vi(list(names.values())).replace(" hay ", " và ")
    cach_trinh_bay = ""
    if "ho_so" in aspects:
        cach_trinh_bay = (" Liệt kê giấy tờ thành danh sách đánh số 1., 2., 3., ... mỗi giấy tờ một dòng kèm số lượng "
                          "(không viết gộp thành đoạn văn).")
    return (f"LƯU Ý: Người dân CHỈ hỏi về {noi_dung}. Trả lời thẳng vào phần này, ngắn gọn.{cach_trinh_bay} "
            f"KHÔNG nhắc lại hay nói thêm về: {'; '.join(khong_nhac)} (người dân sẽ hỏi riêng nếu cần).")


def follow_up_suggestions(answered_aspects: list[str]) -> list[str]:
    """Gợi ý hỏi tiếp các nội dung còn lại của thủ tục vừa trả lời."""
    if "tong_quan" in answered_aspects:
        return []
    return [ASPECTS[k]["label"] for k in MENU_ASPECTS if k not in answered_aspects]


def follow_up_question(answered_aspects: list[str]) -> str:
    rest = [ASPECTS[k]["noi_dung"] for k in MENU_ASPECTS if k not in answered_aspects]
    if "tong_quan" in answered_aspects or not rest:
        return ""
    return f"Bạn có cần mình hướng dẫn thêm về {_join_vi([f'**{r}**' for r in rest[:2]])} không?"
