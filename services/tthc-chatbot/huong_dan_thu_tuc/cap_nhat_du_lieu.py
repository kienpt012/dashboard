"""
Cập nhật dữ liệu thủ tục (chạy khi bấm nút "Cập nhật dữ liệu ngay" trên app)
==========================================================================
1. Đồng bộ danh mục từ tthc.laithieutech.com → file tóm tắt trong cleaned_markdown/tthc_tom_tat/.
2. Chuyển các PDF mới trong raw_pdfs/ sang Markdown (Gemini).
3. Nạp vào ChromaDB chỉ những file mới / thay đổi / bị xóa.
4. Ghi báo cáo data/bao_cao_cap_nhat.json (gồm danh sách thủ tục cần tải PDF chi tiết).

Usage:
    python cap_nhat_du_lieu.py
"""

import os
from tthc_paths import BASE_DIR
import re
import glob
import json
import time
import logging
import datetime

import tthc_sync
import ingest_rag

REPORT_PATH = os.path.join(BASE_DIR, "data", "bao_cao_cap_nhat.json")
LOCK_PATH = os.path.join(BASE_DIR, "data", ".update.lock")
LOG_PATH = os.path.join(BASE_DIR, "logs", "cap_nhat_du_lieu.log")
LOCK_STALE_SECONDS = 3 * 60 * 60  # Khóa quá 3 giờ coi như lần chạy trước bị treo

os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)
logger = logging.getLogger("cap_nhat_du_lieu")
if not logger.handlers:
    logger.setLevel(logging.INFO)
    _fh = logging.FileHandler(LOG_PATH, encoding="utf-8")
    _fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    logger.addHandler(_fh)


def _log(msg: str) -> None:
    print(msg)
    logger.info(msg)


class UpdateInProgress(RuntimeError):
    pass


class IncompleteSources(RuntimeError):
    pass


def _pid_alive(pid: int) -> bool:
    """Kiểm tra tiến trình còn chạy không (không gửi tín hiệu nào tới tiến trình)."""
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        PROCESS_QUERY_LIMITED_INFORMATION, STILL_ACTIVE = 0x1000, 259
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        code = ctypes.c_ulong()
        ok = kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
        kernel32.CloseHandle(handle)
        return bool(ok) and code.value == STILL_ACTIVE
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _lock_is_stale() -> bool:
    """Khóa bị bỏ lại khi: quá 3 giờ, hoặc tiến trình giữ khóa đã chết (bị tắt giữa chừng)."""
    if time.time() - os.path.getmtime(LOCK_PATH) > LOCK_STALE_SECONDS:
        return True
    try:
        with open(LOCK_PATH, "r") as f:
            pid = int(f.read().strip() or 0)
    except (OSError, ValueError):
        return True
    return not _pid_alive(pid)


def _acquire_lock() -> None:
    os.makedirs(os.path.dirname(LOCK_PATH), exist_ok=True)
    if os.path.exists(LOCK_PATH) and _lock_is_stale():
        _log("🔓 Gỡ khóa cũ do lần cập nhật trước bị tắt giữa chừng.")
        os.remove(LOCK_PATH)
    try:
        fd = os.open(LOCK_PATH, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        raise UpdateInProgress("Đang có một lần cập nhật khác chạy, vui lòng đợi.")
    os.write(fd, str(os.getpid()).encode())
    os.close(fd)


def _release_lock() -> None:
    if os.path.exists(LOCK_PATH):
        os.remove(LOCK_PATH)


def local_detail_files() -> dict[str, str]:
    """{mã thủ tục: đường dẫn .md} của các tài liệu CHI TIẾT (không tính file tóm tắt)."""
    result = {}
    for path in glob.glob(os.path.join(ingest_rag.MD_DIR, "**", "*.md"), recursive=True):
        if os.path.normpath(tthc_sync.SUMMARY_DIR) in os.path.normpath(path):
            continue
        m = re.search(r"chi-tiet-thu-tuc-([\d\.]+)-", os.path.basename(path))
        if m:
            result[m.group(1)] = path
    return result


def load_report() -> dict | None:
    return tthc_sync.read_json(REPORT_PATH)


def check_detail_sources() -> None:
    """Giữ các mục chi tiết đã lập chỉ mục nếu chưa gắn đủ bộ Markdown."""
    missing = []
    for path in ingest_rag._load_index():
        normalized = path.replace("\\", "/")
        if normalized.startswith("tthc_tom_tat/"):
            continue
        if not os.path.isfile(os.path.join(ingest_rag.MD_DIR, normalized)):
            missing.append(path)
    if missing:
        raise IncompleteSources(f"Thiếu {len(missing)} tệp Markdown chi tiết đã lập chỉ mục. Bổ sung dữ liệu nguồn trước khi cập nhật.")


def _convert_new_pdfs(max_pdfs: int | None = None, code_categories: dict[str, str] | None = None) -> dict:
    """
    Phân loại PDF đặt thẳng trong raw_pdfs/ vào thư mục lĩnh vực, rồi chuyển PDF mới sang Markdown.
    Cần mạng và GEMINI_API_KEY. max_pdfs giới hạn số file mỗi lần (mỗi file mất ~1 phút).
    """
    import pdf_to_markdown as p2m

    categories = code_categories if code_categories is not None else tthc_sync.load_code_categories()
    sorted_info = p2m.sort_inbox_pdfs(categories, tthc_sync.category_slug)
    if sorted_info["da_phan_loai"] or sorted_info["ban_cu"]:
        _log(f"   🗂️  Phân loại {sorted_info['da_phan_loai']} PDF vào thư mục lĩnh vực, "
             f"chuyển {sorted_info['ban_cu']} bản cũ sang raw_pdfs/_ban_cu/.")
    notes = []
    if sorted_info["sai_ten"]:
        notes.append(f"{len(sorted_info['sai_ten'])} PDF trong raw_pdfs/ không đúng dạng tên "
                     "chi-tiet-thu-tuc-<mã>-<số>.pdf nên chưa xử lý.")

    pending = p2m.find_unconverted_pdfs()
    result = {"phan_loai": sorted_info, "da_chuyen": [], "loi": [], "con_lai": 0, "ghi_chu": ""}
    if not pending:
        result["ghi_chu"] = " ".join(notes)
        return result

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        result["con_lai"] = len(pending)
        result["ghi_chu"] = " ".join(notes + ["Thiếu GEMINI_API_KEY trong .env nên chưa chuyển được PDF mới."])
        return result

    if max_pdfs is not None and len(pending) > max_pdfs:
        result["con_lai"] = len(pending) - max_pdfs
        notes.append(f"Còn {result['con_lai']} PDF chưa chuyển (mỗi lần bấm nút xử lý tối đa {max_pdfs} file). "
                     "Với số lượng lớn nên chạy `python cap_nhat_du_lieu.py` trong terminal.")
        pending = pending[:max_pdfs]
    result["ghi_chu"] = " ".join(notes)

    client = p2m.genai.Client(api_key=api_key)
    done, failed = result["da_chuyen"], result["loi"]
    for idx, (pdf_path, subdir_name) in enumerate(pending, start=1):
        _log(f"📄 Chuyển PDF [{idx}/{len(pending)}]: {subdir_name}/{os.path.basename(pdf_path)}")
        try:
            out = p2m.convert_one_pdf(client, pdf_path, subdir_name)
            (done if out else failed).append(pdf_path)
        except Exception as exc:
            _log(f"   ❌ Lỗi chuyển {pdf_path}: {exc}")
            failed.append(pdf_path)
            if str(exc).startswith(p2m.FATAL_ERROR_PREFIX):
                # Sai tên model / sai key: file nào cũng sẽ lỗi như nhau -> dừng hẳn
                result["con_lai"] += len(pending) - idx
                result["ghi_chu"] = (result["ghi_chu"] + f" Dừng chuyển PDF do lỗi cấu hình Gemini: {exc}").strip()
                break
        if idx < len(pending):
            time.sleep(p2m.SLEEP_BETWEEN_FILES)  # Tránh vượt hạn mức token/phút của Gemini
    return result


def _brief(item: dict) -> dict:
    return {
        "code": item["code"],
        "title": item["title"],
        "category": item["category"],
        "is_frequent": item.get("is_frequent", False),
        "detail_url": item["detail_url"],
    }


def run_update(vector_db=None, max_pdfs: int | None = None) -> dict:
    """
    Chạy toàn bộ quy trình cập nhật và trả về báo cáo (đồng thời ghi ra REPORT_PATH).
    max_pdfs: số PDF tối đa chuyển sang Markdown trong lần này (None = không giới hạn).
    """
    _acquire_lock()
    started = datetime.datetime.now(datetime.timezone.utc)
    try:
        check_detail_sources()
        _log("🌐 Bước 1/3: Đồng bộ danh mục từ tthc.laithieutech.com ...")
        prev_report = load_report() or {}
        prev_snapshot = tthc_sync.load_latest_snapshot()
        curr = tthc_sync.fetch_all()
        if not curr:
            raise RuntimeError("Nguồn đồng bộ không trả về thủ tục.")
        changes = tthc_sync.diff(prev_snapshot, curr)
        written, removed = tthc_sync.write_summaries(curr)
        _log(f"   {len(curr)} thủ tục | mới {len(changes['moi'])} | thay đổi {len(changes['thay_doi'])} "
             f"| bị gỡ {len(changes['bi_go'])} | file tóm tắt ghi {len(written)}, xóa {len(removed)}")

        _log("📄 Bước 2/3: Chuyển PDF mới trong raw_pdfs/ sang Markdown ...")
        pdf_result = _convert_new_pdfs(max_pdfs, {item["code"]: item["category"] for item in curr.values() if item["code"]})
        _log(f"   Đã chuyển {len(pdf_result['da_chuyen'])}, lỗi {len(pdf_result['loi'])}. {pdf_result['ghi_chu']}")

        _log("🧠 Bước 3/3: Nạp thay đổi vào ChromaDB ...")
        ingest_result = ingest_rag.sync_vector_db(vector_db)
        _log(f"   Thêm {ingest_result['them']}, cập nhật {ingest_result['cap_nhat']}, gỡ {ingest_result['go']} file.")

        details = local_detail_files()
        api_codes = {it["code"] for it in curr.values()}
        now_iso = started.isoformat(timespec="seconds")

        # Thủ tục đã có tài liệu chi tiết nhưng vừa thay đổi trên API → cần tải lại PDF.
        # Giữ lại các mục cũ cho đến khi file chi tiết được cập nhật sau thời điểm phát hiện.
        can_tai_lai = {}
        for entry in prev_report.get("can_tai_lai", []):
            path = details.get(entry["code"])
            detected = datetime.datetime.fromisoformat(entry["phat_hien_luc"]).timestamp()
            if path and os.path.getmtime(path) <= detected:
                can_tai_lai[entry["code"]] = entry
        for item in changes["thay_doi"]:
            if item["code"] in details:
                can_tai_lai[item["code"]] = {
                    **_brief(item),
                    "thay_doi": item["thay_doi"],
                    "phat_hien_luc": now_iso,
                }

        # Thủ tục trên API chưa có tài liệu chi tiết → cần tải PDF (ưu tiên thủ tục thường gặp)
        seen, can_tai_moi = set(), []
        for item in sorted(curr.values(), key=lambda x: (not x["is_frequent"], x["category"], x["title"])):
            if item["code"] and item["code"] not in details and item["code"] not in seen:
                seen.add(item["code"])
                can_tai_moi.append(_brief(item))

        report = {
            "thoi_gian": now_iso,
            "thoi_luong_giay": round((datetime.datetime.now(datetime.timezone.utc) - started).total_seconds(), 1),
            "lan_dau": prev_snapshot is None,
            "so_thu_tuc_api": len(curr),
            "so_tai_lieu_chi_tiet": len(details),
            "so_tai_lieu_tom_tat": len(glob.glob(os.path.join(tthc_sync.SUMMARY_DIR, "*.md"))),
            "api": {
                "moi": [_brief(i) for i in changes["moi"]] if prev_snapshot is not None else [],
                "thay_doi": [{**_brief(i), "thay_doi": i["thay_doi"]} for i in changes["thay_doi"]],
                "bi_go": [_brief(i) for i in changes["bi_go"]],
            },
            "pdf": pdf_result,
            "chroma": ingest_result,
            "can_tai_lai": list(can_tai_lai.values()),
            "can_tai_moi": can_tai_moi,
            "khong_kiem_tra_duoc": sorted(c for c in details if c not in api_codes),
        }
        os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
        tthc_sync.save_snapshot(curr)
        tthc_sync.write_json(REPORT_PATH, report)
        _log(f"✅ Hoàn tất sau {report['thoi_luong_giay']}s. Cần tải lại {len(report['can_tai_lai'])}, "
             f"chưa có chi tiết {len(report['can_tai_moi'])}.")
        return report
    except Exception as exc:
        logger.exception("Cập nhật thất bại: %s", exc)
        raise
    finally:
        _release_lock()


if __name__ == "__main__":
    run_update()
