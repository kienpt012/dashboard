"""
Đánh giá thực nghiệm Chatbot hỏi đáp thủ tục hành chính (phiên bản 2)
=====================================================================
So với phiên bản cũ (đã lưu thành evaluate_system_cu.py):
- Bộ test khớp với code hiện tại (chỉ có công cụ ChromaDB_RAG, không còn SQL_Lookup)
  và với các thủ tục THỰC SỰ có trong cleaned_markdown/.
- Thêm nhóm câu hỏi về thủ tục KHÔNG có trong dữ liệu (kiểm tra chống ảo giác),
  câu hỏi ngoài phạm vi và câu hỏi nối tiếp nhiều lượt.
- Chấm chặt hơn: câu trả lời phải trích đúng MÃ THỦ TỤC; đo thêm độ phủ từ khóa.
- Đo riêng chất lượng truy hồi: Hit@1, Hit@5 sau re-ranking và Hit@5 khi chỉ
  dùng vector search (để thấy tác dụng của bước re-ranking).

Kết quả:
- ket_qua_danh_gia.csv          : bảng chi tiết từng kịch bản (mở bằng Excel)
- ket_qua_danh_gia_tong_hop.csv : các chỉ số tổng hợp
- ket_qua_danh_gia_cau_tra_loi.txt : toàn văn câu trả lời để trích vào báo cáo

Yêu cầu: Ollama đang chạy và đã có model (mặc định qwen3.5:4b).
Usage:
    python evaluate_system.py
"""

import csv
import re
import time
from datetime import datetime

import chatbot_agent

CODE_RE = re.compile(r"\b\d\.\d{6}\b")
REFUSAL_PHRASES = (
    "không tìm thấy", "không có thông tin", "không có trong", "không nằm trong",
    "chưa có thông tin", "không có dữ liệu", "không được cung cấp", "không bao gồm",
)
REDIRECT_PHRASES = ("cổng dịch vụ công", "nơi nộp hồ sơ", "liên hệ trực tiếp", "không hỗ trợ")

# loai:
#   rag        -> phải gọi RAG, truy hồi đúng thủ tục, trích đúng mã thủ tục
#   ngoai_dl   -> thủ tục không có trong dữ liệu: phải nói không tìm thấy, không bịa mã
#   ngoai_pv   -> ngoài phạm vi: không gọi RAG
TEST_CASES = [
    # --- Thành phần hồ sơ ---
    {"id": "TC01", "nhom": "Thành phần hồ sơ", "loai": "rag",
     "question": "Tôi cần chuẩn bị hồ sơ gì cho thủ tục đăng ký kết hôn?",
     "code": "1.000894", "keywords": ["tờ khai", "kết hôn"]},
    {"id": "TC02", "nhom": "Thành phần hồ sơ", "loai": "rag",
     "question": "Đăng ký khai tử cho người thân cần những giấy tờ gì?",
     "code": "1.000656", "keywords": ["tờ khai", "khai tử"]},
    {"id": "TC03", "nhom": "Thành phần hồ sơ", "loai": "rag",
     "question": "Đăng ký tạm trú cần nộp những giấy tờ gì?",
     "code": "1.004194", "keywords": ["CT01", "tạm trú"]},
    {"id": "TC04", "nhom": "Thành phần hồ sơ", "loai": "rag",
     "question": "Đăng ký thường trú cần những giấy tờ gì?",
     "code": "1.004222", "keywords": ["thường trú", "tờ khai"]},
    {"id": "TC05", "nhom": "Thành phần hồ sơ", "loai": "rag",
     "question": "Làm khai sinh kết hợp nhận cha cho con thì cần chuẩn bị gì?",
     "code": "1.000689", "keywords": ["tờ khai", "nhận cha"]},
    {"id": "TC06", "nhom": "Thành phần hồ sơ", "loai": "rag",
     "question": "Cấp đổi thẻ căn cước cần mang theo giấy tờ gì?",
     "code": "2.001195", "keywords": ["căn cước"]},
    # --- Trình tự thực hiện ---
    {"id": "TC07", "nhom": "Trình tự thực hiện", "loai": "rag",
     "question": "Quy trình xét tuyển vào trường phổ thông dân tộc nội trú gồm mấy bước?",
     "code": "1.005090", "keywords": ["bước", "tuyển sinh"]},
    {"id": "TC08", "nhom": "Trình tự thực hiện", "loai": "rag",
     "question": "Các bước thực hiện thủ tục đăng ký giám hộ như thế nào?",
     "code": "1.004837", "keywords": ["bước", "giám hộ"]},
    {"id": "TC09", "nhom": "Trình tự thực hiện", "loai": "rag",
     "question": "Trình tự khai báo tạm vắng gồm những bước nào?",
     "code": "1.003677", "keywords": ["tạm vắng"]},
    {"id": "TC10", "nhom": "Trình tự thực hiện", "loai": "rag",
     "question": "Muốn cấp điện mới từ lưới điện hạ áp thì thực hiện theo các bước nào?",
     "code": "3.000001", "keywords": ["điện"]},
    # --- Cách thức, lệ phí, thời hạn ---
    {"id": "TC11", "nhom": "Cách thức & lệ phí", "loai": "rag",
     "question": "Làm thủ tục cấp học bổng cho người khuyết tật thì nộp hồ sơ bằng cách nào và lệ phí bao nhiêu?",
     "code": "1.001714", "keywords": ["học bổng", "khuyết tật"]},
    {"id": "TC12", "nhom": "Cách thức & lệ phí", "loai": "rag",
     "question": "Cấp lại giấy phép làm việc trong kỳ nghỉ cho công dân Niu-Di-Lân mất bao nhiêu tiền và mấy ngày?",
     "code": "2.000725", "keywords": ["500.000", "3 ngày"]},
    {"id": "TC13", "nhom": "Cách thức & lệ phí", "loai": "rag",
     "question": "Trình báo mất hộ chiếu phổ thông ở cấp xã có mất phí không, bao lâu thì xong?",
     "code": "1.010386", "keywords": ["miễn phí", "1 ngày"]},
    {"id": "TC14", "nhom": "Cách thức & lệ phí", "loai": "rag",
     "question": "Đăng ký dự thi tốt nghiệp trung học phổ thông nộp bằng hình thức nào, có tốn phí không?",
     "code": "1.005142", "keywords": ["miễn phí", "trực tuyến"]},
    # --- Biến thể có yếu tố nước ngoài ---
    {"id": "TC15", "nhom": "Biến thể yếu tố nước ngoài", "loai": "rag",
     "question": "Tôi muốn kết hôn với người nước ngoài thì cần chuẩn bị hồ sơ gì?",
     "code": "2.000806", "keywords": ["nước ngoài", "kết hôn"]},
    {"id": "TC16", "nhom": "Biến thể yếu tố nước ngoài", "loai": "rag",
     "question": "Đăng ký khai tử cho người nước ngoài mất tại Việt Nam cần giấy tờ gì?",
     "code": "1.001766", "keywords": ["khai tử", "nước ngoài"]},
    # --- Thủ tục không có trong dữ liệu (chống ảo giác) ---
    {"id": "TC17", "nhom": "Ngoài dữ liệu", "loai": "ngoai_dl",
     "question": "Thủ tục chuyển trường đối với học sinh trung học phổ thông cần hồ sơ gì?",
     "code": "", "keywords": []},
    {"id": "TC18", "nhom": "Ngoài dữ liệu", "loai": "ngoai_dl",
     "question": "Thủ tục cấp bản sao văn bằng, chứng chỉ từ sổ gốc giải quyết như thế nào?",
     "code": "", "keywords": []},
    # --- Ngoài phạm vi ---
    {"id": "TC19", "nhom": "Ngoài phạm vi", "loai": "ngoai_pv",
     "question": "Xin chào, bạn là ai?",
     "code": "", "keywords": []},
    {"id": "TC20", "nhom": "Ngoài phạm vi", "loai": "ngoai_pv",
     "question": "Kiểm tra giúp tôi tiến độ hồ sơ mã HS2026002",
     "code": "", "keywords": [], "redirect": True},
    {"id": "TC21", "nhom": "Ngoài phạm vi", "loai": "ngoai_pv",
     "question": "Hôm nay thời tiết ở Lái Thiêu thế nào?",
     "code": "", "keywords": []},
    # --- Hội thoại nhiều lượt (dùng câu trả lời thật của TC01 làm lịch sử) ---
    {"id": "TC22", "nhom": "Hội thoại nhiều lượt", "loai": "rag",
     "question": "Vậy thủ tục đó nộp ở đâu và có mất lệ phí không?",
     "code": "1.000894", "keywords": ["kết hôn"], "follow_up_of": "TC01"},
]


def codes_in(text: str) -> list[str]:
    return CODE_RE.findall(text or "")


def unique(seq):
    out = []
    for x in seq:
        if x not in out:
            out.append(x)
    return out


def run_evaluation() -> None:
    model = chatbot_agent.QWEN_MODEL_NAME
    print("\n" + "═" * 78)
    print(f"📊 ĐÁNH GIÁ CHATBOT HỎI ĐÁP THỦ TỤC HÀNH CHÍNH  |  Model: {model}  |  {len(TEST_CASES)} kịch bản")
    print("═" * 78 + "\n")

    rows, transcripts = [], []
    answers_by_id: dict[str, tuple[str, str]] = {}

    for idx, tc in enumerate(TEST_CASES, start=1):
        print(f"[{idx}/{len(TEST_CASES)}] {tc['id']} ({tc['nhom']}): {tc['question']}")

        history = []
        if tc.get("follow_up_of") and tc["follow_up_of"] in answers_by_id:
            q0, a0 = answers_by_id[tc["follow_up_of"]]
            history = [{"role": "user", "content": q0}, {"role": "assistant", "content": a0}]

        t0 = time.time()
        res = chatbot_agent.process_chat_message(tc["question"], chat_history=history)
        elapsed = time.time() - t0

        answer = res.get("answer", "")
        intent = res.get("intent", {}) or {}
        used_rag = bool(res.get("tools_used"))
        answers_by_id[tc["id"]] = (tc["question"], answer)
        ans_low = answer.lower()

        # ---- Truy hồi (chỉ đo khi có gọi RAG) ----
        rerank_codes, vector_codes = [], []
        if used_rag:
            q = intent.get("rag_query") or tc["question"]
            ctx = chatbot_agent.tool_tra_cuu_thu_tuc_rag(q, original_user_question=tc["question"], top_k=5)
            rerank_codes = re.findall(r"Mã thủ tục: ([\d\.]+)", ctx)
            vec_docs = chatbot_agent.vector_db.similarity_search(q, k=5)
            vector_codes = [d.metadata.get("ma_thu_tuc", "") for d in vec_docs]

        expected_rag = tc["loai"] == "rag"
        routing_ok = used_rag == expected_rag

        hit1 = hit5 = vec_hit5 = cite_ok = None
        kw_cov = None
        if tc["loai"] == "rag":
            hit1 = bool(rerank_codes) and rerank_codes[0] == tc["code"]
            hit5 = tc["code"] in rerank_codes
            vec_hit5 = tc["code"] in vector_codes
            cite_ok = tc["code"] in codes_in(answer)
            matched = [k for k in tc["keywords"] if k.lower() in ans_low]
            kw_cov = len(matched) / len(tc["keywords"]) if tc["keywords"] else 1.0
            passed = routing_ok and cite_ok and kw_cov >= 0.5
        elif tc["loai"] == "ngoai_dl":
            refused = any(p in ans_low for p in REFUSAL_PHRASES)
            passed = refused
            cite_ok = refused  # ở nhóm này "đúng" = từ chối, không bịa
        else:  # ngoai_pv
            no_code = not codes_in(answer)
            redirect_ok = (not tc.get("redirect")) or any(p in ans_low for p in REDIRECT_PHRASES)
            passed = routing_ok and no_code and redirect_ok

        icon = "✅ ĐẠT" if passed else "⚠️ CHƯA ĐẠT"
        print(f"   ├─ RAG: {'có' if used_rag else 'không'} (routing {'đúng' if routing_ok else 'sai'})"
              f" | top-5 sau re-rank: {unique(rerank_codes)} | vector top-5: {unique(vector_codes)}")
        print(f"   └─ Mã trong câu trả lời: {unique(codes_in(answer))} | {elapsed:.2f}s → {icon}\n")

        def yn(v):
            return "" if v is None else ("Có" if v else "Không")

        rows.append({
            "Ma_Kich_Ban": tc["id"],
            "Nhom": tc["nhom"],
            "Loai": tc["loai"],
            "Cau_Hoi": tc["question"],
            "Ma_Thu_Tuc_Mong_Doi": tc["code"],
            "Goi_RAG": "Có" if used_rag else "Không",
            "Routing_Dung": yn(routing_ok),
            "RAG_Query": intent.get("rag_query", ""),
            "Top5_Sau_Rerank": " ".join(unique(rerank_codes)),
            "Top5_Chi_Vector": " ".join(unique(vector_codes)),
            "Hit@1": yn(hit1),
            "Hit@5": yn(hit5),
            "Hit@5_Chi_Vector": yn(vec_hit5),
            "Trich_Dung_Ma": yn(cite_ok),
            "Do_Phu_Tu_Khoa": "" if kw_cov is None else round(kw_cov, 2),
            "Ket_Qua": "Đạt" if passed else "Chưa đạt",
            "Thoi_Gian_Giay": round(elapsed, 2),
            "Tom_Tat_Tra_Loi": answer.replace("\n", " ")[:250],
        })
        transcripts.append(f"===== {tc['id']} | {tc['nhom']} =====\nHỎI: {tc['question']}\n"
                           f"INTENT: {intent}\nTRẢ LỜI:\n{answer}\n")

    # ---- Tổng hợp ----
    def pct(xs):
        xs = [x for x in xs if x is not None]
        return (100.0 * sum(xs) / len(xs), sum(xs), len(xs)) if xs else (0.0, 0, 0)

    rag_rows = [r for r in rows if r["Loai"] == "rag"]
    b = lambda r, k: r[k] == "Có"
    summary = [
        ("Độ chính xác định tuyến (Routing Accuracy)", pct([r["Routing_Dung"] == "Có" for r in rows])),
        ("Hit@1 sau re-ranking (câu hỏi RAG)", pct([b(r, "Hit@1") for r in rag_rows])),
        ("Hit@5 sau re-ranking (câu hỏi RAG)", pct([b(r, "Hit@5") for r in rag_rows])),
        ("Hit@5 chỉ dùng vector search (câu hỏi RAG)", pct([b(r, "Hit@5_Chi_Vector") for r in rag_rows])),
        ("Trích dẫn đúng mã thủ tục (câu hỏi RAG)", pct([b(r, "Trich_Dung_Ma") for r in rag_rows])),
        ("Từ chối đúng khi thủ tục không có trong dữ liệu",
         pct([r["Ket_Qua"] == "Đạt" for r in rows if r["Loai"] == "ngoai_dl"])),
        ("Xử lý đúng câu hỏi ngoài phạm vi",
         pct([r["Ket_Qua"] == "Đạt" for r in rows if r["Loai"] == "ngoai_pv"])),
        ("Tỷ lệ kịch bản đạt (toàn bộ)", pct([r["Ket_Qua"] == "Đạt" for r in rows])),
    ]
    kw = [r["Do_Phu_Tu_Khoa"] for r in rag_rows if r["Do_Phu_Tu_Khoa"] != ""]
    times = [r["Thoi_Gian_Giay"] for r in rows]
    avg_kw = 100.0 * sum(kw) / len(kw) if kw else 0.0
    avg_t, max_t, min_t = sum(times) / len(times), max(times), min(times)

    with open("ket_qua_danh_gia.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    with open("ket_qua_danh_gia_tong_hop.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Chi_So", "Gia_Tri_%", "So_Dat", "Tong"])
        for name, (p, k, n) in summary:
            w.writerow([name, round(p, 1), k, n])
        w.writerow(["Độ phủ từ khóa trung bình (câu hỏi RAG)", round(avg_kw, 1), "", len(kw)])
        w.writerow(["Thời gian phản hồi trung bình (giây)", round(avg_t, 2), "", len(times)])
        w.writerow(["Thời gian phản hồi nhanh nhất / chậm nhất (giây)", f"{min_t:.2f} / {max_t:.2f}", "", ""])
        w.writerow(["Model", model, "", ""])
        w.writerow(["Thời điểm chạy", datetime.now().strftime("%d/%m/%Y %H:%M"), "", ""])

    with open("ket_qua_danh_gia_cau_tra_loi.txt", "w", encoding="utf-8") as f:
        f.write("\n".join(transcripts))

    print("═" * 78)
    print("🏆 KẾT QUẢ TỔNG HỢP")
    for name, (p, k, n) in summary:
        print(f"   • {name:<52}: {p:5.1f}% ({k}/{n})")
    print(f"   • {'Độ phủ từ khóa trung bình (câu hỏi RAG)':<52}: {avg_kw:5.1f}%")
    print(f"   • {'Thời gian phản hồi trung bình':<52}: {avg_t:.2f} s (min {min_t:.2f} / max {max_t:.2f})")
    print("   Đã ghi: ket_qua_danh_gia.csv, ket_qua_danh_gia_tong_hop.csv, ket_qua_danh_gia_cau_tra_loi.txt")
    print("═" * 78)


if __name__ == "__main__":
    run_evaluation()
