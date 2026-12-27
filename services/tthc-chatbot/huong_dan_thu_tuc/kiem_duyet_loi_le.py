"""
Kiểm duyệt lời lẽ trong khung chat
==================================
Nhận ra lời lẽ xúc phạm / đe dọa bằng luật (danh sách từ), không gọi LLM -> xử lý tức thì và câu xúc phạm
không bao giờ được gửi cho model.

Cách xử lý theo số lần vi phạm trong MỘT phiên chat (app.py giữ bộ đếm trong st.session_state, tải lại trang
là bộ đếm về 0 như mọi thứ khác của phiên):
    lần 1 -> nhắc nhẹ (nếu trong câu vẫn còn câu hỏi thì vẫn trả lời phần đó)
    lần 2 -> cảnh báo rõ: tiếp tục sẽ bị tạm khóa
    lần 3 trở đi -> tạm khóa ô chat KHOA_PHUT phút
    đe dọa bạo lực -> tạm khóa ngay + hướng dẫn gọi 113 khi khẩn cấp

Than phiền, bực bội về thủ tục ("thủ tục gì mà rườm rà", "chán quá", "lâu vãi") KHÔNG tính là vi phạm.
Không lưu nội dung vi phạm ra đâu cả; câu hiển thị lại trong khung chat đã được che từ xúc phạm bằng "***".
"""

import os
import re
import unicodedata

KHOA_PHUT = 5
# Che từ xúc phạm; escape dấu * để markdown không hiểu "*** ***" thành đường kẻ ngang / chữ in đậm
MAT_NA = r"\*\*\*"
# Số đường dây nóng của Trung tâm (tùy chọn): đặt biến môi trường HOTLINE_TRUNG_TAM để hiện trong thông báo
HOTLINE = os.environ.get("HOTLINE_TRUNG_TAM", "").strip()


def _bo_dau(text: str) -> str:
    text = unicodedata.normalize("NFD", text)
    return "".join(ch for ch in text if unicodedata.category(ch) != "Mn").replace("đ", "d").replace("Đ", "D")


# Cụm từ xúc phạm viết CÓ DẤU: chỉ khớp đúng chữ có dấu ("chó" khác "cho", "ngủ" khác "ngu").
_CO_DAU = (
    "đm", "đmm", "đcm", "đkm", "đcmm", "đéo", "địt", "đụ má", "đụ mẹ", "lồn", "cặc", "buồi", "đĩ",
    "đồ ngu", "thằng ngu", "con ngu", "mày ngu", "ngu như bò", "ngu như chó", "ngu vãi", "ngu si",
    "óc chó", "đồ chó", "thằng chó", "chó má", "chó chết", "mất dạy", "khốn nạn", "súc vật", "đần độn",
    "câm mồm", "im mồm", "cút đi", "cút mẹ", "mẹ mày", "bố mày", "cha mày", "tổ sư",
    "đồ rác rưởi", "đồ vô dụng", "đồ vô học", "thằng điên", "con điên", "đồ điên",
)
# Cụm viết KHÔNG DẤU: chỉ khớp khi người dùng thật sự gõ không dấu, và chỉ giữ những cụm không trùng với từ
# thường (bỏ "bo may" = bộ máy, "do ngu" = đồ ngủ, "ngu vai" = ngủ vài, "do cho" = đó cho, "dan don" = dán đơn...).
_KHONG_DAU = (
    "dm", "dmm", "dcm", "dkm", "dcmm", "vcl", "vkl", "vl", "clgt", "cmm", "loz", "lozz", "cak", "cax", "deo",
    "dit", "lon", "cac",
    "may ngu", "ngu nhu bo", "ngu nhu cho", "oc cho", "khon nan", "suc vat", "cam mom", "im mom", "cut di",
    "cho chet",
)
# "deo/dit/lon/cac" không dấu trùng nhiều từ thường ("đeo", "lớn", "các") -> chỉ tính khi đứng cạnh từ xúc phạm khác
_KHONG_DAU_YEU = {"deo", "dit", "lon", "cac", "cho chet"}

# Đe dọa bạo lực. Không dùng "giết" một mình: "giết mổ gia súc" là thủ tục thật.
_DE_DOA = (
    r"(giết|đâm|chém|đánh) (chết|mày|tụi bay|bọn bay|cán bộ|nhân viên)",
    r"giết hết|(đốt|cho nổ|nổ tung|đập phá) (trụ sở|ủy ban|uỷ ban|cơ quan|phường|xã|trung tâm)",
    r"đặt bom|khủng bố",
    r"(giet|dam|chem|danh) (chet|can bo|nhan vien)",
    r"(dot|cho no|no tung) (tru so|uy ban|co quan|trung tam)",
    r"dat bom|khung bo",
)


def _chuan_hoa(text: str) -> str:
    """Gộp dấu chấm/gạch chen giữa chữ viết tắt ("đ.m", "v-c-l") và chữ kéo dài ("nguuuu" -> "nguu")."""
    t = unicodedata.normalize("NFC", text or "")
    t = re.sub(r"(?<=\w)[.\-_*](?=\w\b)", "", t)
    return re.sub(r"(\w)\1{2,}", r"\1", t)


def _tim_cum(tokens: list[str], cum: str) -> list[tuple[int, int]]:
    words = cum.split()
    n = len(words)
    return [(i, i + n) for i in range(len(tokens) - n + 1) if tokens[i:i + n] == words]


def danh_gia(text: str) -> dict:
    """
    Trả về {"loai": "binh_thuong" | "xuc_pham" | "de_doa", "tu": [cụm bắt được],
            "da_che": câu đã thay từ xúc phạm bằng ***, "cau_sach": câu đã bỏ hẳn từ xúc phạm}.
    """
    t = _chuan_hoa(text)
    low = " ".join(re.findall(r"\w+", t.lower()))
    for p in _DE_DOA:
        m = re.search(rf"(?<!\w)(?:{p})(?!\w)", low)
        if m:
            return {"loai": "de_doa", "tu": [m.group(0)], "da_che": "*(tin nhắn đã ẩn vì có nội dung đe dọa)*",
                    "cau_sach": ""}

    spans = [m.span() for m in re.finditer(r"\w+", t)]
    tok = [t[a:b].lower() for a, b in spans]
    tok_kd = [_bo_dau(w) for w in tok]
    co_dau_cau = any(w != k for w, k in zip(tok, tok_kd))     # người dùng có gõ dấu không

    hit, tu, yeu = set(), [], []
    for cum in _CO_DAU:
        for a, b in _tim_cum(tok, cum):
            hit.update(range(a, b))
            tu.append(cum)
    for cum in _KHONG_DAU:
        for a, b in _tim_cum(tok_kd, cum):
            if not all(tok[i] == tok_kd[i] for i in range(a, b)):   # đoạn đó có dấu -> là từ thường
                continue
            if cum in _KHONG_DAU_YEU:
                yeu.append((a, b, cum))
            else:
                hit.update(range(a, b))
                tu.append(cum)
    # "ngu" đứng riêng trong câu có gõ dấu ("bot này ngu thế") -> chắc chắn không phải "ngủ"/"ngụ"
    if co_dau_cau:
        for i, w in enumerate(tok):
            if w == "ngu":
                hit.add(i)
                tu.append("ngu")
    if tu:   # từ không dấu dễ nhầm chỉ tính khi câu đã có từ xúc phạm khác
        for a, b, cum in yeu:
            hit.update(range(a, b))
            tu.append(cum)

    if not tu:
        return {"loai": "binh_thuong", "tu": [], "da_che": text, "cau_sach": text}

    da_che, sach, last = [], [], 0
    for i, (a, b) in enumerate(spans):
        da_che.append(t[last:a])
        sach.append(t[last:a])
        da_che.append(MAT_NA if i in hit else t[a:b])
        if i not in hit:
            sach.append(t[a:b])
        last = b
    da_che.append(t[last:])
    sach.append(t[last:])
    cau_sach = " ".join("".join(sach).split())
    cau_sach = re.sub(r"\s+([,.!?])", r"\1", cau_sach).strip(" ,.!?-")
    return {"loai": "xuc_pham", "tu": list(dict.fromkeys(tu)), "da_che": "".join(da_che), "cau_sach": cau_sach}


def con_cau_hoi(cau_sach: str) -> bool:
    """Sau khi bỏ từ xúc phạm, câu còn đủ nội dung để trả lời không (vd "bot ngu vl, khai sinh cần gì")."""
    return len(re.findall(r"\w+", cau_sach)) >= 3


def thong_bao(loai: str, so_lan: int, mo_khoa_luc: str = "") -> str:
    """Lời nhắc / cảnh báo theo mức vi phạm."""
    if loai == "de_doa":
        text = (f"🚫 Tin nhắn có nội dung đe dọa nên ô chat được tạm khóa {KHOA_PHUT} phút (đến **{mo_khoa_luc}**). "
                "Nếu bạn đang gặp tình huống nguy hiểm hoặc cần hỗ trợ khẩn cấp, hãy gọi **113**.")
        if HOTLINE:
            text += f" Nếu có bức xúc về việc giải quyết hồ sơ, bạn có thể gọi đường dây nóng của Trung tâm: **{HOTLINE}**."
        return text
    if so_lan <= 1:
        return ("🙏 Mình hiểu có thể bạn đang bực mình vì thủ tục, nhưng mong bạn giữ lời lẽ lịch sự để mình "
                "hỗ trợ bạn tốt hơn nhé.")
    if so_lan == 2:
        return ("⚠️ Đây là lần thứ 2 bạn dùng lời lẽ không phù hợp. Nếu tiếp tục, ô chat sẽ bị **tạm khóa "
                f"{KHOA_PHUT} phút**.")
    return (f"🚫 Ô chat được tạm khóa {KHOA_PHUT} phút vì lời lẽ không phù hợp lặp lại nhiều lần. "
            f"Bạn có thể tiếp tục hỏi lúc **{mo_khoa_luc}**.")


def can_khoa(loai: str, so_lan: int) -> bool:
    return loai == "de_doa" or (loai == "xuc_pham" and so_lan >= 3)
