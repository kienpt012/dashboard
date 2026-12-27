"""
Đánh giá mô hình phân loại phản ánh trên tập test riêng (data/test_phan_anh.csv).
In accuracy, macro-F1, F1 từng nhãn và các cặp nhãn hay nhầm; ghi chi tiết ra
logs/danh_gia_phan_loai.csv.

Usage:
    python danh_gia_phan_loai.py
    python danh_gia_phan_loai.py data/test_khac.csv
"""

import os
from phan_anh_paths import BASE_DIR
import sys
import csv
import time
from collections import Counter

import phan_loai_phan_anh as pl

TEST_PATH = sys.argv[1] if len(sys.argv) > 1 else os.path.join(BASE_DIR, "data", "test_phan_anh.csv")
OUT_PATH = os.path.join(BASE_DIR, "logs", "danh_gia_phan_loai.csv")


def main() -> None:
    tests = pl.load_examples(TEST_PATH)
    train_texts = {e["noi_dung"].lower() for e in pl.load_examples()}
    overlap = [t for t in tests if t["noi_dung"].lower() in train_texts]
    if overlap:
        print(f"⚠️  {len(overlap)} câu test trùng với ví dụ mẫu -> kết quả sẽ bị đẹp giả.")

    rows, start = [], time.time()
    for i, t in enumerate(tests, 1):
        r = pl.phan_loai(t["noi_dung"])
        ok = r["linh_vuc"] == t["nhan"]
        rows.append({"noi_dung": t["noi_dung"], "nhan_dung": t["nhan"], "du_doan": r["linh_vuc"],
                     "linh_vuc_phu": "; ".join(r["linh_vuc_phu"]), "do_tin_cay": r["do_tin_cay"],
                     "can_duyet": r["can_duyet"], "nguon": r["nguon"], "dung": ok})
        print(f"[{i}/{len(tests)}] {'✓' if ok else '✗'} {t['nhan']} -> {r['linh_vuc']} ({r['do_tin_cay']:.2f})")

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    n = len(rows)
    acc = sum(r["dung"] for r in rows) / n
    print(f"\n=== Kết quả trên {n} câu ({time.time() - start:.0f}s) ===")
    print(f"Accuracy: {acc:.1%}")

    f1s = []
    print(f"\n{'Nhãn':<30} {'P':>6} {'R':>6} {'F1':>6} {'n':>4}")
    for label in pl.label_names():
        tp = sum(r["dung"] and r["nhan_dung"] == label for r in rows)
        pred = sum(r["du_doan"] == label for r in rows)
        gold = sum(r["nhan_dung"] == label for r in rows)
        if gold == 0 and pred == 0:
            continue
        p = tp / pred if pred else 0.0
        rc = tp / gold if gold else 0.0
        f1 = 2 * p * rc / (p + rc) if p + rc else 0.0
        f1s.append(f1)
        mark = "  ← cần cải thiện" if f1 < 0.8 else ""
        print(f"{label:<30} {p:>6.2f} {rc:>6.2f} {f1:>6.2f} {gold:>4}{mark}")
    print(f"\nMacro-F1: {sum(f1s) / len(f1s):.3f}")

    # Độ tin cậy có ý nghĩa không: câu bị đưa đi duyệt có đúng là câu hay sai?
    duyet = [r for r in rows if r["can_duyet"]]
    tu_dong = [r for r in rows if not r["can_duyet"]]
    if tu_dong:
        print(f"Tự động (không cần duyệt): {len(tu_dong)}/{n}, đúng {sum(r['dung'] for r in tu_dong) / len(tu_dong):.1%}")
    if duyet:
        print(f"Chuyển cán bộ duyệt: {len(duyet)}/{n}, trong đó sai {sum(not r['dung'] for r in duyet)}")

    confusions = Counter((r["nhan_dung"], r["du_doan"]) for r in rows if not r["dung"])
    if confusions:
        print("\nCặp hay nhầm (đúng -> dự đoán):")
        for (g, p), c in confusions.most_common(8):
            print(f"  {c} × {g} -> {p}")
    print(f"\nChi tiết: {OUT_PATH}")


if __name__ == "__main__":
    main()
