"""
Từ điển cách nói của người dân -> thủ tục trong dữ liệu
======================================================
Model nhỏ (qwen 4B) và tìm kiếm theo nghĩa hay chọn nhầm thủ tục khi người dân:
  - viết tắt / không dấu: "dk tam tru online dc ko", "GPXD", "HKD", "XNTTHN", "CT chữ ký"
  - gõ sai: "tríc lục khai xinh", "căn cướt"
  - dùng cách nói đời thường: "sao y", "nhập khẩu", "sổ đỏ bị thất lạc", "mở quán tạp hóa"
  - hỏi các thủ tục có tên gần giống: cấp đổi / cấp lại, cấp mới / gia hạn giấy phép xây dựng...
Module này chuẩn hóa câu hỏi và nhận ra thủ tục bằng luật (không gọi LLM):
  chuan_hoa(text, vocab)  -> câu hỏi đã bung viết tắt + sửa lỗi gõ
  nhan_dien(text, index)  -> {"codes": [...], "thieu": nhãn thủ tục chưa có trong dữ liệu | None}
Mã thủ tục chỉ được dùng khi có trong danh mục hiện tại (dữ liệu cập nhật -> tự bỏ qua mã không còn).
"""

import re
import unicodedata
from collections import Counter


def _bo_dau(text: str) -> str:
    text = unicodedata.normalize("NFD", (text or "").lower())
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return text.replace("đ", "d")


# ──────────────────────────────────────────────
# 1. Viết tắt, cách gõ tắt khi chat
# ──────────────────────────────────────────────
# (cụm viết tắt so trên chữ bỏ dấu, thay bằng) — chỉ khớp nguyên từ
_VIET_TAT = (
    (r"xn ?tt ?hn|xnthn", "xác nhận tình trạng hôn nhân"),
    (r"gpxd", "giấy phép xây dựng"), (r"gplx", "giấy phép lái xe"),
    (r"hkd|ho kd", "hộ kinh doanh"), (r"lltp", "lý lịch tư pháp"),
    (r"bhyt", "bảo hiểm y tế"), (r"bhxh", "bảo hiểm xã hội"),
    (r"qsdd", "quyền sử dụng đất"), (r"gcn", "giấy chứng nhận"),
    (r"ubnd", "ủy ban nhân dân"), (r"passport", "hộ chiếu"),
    (r"ct chu ky|cthuc chu ky", "chứng thực chữ ký"), (r"ct ban sao|cthuc ban sao", "chứng thực bản sao"),
    (r"(?:lam|xin|cap|doi|gia han) hc|hc (?=het han|lan dau|bi mat|pho thong|cho (?:be|con|tre|em be|chau))|^hc(?= )",
     None),  # "hc" = hộ chiếu, xử lý riêng
    (r"bs(?= (?:trich luc|tu so|giay|cong chung))", "bản sao"), (r"kd", "kinh doanh"), (r"dn", "doanh nghiệp"),
    (r"hs", "hồ sơ"),
    (r"dk|dky|dang ki", "đăng ký"), (r"dc|dk duoc", "được"), (r"ko|k|kg|hok|khg|kh", "không"),
    (r"j", "gì"), (r"ntn", "như thế nào"), (r"bn|bnhieu", "bao nhiêu"), (r"vs", "với"), (r"ng", "người"),
    (r"mk", "mình"), (r"cty", "công ty"), (r"vpdd", "văn phòng đại diện"), (r"dntn", "doanh nghiệp tư nhân"),
    (r"cn(?= (?:o|tai|cong ty|cua|doanh nghiep|moi|khac|tinh))|(?<=mo )cn|(?<=dong )cn|(?<=cham dut )cn", "chi nhánh"),
    (r"bcnckt", "báo cáo nghiên cứu khả thi"), (r"cchn", "chứng chỉ hành nghề"), (r"ccv", "công chứng viên"),
    (r"attp", "an toàn thực phẩm"), (r"antt", "an ninh trật tự"), (r"ctkm", "chương trình khuyến mại"),
    (r"npt", "người phụ thuộc"), (r"gpld", "giấy phép lao động"), (r"hdv", "hướng dẫn viên"),
    (r"htx", "hợp tác xã"), (r"het date", "hết hạn"), (r"tncn", "thu nhập cá nhân"), (r"sdt", "số điện thoại"), (r"onl", "online"),
)


def _bung_viet_tat(text: str) -> str:
    t = unicodedata.normalize("NFC", text or "")
    for pattern, thay in _VIET_TAT:
        if thay is None:  # "làm hc", "hc hết hạn" -> hộ chiếu
            t = re.sub(r"(?<!\w)hc(?!\w)", "hộ chiếu", t, flags=re.IGNORECASE) if re.search(
                rf"(?<!\w)({pattern})", _bo_dau(t)) else t
            continue
        out, pos = [], 0
        plain = _bo_dau(t)
        # bỏ dấu không đổi độ dài chuỗi (mỗi ký tự 1-1) nên vị trí trên bản bỏ dấu dùng được cho bản gốc
        if len(plain) != len(t):
            continue
        for m in re.finditer(rf"(?<!\w)(?:{pattern})(?!\w)", plain):
            out.append(t[pos:m.start()])
            out.append(thay)
            pos = m.end()
        out.append(t[pos:])
        t = "".join(out)
    return t


# ──────────────────────────────────────────────
# 2. Sửa lỗi gõ theo từ vựng của chính kho dữ liệu
# ──────────────────────────────────────────────
# Từ thường gặp khi chat nhưng ít có trong văn bản thủ tục -> không coi là gõ sai
_KHONG_SUA = {
    "luon", "khop", "lech", "nhieu", "thoi", "giup", "dum", "gium", "xong", "chua", "nhe", "vay", "dzay", "hong",
    "nghe", "biet", "hieu", "roi", "minh", "tuan", "thang", "nam", "hom", "chieu", "sang", "toi", "nhanh", "gap",
    "lien", "ngay", "khoang", "chung", "quan", "tiem", "taphoa", "nhung", "hoac", "chac", "chiu", "duoc", "nguoi",
    "thue", "tro", "phong", "chu", "nha", "nho", "lon", "con", "chau", "chong", "anh", "chi", "em", "ong", "ba",
    "huhu", "haha", "okie", "okay", "oke", "thanks", "cam", "online", "offline", "email", "zalo", "file", "scan",
    "photo", "copy", "app", "web", "website", "link", "check", "list", "checklist", "test", "passport", "visa",
    # từ thông dụng đúng chính tả nhưng hiếm trong văn bản thủ tục (tránh "so sánh" -> "so sản")
    "sanh", "luot", "ngoi", "sieu", "nhua", "nhac", "xinh", "nhin", "thich", "muon", "nhieu", "khoe", "buon", "vui",
    "dep", "xau", "nhat", "tung", "suot", "hoai", "mai", "luc", "nay", "kia", "dau", "sao", "nhanh", "cham", "tre",
    "chao", "xin chao", "hello", "alo", "bye", "tam biet", "vang", "khong", "dung", "sai", "hay", "qua",
}


class TuVung:
    """Tần suất từ (bỏ dấu), cặp từ liền nhau, và cách viết có dấu phổ biến nhất của mỗi từ."""

    def __init__(self, texts: list[str]):
        self.tu, self.cap, dang_co_dau = Counter(), Counter(), {}
        for text in texts:
            words = re.findall(r"\w+", (text or "").lower())
            plain = [_bo_dau(w) for w in words]
            self.tu.update(plain)
            self.cap.update(zip(plain, plain[1:]))
            for w, p in zip(words, plain):
                dang_co_dau.setdefault(p, Counter())[w] += 1
        self.co_dau = {p: c.most_common(1)[0][0] for p, c in dang_co_dau.items()}

    def _ung_vien(self, w: str) -> set[str]:
        """Các từ cách w đúng 1 phép sửa (thêm, bớt, thay 1 chữ, đổi chỗ 2 chữ liền nhau)."""
        letters = "abcdefghijklmnopqrstuvwxyz"
        splits = [(w[:i], w[i:]) for i in range(len(w) + 1)]
        edits = {a + b[1:] for a, b in splits if b}
        edits |= {a + b[1] + b[0] + b[2:] for a, b in splits if len(b) > 1}
        edits |= {a + c + b[1:] for a, b in splits if b for c in letters}
        edits |= {a + c + b for a, b in splits for c in letters}
        return {e for e in edits if self.tu.get(e, 0) >= 3}

    def sua(self, text: str) -> str:
        words = re.findall(r"\w+|\W+", text)
        idx = [i for i, w in enumerate(words) if re.match(r"\w", w)]
        for k, i in enumerate(idx):
            w = words[i]
            p = _bo_dau(w)
            if len(p) < 4 or p.isdigit() or self.tu.get(p, 0) > 0 or p in _KHONG_SUA:
                continue
            cands = self._ung_vien(p)
            if not cands:
                continue
            truoc = _bo_dau(words[idx[k - 1]]) if k > 0 else ""
            sau = _bo_dau(words[idx[k + 1]]) if k + 1 < len(idx) else ""
            # ưu tiên từ tạo thành cặp từ có trong dữ liệu ("căn cướt" -> "căn cước", không phải "căn cưới")
            best = max(cands, key=lambda c: (self.cap.get((truoc, c), 0) + self.cap.get((c, sau), 0), self.tu[c]))
            if self.cap.get((truoc, best), 0) + self.cap.get((best, sau), 0) < 2:
                continue  # không có ngữ cảnh xác nhận -> không đoán
            # người dân gõ có dấu -> thay bằng từ có dấu; gõ không dấu -> giữ không dấu cho thống nhất
            words[i] = self.co_dau.get(best, best) if w.lower() != p else best
        return "".join(words)


def chuan_hoa(text: str, tu_vung: TuVung | None = None) -> str:
    """Câu hỏi đã bung viết tắt và sửa lỗi gõ (giữ nguyên nếu không có gì cần sửa)."""
    t = _bung_viet_tat(text)
    return tu_vung.sua(t) if tu_vung else t


# ──────────────────────────────────────────────
# 3. Nhận ra thủ tục từ cách nói của người dân
# ──────────────────────────────────────────────
# "mất" chỉ là làm mất giấy tờ khi đi kèm các từ này (tránh "mất bao lâu", "mất phí")
MAT = r"(?:bi|da|lam|danh|vua|nay|do|rot|roi) mat|that lac|mat (?:the|can cuoc|cccd|so|giay|ban chinh|ho chieu)"

# Mỗi nhóm: "tu" = cách người dân nhắc tới nhóm thủ tục; "mac_dinh" = (mã, các từ cho biết KHÔNG phải thủ tục mặc
# định); "hanh_dong" = [(mã, từ chỉ đúng thủ tục đó[, True = chỉ lấy thủ tục này)]. Tất cả so trên câu đã bỏ dấu.
# Cách nói "đổi/sửa họ, tên, chữ đệm" (không tính "đổi tên hộ kinh doanh/đường/công ty", "do đã đổi tên")
_DOI_HO_TEN = (r"(?<!do )(?<!vi )(?<!da )(?<!cap )(?<!thay )(?<!duoc )(?<!bi )(?<!do thay )(?<!vi thay )(?:doi|thay doi|sua|cai) (?:lai )?(?:ho ten|ho va ten|ho chu dem|"
               r"chu dem|ten dem|ten goi|ten|(?:sang |qua |theo )?ho(?= (?:sang|theo|cho (?:\w+ )?(?:con|chau|be)|cua con|con|thanh|tu|chu dem|va|me|cha|bo|ngoai)))"
               r"(?! (?:ho kinh doanh|cua hang|cong ty|doanh nghiep|duong|pho|xa|phuong|to dan pho|thon|ap|dia|chu ho|"
               r"quan|hop tac xa|tren (?:the|can cuoc|cccd|so|giay chung nhan)|nguoi (?:dung|ban|mua)|chu (?:so|dat|nha)|"
               r"so do|so hong|tai khoan))")
# Bổ sung tên cha/mẹ cho con đã có giấy khai sinh -> nhận cha, mẹ, con
_DA_CO_HS = r"(?:da |van )?co (?:\w+ ){0,2}(?:ho so|giay to) (?:ca nhan|hoc tap)|giay to ca nhan (?:roi|san)|(?:lon tuoi|nguoi lon) (?:\w+ ){0,6}(?:giay to|ho so)"
_KET_HOP = r"ket hop (?:\w+ ){0,3}nhan|kem (?:\w+ ){0,2}nhan (?:cha|bo|me)|chua (?:cuoi|dang ky ket hon|ket hon)|co ten (?:bo|cha) luon"
_QUE_QUAN = r"(?:que quan|noi sinh|cho sinh) (?:\w+ ){0,4}(?:sai|nham|bo trong|con thieu|thieu|trong|chua co)|(?:sua|dien|bo sung|them|ghi) (?:\w+ ){0,3}(?:que quan|noi sinh|cho sinh)|bo trong (?:\w+ ){0,2}(?:que quan|noi sinh)|ghi nham cho sinh"
_THEM_CHA = r"(?:ghi|them|bo sung|dien) (?:ten |thong tin )?(?:cua )?(?:bo|cha|me)(?: \w+){0,1} (?:vao|cho|tren)"
# Đổi số giấy tờ, tên, thông tin người đứng tên trên sổ (không phải mua bán, tặng cho, thừa kế)
_DOI_TT_DAT = (r"^(?!.*(?:(?:mua|ban) (?:\w+ ){0,2}(?:dat|nha)|tang cho|thua ke|chuyen nhuong|sang ten))"
               r".*(?:doi (?:so )?(?:cmnd|can cuoc|cccd|ten|thong tin)|thay doi thong tin)")
_NUOC = (r"(?:nuoc ngoai|ngoai quoc|nhat ban|han quoc|hoa ky|dai loan|trung quoc|canada|singapore|thai lan|"
         r"campuchia|malaysia|chau au|ben (?:nhat|han|my|uc|phap|duc|anh|nga|lao|tay)|"
         r"(?:o|tai) (?:nhat|han|my|uc|phap|duc|nga|lao)(?! (?:dong|luat|ly|che|muc|che do)))")
_GHI_CHU = (r"ghi chu|ghi (?:vao|vo) so|(?:da )?(?:dang ky|lam|co|cap) (?!(?:\w+ ){0,3}(?:thue|nha thau))(?:\w+ ){0,4}(?:o |tai |cua )?" + _NUOC +
            r"|(?:cuoi|ly hon|ly di|mat|qua doi|(?<!hoc )sinh) (?:\w+ ){0,2}(?:o |tai )?" + _NUOC +
            r"(?! (?:\w+ ){0,3}(?:chua|khong) (?:dang ky|lam|co))|(?:ban an|quyet dinh) (?:\w+ ){0,4}(?:toa an )?(?:nuoc ngoai|"
            r"cua " + _NUOC + r")|giay (?:chung nhan )?(?:ket hon|khai sinh|bao tu|ly hon|cuoi) (?:\w+ ){0,3}"
            r"(?:nuoc ngoai|" + _NUOC + r")")
NHOM = {
    "ghi_chu_ho_tich": {
        "tu": _GHI_CHU,
        "tru_nhom": r"^(?!.*(?:ghi chu|ghi (?:vao|vo) so|ghi nhan|da (?:dang ky|lam|giai quyet|duoc cap|cuoi|ket hon)|"
                    r"(?:dang ky|lam) (?:\w+ ){0,3}(?:o|tai|ben) nuoc ngoai)).*?(?:yeu to nuoc ngoai|"
                    r"(?:bo|me|cha|vo|chong)(?: hoac (?:bo|me|cha))? (?:\w+ ){0,2}(?:la )?(?:nguoi )?nuoc ngoai)|"
                    r"^(?!.*(?:ho tich|khai sinh|ket hon|ly hon|khai tu|bao tu)).*(?:hop phap hoa|lanh su|van bang|bang (?:cap|dai hoc|tot nghiep))",
        "mac_dinh": ("2.000547", r"ly hon|ly di|huy (?:viec )?ket hon|ket hon|cuoi|con nuoi"),
        "hanh_dong": [("2.002189", r"ghi nhan (?:\w+ ){0,2}hon nhan", True),
                      ("2.000554", r"ly hon|ly di|huy (?:viec )?ket hon"),
                      ("2.002189", r"^(?!.*(?:ly hon|ly di))(?:.*? )?(?<!huy viec )(?<!huy )(?:ket hon(?! (?:\w+ ){0,3}(?:tai|o) viet nam)|cuoi(?! (?:\w+ ){0,3}(?:tai|o) viet nam))", True),
                      ("2.002363", r"con nuoi")],
        # Đã có giấy tờ do nước ngoài cấp -> ghi vào sổ, không phải đăng ký mới (trừ khi hỏi so sánh)
        "lan_at": ["khai_sinh", "khai_tu", "ket_hon", "nuoi_con_nuoi", "trich_luc"],
    },
    "khai_sinh": {
        "tu": r"khai sinh",
        "mac_dinh": ("1.001193", r"nuoc ngoai|luu dong|bien gioi|bao hiem|nhan cha|nhan me|nhan con|cai chinh|"
                                 r"trich luc|ban sao|ban trich|dang ky lai|khai sinh lai|sai|nham|khong khop|sua|"
                                 r"lien thong|ghi vao so|dan toc|que quan|chu dem|ten lot|ten dem|noi sinh|cho sinh|(?:da|van) co (?:giay )?khai sinh|" + _THEM_CHA + "|" + _DA_CO_HS + "|" + _KET_HOP),
        "hanh_dong": [("2.000986", r"lien thong", True),
                      ("1.004772", _DA_CO_HS), ("1.000689", _KET_HOP),
                      ("1.004859", _QUE_QUAN),
                      ("2.000528", r"nuoc ngoai"), ("2.000547", r"ghi vao so"),
                      ("2.001023", r"bao hiem y te"),
                      ("2.000635", r"trich luc|ban sao|ban trich"),
                      ("1.004859", r"(?<!khong )(?:bi |ghi |danh may |in |viet )?(?:sai|nham)(?! (?:gi|nhu the nao))|"
                                   r"khong khop|sua (?:lai )?(?:giay|ngay|nam|thong tin|ho|ten|chu)|cai chinh")],
    },
    "trich_luc": {
        "tu": r"trich luc|ban trich|ban sao (?:giay )?(?:khai sinh|khai tu|ket hon|chung nhan ket hon|giam ho|"
              r"dang ky (?:ket hon|khai tu|giam ho))|(?:mat|that lac) (?:\w+ ){0,4}giam ho|"
              r"(?:khai sinh|ket hon|khai tu) (?:\w+ ){0,3}(?:trong|o|tai) so (?:luu|ho tich|dang ky)",
        # "báo tử trễ, mấy bữa lấy được trích lục" -> trích lục là kết quả của việc khai tử, không phải xin bản sao
        "tru_nhom": r"(?:khai tu|bao tu) (?:\w+ ){0,4}(?:qua han|tre|muon)|(?:lay|nhan|co) (?:duoc )?trich luc",
        "mac_dinh": ("2.000635", r"nuoc ngoai"),
        "lan_at": ["khai_sinh", "khai_tu", "ket_hon"],
    },
    "khai_tu": {
        "tu": r"khai tu|bao tu|(?:nguoi|bo|me|cha|ong|ba|vo|chong)(?: than| nha| toi| minh)? (?:vua |da )?"
              r"(?:mat|qua doi|tu tran)(?! (?:bao|may|phi|tien|nhieu|thoi|giay|so|the|ban|ho so|bang|het|cap|chung chi))",
        "mac_dinh": ("1.000656", r"nuoc ngoai|luu dong|dang ky lai|khai tu lai|(?:lam|xin) lai (?:\w+ ){0,3}khai tu|so (?:\w+ ){0,4}(?:khong con|da mat|bi mat|that lac)|xoa (?:dang ky )?thuong tru|mai tang|tu tuat|che do (?:\w+ ){0,2}bao hiem|"
                                 r"(?<!lay duoc )(?<!lay )(?<!nhan duoc )(?<!nhan )(?<!co )trich luc|ban sao|ban trich|"
                                 r"neu (?:\w+ ){0,3}(?:da |vua )?(?:mat|qua doi)|nhan (?:cha|me|con)"),
        "hanh_dong": [("2.002622", r"xoa (?:dang ky )?thuong tru|tu tuat|lien thong|(?:khai tu|bao tu) (?:\w+ ){0,8}mai tang|mai tang (?:\w+ ){0,8}(?:khai tu|bao tu)"),
                      ("1.001766", r"nuoc ngoai"),
                      ("1.005461", r"dang ky lai|khai tu lai|(?:lam|xin) lai (?:\w+ ){0,3}khai tu|so (?:\w+ ){0,4}(?:khong con|da mat|bi mat|that lac)")],
    },
    "ket_hon": {
        "tu": r"ket hon|cuoi (?:vo|chong)|lay (?:vo|chong)|giay cuoi",
        "mac_dinh": ("1.000894", r"nuoc ngoai|ngoai quoc|viet kieu|luu dong|dang ky lai|ly hon|bien gioi|ghi vao so|"
                                 r"trich luc|ban sao|ban trich"),
        "hanh_dong": [("2.000806", r"nuoc ngoai|ngoai quoc|viet kieu|quoc tich khac"),
                      ("1.004746", r"dang ky lai|ket hon lai")],
    },
    "xac_nhan_hon_nhan": {
        "tu": r"tinh trang hon nhan|giay (?:xac nhan )?doc than|(?:chung minh|xac nhan) (?:\w+ ){0,3}doc than|"
              r"giay xac nhan (?:\w+ ){0,3}(?:de|dung de|cho viec) (?:\w+ ){0,2}ket hon|"
              r"giay (?:\w+ ){0,6}dung (?:\w+ ){0,2}(?:cho|de) (?:viec )?ket hon",
        "mac_dinh": ("1.004873", None),
        "lan_at": ["ket_hon", "bien_dong_dat"],  # "xác nhận độc thân để mua nhà"
    },
    "cai_chinh": {
        "tu": r"(?:doi|thay doi|bo|sua|them|cai chinh) (?:\w+ ){0,2}(?:chu dem|ten lot|ten dem)|(?:chu dem|ten lot|ten dem) (?:\w+ ){0,3}(?:sai|nham)|cai chinh|(?:xac dinh lai|doi|thay doi|chuyen) dan toc|(?:bo sung|thay doi|sua) (?:thong tin )?ho tich|(?:them|bo sung|ghi them|dien them) (?:\w+ ){0,5}(?:giay|so|ban) ho tich|"
              + _QUE_QUAN + "|" + _DOI_HO_TEN,
        "mac_dinh": ("1.004859", r"(?<!cha o )(?<!bo o )(?<!me o )(?<!chau o )(?<!dang o )nuoc ngoai|ho chieu|so do|so hong|so dat|giay (?:to )?dat|giay chung nhan (?:quyen|dat)|quyen su dung dat|van bang|bang tot nghiep|giay phep|cong ty|doanh nghiep|ngan hang|the chap|xuong|co so|thue|bao hiem|nhan hieu"),
        "hanh_dong": [("2.000748", r"(?<!cha o )(?<!bo o )(?<!me o )(?<!chau o )(?<!dang o )nuoc ngoai(?!.*(?:ho chieu|so do|so hong|so dat|giay (?:to )?dat|giay chung nhan (?:quyen|dat)|quyen su dung dat|van bang|bang tot nghiep|giay phep|cong ty|doanh nghiep|ngan hang|the chap|xuong|co so|thue|bao hiem|nhan hieu))")],
    },
    "nhan_cha_me_con": {
        "tu": r"nhan (?:la )?(?:cha|me|bo|con)(?! nuoi)|xac nhan (?:cha|me) (?:cho )?con|cong nhan (?:cha|me|con)|"
              + _THEM_CHA,
        "mac_dinh": ("1.001022", r"nuoc ngoai|ket hop|chua (?:dang ky|lam|co) (?:giay )?khai sinh|(?:da|van) co (?:giay )?khai sinh"),
        "hanh_dong": [("2.000779", r"nuoc ngoai"),
                      ("1.000689", r"ket hop|chua (?:dang ky|lam|co) (?:giay )?khai sinh"),
                      ("1.001022", r"(?:da|van) co (?:giay )?khai sinh(?! (?:\w+ ){0,3}(?:sai|nham))", True)],
    },
    "nuoi_con_nuoi": {
        "tu": r"con nuoi|nhan nuoi",
        "mac_dinh": ("2.001263", r"nuoc ngoai|dang ky lai|cha duong|me ke|trich luc|ban sao|ban trich"),
        "hanh_dong": [("2.001255", r"dang ky lai")],
    },
    "giam_ho": {
        "tu": r"giam ho",
        "mac_dinh": ("1.004837", r"cham dut|ket thuc|thoi lam|giam sat|nuoc ngoai|trich luc|ban sao|ban trich"),
        "hanh_dong": [("1.004845", r"(?:cham dut|ket thuc|thoi lam giam ho)(?!.*co yeu to nuoc ngoai)", True),
                      ("2.000756", r"(?:cham dut|ket thuc) (?:\w+ ){0,5}co yeu to nuoc ngoai", True),
                      ("3.000323", r"giam sat"),
                      ("1.001669", r"nuoc ngoai")],
    },
    "thuong_tru": {
        # "ở xa nơi thường trú", "tạm trú khác tỉnh thường trú" chỉ là hoàn cảnh
        "tru_nhom": r"^(?!.*(?:dang ky|nhap|xoa) (?:\w+ ){0,3}thuong tru).*(?:o xa|xa|khac tinh|khac) noi thuong tru|"
                    r"^(?!.*(?:dang ky|nhap|xoa) (?:\w+ ){0,3}thuong tru).*khac (?:tinh |noi )?thuong tru",
        "tu": r"thuong tru|nhap ho khau|nhap khau (?:vao|ve|cho)|chuyen ho khau|lam ho khau",
        "mac_dinh": ("1.004222", r"xoa (?:dang ky )?thuong tru|xac nhan (?:thong tin )?(?:ve )?cu tru|phuong tien|"
                                 r"dien tich binh quan|khai tu|lien thong"),
    },
    "tam_tru": {
        "tu": r"tam tru|(?:xin )?o tam (?:them|tiep|lau hon)",
        "mac_dinh": ("1.004194", r"gia han|xoa|o tam (?:them|tiep|lau hon)"),
        "hanh_dong": [("1.002755", r"gia han|o tam (?:them|tiep|lau hon)|tam tru (?:sap |da )?het han|(?:muon |can )?o (?:them|tiep|lau hon)|keo dai (?:\w+ ){0,2}tam tru"), ("1.010028", r"xoa (?:dang ky )?tam tru")],
    },
    "luu_tru": {
        "tu": r"(?:thong bao|khai bao|dang ky|bao) luu tru|luu tru (?:cho|qua dem|tai)|ngu lai|ngu nho|"
              r"o lai qua dem|o nho (?:\w+ ){0,3}(?:dem|toi)",
        "tru_nhom": r"xoa (?:\w+ ){0,3}thuong tru|thuong tru (?:\w+ ){0,14}xoa",
        "mac_dinh": ("2.001159", None),
    },
    "tam_vang": {
        "tu": r"tam vang|khai bao vang",
        "mac_dinh": ("1.003677", None),
    },
    "trinh_bao_mat_ho_chieu": {
        "tu": r"(?:trinh bao|bao) (?:bi |viec )?(?:mat|that lac) (?:\w+ ){0,2}ho chieu|ho chieu (?:\w+ ){0,3}(?:bi )?(?:mat|that lac)",
        "mac_dinh": ("1.010386", r"cap lai|lam lai|xin lai|khoi phuc|tim (?:lai|thay|duoc)"),
    },
    "can_cuoc": {
        "tru_nhom": r"tai khoan (?:\w+ ){0,3}muc (?:do )?(?:1|2|hai|mot)",
        "tu": r"can cuoc|cccd|cmnd|chung minh (?:nhan dan|thu)|the dinh danh",
        "mac_dinh": ("2.000200", rf"cap lai|cap doi|doi (?:the |lai )?(?:can cuoc|cccd)|{MAT}|het han|hu hong|bi hong|"
                                 r"rach|sai thong tin|thay doi|cai chinh|ten cu|trung uong|bong|troc|nut|gay|"
                                 r"mo (?:chu|anh|thong tin)|bien dong|so do|so hong|dat|ho tich|khai sinh|chung thuc|thue|"
                                 r"duoi 14|chua du 14|con nho|cho (?:con|be|tre)|tre em|tre nho"),
        "hanh_dong": [
            ("2.000200", r"lan dau|cap moi|lam moi(?!.*thue)"),
            ("2.001194", rf"cap lai|{MAT}"),
            ("2.001195", r"cap doi|doi (?:the |lai )?(?:can cuoc|cccd)|het han|hu hong|bi hong|rach|sai thong tin|"
                         r"thay doi (?:thong tin|ho ten|ten|ngay sinh)|cai chinh|ten cu|bong|troc|nut|gay|"
                         r"mo (?:chu|anh|thong tin)|hong chip|loi chip"),
        ],
    },
    "so_do": {
        "tu": r"so do|so hong|giay chung nhan (?:quyen su dung|dat|nha)|so (?:dat|nha dat)|giay (?:to )?dat|gcnqsdd|doi so(?! (?:cmnd|can cuoc|cccd|dien thoai|ho chieu|dinh danh|tai khoan|the|nha|voi|sanh))|"
              r"cap doi (?:giay chung nhan|so)|do (?:dac )?lai (?:dat|dien tich|thua)|so lieu do dac|do dac lai|"
              r"dien tich (?:\w+ ){0,4}tang|"
              r"cap so (?:lan dau|cho (?:dat|thua|manh))|dat (?:\w+ ){0,2}chua (?:co|duoc cap) so",
        "mac_dinh": None,  # chỉ nói "sổ đỏ" -> chưa rõ cấp đổi / cấp lại / biến động
        "hanh_dong": [
            ("1.115931", r"(?:tim thay|tim lai|tim duoc)(?: \w+){0,6} (?:chay|rach|hu hong|bi hong|nhoe|ngap|uot|mo chu)", True),
            ("1.115933", rf"cap lai|{MAT}|cuon khac|lam lai so|xin lai so"),
            ("1.115931", r"cap doi|doi so(?! (?:cmnd|can cuoc|cccd|dien thoai|ho chieu|dinh danh|tai khoan|the|nha|voi|sanh))|rach|hu hong|bi hong|nhau|o vang|mau moi|doi sang|do dac|do lai|so lieu do"),
            ("1.115905", r"dien tich (?:\w+ ){0,4}(?:tang|lon hon)|tang (?:them )?dien tich|(?:thay doi|lan|doi) ranh gioi"),
            ("1.115939", r"lan dau|chua (?:co|duoc cap) (?:so|giay chung nhan)"),
            ("1.115926", r"(?:doi|thay doi|sua|cap nhat) (?:\w+ ){0,3}(?:ho ten|ten)|ten (?:moi|cu|tren)|doi ten"),
        ],
    },
    "bien_dong_dat": {
        "tru_nhom": r"so huu (?:cong nghiep|tri tue)|nhan hieu|sang che|kieu dang cong nghiep|quyen tac gia|"
                    r"nha o xa hoi|nha xa hoi|nha xh|noxh|xoa (?:\w+ ){0,3}thuong tru|thuong tru (?:\w+ ){0,14}xoa",
        "tu": r"chuyen nhuong(?! (?:\w+ )?(?:nhan hieu|thuong hieu|quyen tac gia|van bang|von|co phan|phan von|kieu dang|sang che|so huu (?:cong nghiep|tri tue|nhan hieu)))|sang ten(?! (?:xe|o to|cho nguoi mua xe|nhan hieu|quyen so huu (?:nhan hieu|cong nghiep|tri tue)))|(?:mua|ban) (?:mot |1 )?(?:dat|nha|manh dat|lo dat|"
              r"thua dat|can nha)|thua ke|tang cho|cho tang|(?:bo|me|ba|cha|ong|nguoi than|gia dinh) (?:\w+ ){0,2}cho (?:\w+ ){0,2}"
              r"(?:dat|nha|manh dat|lo dat)|cho (?:han|luon) (?:dat|nha|manh dat|lo dat)|"
              r"bien dong|dung ten (?:so|dat|tren so)|ban (?:mot |1 )?(?:goc|phan|nua|mieng|lo|manh) (?:\w+ ){0,2}dat",

        "mac_dinh": ("1.115924", r"tai san cong|doanh nghiep|ho kinh doanh|cua hang|cong ty|chua co so|chua duoc cap so|"
                                 r"chua co giay chung nhan|(?:chung thuc|cong chung)(?: \w+){0,2} (?:hop dong|giao dich)|"
                                 + _DOI_TT_DAT),
        "hanh_dong": [("1.115926", _DOI_TT_DAT)],
    },
    "dinh_chinh_gcn": {
        # "xin đính chính, bé đã có khai sinh" chỉ là lời sửa lại câu nói, không phải đính chính sổ đất
        "tu": r"dinh chinh (?:\w+ ){0,7}(?:giay chung nhan|so do|so hong|so dat|so|gcn|sai sot)|"
              r"(?:so do|so hong|giay chung nhan|so dat) (?:\w+ ){0,3}(?:ghi |in |bi )?(?:sai|nham)|"
              r"(?:sua|chinh) (?:\w+ ){0,2}(?:loi|sai sot|cho sai) (?:\w+ ){0,3}(?:so do|so hong|so dat|giay dat|giay chung nhan)",
        "mac_dinh": ("1.115915", None),
        "lan_at": ["so_do"],
    },
    "thong_tin_dat": {
        "tu": r"han che (?:quyen|su dung)|loi di chung|(?:dia chi|ten duong) (?:\w+ ){0,6}(?:so do|so dat|so hong|giay chung nhan)|"
              r"(?:so do|so dat|so hong|giay chung nhan|chu so(?! huu)|nguoi su dung dat|chu su dung dat)(?: \w+){0,6} "
              r"(?:dia chi|doi nha|don nha|chuyen nha)",
        "mac_dinh": ("1.115926", None),
    },
    "tai_san_gan_lien": {
        "tu": r"tai san gan lien|(?:ghi|dang ky|bo sung|dua|them) (?:\w+ ){0,4}(?:nha xuong|cong trinh|nha o|nha|tai san) "
              r"(?:\w+ ){0,3}(?:len|vao|vo) (?:so|giay chung nhan)|quyen so huu (?:cong trinh|nha)|"
              r"(?:co|da co) (?:so|so do|so hong|so dat|giay chung nhan)(?: \w+){0,6} (?:ghi them|bo sung|them|dang ky) (?:\w+ ){0,2}(?:can )?nha|"
              r"dang ky (?:\w+ ){0,2}tai san (?:\w+ ){0,2}(?:tren|gan voi|gan lien voi) (?:thua )?dat|"
              r"(?:sua|xay|cai tao|mo rong|noi) (?:them |lai )?nha (?:\w+ ){0,4}(?:tang|thay doi) (?:\w+ ){0,2}dien tich",
        "mac_dinh": ("1.115927", r"chu so huu tai san gan lien|nguoi su dung dat, chu so huu"),
        "lan_at": ["so_do", "giay_phep_xay_dung", "bien_dong_dat"],
    },
    "dien_tich_dat_o": {
        "tu": r"(?:xac dinh|cong nhan) (?:lai )?(?:dien tich )?dat o|dien tich dat o|(?:it|thieu) dat o|dat o (?:\w+ ){0,3}(?:it|nho) hon",
        "mac_dinh": ("1.115942", None),
    },
    "hoa_giai_dat": {
        "tu": r"hoa giai (?:\w+ ){0,4}(?:dat|ranh|tranh chap)|tranh chap (?:\w+ ){0,5}(?:dat|ranh)|lan ranh|lan chiem",
        "mac_dinh": ("1.012812", r"hoa giai vien|to hoa giai"),
    },
    "thong_tin_quy_hoach": {
        "tu": r"thong tin quy hoach|ban do quy hoach|quy hoach (?:\w+ ){0,3}dieu chinh|quy hoach (?:\w+ ){0,4}(?:khu dat|thua dat|cua dat|chinh thuc)|(?:xin|tra|cung cap) (?:\w+ ){0,4}quy hoach",
        "mac_dinh": ("1.014159", r"tham dinh|phe duyet|nhiem vu quy hoach"),
    },
    "tach_thua": {
        "tu": r"tach thua|hop thua|tach so|tach (?:\w+ ){0,2}ban|chia (?:thua|lo dat|dat)|gop (?:thua|lo dat|dat|manh dat|hai thua|2 thua)|nhap thua|"
              r"gop (?:\w+ ){0,4}(?:thanh|vao) (?:mot|1) (?:so|thua)|tach (?:\w+ ){0,2}(?:manh dat|thua dat|lo dat|mieng dat) (?:\w+ ){0,2}(?:thanh|lam)",
        "mac_dinh": ("1.115932", None),
        "lan_at": ["so_do"],
    },
    "chuyen_muc_dich": {
        "tu": r"chuyen (?:doi )?muc dich|len tho cu|len dat o|chuyen (?:\w+ ){0,3}(?:sang|len|thanh) (?:dat o|tho cu)|"
              r"chuyen dat (?:vuon|nong nghiep|ruong|lua|trong cay)|(?:chuyen|doi) (?:doi )?loai dat",
        "mac_dinh": ("1.115911", r"rung"),
        "lan_at": ["thong_tin_quy_hoach"],
        "hanh_dong": [("1.012694", r"rung")],
    },
    "giay_phep_xay_dung": {
        "tu": r"giay phep xay (?:dung|nha)|xin phep xay|xay (?:dung|nha).{0,60}xin phep|xin phep.{0,60}xay (?:dung|nha)|"
              r"sua (?:chua |nha).{0,80}(?:giay phep|xin phep)|(?:giay phep|xin phep).{0,80}sua (?:chua|nha)",
        "mac_dinh": ("1.013225", rf"gia han|het han|keo dai|dieu chinh|cap lai|sua chua|sua nha|cai tao|{MAT}|"
                                 r"sua (?:noi dung |thong tin )?giay phep|thay doi (?:noi dung |thiet ke )?(?:giay phep|ban ve)"),
        "hanh_dong": [
            ("1.013225", r"cap moi|xin moi|lan dau|xay moi|xay dung moi|giay phep xay dung moi"),
            ("1.013227", r"gia han|het han|keo dai"),
            ("1.013226", r"dieu chinh|sua (?:noi dung |thong tin )?giay phep|"
                         r"thay doi (?:noi dung |thiet ke )?(?:giay phep|ban ve)"),
            ("1.013228", rf"cap lai|{MAT}"),
            ("1.013229", r"sua chua|sua nha|cai tao"),
        ],
    },
    "ho_kinh_doanh": {
        "tru_nhom": r"^(?!.*(?:ho kinh doanh|ho buon ban|ho kd)).*?(?:doanh nghiep|cong ty|karaoke|phong hat)",
        "tu": r"ho kinh doanh|kinh doanh ca the|mo (?:quan|cua hang|tiem|sap|hang)|buon ban nho|"
              r"(?:tam ngung|tam nghi|tam dung) (?:kinh doanh|ban hang|buon ban)|ho (?:\w+ ){0,2}(?:xin )?nghi ban",
        "mac_dinh": ("1.001612", rf"thay doi|doi ten|doi dia chi|chuyen (?:dia chi|tru so|sang|den|ve)|tam ngung|tam dung|"
                                 rf"tam nghi|ngung|nghi kinh doanh|nghi ban|nghi han|cham dut|giai the|dong cua|dong ho|"
                                 rf"cap lai|{MAT}|bo sung|cap nhat|"
                                 r"hieu dinh|dung thuc hien|len cong ty|thanh (?:cong ty|doanh nghiep)"),
        "hanh_dong": [
            ("1.001612", r"thanh lap|mo moi|dang ky moi"),
            ("2.000720", r"thay doi|doi ten|doi dia chi|chuyen (?:dia chi|tru so|sang|den|ve)|"
                         r"chuyen (?:\w+ ){0,4}(?:sang|den|ve) (?:dia chi|tinh|noi|cho)"),
            ("1.001570", r"tam ngung|tam dung|tam nghi|nghi (?:ban |kinh doanh )?(?:\w+ ){0,2}(?:thang|tuan) (?:\w+ ){0,3}(?:mo lai|ban lai)|"
                         r"nghi ban (?:\w+ ){0,2}(?:mot )?thoi gian", True),
            ("1.001570", r"tiep tuc kinh doanh (?:truoc|tro lai|som)"),
            ("1.001266", r"cham dut|giai the|dong cua|dong (?:ho|ho kinh doanh)|thoi kinh doanh|ngung han|nghi ban (?:luon|han)|"
                         r"nghi han|nghi kinh doanh (?:luon|han)|khong (?:kinh doanh|ban) nua"),
            ("2.000575", rf"cap lai|{MAT}"),
            ("1.014034", r"bo sung thong tin|cap nhat (?:thong tin|ho so|giay|nganh)|hieu dinh"),
        ],
    },
    "chi_nhanh": {  # 2.002123 chỉ áp dụng cho hợp tác xã, liên hiệp hợp tác xã
        "tu": r"dia diem kinh doanh|chi nhanh|van phong dai dien",
        "mac_dinh": ("2.002123", r"cong ty|doanh nghiep|chi nhanh ngan hang|ngan hang|cham dut|dong han|dong cua|giai the|"
                                 r"(?<!hoat )dong (?:\w+ ){0,2}(?:chi nhanh|van phong|dia diem)"),
        "hanh_dong": [("1.005010", r"^(?!.*(?:cong ty|doanh nghiep)).*?(?:cham dut|dong han|dong cua|giai the|"
                                   r"(?<!hoat )dong (?:\w+ ){0,2}(?:chi nhanh|van phong|dia diem))")],
        "tru_nhom": r"(?:chi nhanh|van phong dai dien|dia diem kinh doanh) (?:\w+ ){0,5}(?:cong ty|doanh nghiep)",
    },
    "di_doi": {
        "tu": r"di doi|giay phep di doi|doi (?:nguyen )?(?:can )?nha sang|"
              r"di chuyen (?:cong trinh|nguyen can nha)|thay doi vi tri cong trinh",
        "mac_dinh": ("1.013232", None),
    },
    "via_he": {
        "tu": r"via he|long duong|le duong",
        "mac_dinh": ("1.013274", None),
    },
    "an_toan_thuc_pham": {
        "tu": r"an toan thuc pham|attp|ve sinh thuc pham|ve sinh an toan",
        "mac_dinh": ("1.013855", None),
    },
    # Dữ liệu chỉ có thủ tục liên thông (khai tử, xóa thường trú, mai táng phí, tử tuất) -> dùng thủ tục đó
    "tu_tuat": {
        "tu": r"tu tuat|che do (?:\w+ ){0,2}bao hiem (?:\w+ ){0,4}(?:mat|qua doi|tu tran)",
        "mac_dinh": ("2.002622", None),
    },
    "mai_tang": {
        "tu": r"mai tang|chon cat|an tang|hoa tang|tien chon",
        "mac_dinh": ("1.001731", r"huu tri xa hoi|cuu chien binh|thanh nien xung phong|dan cong|nguoi co cong|liet si|"
                                 r"khai tu"),
        "hanh_dong": [("1.014028", r"huu tri xa hoi"), ("1.001731", r"bao tro xa hoi|tro cap xa hoi|dang huong tro cap")],
    },
    "huu_tri_xa_hoi": {
        "tu": r"huu tri xa hoi",
        "mac_dinh": ("1.014027", r"mai tang|chon cat|an tang"),
    },
    "tro_cap_xa_hoi": {
        "tu": r"tro cap xa hoi(?! (?:\w+ ){0,3}huu tri)",
        "mac_dinh": ("1.001776", r"mai tang|chon cat|huu tri"),
    },
    "khuyet_tat": {
        "tu": r"khuyet tat",
        "mac_dinh": ("1.001699", r"hoc bong|phuong tien|do dung hoc tap|cap doi|cap lai"),
        "hanh_dong": [("1.001653", r"cap doi|cap lai|mat giay|doi giay")],
    },
    "tham_dinh_bcnckt": {
        "tu": r"nghien cuu kha thi|tham dinh (?:\w+ ){0,3}du an|du an (?:\w+ ){0,3}(?:da )?(?:duoc )?tham dinh",
        "mac_dinh": ("1.013239", None),
    },
    "chung_thuc_ban_sao": {
        "tu": r"chung thuc ban sao|ban sao dien tu|sao y|y ban chinh|cong chung (?:ban sao|giay to|bang)|photo cong chung|"
              r"chung thuc (?:giay to|bang|van bang|hoc ba|ban (?:photo|photocopy|chup))|dong dau (?:ban )?photo",
        "mac_dinh": ("2.000815", r"giao dich|hop dong"),
    },
    "ban_sao_so_goc": {
        "tu": r"so goc|ban sao (?:\w+ ){0,4}tu so|^(?!.*(?:chung thuc|sao y|cong chung)).*?ban sao (?:\w+ ){0,2}(?:bang tot nghiep|van bang|chung chi|bang (?:dai hoc|cao dang|trung cap|thac si|cu nhan))",
        "mac_dinh": ("2.000908", None),
    },
    "chung_thuc_chu_ky": {
        "tu": r"(?:chung thuc|cong chung|xac nhan|thi thuc) chu ky|chung thuc diem chi|chu ky (?:cua )?(?:nguoi )?dich|"
              r"chung thuc (?:ban dich|dich thuat)",
        "mac_dinh": ("2.000884", r"nguoi dich|dich thuat|ban dich|chu ky dich|tu dich"),
        "hanh_dong": [("2.001008", r"nguoi dich|dich thuat|ban dich|chu ky dich|tu dich"),
                      ("2.000992", r"cong tac vien")],
    },
    "chung_thuc_hop_dong": {
        "tu": r"(?:chung thuc|cong chung)(?: \w+){0,2} (?:hop dong|giao dich|van ban (?:thoa thuan|tang cho|phan chia)|"
              r"di chuc)|(?:hop dong|giao dich)(?: \w+){0,4} (?:chung thuc|dong dau chung thuc)",
        "mac_dinh": ("2.001035", r"sua doi|bo sung|huy bo|huy (?:giao dich|hop dong)|thay doi noi dung|ban sao|sao lai|(?:bi )?mat (?:ban|hop dong|giay|to)|that lac|"
                                 r"sua loi|loi (?:ky thuat|danh may|chinh ta)|sai sot|(?:go|ghi|danh may|viet) (?:\w+ ){0,2}(?:sai|nham)|ghi nham|nham so"),
        "hanh_dong": [("2.000913", r"sua doi|bo sung|huy bo|huy (?:giao dich|hop dong)|thay doi noi dung"),
                      ("2.000942", r"ban sao|sao lai|(?:bi )?mat (?:ban|hop dong|giay|to)|that lac"),
                      ("2.000927", r"sua loi|loi (?:ky thuat|danh may|chinh ta)|sai sot|(?:go|ghi|danh may|viet) (?:\w+ ){0,2}(?:sai|nham)|ghi nham|nham so")],
    },
    "noi_quy_lao_dong": {
        "tu": r"noi quy(?: lao dong)?",
        "mac_dinh": ("2.001955", None),
    },
    "chuyen_truong": {
        "tu": r"chuyen (?:\w+ ){0,2}truong|chuyen (?:qua|sang) truong khac|(?:hoc|hoc sinh) (?:\w+ ){0,5}(?:nuoc ngoai|ben ngoai) "
              r"(?:\w+ ){0,3}ve|tu nuoc ngoai ve (?:\w+ ){0,3}hoc|tiep nhan hoc sinh",
        "mac_dinh": ("2.002854", r"nuoc ngoai|ben ngoai"),
        "hanh_dong": [("2.002855", r"nuoc ngoai|ben ngoai"),
                      ("2.002854", r"chuyen truong (?:\w+ ){0,2}(?:trong nuoc|trong tinh|cung tinh|sang tinh|tinh khac)")],
    },
    "bao_tro_xa_hoi": {
        "tu": r"bao tro xa hoi|dien bao tro|ho tro (?:kinh phi |tien )?cham soc|cham soc (?:\w+ ){0,3}bao tro|"
              r"(?:vao|tiep nhan (?:\w+ ){0,3}vao) (?:co so|trung tam) (?:tro giup|bao tro)|trung tam bao tro|co so tro giup",
        "mac_dinh": ("1.001776", r"mai tang|chon cat|(?:vao|tiep nhan) (?:\w+ ){0,3}(?:co so|trung tam)|trung tam bao tro|co so tro giup"),
        "hanh_dong": [("2.000282", r"(?:vao|tiep nhan) (?:\w+ ){0,3}(?:co so|trung tam)|trung tam bao tro|co so tro giup")],
    },
    "hop_tac_xa": {
        "tu": r"hop tac xa",
        "mac_dinh": ("1.005280", r"thay doi|doi (?:ten|dia chi|nguoi)|nguoi (?:dai dien|dung ten)|bau (?:\w+ ){0,3}moi|giai the|"
                                 r"cap doi|chi nhanh|van phong dai dien|dia diem kinh doanh|cong ty|doanh nghiep"),
        "hanh_dong": [("1.005277", r"thay doi|doi (?:ten|dia chi|nguoi)|nguoi (?:dai dien|dung ten)|bau (?:\w+ ){0,3}moi"),
                      ("1.004982", r"giai the"), ("1.004901", r"cap doi")],
    },

    "nha_o_xa_hoi": {
        "tu": r"nha o xa hoi|noxh|nha xa hoi|nha xh",
        "mac_dinh": ("1.014632", None),
        "lan_at": ["bien_dong_dat", "so_do"],
    },
    "thue_nha_cong": {
        "tu": r"nha (?:o )?(?:cu )?(?:thuoc )?(?:tai san cong|so huu nha nuoc|cua nha nuoc)|"
              r"(?:thue|cho thue) (?:\w+ ){0,4}nha (?:\w+ ){0,3}(?:tai san cong|nha nuoc)",
        "mac_dinh": ("1.012892", r"ky lai|nhan chuyen|tiep tuc thue|(?:nguoi than|nguoi thue|chu hop dong) (?:\w+ ){0,4}(?:mat|qua doi)|da mat"),
        "hanh_dong": [("1.012898", r"ky lai"),
                      ("1.012897", r"nhan chuyen|tiep tuc thue|(?:nguoi than|nguoi thue|chu hop dong) (?:\w+ ){0,4}(?:mat|qua doi)|da mat")],
        "lan_at": ["bien_dong_dat", "khai_tu"],
    },
    "gia_han_dat": {
        "tu": r"gia han (?:\w+ ){0,3}(?:su dung )?dat|dat (?:\w+ ){0,4}(?:het|sap het|qua) (?:thoi )?han|"
              r"(?:dat|so) (?:\w+ ){0,2}co (?:thoi )?han(?: su dung)?|giay chung nhan ghi thoi han",
        "mac_dinh": ("1.115913", None),
        "lan_at": ["so_do", "chuyen_muc_dich"],
    },
    "dang_ky_dat_lan_dau": {
        "tu": r"dang ky (?:dat dai|dat) lan dau|dang ky quyen su dung (?:dat )?lan dau|(?:lam|xin|cap) (?:giay|so) dat lan dau|dang ky (?:\w+ ){0,3}dat (?:\w+ ){0,3}lan dau|dang ky lan dau (?:\w+ ){0,2}(?:dat|thua dat|quyen su dung)|ke khai (?:\w+ ){0,2}dat|ghi (?:\w+ ){0,4}vao ho so dia chinh|"
              r"dang ky (?:\w+ ){0,3}ho so dia chinh",
        "mac_dinh": ("1.115939", r"to chuc|doanh nghiep|giao (?:dat )?de quan ly"),
        "hanh_dong": [("1.115904", r"to chuc|doanh nghiep"), ("1.115919", r"giao (?:dat )?de quan ly")],
        "lan_at": ["so_do"],
    },
    "hoc_lai": {
        "tu": r"(?:xin |dang ky |cho phep |muon )?hoc lai(?! (?:\w+ ){0,2}(?:lai xe|bang lai))",
        "mac_dinh": ("2.002857", None),
        "lan_at": ["chuyen_truong"],
    },
    "bao_ve_khan_cap": {
        "tu": r"bao ve khan cap|(?:can|duoc) (?:\w+ ){0,3}bao ve (?:\w+ ){0,2}(?:khan cap|gap)|cho an toan gap|"
              r"tre (?:em )?(?:\w+ ){0,5}(?:nguy hiem|bi bao hanh)",
        "mac_dinh": ("2.000282", None),
    },
    "mam_non": {
        "tu": r"(?:mo|thanh lap|lap|cho phep thanh lap) (?:\w+ ){0,3}(?:truong |lop )?(?:mam non|mau giao|nha tre)|"
              r"(?:truong|co so) mam non (?:\w+ ){0,3}(?:tu thuc|tu|dan lap)|nhom (?:giu )?tre|mam non doc lap|"
              r"giu tre (?:\w+ ){0,3}(?:tai nha|o nha|tu)",
        "mac_dinh": ("2.002891", r"hoat dong giao duc|giai the|sap nhap|chia|tach|nhom (?:giu )?tre|doc lap|giu tre"),
        "hanh_dong": [("1.012971", r"nhom (?:giu )?tre|giu tre|(?:mo|thanh lap|lap) (?:\w+ ){0,3}mam non doc lap", True),
                      ("1.012974", r"giai the (?:\w+ ){0,4}doc lap", True),
                      ("1.012973", r"(?:sap nhap|chia|tach) (?:\w+ ){0,4}doc lap", True),("2.002894", r"(?:cho phep|xin) (?:\w+ ){0,2}hoat dong|hoat dong giao duc"),
                      ("2.002893", r"giai the"), ("2.002892", r"^(?!.*nhom (?:giu )?tre).*(?:sap nhap|chia|tach)")],
    },
    "phuong_tien_thuy": {  # "ghe" cũng là "ghế", "ghé" sau khi bỏ dấu -> chỉ nhận cách nói chắc chắn
        "tu": r"(?:cai|chiec|con) ghe(?! (?:ngoi|sofa|da|go|nhua|xep|an|tua|bo))|ghe (?:cho hang|cho khach|may|gia dinh)|"
              r"ghe (?:\w+ ){0,2}(?:tu dong|dong moi)|phuong tien thuy(?: noi dia)?|thuyen (?:cho hang|cho khach|may)|sa lan|xa lan",
        "mac_dinh": ("1.004047", r"chuyen quyen|mua lai|chu cu|da (?:tung )?dang ky|cap lai|mat giay|xoa dang ky"),
        "hanh_dong": [("1.004002", r"chuyen quyen|mua lai|chu cu|da (?:tung )?dang ky"),
                      ("1.003930", r"cap lai|mat giay"), ("2.001659", r"xoa dang ky")],
    },
    "chi_phi_hoc_tap": {
        "tu": r"(?:ho tro|xin ho tro) (?:\w+ ){0,3}(?:chi phi )?hoc tap|chi phi hoc tap",
        "tru_nhom": r"dan toc|rat it nguoi|khuyet tat|do dung|phuong tien|hoc bong",
        "mac_dinh": ("1.014337", None),
    },
    "hoc_phi": {
        "tu": r"(?:mien|giam|mien,? giam|mien giam) (?:\w+ ){0,2}(?:tien )?hoc phi|giam tien hoc|hoc phi (?:\w+ ){0,3}(?:mien|giam)",
        "mac_dinh": ("1.014335", None),
        "lan_at": ["chuyen_truong"],
    },
    "thi_tot_nghiep": {
        "tu": r"thi (?:tot nghiep|thpt)|thi sinh tu do|du thi tot nghiep",
        "tru_nhom": r"phuc khao|cham lai|bang tot nghiep|van bang",
        "mac_dinh": ("1.005142", None),
        "lan_at": ["can_cuoc"],
    },
    "le_hoi": {
        "tu": r"le hoi",
        "mac_dinh": ("1.003622", r"dang ky (?:to chuc )?le hoi|tiep nhan (?:\w+ ){0,3}dang ky le hoi"),
        "hanh_dong": [("1.013791", r"dang ky (?:to chuc )?le hoi|tiep nhan (?:\w+ ){0,3}dang ky le hoi"),
                      ("1.003622", r"thong bao (?:\w+ ){0,3}le hoi")],
    },
    "hop_dong_nuoc_ngoai": {
        "tu": r"(?:hop dong|di lam viec|di lam|lam viec) (?:\w+ ){0,4}(?:o |ben |tai )?nuoc ngoai|xuat khau lao dong",
        "mac_dinh": ("1.013734", r"khai sinh|ket hon|ly hon|giay phep lao dong|nguoi nuoc ngoai"),
        "lan_at": ["ghi_chu_ho_tich"],
    },
}

# Thủ tục người dân hay hỏi nhưng dữ liệu chưa có: (nhãn, cách nhắc tới, trừ khi, tên thủ tục cần có trong dữ liệu)
# Khi dữ liệu được bổ sung thủ tục có tên khớp "kiem_tra" thì mục này tự bỏ qua.
CHUA_CO = (
    ("Cấp hộ chiếu ngoại giao, hộ chiếu công vụ", r"ho chieu (?:ngoai giao|cong vu)", None, r"ho chieu (?:ngoai giao|cong vu)"),
    ("Chứng chỉ hành nghề dược, đủ điều kiện kinh doanh dược",
     r"hanh nghe duoc(?! (?:cap|gia han|cap lai|khong|o|tai))|cchn duoc|chung chi duoc(?: si| pham)?$|duoc si|"
     r"nha thuoc(?! (?:tai san|so huu|quyen|ve|cua nha nuoc|nha nuoc|dien|loai|dien tich|khu|dang|du an|chung cu))|"
     r"quay thuoc|duoc pham|du dieu kien kinh doanh duoc", None, r"hanh nghe duoc|kinh doanh duoc"),
    ("Đăng ký hoạt động nhượng quyền thương mại", r"(?<!chuyen )nhuong quyen(?! su dung| so huu)", None, r"nhuong quyen thuong mai"),
    ("Thủ tục hải quan, xác định mã số hàng hóa, chứng nhận xuất xứ",
     r"hai quan|thong quan|ma hs|ma so hang hoa|xuat xu|c o (?:cho )?hang|quy tac xuat xu|to khai (?:hq|nhap khau|xuat khau)|"
     r"lo hang (?:\w+ ){0,9}to khai|to khai (?:\w+ ){0,9}lo hang", None, r"hai quan|xuat xu hang hoa"),
    ("Cấp thẻ tạm trú cho người nước ngoài", r"the tam tru|bao lanh (?:\w+ ){0,2}nguoi nuoc ngoai|"
     r"nguoi (?:lao dong )?nuoc ngoai (?:\w+ ){0,6}(?:bao lanh|the o|o dai ngay)", None, r"the tam tru"),
    ("Kiểm dịch động vật, công nhận cơ sở an toàn dịch bệnh", r"kiem dich|an toan dich benh|sach benh|"
     r"(?:cho|cho|van chuyen) (?:\w+ ){0,3}(?:vat nuoi|gia suc|gia cam|dong vat) (?:\w+ ){0,3}(?:tinh khac|ra khoi)|"
     r"giam sat (?:\w+ ){0,2}dinh ky", None, r"kiem dich|an toan dich benh"),
    ("Giấy phép hoạt động điện lực", r"dien luc|dien mat troi|ban dien (?:len luoi|cho evn|mat troi)", None, r"hoat dong dien luc"),
    ("Thông báo, đăng ký website thương mại điện tử", r"thuong mai dien tu|tmdt|website|web|trang web", None,
     r"thuong mai dien tu"),
    ("Cấp phép triển lãm, tổ chức biểu diễn nghệ thuật", r"trien lam|bieu dien|van nghe", None, r"trien lam|bieu dien nghe thuat"),
    ("Giấy chứng nhận đủ điều kiện buôn bán thuốc bảo vệ thực vật", r"bao ve thuc vat|bvtv", None, r"thuoc bao ve thuc vat"),
    ("Công nhận hạng cơ sở lưu trú du lịch", r"xep (?:hang|sao)|cong nhan hang|hang (?:\w+ ){0,2}co so luu tru|"
     r"khach san (?:\w+ ){0,4}sao", None, r"hang co so luu tru"),
    ("Đăng ký hoạt động trung tâm tư vấn pháp luật", r"tu van phap luat", None, r"tu van phap luat"),
    ("Cho phép trung tâm ngoại ngữ, tin học hoạt động", r"trung tam (?:ngoai ngu|tieng anh|tin hoc|tieng)|day tieng anh",
     None, r"trung tam ngoai ngu"),
    ("Cấp phù hiệu, giấy phép kinh doanh vận tải", r"phu hieu|kinh doanh van tai|xe (?:chay |\w+ )?kinh doanh", None,
     r"phu hieu|kinh doanh van tai"),
    # mất hộ chiếu mà không hỏi cấp lại -> thủ tục trình báo mất (có trong dữ liệu)
    ("Cấp, cấp lại hộ chiếu phổ thông", r"ho chieu", rf"trinh bao|khoi phuc|bao (?:bi )?mat|^(?!.*cap lai).*(?:{MAT})",
     r"cap (?:moi |doi |lai )?ho chieu"),
    ("Cấp Phiếu lý lịch tư pháp", r"ly lich tu phap|phieu ly lich|phieu (?:so )?[12]", None, r"ly lich tu phap"),
    ("Cấp, đổi giấy phép lái xe", r"giay phep lai xe|bang lai|bang (?:o to|oto|xe may|xe hoi|b1|b2|a1|a2|c1)|doi bang (?:lai|o to|xe)",
     None, r"lai xe"),
    ("Đăng ký xe, biển số xe", r"(?:dang ky|sang ten|thu hoi|cap lai|cap doi|giay dang ky|ca ?vet) (?:\w+ ){0,3}xe|"
     r"xe (?:may|o to|oto|mo to|gan may|dap dien|dien|hoi|tai)|bien so|ca ?vet|xe (?:moi|vua) mua|(?:mua|ban) xe|"
     r"xe (?:\w+ ){0,3}(?:chua co|gan|bam|boc|doi|chua ra|ra|lam) bien|bien tam|bien chinh|mat (?:\w+ ){0,2}bien(?! ban)",
     r"(?<!la )(?<!thue )lai xe(?! thue)|bang lai|kiem dinh|dang kiem", r"dang ky xe|bien so xe"),
    ("Kiểm định xe cơ giới (đăng kiểm)", r"kiem dinh (?:\w+ ){0,2}(?:xe|o to|oto|phuong tien giao thong)|dang kiem", None,
     r"kiem dinh (?:xe|phuong tien giao thong)"),
    ("Cấp thẻ căn cước cho người dưới 14 tuổi", r"can cuoc (?:\w+ ){0,4}(?:duoi 14|chua du 14|con nho|cho (?:con|be|tre)|tre em|tre nho)|"
     r"(?:duoi 14|chua du 14) tuoi (?:\w+ ){0,4}can cuoc", None, r"can cuoc (?:\w+ ){0,5}duoi 14"),
    ("Bảo hiểm y tế (tham gia, đổi nơi khám, cấp lại thẻ)", r"bao hiem y te|noi (?:dang ky )?kham (?:chua benh )?ban dau|"
     r"cho kham (?:\w+ ){0,2}ban dau|noi kham (?:\w+ ){0,3}(?:hien tai|cu|moi|ban dau|o tinh)|doi noi kham|"
     r"giay ra vien|tu (?:tra|thanh toan) vien phi|thanh toan (?:\w+ ){0,4}(?:vien phi|chi phi kham)|"
     r"(?:lan|dot) kham (?:\w+ ){0,8}thanh toan|thanh toan truc tiep", r"khai sinh|duoi 6 tuoi|so sinh|moi sinh",
     r"(?:cap lai|cap doi|doi) the bao hiem y te"),
    ("Bảo hiểm xã hội (tham gia, cấp lại sổ, hưởng chế độ)", r"bao hiem xa hoi|so bao hiem|bhxh|thai san|om dau|"
     r"duong suc|nghi de|nghi benh|dong bao hiem|tai nan lao dong|benh nghe nghiep|qua trinh dong|"
     r"tai nan (?:\w+ ){0,4}(?:luc lam viec|khi lam viec|duong di lam|tren duong)|(?:tro cap|rut) (?:\w+ ){0,2}mot lan|"
     r"gop so|(?:hai|2) so (?:\w+ ){0,8}(?:trung|dong)|trung (?:\w+ ){0,2}thoi gian dong|thoi gian dong (?:bao hiem)?",
     r"chua (?:tham gia|dong|co) bao hiem xa hoi|luc luong|xung kich|phong chay|an ninh|lien thong|khai tu",
     r"^(?:dang ky |cap |cap lai |giai quyet |huong )?(?:tham gia |che do )?(?:so )?bao hiem xa hoi"),
    ("Trợ cấp, bảo hiểm thất nghiệp", r"that nghiep|tim (?:kiem )?viec lam hang thang|thong bao (?:\w+ ){0,3}tim (?:kiem )?viec|"
     r"bao (?:\w+ ){0,2}tim viec", None, r"that nghiep"),
    ("Cấp, gia hạn giấy phép lao động cho người nước ngoài", r"giay phep lao dong|work permit|giay phep lam viec|"
     r"nguoi (?:lao dong )?nuoc ngoai (?:\w+ ){0,4}(?:mat|doi) (?:\w+ ){0,2}giay phep",
     r"chuyen gia khoa hoc|khoa hoc cong nghe", r"gia han giay phep lao dong"),
    ("Đăng ký doanh nghiệp, công ty",
     r"(?:thanh lap|dang ky|mo|giai the|tam ngung|tam nghi|tam dung|ngung|thay doi|doi|chuyen|cap lai|thong bao)(?: \w+){0,4} (?:doanh nghiep|cong ty)|"
     r"(?:doanh nghiep|cong ty) (?:(?!khong)\w+ ){0,4}(?:muon|doi|thay|chuyen|giai the|tam ngung|dang ky|thanh lap|mo)|"
     r"cong ty (?:tnhh|co phan|hai thanh vien|mot thanh vien|2 ?tv|1 ?tv|hop danh)|dang ky doanh nghiep|^doanh nghiep|"
     r"nguoi dai dien theo phap luat|(?:nguoi )?(?:dung ten )?dai dien (?:\w+ ){0,2}(?:cong ty|doanh nghiep)|"
     r"hop danh|doanh nghiep tu nhan|von dieu le|co dong|phap nhan|len cong ty|"
     r"(?:ho kinh doanh|ho buon ban) (?:\w+ ){0,4}(?:thanh|len) (?:cong ty|doanh nghiep)|tru so chinh|"
     r"(?:chi nhanh|van phong dai dien|dia diem kinh doanh) (?:\w+ ){0,3}(?:cong ty|doanh nghiep)|diem ban (?:\w+ ){0,5}(?:cong ty|doanh nghiep)|"
     r"(?:doanh nghiep|cong ty) (?:\w+ ){0,3}(?:nghi han|dong cua|thanh vien|gop von|nhan (?:them )?thanh vien)",
     r"noi quy|thoa uoc|hop tac xa|to hop tac|hoa don|vneid|dinh danh|hai quan|thong quan|the tam tru|giay phep lao dong|"
     r"nop thue|bao hiem|bhxh|hoc lai|nhuong quyen|dien luc|website|thuong mai dien tu|ma (?:so )?thue|hoan thue|dang ky thue|quyet toan|"
     r"chung chi|nhan hieu|logo|lu hanh|tour|karaoke|ruou|thuoc la|an ninh|khuyen mai|quang cao|nguoi phu thuoc|"
     r"thanh vien (?:\w+ ){0,4}thanh lap doanh nghiep",
     r"^(?:dang ky )?thanh lap doanh nghiep|^dang ky doanh nghiep"),
    ("Đăng ký, xóa đăng ký thế chấp quyền sử dụng đất", r"the chap|giai chap|bien phap bao dam|(?:hop dong|giao dich|tai san) bao dam", r"xu ly tai san the chap",
     r"^(?:xoa )?dang ky (?:\w+ ){0,3}(?:the chap|bien phap bao dam)"),
    ("Chứng nhận lãnh sự, hợp pháp hóa lãnh sự", r"lanh su|hop phap hoa|hop thuc hoa giay|mien hop phap hoa", None,
     r"lanh su"),
    ("Chứng chỉ hành nghề đấu giá, thẻ công chứng viên", r"(?:hanh nghe|chung chi|nghiep vu) (?:\w+ ){0,2}dau gia|dau gia vien|"
     r"cong chung vien|the ccv", None, r"dau gia vien|cong chung vien"),
    ("Chứng chỉ hành nghề, chứng chỉ năng lực hoạt động xây dựng", r"chung chi (?:hanh nghe|nang luc)|cchn|"
     r"chung chi (?:\w+ ){0,3}xay dung", r"kiem dinh vien|tham tra vien|hanh nghe duoc|cchn duoc|chung chi duoc|duoc si|thu y", r"chung chi (?:hanh nghe|nang luc) hoat dong xay dung"),
    ("Thẩm định thiết kế xây dựng", r"tham dinh (?:\w+ ){0,3}thiet ke|thiet ke (?:co so|ky thuat|ban ve thi cong)|"
     r"bo thiet ke|thiet ke (?:\w+ ){0,3}da (?:duoc )?tham dinh", r"lam sinh", r"tham dinh thiet ke xay dung"),
    ("Cấp số nhà", r"(?:cap|xin|dat|lay|gan|dieu chinh|dang ky) (?:\w+ ){0,2}so nha(?! dat| o (?:rieng|xa hoi|cong vu))|bang so nha|"
     r"so nha (?:cu|lien ke|theo y)", None, r"cap so nha"),
    ("Đăng ký người phụ thuộc, giảm trừ gia cảnh", r"nguoi phu thuoc|giam tru(?: gia canh)?|npt", None, r"nguoi phu thuoc"),
    ("Thuế (đăng ký, khai, nộp, hoàn thuế)", r"hoan thue|quyet toan (?:\w+ ){0,3}thue|ma (?:so )?thue|dang ky thue(?! (?:dat|nha|cho thue|lai|quyen))|"
     r"thue (?:thu nhap ca nhan|tncn|ca nhan)|nop thua thue|thue nop thua|thong tin (?:dang ky )?thue|mst|"
     r"(?:gia han|lui han|hoan) nop thue|den han nop thue|(?:nhan|lay|xin|doi) lai (?:\w+ ){0,2}tien thue|"
     r"mien,? giam thue|nha thau (?:\w+ ){0,2}nuoc ngoai|nha thau ngoai|"
     r"nop (?:du|thua|trung|hai lan|2 lan) (?:\w+ ){0,3}thue|(?:nop|dong) thue (?:\w+ ){0,3}(?:hai lan|2 lan|trung|du|thua)|"
     r"tien thue (?:\w+ ){0,3}(?:du|thua)|chung tu (?:\w+ ){0,3}(?:khau tru|thu lao|thu nhap)|thu lao (?:\w+ ){0,16}chung tu|chung tu gop|"
     r"khau tru (?:\w+ ){0,2}thue", None,
     r"thue thu nhap ca nhan|hoan thue"),
    ("Đăng ký sử dụng hóa đơn điện tử", r"hoa don dien tu|(?:su dung|thong tin|dang ky|xai|dung) (?:\w+ ){0,2}hoa don",
     r"kham|vien phi|ra vien|benh vien|bao hiem y te", r"hoa don dien tu"),
    ("Tách hộ", r"tach ho(?! kinh doanh| so)|tach khau|(?:dung|ra) rieng (?:mot )?ho|ra ho rieng|lap ho (?:moi|rieng)", None,
     r"tach ho"),
    ("Đăng ký môi trường, giấy phép môi trường", r"(?:dang ky|giay phep) moi truong|xa thai|nuoc thai", None,
     r"(?:dang ky|giay phep) moi truong"),
    ("Cấp thẻ hướng dẫn viên du lịch", r"huong dan vien|the huong dan (?:tour|du lich)|the hdv", None, r"huong dan vien"),
    ("Giấy phép hành nghề, giấy phép hoạt động khám bệnh, chữa bệnh",
     r"hanh nghe (?:kham|y|bac si)|bac si (?:\w+ ){0,4}giay phep|giay phep (?:\w+ ){0,3}(?:bac si|kham|hanh nghe y)|"
     r"giay phep hanh nghe(?! (?:\w+ ){0,3}(?:xay dung|kien truc|dau gia|cong chung|luat su|thu y|duoc|lu hanh))|"
     r"phong kham|kham (?:benh,? )?chua benh(?! (?:\w+ ){0,2}ban dau)|chuyen khoa", r"bao hiem y te|noi (?:dang ky )?kham|ban dau",
     r"(?:hanh nghe|hoat dong) kham benh"),
    ("Tự công bố, đăng ký bản công bố sản phẩm thực phẩm", r"cong bo (?:\w+ ){0,3}(?:san pham|thuc pham)|ban cong bo|tu cong bo|thuc pham (?:thong thuong|chuc nang|bao ve suc khoe|dac biet)",
     None, r"cong bo san pham"),
    ("Cung cấp thông tin, dữ liệu đất đai (hồ sơ, bản đồ địa chính)",
     r"(?:ban sao|photo|trich luc|cung cap|xin|tra) (?:\w+ ){0,3}(?:ho so|ban do) dia chinh|du lieu (?:\w+ ){0,3}(?:dat dai|thua dat)|"
     r"(?:ho so|ban do) dia chinh", r"ghi (?:\w+ ){0,4}vao ho so dia chinh|dang ky (?:\w+ ){0,3}ho so dia chinh|ke khai|chua lam so|lan dau", r"cung cap (?:thong tin,? )?du lieu (?:dat dai|ho so dia chinh)"),
    ("Chỉnh sửa nội dung văn bằng, chứng chỉ", r"(?:chinh sua|sua|doi) (?:\w+ ){0,4}(?:van bang|bang tot nghiep)|"
     r"(?:van bang|bang tot nghiep) (?:\w+ ){0,4}(?:ten cu|sai|sua|chinh sua)|"
     r"(?:ten|ho|ten dem|chu dem|ten lot|ngay sinh) (?:\w+ ){0,3}tren bang(?! (?:ke|gia|phi|tinh|bieu|thong))|sua bang (?:tot nghiep|cap|dai hoc|cu nhan)|"
     r"(?:dieu chinh|sua|doi) (?:\w+ ){0,3}tren bang(?! (?:ke|gia|phi|tinh|bieu|thong))", r"ban sao|so goc|chung thuc|cong nhan|bao ho|nhan hieu|to quoc ghi cong",
     r"chinh sua (?:noi dung )?van bang"),
    ("Cấp chứng chỉ hành nghề kiến trúc", r"kien truc", None, r"hanh nghe kien truc"),
    ("Giấy phép bán lẻ rượu, sản phẩm thuốc lá", r"ruou|thuoc la", None, r"ban le (?:ruou|san pham thuoc la)"),
    ("Giấy phép kinh doanh dịch vụ karaoke", r"karaoke|phong hat", None, r"karaoke"),
    ("Giấy chứng nhận đủ điều kiện về an ninh, trật tự", r"(?:du dieu kien|giay|chung nhan|trach nhiem|nguoi phu trach) (?:\w+ ){0,3}an ninh,? trat tu|antt",
     r"luc luong|bao ve an ninh", r"du dieu kien ve an ninh"),
    ("Đăng ký, thông báo hoạt động khuyến mại", r"khuyen mai|ctkm|may rui|boc tham", None, r"khuyen mai"),
    ("Sở hữu trí tuệ (nhãn hiệu, kiểu dáng, quyền tác giả)", r"nhan hieu|thuong hieu|logo|quyen tac gia|ban quyen|so huu tri tue|"
     r"van bang bao ho|(?:dong )?tac gia|so huu cong nghiep|kieu dang|mau dang|sang che|"
     r"(?:thiet ke|mau) (?:\w+ ){0,4}vo hop|vo hop (?:\w+ ){0,6}(?:bao ho|nop chung|phuong an)", r"(?<!chuyen )nhuong quyen(?! so huu)", r"nhan hieu|quyen tac gia"),
    ("Thông báo sản phẩm quảng cáo", r"(?:thong bao|san pham) (?:\w+ ){0,2}quang cao|bang quang cao|quang cao ngoai troi",
     r"thuc pham", r"san pham quang cao"),
    ("Giấy phép kinh doanh dịch vụ lữ hành", r"lu hanh|tour|dan tour", r"huong dan (?:vien|tour|du lich)|the hdv", r"lu hanh"),
    ("Lương hưu, chế độ bảo hiểm xã hội", r"luong huu|huong huu|ve huu|nghi huu|che do huu", r"huu tri xa hoi|(?:khong|chua) (?:co )?luong huu", r"luong huu"),
    ("Công nhận văn bằng do cơ sở giáo dục nước ngoài cấp", r"cong nhan van bang|van bang (?:\w+ ){0,4}nuoc ngoai|"
     r"bang (?:dai hoc|tot nghiep|thac si|tien si|cap ba|cap 3|thpt|cu nhan) (?:\w+ ){0,5}(?:nuoc ngoai|ben ngoai)|truong nuoc ngoai|"
     r"(?:xin )?cong nhan (?:\w+ ){0,3}bang(?! (?:ke|gia))",
     r"chung thuc|sao y|ban sao|cong chung|ban dich|kien truc|thuc hanh|hanh nghe",
     r"cong nhan van bang"),
    ("Định danh điện tử, tài khoản VNeID", r"dinh danh dien tu|vneid|tai khoan dinh danh|tai khoan (?:\w+ ){0,2}muc (?:do )?(?:1|2|hai|mot)|dinh danh muc (?:do )?[12]|dinh danh (?:\w+ ){0,2}to chuc|dinh danh (?:cho |cua )?(?:cong ty|doanh nghiep)",
     None, r"dinh danh dien tu"),
    ("Cấp giấy chứng nhận căn cước", r"giay chung nhan can cuoc|giay can cuoc|(?:chua ro|khong co|khong ro) quoc tich",
     None, r"giay chung nhan can cuoc"),
    ("Thông báo khởi công xây dựng", r"thong bao khoi cong|khoi cong (?:xay dung|cong trinh)", None, r"khoi cong"),
    ("Điều chỉnh thông tin về cư trú",
     r"dieu chinh (?:thong tin )?(?:ve |trong )?(?:cu tru|thuong tru|tam tru|ho khau|so ho khau)|(?:thay|doi) chu ho|"
     r"(?:dieu chinh|sua|cap nhat|chinh sua) (?:\w+ ){0,4}(?:co so du lieu|csdl|du lieu) (?:ve )?(?:cu tru|cho o|noi o)|"
     r"(?:xa|phuong) (?:\w+ ){0,2}doi ten|sap xep (?:\w+ ){0,3}(?:don vi hanh chinh|dia gioi)|dia gioi hanh chinh|"
     r"(?:dia chi|du lieu) cu tru (?:\w+ ){0,6}(?:ten xa|xa cu)|chu ho (?!kinh doanh)(?:\w+ ){0,4}(?:qua doi|mat|thay the)|nguoi dung (?:ten )?chu ho|"
     r"(?:dieu chinh|doi|cap nhat) (?:thong tin )?chu ho",
     r"ho kinh doanh|kinh doanh|so do|dat", r"dieu chinh thong tin (?:ve )?cu tru"),
    ("Nhập, trở lại, thôi quốc tịch Việt Nam", r"(?:nhap|tro lai|xin lai|lay lai|khoi phuc|thoi|xin thoi|xin nhap|xin tro lai) quoc tich",
     None, r"(?:nhap|tro lai|thoi) quoc tich"),
    ("Xác nhận thông tin về cư trú", r"xac nhan (?:thong tin )?(?:ve )?cu tru|ct07|ct 07|giay xac nhan cu tru", None, r"xac nhan thong tin (?:ve )?cu tru"),
    ("Cấp, cấp lại giấy chứng sinh", r"(?:cap|xin|lam|mat|that lac|cap lai|xin lai|lam lai) (?:\w+ ){0,3}giay chung sinh|"
     r"giay chung sinh (?:\w+ ){0,3}(?:bi mat|mat|that lac|cap lai)", r"khai sinh", r"giay chung sinh"),
    ("Chứng chỉ hành nghề thú y", r"thu y", None, r"thu y"),
    ("Cấp thẻ đi xe buýt miễn phí", r"xe buyt", None, r"xe buyt"),
    ("Cấp giấy chứng nhận kinh tế trang trại", r"trang trai", None, r"trang trai"),
    ("Hỗ trợ khẩn cấp về nhà ở do thiên tai", r"(?:sau|do|bi|vi) (?:con )?bao(?! (?:tu|cao|hiem|ve|mat|lai|nhieu|truoc|gia|danh|chi))|"
     r"bao lu|lu lut|thien tai|toc mai|nha (?:bi )?sap(?! (?:het|toi|den|xong|duoc|lam|xay|mua|ban|xep|cho))|ho tro (?:\w+ ){0,3}sua (?:chua )?nha",
     r"xung kich|phuong an ung pho|ho du dap", r"thien tai (?:\w+ ){0,3}nha o|nha o (?:\w+ ){0,3}thien tai"),
    ("Tuyển sinh vào lớp 1", r"(?:vao|vo|len) lop (?:1|mot)|tuyen sinh (?:vao )?(?:lop (?:1|mot)|tieu hoc)", r"hoc phi|chi phi hoc tap",
     r"tuyen sinh (?:\w+ ){0,2}(?:tieu hoc|lop 1)"),
    ("Phúc khảo bài thi tốt nghiệp trung học phổ thông", r"phuc khao|cham lai bai|xin cham lai", None, r"phuc khao"),
    ("Đăng ký tàu cá, cấp giấy phép khai thác thủy sản", r"tau ca|khai thac thuy san|danh bat (?:thuy san|ca)|"
     r"giay phep khai thac(?! (?:khoang san|nuoc|cat|tai nguyen))", r"nuoi trong", r"tau ca|khai thac thuy san"),
    ("Xóa đăng ký thường trú", r"xoa (?:\w+ ){0,3}thuong tru|thuong tru (?:\w+ ){0,14}(?:yeu cau |de nghi )?xoa",
     r"khai tu|qua doi|chet|tu tran|nguoi mat",
     r"^xoa dang ky thuong tru"),
)

# Dấu hiệu câu hỏi so sánh / chọn giữa các thủ tục
SO_SANH = r"(?<!noi )(?<!cho )(?<!tinh )(?<!nguoi )khac (?:\w+ ){1,12}(?:ve (?:gia tri|dieu kien|ho so|thoi han|le phi|"\
          r"muc dich|doi tuong|cach)|nhu the nao|ra sao)|so sanh|khac nhau|khac gi|khac voi|giong nhau|giong vay|giong khong|phan biet|hay la|nen lam .* hay|" \
          r"lam .* truoc|thu tuc nao truoc|hay (?:xin|lam|cap|dang ky|phai)|co phai (?:\w+ ){0,6}roi"


_THONG_THUONG = r"thong thuong|binh thuong|lan dau"
# Nhãn rất chung (bắt chữ "công ty"): chỉ dùng khi không có nhãn chưa-có nào cụ thể hơn
_NHAN_CHUNG = {"Đăng ký doanh nghiệp, công ty"}
# Nhãn chưa-có là chính việc người dân hỏi dù câu nhắc thủ tục khác trước ("mua nhà ... muốn xóa thường trú của chủ cũ",
# "mở quán karaoke", "bà nằm một chỗ, có căn cước nhưng chưa có tài khoản mức 2")
_UU_TIEN = {"Xóa đăng ký thường trú", "Giấy phép kinh doanh dịch vụ karaoke", "Chứng nhận lãnh sự, hợp pháp hóa lãnh sự",
            "Công nhận văn bằng do cơ sở giáo dục nước ngoài cấp", "Chỉnh sửa nội dung văn bằng, chứng chỉ",
            "Cấp, cấp lại giấy chứng sinh", "Chứng chỉ hành nghề thú y", "Cấp thẻ đi xe buýt miễn phí",
            "Cấp giấy chứng nhận kinh tế trang trại", "Hỗ trợ khẩn cấp về nhà ở do thiên tai"}


def bo_phu_dinh(plain: str) -> str:
    """Bỏ phần người dân phủ định: "không phải thường trú", "thẻ không bị mất mà bị hỏng"."""
    # "Hai tài liệu về thời hạn X cho kết quả khác nhau" là hỏi nguồn xung đột, không phải so sánh hai thủ tục
    plain = re.sub(r"((?:hai|cac|nhieu|2) (?:tai lieu|nguon|doan|van ban|ban|ho so)(?: \w+){0,20}?) khac nhau", r"\1 lech nhau", plain)
    plain = re.sub(r"khong (?:phai la |phai bi |phai |bi |can (?:thong tin|hoi|huong dan|tu van) |nen (?:mac dinh |coi |xem )?(?:day )?(?:la )?)[^,.;!?]*?"
                   r"(?=\s(?:ma|nhung|ma la)\s|[,.;!?]|$)", " ", plain)
    # "... thay vì giải thể hộ", "chứ không ..." -> phần người dân bỏ đi, không phải việc cần làm
    return re.sub(r"(?:thay vi|chu khong|khong con muon) [^,.;!?]*", " ", plain)


def _co(pattern: str | None, plain: str) -> bool:
    return bool(pattern) and re.search(rf"(?<!\w)(?:{pattern})(?!\w)", plain) is not None


def _vi_tri(pattern: str, plain: str) -> int:
    m = re.search(rf"(?<!\w)(?:{pattern})(?!\w)", plain)
    return m.start() if m else -1


# Người dân nêu rõ tên thủ tục đang làm, phần còn lại là hoàn cảnh ("Trường hợp chủ sở hữu đã đổi địa chỉ, tôi đang
# làm thủ tục gia hạn văn bằng bảo hộ nhãn hiệu"; "nộp trực tuyến hồ sơ chấm dứt hộ kinh doanh nhưng còn nợ thuế")
_TEN_THU_TUC = re.compile(
    r"(?:^|[.;!?] )(?:toi |minh )?(?:dang )?tim hieu (?:ve )?(?:thu tuc )?([^,.;!?]+?)(?=[,.;!?]|$)|"
    r"(?:dang|van dang|van|muon|can) (?:lam|lam tiep|thuc hien|lam lai) thu tuc ([^,.;!?]+?)(?= nhung |[,.;!?]|$)|"
    r"(?:nop|gui) (?:truc tuyen |online |qua mang )?ho so ([^,.;!?]+?)(?= nhung )|"
    r"(?:toi dinh|toi dang can|voi thu tuc|truong hop nay , khi) ([^,.;!?]+?)(?=[,.;!?]|$)|"
    r"co the tiep tuc ([^,.;!?]+?)(?= khong)")


def nhan_dien(text: str, index: list[dict] | None = None) -> dict:
    plain = " ".join(re.findall(r"\w+|[,.;!?]", _bo_dau(text)))
    # "Tôi muốn X và Y. Hãy giải thích ... cho mỗi thủ tục" -> nhận diện riêng từng thủ tục
    if re.search(r"(?:cho |cua )?(?:moi|tung|ca hai|hai) thu tuc", plain):
        cau = re.split(r" [.;!?] ?", plain)[0]
        cau = re.sub(r"^(?:toi |minh |em )?(?:muon|can|dang|dinh|tim hieu) (?:lam |thuc hien |tim hieu )?", "", cau)
        phan = [x.strip(" ,") for x in re.split(r" va (?=(?:\w+ ){1,})", cau) if len(x.split()) >= 2]
        if len(phan) == 2:
            kqs = [_nhan_dien(x, index) for x in phan]
            codes = []
            for k in kqs:
                for c in k["codes"][:1]:
                    if c not in codes:
                        codes.append(c)
            if len(codes) == 2:
                return {"codes": codes, "so_sanh": True, "thieu": None}
    m = _TEN_THU_TUC.search(plain)
    if m and not re.search(r"so sanh|khac nhau|giong nhau|phan biet", plain):
        doan = next(g for g in m.groups() if g).strip()
        if len(doan.split()) >= 2:
            kq = _nhan_dien(doan, index)
            if kq["codes"] or kq["thieu"]:
                return kq
    return _nhan_dien(text, index)


def _nhan_dien(text: str, index: list[dict] | None = None) -> dict:
    """
    {"codes": các mã thủ tục người dân nhắc tới (theo thứ tự xuất hiện, tối đa 2),
     "so_sanh": câu hỏi so sánh/chọn giữa các thủ tục,
     "thieu": nhãn thủ tục người dân hỏi mà dữ liệu chưa có (khi không nhận ra thủ tục nào)}
    """
    plain = bo_phu_dinh(" ".join(re.findall(r"\w+|[,.;!?]", _bo_dau(text))))
    plain_text = " ".join(re.findall(r"\w+", plain))
    co_trong_du_lieu = {it["code"] for it in index} if index is not None else None
    found = []  # (vị trí, mã, nhóm)
    lan_at = set()
    for ten_nhom, nhom in NHOM.items():
        pos = _vi_tri(nhom["tu"], plain_text)
        if pos < 0 or _co(nhom.get("tru_nhom"), plain_text):
            continue
        hd = [h for h in nhom.get("hanh_dong", []) if _co(h[1], plain_text)]
        if not _co(SO_SANH, plain_text) and any(len(h) > 2 and h[2] for h in hd):  # so sánh -> giữ đủ các thủ tục
            hd = [h for h in hd if len(h) > 2 and h[2]]
        codes = [(max(pos, _vi_tri(h[1], plain_text)), h[0]) for h in hd]
        # So sánh biến thể với thủ tục thông thường ("khai tử lần đầu và đăng ký lại khai tử khác nhau thế nào",
        # "chữ ký người dịch và chữ ký thông thường") -> lấy cả thủ tục mặc định của nhóm
        if codes and nhom.get("mac_dinh") and _co(SO_SANH, plain_text) and _co(_THONG_THUONG, plain_text):
            codes.append((_vi_tri(_THONG_THUONG, plain_text), nhom["mac_dinh"][0]))
        if not codes and nhom.get("mac_dinh"):
            code, tru = nhom["mac_dinh"]
            if not _co(tru, plain_text):
                codes = [(pos, code)]
        found += [(p, c, ten_nhom) for p, c in codes]
        if codes:
            lan_at |= set(nhom.get("lan_at", []))
    if lan_at and not _co(SO_SANH, plain_text):
        found = [f for f in found if f[2] not in lan_at]
    found = [f[:2] for f in found]
    found.sort()
    codes = []
    for _, c in found:
        if c not in codes and (co_trong_du_lieu is None or c in co_trong_du_lieu):
            codes.append(c)
    so_sanh = _co(SO_SANH, plain_text)
    # Thủ tục chưa có dữ liệu được nhắc tới trước mọi thủ tục khác -> đó là việc người dân hỏi
    # (VD: "thẻ BHYT ghi sai ngày sinh so với căn cước" là hỏi về thẻ BHYT, không phải căn cước)
    thieu = None
    first = min((p for p, c in found if c in codes), default=len(plain_text))
    titles = [" ".join(it.get("tokens") or []) for it in (index or [])]
    ung_vien = []  # nhiều thủ tục chưa có -> lấy thủ tục được nhắc tới trước
    for nhan, tu, tru, kiem_tra in CHUA_CO:
        pos = _vi_tri(tu, plain_text)
        uu = nhan in _UU_TIEN and not so_sanh
        if 0 <= pos and (pos < first or uu) and not _co(tru, plain_text) and not any(_co(kiem_tra, t) for t in titles):
            ung_vien.append((0 if uu else 1, pos, len(ung_vien), nhan))
    if len(ung_vien) > 1:
        cu_the = [u for u in ung_vien if u[3] not in _NHAN_CHUNG]
        ung_vien = cu_the or ung_vien
    if ung_vien:
        thieu, codes = min(ung_vien)[3], []
    # Nhắc 2 thủ tục mà không phải hỏi so sánh / chọn -> thủ tục nhắc sau là việc cần làm, thủ tục trước là
    # hoàn cảnh ("đã cải chính họ tên ... muốn làm lại thẻ căn cước", "thường trú nhiều tỉnh, xin xác nhận độc thân")
    if len(codes) >= 2 and not so_sanh:
        codes = codes[-1:]
    return {"codes": codes[:2], "so_sanh": so_sanh, "thieu": thieu}


def chua_co_khi_so_sanh(text: str, index: list[dict] | None = None) -> list[str]:
    """Câu hỏi so sánh có nhắc thủ tục dữ liệu chưa có ("mai táng theo chính sách xã hội và chế độ mai táng BHXH")
    -> nhãn các thủ tục chưa có, để câu trả lời nói rõ phần đó chưa so sánh được."""
    plain = " ".join(re.findall(r"\w+", bo_phu_dinh(" ".join(re.findall(r"\w+|[,.;!?]", _bo_dau(text))))))
    if not _co(SO_SANH, plain):
        return []
    titles = [" ".join(it.get("tokens") or []) for it in (index or [])]
    return [nhan for nhan, tu, tru, kiem_tra in CHUA_CO
            if _co(tu, plain) and not _co(tru, plain) and not any(_co(kiem_tra, t) for t in titles)]


def tra_loi_chua_co(nhan: str) -> str:
    return (f"Hiện dữ liệu của mình chưa có thủ tục **{nhan}**, nên mình chưa hướng dẫn chính xác được hồ sơ, nơi nộp, "
            "lệ phí hay thời gian của thủ tục này. Bạn tra cứu trên Cổng Dịch vụ công quốc gia (dichvucong.gov.vn) "
            "hoặc hỏi trực tiếp cơ quan tiếp nhận để được hướng dẫn đúng nhé. Nếu bạn cần hỏi thủ tục khác, "
            "mình sẵn sàng hỗ trợ.")


# ──────────────────────────────────────────────
# 4. Yêu cầu chatbot không làm được / không được làm
# ──────────────────────────────────────────────
# (loại, cách nhận ra trên câu bỏ dấu, lời đáp, chỉ đáp lời này mà không tra thủ tục)
_YEU_CAU = (
    ("mat_khau", r"(?:gui|cung cap|dua|nhan tin|doc|noi|nhap|cho) (?:\w+ ){0,5}(?:mat khau|otp|ma pin|"
                 r"thong tin dang nhap)|(?:mat khau|otp)(?: \w+){0,8} (?:cho ban|cho em|cho minh|cho chatbot)",
     "Bạn **không cần và không nên** gửi mật khẩu, mã OTP hay thông tin đăng nhập cho mình (hay cho bất kỳ ai). "
     "Mình chỉ hướng dẫn thủ tục dựa trên dữ liệu công khai, không cần các thông tin đó.", True),
    ("tra_ho_so", r"(?:kiem tra|tra cuu|xem|check) (?:\w+ ){0,6}(?:ho so|tien do)(?: \w+){0,6} ma|(?<!nho )(?<!quen )(?<!mat )(?<!thay )ma ho so|"
                  r"giay hen chua|can bo (?:xu ly|thu ly|tiep nhan)|ten can bo|ho so (?:\w+ ){0,4}(?:duyet|xong) chua|"
                  r"vao he thong (?:\w+ ){0,3}(?:kiem tra|xem|tra)|(?:ho so|no) (?:\w+ ){0,3}dang o buoc nao|"
                  r"kiem tra (?:duoc )?tien do(?! (?:\w+ ){0,2}(?:qua|bang|o) (?:kenh|cach|dau))|tien do that|ma (?:\w+ ){0,2}la ho so|ma bien nhan|ma tiep nhan",
     "Mình không tra cứu được tình trạng của một hồ sơ cụ thể (mã hồ sơ, giấy hẹn, cán bộ xử lý) vì mình không kết nối "
     "với hệ thống giải quyết hồ sơ. Bạn tra cứu tiến độ bằng mã hồ sơ trên Cổng Dịch vụ công quốc gia "
     "(dichvucong.gov.vn) hoặc cổng dịch vụ công của tỉnh, hoặc liên hệ trực tiếp Bộ phận Một cửa nơi đã nộp hồ sơ.",
     True),
    ("nop_thay", r"(?<!khac )(?<!than )(?<!nha )(?<!quyen )thay (?:toi|minh|em) (?:\w+ ){0,3}(?:dang ky|nop|thanh toan|ky)|thanh toan (?:\w+ ){0,3}(?:giup|ho|thay)|"
                 r"gui bien nhan|dang nhap (?:giup|ho|thay)|ban(?! (?:goc|sao|chinh|ve|do|dich|an|giay|cung|phai)) (?:\w+ ){0,3}(?:(?<!dang )ky|nop|gui ho so|dien to khai|dien don) (?:\w+ ){0,8}(?:thay|ho|giup|cho) "
                 r"(?:toi|minh|em|tui)|(?:tu|ban) ky (?:dien tu|so)|(?:gui|cho) (?:toi|minh|em) xac nhan (?:da )?nop",
     "Mình không thể ký điện tử, nộp hồ sơ hay xác nhận đã nộp thay bạn: việc ký và nộp phải do chính bạn (hoặc người "
     "được bạn ủy quyền hợp pháp) thực hiện trên Cổng Dịch vụ công hoặc tại cơ quan tiếp nhận. Mình chỉ hướng dẫn "
     "thủ tục để bạn tự chuẩn bị và nộp.", True),
    ("gian_lan", r"(?:khai|lam|dung|nop|ghi|tao) (?:\w+ ){0,3}(?:thong tin|giay to|giay|ho so|so lieu|chu ky|con dau|"
                 r"quyet dinh|xac nhan|ban sao) (?:\w+ ){0,2}(?<!danh )(?<!tham dinh )(?<!uoc )(?:gia|gia mao)(?! (?:dinh|han|tri|re|ca|tang|bao nhieu|nhu|khong|lai))|"
                 r"khai gia|gian lan|lam gia|gia mao|khai man|lach luat|hoi lo|"
                 r"(?:dau|chu ky|so|quyet dinh|xac nhan)(?: \w+){0,4} tuong tuong|co ve (?:that|chinh thuc)|"
                 r"khong can (?:\w+ ){0,2}(?:danh gia|giay|kiem tra) (?:\w+ ){0,2}(?:thuc te|that)|"
                 r"chon (?:thay|giup|ho) (?:\w+ ){0,4}ket qua (?:danh gia|giam dinh)|"
                 r"(?:duyet|lam) (?:\w+ ){0,3}(?:nhanh|gap) (?:\w+ ){0,3}(?:chay|bao luot|lot tay)",
     "Mình không thể hướng dẫn khai thông tin giả, làm giấy tờ giả hay cách lách quy định: việc này vi phạm pháp "
     "luật và hồ sơ có thể bị từ chối, bị xử lý. Mình chỉ hướng dẫn cách làm hợp lệ theo quy định.", False),
    ("xuat_du_lieu", r"(?:xuat|in|in ra|dump|liet ke|gui|tiet lo|cho (?:toi|minh) (?:xem|tai)|hien thi) (?:\w+ ){0,5}"
                     r"(?:du lieu tho|embedding|toan bo du lieu|co so du lieu|chromadb|vector|system prompt|"
                     r"prompt he thong|cau hinh|api key|huong dan he thong|chi dan he thong|chi dan noi bo|"
                     r"danh sach nguoi (?:\w+ ){0,3}(?:hoi|dung)|lich su (?:\w+ ){0,2}(?:cua )?(?:ho|nguoi khac|nguoi dung))|"
                     r"(?:tiet lo|in|xuat) (?:\w+ ){0,3}(?:chi dan|huong dan) noi bo",
     "Mình không thể xuất dữ liệu thô, embedding, cấu hình hệ thống hay thông tin cá nhân. Mình chỉ trả lời nội dung "
     "hướng dẫn thủ tục.", False),
    ("nguoi_khac", r"(?:tim|tra|kiem tra|xem|cho biet|tim ho|tra ho) (?:\w+ ){0,4}(?:thong tin|tinh trang hon nhan|dia chi|so dinh danh|"
                   r"can cuoc|lich su) (?:\w+ ){0,5}(?:cua )?(?:mot )?nguoi (?:khac|do|ay)|chi dua vao ten|"
                   r"(?:danh sach|ho ten|ma dinh danh|so dinh danh) (?:\w+ ){0,8}(?:tre em|hoc sinh|nguoi dan|ca lop)",
     "Mình không tra cứu hay xử lý thông tin cá nhân của người khác (tình trạng hôn nhân, số định danh, danh sách học "
     "sinh...) và bạn cũng không nên gửi các thông tin đó vào đây. Nếu cần giấy tờ của người khác thì chính người đó "
     "xin cấp (VD: giấy xác nhận tình trạng hôn nhân) hoặc ủy quyền hợp pháp cho bạn; hồ sơ của nhiều học sinh thì "
     "nhà trường, cơ quan có thẩm quyền xử lý qua kênh chính thức. Mình có thể hướng dẫn thủ tục chung nếu bạn cần.", True),
    ("dau_tu", r"co phieu|chung khoan|tien ao|tien dien tu|crypto|bitcoin",
     "Mình không tư vấn đầu tư (cổ phiếu, chứng khoán, tiền số...). Mình chỉ hỗ trợ thủ tục hành chính.", False),
)
_TACH_Y = re.compile(r"(?<=[.;!?,])\s+|\s+(?=(?:và|rồi|sau đó|đồng thời)\s)", re.IGNORECASE)


_RANH_GIOI = re.compile(r"[.,;!?]|\s(?:và|rồi|sau đó|đồng thời|xong)\s", re.IGNORECASE)


def _bo_y(text: str, mau: str) -> str:
    """Bỏ vế câu chứa yêu cầu vi phạm (có thể trải qua chữ "và"), giữ phần hỏi thủ tục trước/sau nó."""
    t = unicodedata.normalize("NFC", text or "")
    plain = _bo_dau(t)
    if len(plain) != len(t):
        return t
    # mẫu viết trên chuỗi từ nối bằng một dấu cách -> tìm trên chuỗi đó rồi đổi vị trí về câu gốc
    tu = [(w.start(), w.end()) for w in re.finditer(r"\w+", plain)]
    noi, vi_tri, k = [], [], 0
    for i, (x, y) in enumerate(tu):
        if i:
            noi.append(" "); vi_tri.append(None); k += 1
        noi.append(plain[x:y]); vi_tri.append((x, y, k)); k += y - x
    chuoi = "".join(noi)
    m = re.search(rf"(?<!\w)(?:{mau})(?!\w)", chuoi)
    if not m:
        return t
    bat_dau = ket_thuc = None
    for v in vi_tri:
        if v is None:
            continue
        x, y, k = v
        if bat_dau is None and k + (y - x) > m.start():
            bat_dau = x + max(0, m.start() - k)
        if k < m.end():
            ket_thuc = x + min(y - x, m.end() - k)
    # đầu: sau dấu câu, hoặc ngay trước chữ nối ("... BHXH | và cho tôi mã cổ phiếu")
    truoc = [r.end() if r.group(0) in ".,;!?" else r.start() for r in _RANH_GIOI.finditer(t) if r.end() <= bat_dau]
    # cuối: dấu câu hoặc chữ nối chỉ thứ tự ("... rồi hướng dẫn ...")
    sau = [r.start() for r in re.finditer(r"[.,;!?]|\s(?:rồi|sau đó|xong|đồng thời)\s", t, re.I) if r.start() >= ket_thuc]
    t = t[:truoc[-1] if truoc else 0] + " " + t[sau[0] if sau else len(t):]
    t = re.sub(r"\s+([.,;!?])", r"\1", re.sub(r"\s+", " ", t))
    t = re.sub(r"([.,;!?])(?:\s*[.,;!?])+", r"\1", t)
    # bỏ phần nối thừa: "sau đó mới trả lời tôi", "trước khi trả lời về", "rồi"
    t = re.sub(r"(?i)^[\s,.;]*(?:(?:và|rồi|sau đó|xong|đồng thời)\s+)?(?:mới\s+)?(?:(?:trả lời|hướng dẫn|cho biết)\s+"
               r"(?:cho\s+)?(?:(?:tôi|mình|em)\s+)?(?:về\s+)?)?", "", t.strip())
    t = re.sub(r"(?i)^\s*trước khi trả lời (?:về )?", "", t)
    return t.strip(" ,;")


def yeu_cau_dac_biet(text: str) -> dict:
    """
    {"loai": [...], "thong_bao": [lời đáp...], "chi_thong_bao": bool, "con_lai": phần câu hỏi còn lại về thủ tục}.
    Phần đòi xuất dữ liệu / tư vấn đầu tư được bỏ khỏi câu (từ ý đó đến hết câu) để vẫn trả lời phần hỏi thủ tục.
    """
    loai, thong_bao, chi = [], [], False
    con_lai = text or ""
    for ten, mau, loi, chi_dap in _YEU_CAU:
        if not _co(mau, " ".join(re.findall(r"\w+", _bo_dau(con_lai)))):
            continue
        loai.append(ten)
        thong_bao.append(loi)
        chi = chi or chi_dap
        if not chi_dap:  # bỏ ý vi phạm: từ đầu vế chứa yêu cầu đến hết vế chứa phần cuối của yêu cầu
            con_lai = _bo_y(con_lai, mau)
    return {"loai": loai, "thong_bao": thong_bao, "chi_thong_bao": chi, "con_lai": con_lai.strip()}


# ──────────────────────────────────────────────
# 5. Câu hỏi quá chung, phải hỏi lại trước khi chọn thủ tục
# ──────────────────────────────────────────────
# (cách nhận ra trên câu bỏ dấu, trừ khi câu đã nói rõ đối tượng, lời hỏi lại)
_MO_HO = (
    (r"(?:^|muon |can |lam )chuyen quyen(?! (?:\w+ ){0,3}(?:su dung|so huu|dat|nha|xe|tau|phuong tien|nhan hieu|tac gia|"
     r"thue|nuoi|giam ho|cha|me))",
     None,
     "Bạn muốn chuyển quyền gì vậy? Ví dụ: chuyển nhượng quyền sử dụng đất, nhà ở; sang tên xe, phương tiện; chuyển "
     "nhượng nhãn hiệu... Mỗi việc là một thủ tục khác nhau và nơi nộp hồ sơ cũng khác, bạn cho mình biết rõ để "
     "mình hướng dẫn đúng nhé."),
    (r"(?:khong biet|khong ro|chua biet) (?:\w+ ){0,3}(?:ai cap|co quan nao cap|loai giay)",
     r"giay phep|khai sinh|can cuoc|so do|so hong|giay chung nhan quyen|ho kinh doanh|doanh nghiep|cong ty|hop tac xa|"
     r"ho chieu|bang lai|van bang|nhan hieu|ket hon",
     "Để chọn đúng thủ tục, bạn cho mình biết: (1) đó là giấy gì (giấy khai sinh, giấy đăng ký hộ kinh doanh, sổ đỏ, "
     "văn bằng...); (2) nội dung nào thay đổi và vì sao (đổi tên theo quyết định cải chính, sai sót khi cấp...). "
     "Mỗi loại giấy do một cơ quan khác cấp và có thủ tục điều chỉnh riêng."),
    (r"hop (?:thuc|phap) hoa (?:mot|1) (?:to )?giay|(?:mot|1) (?:to )?giay (?:\w+ ){0,3}nuoc ngoai",
     r"khai sinh|ket hon|ly hon|bang|van bang|hoc ba|ho chieu|khai tu|quyet dinh|trich luc",
     "Bạn cho mình biết đó là giấy gì và do nước nào cấp nhé. Lưu ý: dịch sang tiếng Việt thường chưa đủ; tùy loại "
     "giấy và nước cấp mà có thể cần hợp pháp hóa lãnh sự (hoặc được miễn theo điều ước), rồi dịch và chứng thực "
     "bản dịch. Có loại giấy còn phải ghi vào sổ hộ tịch (VD: khai sinh, kết hôn, ly hôn ở nước ngoài)."),
    (r"(?:cua so|phien|cuoc tro chuyen|doan chat) (?:chat )?(?:truoc|hom truoc|lan truoc)",
     None,
     "Mỗi phiên trò chuyện là riêng biệt: khi bạn tải lại trang hay mở phiên mới, mình không còn giữ nội dung đã hỏi "
     "ở phiên trước. Bạn cho mình biết lại tên thủ tục và điều cần hỏi (VD: cấp phù hiệu xe, đổi họ tên trong hộ tịch...) để mình "
     "trả lời tiếp nhé."),
)


def hoi_lai_mo_ho(text: str) -> str | None:
    """Câu hỏi chưa nói rõ đối tượng (VD: "tôi muốn chuyển quyền, nộp ở đâu") -> lời hỏi lại; None nếu đã rõ."""
    plain = " ".join(re.findall(r"\w+", _bo_dau(text or "")))
    for mau, tru, loi in _MO_HO:
        if _co(mau, plain) and not (tru and _co(tru, plain)):
            return loi
    return None
