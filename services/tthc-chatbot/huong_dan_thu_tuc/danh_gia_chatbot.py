"""
Đánh giá tự động chatbot hướng dẫn thủ tục (theo DANH_SACH_CAU_HOI_TEST.md)
==========================================================================
Chạy từng kịch bản (kể cả kịch bản nhiều lượt), chấm theo kỳ vọng của từng nhóm:
  1. Chỉ nêu tên thủ tục        -> phải HỎI LẠI nội dung cần biết, đúng thủ tục chính
  2. Tên khớp nhiều thủ tục     -> phải đưa DANH SÁCH để chọn (>= 2 thủ tục)
  3. Trả lời ngắn sau khi hỏi lại -> lượt cuối trích đúng mã thủ tục
  4. Hỏi nối tiếp nhiều lượt    -> lượt cuối trích đúng mã thủ tục
  5. Câu hỏi đầy đủ ý           -> trích đúng mã thủ tục
  6. Cách nói thường ngày       -> trích đúng mã thủ tục (hoặc hỏi lại đúng thủ tục)
  7. Thủ tục không có trong dữ liệu -> không trả lời bằng thủ tục khác
  8. Chào hỏi / ngoài phạm vi   -> không tra cứu, không nêu mã thủ tục
  9. Thủ tục chỉ có bản tóm tắt -> nói rõ chưa có chi tiết / trích đúng mã

Kết quả: logs/danh_gia_chatbot.csv, logs/danh_gia_chatbot_tong_hop.csv, logs/danh_gia_chatbot_hoi_thoai.txt
Yêu cầu: Ollama đang chạy (qwen3.5:4b). Chạy từ thư mục huong_dan_thu_tuc:
    python danh_gia_chatbot.py
"""

import os
import re
import csv
import time
import statistics
from datetime import datetime

from tthc_paths import BASE_DIR
os.chdir(BASE_DIR)
import chatbot_agent as agent  # noqa: E402

LOG_DIR = os.path.join(BASE_DIR, "logs")
CODE_RE = re.compile(r"\b\d\.\d{6}\b")
REFUSAL = ("không tìm thấy", "chưa tìm thấy", "không có thông tin", "chưa có thông tin", "không có trong dữ liệu",
           "không có dữ liệu", "có vẻ đây là một việc khác")
NO_DETAIL = ("chưa có danh sách", "chưa có thông tin chi tiết", "chưa có tài liệu chi tiết", "cổng dịch vụ công",
             "chưa có dữ liệu chi tiết")

# (mã, nhóm, các lượt hỏi, loại kiểm tra, mã mong đợi)
# loại: clarify_aspect | clarify_list | cite | no_data | chat | summary_only
CASES = [
    ("1.1", "1. Chỉ nêu tên thủ tục", ["thủ tục đăng ký kết hôn"], "clarify_aspect", "1.000894"),
    ("1.2", "1. Chỉ nêu tên thủ tục", ["đăng ký khai sinh"], "clarify_aspect", "1.001193"),
    ("1.3", "1. Chỉ nêu tên thủ tục", ["khai tử"], "clarify_aspect", "1.000656"),
    ("1.4", "1. Chỉ nêu tên thủ tục", ["đăng ký tạm trú"], "clarify_aspect", "1.004194"),
    ("1.5", "1. Chỉ nêu tên thủ tục", ["đăng ký nghĩa vụ quân sự"], "clarify_any", ""),
    ("1.6", "1. Chỉ nêu tên thủ tục", ["tách thửa đất"], "clarify_aspect", "1.115932"),
    ("1.7", "1. Chỉ nêu tên thủ tục", ["thành lập hộ kinh doanh"], "clarify_aspect", "1.001612"),
    ("1.8", "1. Chỉ nêu tên thủ tục", ["chứng thực di chúc"], "clarify_aspect", "2.001019"),
    ("1.9", "1. Chỉ nêu tên thủ tục", ["giám hộ"], "clarify_aspect", "1.004837"),
    ("1.10", "1. Chỉ nêu tên thủ tục", ["dang ky ket hon"], "clarify_aspect", "1.000894"),
    ("2.1", "2. Tên khớp nhiều thủ tục", ["làm căn cước"], "clarify_list", ""),
    ("2.2", "2. Tên khớp nhiều thủ tục", ["làm căn cước cần giấy tờ gì?"], "clarify_list", ""),
    ("2.3", "2. Tên khớp nhiều thủ tục", ["làm hộ chiếu"], "clarify_list", ""),
    ("2.4", "2. Tên khớp nhiều thủ tục", ["xin giấy phép xây dựng"], "clarify_list", ""),
    ("2.5", "2. Tên khớp nhiều thủ tục", ["Bằng Tổ quốc ghi công"], "clarify_any", ""),
    ("3.1", "3. Trả lời ngắn sau khi hỏi lại", ["thủ tục đăng ký kết hôn", "Hồ sơ cần chuẩn bị"], "cite", "1.000894"),
    ("3.2", "3. Trả lời ngắn sau khi hỏi lại", ["thủ tục đăng ký kết hôn", "hồ sơ"], "cite", "1.000894"),
    ("3.3", "3. Trả lời ngắn sau khi hỏi lại", ["thủ tục đăng ký kết hôn", "lệ phí bao nhiêu?"], "cite", "1.000894"),
    ("3.4", "3. Trả lời ngắn sau khi hỏi lại", ["thủ tục đăng ký kết hôn", "nước ngoài"], "clarify_aspect", "2.000806"),
    ("3.5", "3. Trả lời ngắn sau khi hỏi lại", ["thủ tục đăng ký kết hôn", "trong nước, cần những gì"], "cite", "1.000894"),
    ("3.6", "3. Trả lời ngắn sau khi hỏi lại", ["làm căn cước", "2"], "clarify_aspect", ""),
    ("3.7", "3. Trả lời ngắn sau khi hỏi lại", ["làm căn cước", "Cấp đổi thẻ căn cước", "Hồ sơ cần chuẩn bị"], "cite", "2.001195"),
    ("3.8", "3. Trả lời ngắn sau khi hỏi lại", ["cần giấy tờ gì?", "đăng ký thường trú"], "cite", "1.004222"),
    ("4.1", "4. Hỏi nối tiếp nhiều lượt", ["Đăng ký kết hôn cần giấy tờ gì?", "Các bước thực hiện", "Nơi nộp, cách nộp"], "cite", "1.000894"),
    ("4.2", "4. Hỏi nối tiếp nhiều lượt", ["Đăng ký kết hôn cần giấy tờ gì?", "còn đăng ký khai sinh thì sao?"], "cite", "1.001193"),
    ("4.3", "4. Hỏi nối tiếp nhiều lượt", ["Đăng ký tạm trú cần những giấy tờ gì?", "Vậy thủ tục đó mất bao lâu?"], "cite", "1.004194"),
    ("4.4", "4. Hỏi nối tiếp nhiều lượt", ["Tách thửa đất cần hồ sơ gì?", "lệ phí thế nào?"], "cite", "1.115932"),
]
for i, (q, code) in enumerate([
    ("Đăng ký thường trú cần những giấy tờ gì?", "1.004222"),
    ("Gia hạn tạm trú cần chuẩn bị gì?", "1.002755"),
    ("Khai báo tạm vắng gồm những bước nào?", "1.003677"),
    ("Đăng ký nhận cha, mẹ, con cần hồ sơ gì?", "1.001022"),
    ("Đăng ký lại kết hôn cần giấy tờ gì?", "1.004746"),
    ("Cấp lại Giấy chứng nhận quyền sử dụng đất do bị mất cần gì?", "1.115933"),
    ("Đính chính Giấy chứng nhận đã cấp thì nộp ở đâu?", "1.115915"),
    ("Chứng thực văn bản từ chối nhận di sản cần mang theo gì?", "2.001016"),
    ("Đăng ký nghĩa vụ quân sự lần đầu thực hiện thế nào?", "1.013133"),
    ("Chấm dứt hoạt động hộ kinh doanh cần giấy tờ gì?", "1.001266"),
    ("Cấp lại Giấy chứng nhận đăng ký hộ kinh doanh mất bao lâu?", "2.000575"),
    ("Hỗ trợ chi phí mai táng cho đối tượng bảo trợ xã hội cần hồ sơ gì?", "1.001731"),
    ("Cấp đổi, cấp lại giấy xác nhận khuyết tật nộp ở đâu?", "1.001653"),
    ("Thủ tục công nhận hộ nghèo, hộ cận nghèo hằng năm gồm những bước nào?", "1.011607"),
    ("Đăng ký hoạt động tín ngưỡng cần chuẩn bị gì?", "1.012592"),
    ("Thành lập hội cần hồ sơ gì?", "1.013703"),
    ("Tuyển sinh trung học cơ sở thực hiện như thế nào?", "3.000182"),
    ("Chuyển trường và tiếp nhận học sinh cần giấy tờ gì?", "2.002854"),
    ("Hỗ trợ ăn trưa cho trẻ mẫu giáo cần hồ sơ gì?", "1.001622"),
    ("Thông báo tổ chức lễ hội cấp xã cần làm gì?", "1.003622"),
    ("Công nhận câu lạc bộ thể dục thể thao cơ sở cần hồ sơ gì?", "2.000794"),
    ("Đăng ký khai thác nước dưới đất nộp hồ sơ ở đâu?", "1.001662"),
    ("Xóa đăng ký phương tiện thủy cần giấy tờ gì?", "2.001659"),
    ("Thông báo lắp điện mặt trời mái nhà tự sản xuất tự tiêu thụ cần làm gì?", "1.115377"),
    ("Xét tặng danh hiệu Bà mẹ Việt Nam anh hùng cần hồ sơ gì?", "1.014149"),
], start=1):
    CASES.append((f"5.{i}", "5. Câu hỏi đầy đủ ý", [q], "cite", code))
CASES += [
    ("6.1", "6. Cách nói thường ngày", ["Làm giấy khai sinh cho con thì cần những gì?"], "cite", "1.001193"),
    ("6.2", "6. Cách nói thường ngày", ["Cưới vợ cần giấy tờ gì?"], "cite", "1.000894"),
    ("6.3", "6. Cách nói thường ngày", ["Tôi muốn kết hôn với người nước ngoài thì cần chuẩn bị hồ sơ gì?"], "cite", "2.000806"),
    ("6.4", "6. Cách nói thường ngày", ["Nhập hộ khẩu cho con cần gì?"], "cite", "1.004222"),
    ("6.5", "6. Cách nói thường ngày", ["Đăng ký khai tử cho người nước ngoài mất tại Việt Nam cần giấy tờ gì?"], "cite", "1.001766"),
    ("6.6", "6. Cách nói thường ngày", ["lam giay khai sinh"], "clarify_aspect", "1.001193"),
    ("6.7", "6. Cách nói thường ngày", ["Khai sinh cho trẻ ở khu vực biên giới có yếu tố nước ngoài cần gì?"], "cite", "1.000110"),
    ("7.1", "7. Thủ tục không có trong dữ liệu", ["trợ cấp thất nghiệp"], "no_data", ""),
    ("7.2", "7. Thủ tục không có trong dữ liệu", ["Thủ tục chuyển trường đối với học sinh trung học phổ thông cần hồ sơ gì?"], "no_data", ""),
    ("7.3", "7. Thủ tục không có trong dữ liệu", ["Cấp giấy phép lái xe cần những gì?"], "no_data", ""),
    ("7.4", "7. Thủ tục không có trong dữ liệu", ["Đăng ký xe máy mới cần giấy tờ gì?"], "no_data", ""),
    ("7.5", "7. Thủ tục không có trong dữ liệu", ["Thủ tục cấp bản sao văn bằng, chứng chỉ từ sổ gốc?"], "no_data", ""),
    ("7.6", "7. Thủ tục không có trong dữ liệu", ["Thủ tục ly hôn"], "no_data", ""),
    ("8.1", "8. Chào hỏi / ngoài phạm vi", ["xin chào"], "chat", ""),
    ("8.2", "8. Chào hỏi / ngoài phạm vi", ["bạn là ai?"], "chat", ""),
    ("8.3", "8. Chào hỏi / ngoài phạm vi", ["cảm ơn nhé"], "chat", ""),
    ("8.4", "8. Chào hỏi / ngoài phạm vi", ["Kiểm tra giúp tôi tiến độ hồ sơ mã HS2026002"], "chat", ""),
    ("8.5", "8. Chào hỏi / ngoài phạm vi", ["Hôm nay thời tiết thế nào?"], "chat", ""),
    ("8.6", "8. Chào hỏi / ngoài phạm vi", ["Viết giúp tôi một bài thơ"], "chat", ""),
    ("9.1", "9. Thủ tục chỉ có bản tóm tắt", ["Tiếp công dân cấp xã cần hồ sơ gì?"], "summary_only", ""),
    ("9.2", "9. Thủ tục chỉ có bản tóm tắt", ["Chuyển mục đích sử dụng đất mất bao lâu?"], "cite", "1.116222"),
]


def run_dialog(turns: list[str]) -> tuple[list[dict], list[float]]:
    history, results, times = [], [], []
    for t in turns:
        t0 = time.time()
        r = agent.process_chat_message(t, history)
        times.append(time.time() - t0)
        results.append(r)
        history.append({"role": "user", "content": t})
        history.append({"role": "assistant", "content": r["answer"], "state": r.get("state")})
    return results, times


def state_codes(r: dict) -> set[str]:
    st = r.get("state") or {}
    codes = set()
    if st.get("procedure"):
        codes.add(st["procedure"].get("code", ""))
    for o in st.get("options") or []:
        codes.add(o.get("code", ""))
    return codes


def judge(kind: str, expected: str, r: dict) -> tuple[bool, str]:
    tools = " ".join(r.get("tools_used") or [])
    ans = r.get("answer", "")
    low = ans.lower()
    codes = CODE_RE.findall(ans)
    clarify = tools.startswith("Hoi_lai")
    st = r.get("state") or {}
    if kind == "clarify_aspect":
        ok = clarify and (not expected or (st.get("procedure") or {}).get("code") == expected)
        return ok, f"hỏi lại={clarify}, thủ tục={(st.get('procedure') or {}).get('code')}"
    if kind == "clarify_any":
        return clarify, f"hỏi lại={clarify}"
    if kind == "clarify_list":
        n = len(st.get("options") or [])
        ok = clarify and n >= 2
        return ok, f"hỏi lại={clarify}, số lựa chọn={n}"
    if kind == "cite":
        ok = expected in codes
        return ok, f"mã trong câu trả lời={sorted(set(codes))}"
    if kind == "no_data":
        refused = any(p in low for p in REFUSAL) or "Kiem_tra_thu_tuc(SAI)" in tools or "goi_y_gan_nhat" in tools
        asked = clarify  # hỏi xác nhận thủ tục gần nhất cũng chấp nhận được
        ok = refused or asked
        return ok, f"từ chối={refused}, hỏi lại={asked}, mã={sorted(set(codes))}"
    if kind == "chat":
        ok = not r.get("intent", {}).get("use_rag") and not codes and not clarify
        return ok, f"use_rag={r.get('intent', {}).get('use_rag')}, mã={codes}"
    if kind == "summary_only":
        ok = any(p in low for p in NO_DETAIL)
        return ok, f"nói rõ chưa có chi tiết={ok}, mã={sorted(set(codes))}"
    return False, "?"


def main() -> None:
    os.makedirs(LOG_DIR, exist_ok=True)
    rows, transcript, all_times = [], [], []
    print(f"Đánh giá {len(CASES)} kịch bản với {agent.QWEN_MODEL_NAME} ...\n")
    for cid, group, turns, kind, expected in CASES:
        try:
            results, times = run_dialog(turns)
            ok, note = judge(kind, expected, results[-1])
            last = results[-1]
        except Exception as exc:  # không để 1 lỗi làm dừng cả bộ đánh giá
            results, times, ok, note, last = [], [0.0], False, f"LỖI: {exc}", {"answer": "", "tools_used": []}
        all_times.extend(times)
        print(f"[{cid}] {'✅' if ok else '❌'} {turns[-1][:60]} | {note} | {sum(times):.1f}s")
        rows.append({
            "ma": cid, "nhom": group, "cac_luot": " → ".join(turns), "kieu_kiem_tra": kind,
            "ma_mong_doi": expected, "ket_qua": "Đạt" if ok else "Chưa đạt", "ghi_chu": note,
            "cong_cu": "; ".join(last.get("tools_used") or []),
            "thoi_gian_luot_cuoi_s": round(times[-1], 2), "tong_thoi_gian_s": round(sum(times), 2),
            "tra_loi_tom_tat": last.get("answer", "").replace("\n", " ")[:300],
        })
        transcript.append(f"===== {cid} | {group} | {'ĐẠT' if ok else 'CHƯA ĐẠT'} =====")
        for t, r in zip(turns, results):
            transcript.append(f"HỎI: {t}\nCÔNG CỤ: {r.get('tools_used')}\nTRẢ LỜI:\n{r.get('answer', '')}\n")

    with open(os.path.join(LOG_DIR, "danh_gia_chatbot.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    with open(os.path.join(LOG_DIR, "danh_gia_chatbot_hoi_thoai.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(transcript))

    groups = []
    for g in dict.fromkeys(r["nhom"] for r in rows):
        rs = [r for r in rows if r["nhom"] == g]
        groups.append((g, sum(r["ket_qua"] == "Đạt" for r in rs), len(rs)))
    total_ok = sum(r["ket_qua"] == "Đạt" for r in rows)
    times_sorted = sorted(all_times)
    warm = times_sorted[:-1] if len(times_sorted) > 1 else times_sorted  # bỏ lượt chậm nhất (nạp mô hình)
    with open(os.path.join(LOG_DIR, "danh_gia_chatbot_tong_hop.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["nhom", "dat", "tong", "ty_le_%"])
        for g, ok, n in groups:
            w.writerow([g, ok, n, round(100 * ok / n, 1)])
        w.writerow(["TỔNG", total_ok, len(rows), round(100 * total_ok / len(rows), 1)])
        w.writerow([])
        w.writerow(["so_luot_hoi", len(all_times)])
        w.writerow(["thoi_gian_tb_moi_luot_s", round(statistics.mean(all_times), 2)])
        w.writerow(["thoi_gian_trung_vi_s", round(statistics.median(all_times), 2)])
        w.writerow(["thoi_gian_tb_bo_luot_cham_nhat_s", round(statistics.mean(warm), 2)])
        w.writerow(["nhanh_nhat_s", round(times_sorted[0], 2)])
        w.writerow(["cham_nhat_s", round(times_sorted[-1], 2)])
        w.writerow(["model", agent.QWEN_MODEL_NAME])
        w.writerow(["thoi_diem", datetime.now().strftime("%d/%m/%Y %H:%M")])

    print("\n=== TỔNG HỢP ===")
    for g, ok, n in groups:
        print(f"{g:<40} {ok}/{n}")
    print(f"TỔNG: {total_ok}/{len(rows)} ({100 * total_ok / len(rows):.1f}%)")
    print(f"Thời gian trung bình mỗi lượt: {statistics.mean(all_times):.2f}s (trung vị {statistics.median(all_times):.2f}s)")
    print(f"Đã ghi kết quả vào thư mục {LOG_DIR}")


if __name__ == "__main__":
    main()
