import logging
from functools import lru_cache
from threading import Lock

from fastapi import APIRouter, BackgroundTasks, HTTPException

import cap_nhat_du_lieu as updater
import tthc_sync
from lam_ro_cau_hoi import CODE_RE, clean_title


def create_catalog_router(agent):
    router = APIRouter(prefix="/catalog")
    lock = Lock()
    state = "idle"
    error = None

    @lru_cache(maxsize=1)
    def load_items():
        items = {}
        for meta in agent.vector_db.get(include=["metadatas"])["metadatas"]:
            code = meta.get("ma_thu_tuc", "")
            if not isinstance(code, str) or not CODE_RE.match(code):
                continue
            detail = meta.get("nhom_thu_tuc") != agent.SUMMARY_GROUP
            title = clean_title(meta.get("ten_thu_tuc") or "")
            if code not in items or (detail and not items[code]["hasDetail"]):
                items[code] = {"code": code, "title": title or code, "category": "", "hasDetail": detail, "url": ""}

        snapshot = tthc_sync.load_latest_snapshot() or {}
        for record in snapshot.values():
            code = record.get("code")
            if not code:
                continue
            item = items.setdefault(code, {"code": code, "title": code, "hasDetail": False})
            item.update(title=record.get("title") or item["title"], category=record.get("category", ""),
                        url=record.get("detail_url", ""))
        return sorted(items.values(), key=lambda row: row["title"].casefold())

    def status():
        report = updater.load_report() or {}
        delta = report.get("api", {})
        pdf = report.get("pdf", {})
        return {
            "state": state,
            "error": error,
            "updatedAt": report.get("thoi_gian"),
            "added": len(delta.get("moi", [])),
            "changed": len(delta.get("thay_doi", [])),
            "removed": len(delta.get("bi_go", [])),
            "pdfNote": pdf.get("ghi_chu", ""),
            "pdfErrors": len(pdf.get("loi", [])),
            "reloadCodes": [item["code"] for item in report.get("can_tai_lai", [])],
        }

    def update():
        nonlocal state, error
        try:
            updater.run_update(vector_db=agent.vector_db, max_pdfs=10)
        except updater.UpdateInProgress:
            with lock:
                state, error = "failed", "Kho thủ tục đang được cập nhật bởi một tiến trình khác."
        except updater.IncompleteSources as exc:
            with lock:
                state, error = "failed", str(exc)
        except Exception:
            logging.exception("Cập nhật kho thủ tục thất bại")
            with lock:
                state, error = "failed", "Không đồng bộ được kho thủ tục. Vui lòng thử lại hoặc kiểm tra nhật ký chatbot."
        else:
            with lock:
                load_items.cache_clear()
                agent.invalidate_procedure_caches()
                state = "completed"

    @router.get("")
    def catalog():
        if agent is None:
            raise HTTPException(status_code=503, detail="Kho thủ tục chưa sẵn sàng.")
        with lock:
            return {"items": load_items(), "update": status()}

    @router.post("/update", status_code=202)
    def start_update(background: BackgroundTasks):
        nonlocal state, error
        if agent is None:
            raise HTTPException(status_code=503, detail="Kho thủ tục chưa sẵn sàng.")
        with lock:
            if state != "running":
                load_items()
                state, error = "running", None
                background.add_task(update)
        return {"state": "running"}

    return router
