"""
api.py — FastAPI wrapper cho AI_dashboard Python modules.
Chạy từ services/tthc-chatbot: uvicorn api:app --port 8001 --workers 1
QUAN TRỌNG: --workers 1 bắt buộc (ChromaDB file lock + module-level globals).
"""
import os
import sys
import logging
from typing import Annotated, Literal

import requests

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
for _dir in (os.path.join(ROOT_DIR, "huong_dan_thu_tuc"), os.path.join(ROOT_DIR, "phan_anh")):
    if _dir not in sys.path:
        sys.path.insert(0, _dir)

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    import chatbot_agent as agent
except Exception:
    logging.exception("Không thể nạp chatbot TTHC")
    agent = None

import phan_loai_phan_anh as classifier
from catalog import create_catalog_router

app = FastAPI(title="IOC AI Chatbot API", version="1.0.0")
app.include_router(create_catalog_router(agent))

origins = os.getenv("CHATBOT_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in origins.split(",") if origin.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


Code = Annotated[str, Field(max_length=40)]
Aspects = Annotated[list[Annotated[str, Field(max_length=40)]], Field(max_length=20)]


class ChatState(BaseModel):
    """Trạng thái hội thoại gửi qua trình duyệt: chỉ chứa mã, tên thủ tục được tra lại từ kho dữ liệu."""
    procedure: Code | None = None
    options: list[Code] = Field(default_factory=list, max_length=20)
    pending_aspects: Aspects = Field(default_factory=list)
    last_aspects: Aspects = Field(default_factory=list)
    answered_aspects: Aspects = Field(default_factory=list)
    thieu_du_lieu: str | None = Field(default=None, max_length=200)


class HistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)
    state: ChatState | None = None


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    history: list[HistoryItem] = Field(default_factory=list, max_length=20)


class ClassifyRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000)


_ASPECT_FIELDS = ("pending_aspects", "last_aspects", "answered_aspects")


def pack_state(state: dict | None) -> dict | None:
    """Trạng thái của chatbot -> dạng gọn để trình duyệt giữ và gửi lại ở lượt sau."""
    if not state:
        return None
    return {
        "procedure": (state.get("procedure") or {}).get("code"),
        "options": [item["code"] for item in state.get("options") or []][:20],
        **{key: list(state.get(key) or []) for key in _ASPECT_FIELDS},
        "thieu_du_lieu": state.get("thieu_du_lieu"),
    }


def unpack_state(state: ChatState | None) -> dict | None:
    """Dữ liệu từ trình duyệt không đáng tin: bỏ mã, nội dung không có trong kho và lấy lại tên thủ tục."""
    if state is None:
        return None

    def ref(code: str | None) -> dict | None:
        info = agent.procedure_info(code) if code else None
        return {"code": info["code"], "title": info["title"]} if info else None

    result = {
        "procedure": ref(state.procedure),
        "options": [item for item in map(ref, state.options) if item],
        **{key: [a for a in getattr(state, key) if a in agent.lr.ASPECTS] for key in _ASPECT_FIELDS},
    }
    if state.thieu_du_lieu in {row[0] for row in agent.td.CHUA_CO}:
        result["thieu_du_lieu"] = state.thieu_du_lieu
    return result


@app.post("/chat")
def chat(req: ChatRequest):
    if agent is None:
        raise HTTPException(status_code=503, detail="Trợ lý chưa sẵn sàng.")
    try:
        history = [
            {"role": i.role, "content": i.content, **({"state": unpack_state(i.state)} if i.role == "assistant" else {})}
            for i in req.history
        ]
        result = agent.process_chat_message(req.message, history)
        return {
            "answer": result.get("answer", ""),
            "suggestions": result.get("suggestions") or [],
            "tools_used": result.get("tools_used") or [],
            "intent": result.get("intent") or {},
            "state": pack_state(result.get("state")),
        }
    except Exception as exc:
        logging.exception("Lỗi chat: %s", exc)
        raise HTTPException(status_code=500, detail="Lỗi xử lý câu hỏi. Vui lòng thử lại.")


@app.post("/classify")
def classify(req: ClassifyRequest):
    try:
        r = classifier.phan_loai(req.content)
        return {
            "linh_vuc": r.get("linh_vuc", "Khác"),
            "linh_vuc_phu": r.get("linh_vuc_phu") or [],
            "do_tin_cay": r.get("do_tin_cay", 0.0),
            "ly_do": r.get("ly_do", ""),
            "can_duyet": r.get("can_duyet", True),
            "nguon": r.get("nguon", "llm"),
        }
    except Exception as exc:
        logging.exception("Lỗi classify: %s", exc)
        raise HTTPException(status_code=500, detail="Lỗi phân loại phản ánh. Vui lòng thử lại.")


@app.get("/health")
def health():
    embedding_loaded = agent is not None and agent.embeddings is not None
    vector_store_ready = False
    ollama_model_available = False
    if agent is not None:
        try:
            vector_store_ready = bool(agent.vector_db.get(limit=1, include=[])["ids"])
        except Exception:
            logging.exception("Không thể đọc ChromaDB")
        try:
            response = requests.get(f"{agent.OLLAMA_BASE_URL}/api/tags", timeout=2)
            response.raise_for_status()
            name = agent.QWEN_MODEL_NAME
            if ":" not in name.split("/")[-1]:
                name += ":latest"
            ollama_model_available = any(
                model.get("name") == name for model in response.json()["models"]
            )
        except (requests.RequestException, KeyError, TypeError, ValueError, AttributeError):
            logging.warning("Không thể kiểm tra danh sách mô hình Ollama")
    return {
        "ready": embedding_loaded and vector_store_ready and ollama_model_available,
        "embedding_loaded": embedding_loaded,
        "vector_store_ready": vector_store_ready,
        "ollama_model_available": ollama_model_available,
    }
