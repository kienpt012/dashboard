"""
Đồng bộ danh mục thủ tục từ API tthc.laithieutech.com
====================================================
- Tải toàn bộ thủ tục qua API công khai /wp-json/tthc/v1/search (không cần key).
- Lưu ảnh chụp theo ngày vào data/tthc_snapshots/ và so sánh với lần trước.
- Sinh file Markdown tóm tắt cho từng thủ tục vào cleaned_markdown/tthc_tom_tat/.

Lưu ý: API chỉ có thông tin tóm tắt (thời gian, lệ phí, QĐ công bố, link).
Thành phần hồ sơ / trình tự chi tiết nằm trên dichvucong.gov.vn (chặn truy cập tự động),
nên vẫn phải tải PDF chi tiết bằng trình duyệt.

Usage:
    python tthc_sync.py
"""

import os
from tthc_paths import BASE_DIR
import re
import json
import time
import glob
import datetime
import unicodedata
import requests
from threading import Lock

API_URL = "https://tthc.laithieutech.com/wp-json/tthc/v1/search"
PER_PAGE = 50  # API giới hạn tối đa 50 bản ghi/trang
SNAPSHOT_DIR = os.path.join(BASE_DIR, "data", "tthc_snapshots")
SUMMARY_DIR = os.path.join(BASE_DIR, "cleaned_markdown", "tthc_tom_tat")
_json_lock = Lock()

# Các trường dùng để phát hiện thay đổi giữa 2 lần đồng bộ
COMPARE_FIELDS = ("title", "resolution_time", "fee", "quyet_dinh_cong_bo", "co_quan_ban_hanh", "updated_at")

LEVEL_LABELS = {"commune": "Cấp xã/phường", "province": "Cấp tỉnh", "ministry": "Cấp bộ"}


def category_slug(category: str) -> str:
    """Tên lĩnh vực -> tên thư mục không dấu (VD: 'Hộ tịch' -> 'ho_tich')."""
    s = unicodedata.normalize("NFD", category.replace("đ", "d").replace("Đ", "D"))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn").lower()
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")[:40] or "khac"


def load_code_categories() -> dict[str, str]:
    """{mã thủ tục: lĩnh vực} theo ảnh chụp API gần nhất (rỗng nếu chưa đồng bộ lần nào)."""
    snapshot = load_latest_snapshot() or {}
    return {v["code"]: v["category"] for v in snapshot.values() if v.get("code")}


def _get_page(page: int) -> dict:
    for attempt in range(1, 4):
        try:
            resp = requests.get(
                API_URL,
                params={"page": page, "per_page": PER_PAGE},
                headers={"User-Agent": "TTHC-Chatbot-Sync/1.0"},
                timeout=30,
            )
            resp.raise_for_status()
            return resp.json()
        except Exception as exc:
            print(f"   ⚠️  Lỗi tải trang {page} (Lần {attempt}/3): {exc}")
            if attempt < 3:
                time.sleep(3)
            else:
                raise


def _normalize(item: dict) -> dict:
    """Rút gọn bản ghi API thành các trường cần dùng."""
    cf = item.get("custom_fields") or {}
    return {
        "uuid": item.get("uuid", ""),
        "code": (item.get("procedure_code") or "").strip(),
        "title": (item.get("title") or "").strip(),
        "category": item.get("category") or "",
        "level": item.get("level_code") or "",
        "resolution_time": item.get("resolution_time") or "",
        "fee": item.get("fee") or "",
        "quyet_dinh_cong_bo": cf.get("quyet_dinh_cong_bo") or "",
        "co_quan_ban_hanh": cf.get("co_quan_ban_hanh") or "",
        "aliases": item.get("aliases") or "",
        "is_frequent": bool(item.get("is_frequent")),
        "detail_url": item.get("detail_url") or "",
        "submit_url": item.get("submit_url") or "",
        "form_url": item.get("form_url") or "",
        "updated_at": item.get("updated_at") or "",
    }


def fetch_all() -> dict[str, dict]:
    """Tải toàn bộ thủ tục, trả về dict {uuid: bản ghi}. Dùng uuid vì API có mã thủ tục bị trùng."""
    items: dict[str, dict] = {}
    page = 1
    expected_total = None
    while True:
        data = _get_page(page)
        records = data.get("items")
        total, pages = int(data["total"]), int(data["pages"])
        if expected_total is None:
            expected_total = total
        if (not isinstance(records, list) or not records
                or int(data["page"]) != page or total != expected_total):
            raise RuntimeError(f"Nguồn đồng bộ trả về dữ liệu không đầy đủ ở trang {page}.")
        for raw in records:
            rec = _normalize(raw)
            if rec["uuid"]:
                items[rec["uuid"]] = rec
        if page >= pages:
            break
        page += 1
    if len(items) != expected_total:
        raise RuntimeError("Số thủ tục tải về không khớp với danh mục nguồn.")
    return items


def load_latest_snapshot() -> dict[str, dict] | None:
    return read_json(os.path.join(SNAPSHOT_DIR, "latest.json"))


def read_json(path: str) -> dict | None:
    with _json_lock:
        if not os.path.exists(path):
            return None
        with open(path, "r", encoding="utf-8") as file:
            return json.load(file)


def write_json(path: str, data: dict) -> None:
    content = json.dumps(data, ensure_ascii=False, indent=1)
    staging = path + ".tmp"
    with _json_lock:
        with open(staging, "w", encoding="utf-8") as file:
            file.write(content)
        try:
            os.replace(staging, path)
        except PermissionError:
            # Docker Desktop có thể từ chối rename đè lên file trong bind mount Windows.
            if not os.path.isfile(path):
                raise
            with open(path, "w", encoding="utf-8") as file:
                file.write(content)
            os.remove(staging)


def save_snapshot(items: dict[str, dict]) -> None:
    os.makedirs(SNAPSHOT_DIR, exist_ok=True)
    today = datetime.date.today().isoformat()
    for name in (f"{today}.json", "latest.json"):
        write_json(os.path.join(SNAPSHOT_DIR, name), items)


def diff(prev: dict[str, dict] | None, curr: dict[str, dict]) -> dict:
    """So sánh 2 ảnh chụp. Lần đầu (chưa có ảnh chụp cũ) thì mọi thủ tục đều là 'mới'."""
    prev = prev or {}
    moi = [curr[u] for u in curr if u not in prev]
    bi_go = [prev[u] for u in prev if u not in curr]
    thay_doi = []
    for u in curr:
        if u not in prev:
            continue
        changes = [
            {"truong": f, "cu": prev[u].get(f, ""), "moi": curr[u].get(f, "")}
            for f in COMPARE_FIELDS
            if prev[u].get(f, "") != curr[u].get(f, "")
        ]
        if changes:
            thay_doi.append({**curr[u], "thay_doi": changes})
    return {"moi": moi, "thay_doi": thay_doi, "bi_go": bi_go}


def summary_filename(item: dict) -> str:
    name = f"tom-tat-{item['code'] or 'khong-ma'}-{item['uuid'][:8]}.md"
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name)


def build_summary_md(item: dict) -> str:
    lines = [
        f"# {item['title']}",
        "",
        "## Thông tin chung",
        f"- **Mã thủ tục:** {item['code']}",
        f"- **Lĩnh vực:** {item['category']}",
        f"- **Cấp thực hiện:** {LEVEL_LABELS.get(item['level'], item['level'] or 'Không rõ')}",
        f"- **Thời hạn giải quyết:** {item['resolution_time'] or 'Chưa có thông tin'}",
        f"- **Phí, lệ phí:** {item['fee'] or 'Chưa có thông tin'}",
        f"- **Quyết định công bố:** {item['quyet_dinh_cong_bo'] or 'Chưa có thông tin'}",
        f"- **Cơ quan ban hành:** {item['co_quan_ban_hanh'] or 'Chưa có thông tin'}",
    ]
    if item["aliases"]:
        lines.append(f"- **Tờ khai / tên gọi khác:** {item['aliases']}")
    if item["detail_url"]:
        lines.append(f"- **Xem chi tiết thủ tục (Cổng DVC quốc gia):** {item['detail_url']}")
    if item["submit_url"]:
        lines.append(f"- **Nộp hồ sơ trực tuyến:** {item['submit_url']}")
    if item["form_url"]:
        lines.append(f"- **Mẫu tờ khai:** {item['form_url']}")
    lines += [
        "",
        f"*Nguồn: tthc.laithieutech.com – cập nhật {item['updated_at']}. "
        "Đây là thông tin tóm tắt, chưa có danh sách thành phần hồ sơ chi tiết.*",
        "",
    ]
    return "\n".join(lines)


def write_summaries(items: dict[str, dict]) -> tuple[list[str], list[str]]:
    """
    Ghi file tóm tắt cho mọi thủ tục và xóa file của thủ tục không còn trên API.
    Chỉ ghi lại khi nội dung thay đổi. Trả về (file đã ghi/đổi, file đã xóa).
    """
    os.makedirs(SUMMARY_DIR, exist_ok=True)
    written, wanted = [], set()
    for item in items.values():
        name = summary_filename(item)
        wanted.add(name)
        path = os.path.join(SUMMARY_DIR, name)
        content = build_summary_md(item)
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                if f.read() == content:
                    continue
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        written.append(path)

    removed = []
    for path in glob.glob(os.path.join(SUMMARY_DIR, "*.md")):
        if os.path.basename(path) not in wanted:
            os.remove(path)
            removed.append(path)
    return written, removed


def main() -> None:
    print("🌐 Đang tải danh mục thủ tục từ tthc.laithieutech.com ...")
    curr = fetch_all()
    changes = diff(load_latest_snapshot(), curr)
    save_snapshot(curr)
    written, removed = write_summaries(curr)
    print(f"✅ {len(curr)} thủ tục | mới: {len(changes['moi'])} | thay đổi: {len(changes['thay_doi'])} "
          f"| bị gỡ: {len(changes['bi_go'])} | file tóm tắt ghi: {len(written)}, xóa: {len(removed)}")


if __name__ == "__main__":
    main()
