"""
Tìm thủ tục theo câu hỏi của người dân: kết hợp tìm theo từ khóa (BM25 trên tên thủ tục) và tìm theo nghĩa
(vector của tên thủ tục), không cần viết tay từng cách nói như từ điển.

    tim = TimThuTuc(procedure_index(), embeddings)
    tim.xep_hang("mở nhà thuốc cần giấy gì")  -> [{"code", "title", "diem", "bm25", "cos"}, ...]

Điểm "diem" (0..1) dùng để quyết định: đủ cao -> chọn thủ tục; quá thấp -> dữ liệu có lẽ chưa có thủ tục này.
"""
from __future__ import annotations

import hashlib
import math
import os

import numpy as np

import lam_ro_cau_hoi as lr

from tthc_paths import BASE_DIR

CACHE_DIR = os.path.join(BASE_DIR, "data", "tim_thu_tuc_cache")

# Từ chỉ nội dung hỏi / lời nói chung, không giúp phân biệt thủ tục
_TU_CHUNG = set("""
thu tuc ho so giay to can gi nhung nao the nao bao nhieu lau mat ngay phi le phi nop o dau cho toi minh em tui
muon hoi xin lam duoc khong co phai neu thi la va hay hoac cua ve voi tai trong khi sau truoc da dang se bi
nguoi dan ca nhan to chuc thong tin cach buoc nhu vay can phai chuan bi thanh phan trinh tu thoi han ket qua
""".split())


def _tokens(text: str) -> list[str]:
    return [w for w in lr.norm_tokens(text) if w not in _TU_CHUNG]


def _terms(tokens: list[str]) -> list[str]:
    """Từ đơn + cặp từ liền nhau (tiếng Việt nhiều từ ghép 2 âm tiết: "ket hon", "khai tu")."""
    return tokens + [f"{a}_{b}" for a, b in zip(tokens, tokens[1:])]


class TimThuTuc:
    def __init__(self, index: list[dict], embeddings, bodies: dict | None = None, vector_db=None,
                 k1: float = 1.2, b: float = 0.5, w_bm25: float = 0.5, w_body: float = 0.3, w_chunk: float = 0.5):
        """bodies: {mã: nội dung thủ tục}; vector_db: kho ChromaDB để lấy độ giống theo từng đoạn tài liệu."""
        self.items = list(index)
        self.emb = embeddings
        self.db = vector_db
        self.k1, self.b, self.w_bm25, self.w_body, self.w_chunk = k1, b, w_bm25, w_body, w_chunk
        self.pos = {it["code"]: i for i, it in enumerate(self.items)}
        self.title = self._field([_terms(_tokens(it["title"])) for it in self.items])
        bodies = bodies or {}
        self.body = self._field([_terms(_tokens(bodies.get(it["code"], ""))) for it in self.items], b=0.75)
        self.idf = self.title["idf"]
        self.vec = self._title_vectors()

    def _field(self, docs: list[list[str]], b: float | None = None) -> dict:
        df: dict[str, int] = {}
        for d in docs:
            for t in set(d):
                df[t] = df.get(t, 0) + 1
        n = max(len(docs), 1)
        lens = np.array([len(d) for d in docs], dtype=float)
        return {"tf": [self._tf(d) for d in docs], "len": lens, "avg": float(lens.mean() or 1.0),
                "idf": {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()},
                "b": self.b if b is None else b}

    @staticmethod
    def _tf(terms: list[str]) -> dict:
        tf: dict[str, int] = {}
        for t in terms:
            tf[t] = tf.get(t, 0) + 1
        return tf

    def _title_vectors(self) -> np.ndarray:
        titles = [it["title"] for it in self.items]
        key = hashlib.md5("\n".join(titles).encode("utf-8")).hexdigest()[:16]
        path = os.path.join(CACHE_DIR, f"title_vec_{key}.npy")
        if os.path.exists(path):
            return np.load(path)
        vec = np.array(self.emb.embed_documents(titles), dtype=np.float32)
        vec /= np.linalg.norm(vec, axis=1, keepdims=True) + 1e-9
        os.makedirs(CACHE_DIR, exist_ok=True)
        np.save(path, vec)
        return vec

    def _bm25(self, field: dict, q: set) -> np.ndarray:
        """BM25 chuẩn hóa 0..1 theo điểm tối đa có thể của câu hỏi (dùng idf của tên thủ tục cho cả hai trường)."""
        scores = np.zeros(len(self.items))
        q = [t for t in q if t in field["idf"]]
        for i, tf in enumerate(field["tf"]):
            s = 0.0
            norm = self.k1 * (1 - field["b"] + field["b"] * field["len"][i] / field["avg"])
            for t in q:
                f = tf.get(t)
                if f:
                    s += self.idf.get(t, field["idf"][t]) * f * (self.k1 + 1) / (f + norm)
            scores[i] = s
        return scores

    def bm25(self, text: str) -> np.ndarray:
        q = set(_terms(_tokens(text)))
        bm_max = sum(self.idf.get(t, 0.0) for t in q) * (self.k1 + 1) / (1 + self.k1) or 1.0
        t = np.clip(self._bm25(self.title, q) / bm_max, 0, 1)
        if not self.w_body:
            return t
        body = self._bm25(self.body, q)
        body = body / (body.max() or 1.0)
        return np.clip((1 - self.w_body) * t + self.w_body * body, 0, 1)

    def chunk_cosine(self, text: str, k: int = 40) -> np.ndarray:
        """Độ giống cao nhất giữa câu hỏi và các đoạn tài liệu của từng thủ tục (0 nếu không nằm trong k đoạn gần nhất)."""
        out = np.zeros(len(self.items))
        if self.db is None:
            return out
        for doc, dist in self.db.similarity_search_with_score(text, k=k):
            i = self.pos.get(doc.metadata.get("ma_thu_tuc"))
            if i is not None:
                out[i] = max(out[i], 1 - dist / 2)  # khoảng cách L2 bình phương của vector chuẩn hóa -> cos
        return out

    def cosine(self, text: str) -> np.ndarray:
        v = np.array(self.emb.embed_query(text), dtype=np.float32)
        v /= np.linalg.norm(v) + 1e-9
        return self.vec @ v

    def xep_hang(self, text: str, top: int = 5) -> list[dict]:
        bm_n = self.bm25(text)
        cos = self.cosine(text)
        if self.w_chunk and self.db is not None:
            cos = (1 - self.w_chunk) * cos + self.w_chunk * self.chunk_cosine(text)
        cos_n = np.clip((cos - 0.2) / 0.6, 0, 1)
        diem = self.w_bm25 * bm_n + (1 - self.w_bm25) * cos_n
        order = np.argsort(-diem)[:top]
        return [{"code": self.items[i]["code"], "title": self.items[i]["title"], "diem": round(float(diem[i]), 4),
                 "bm25": round(float(bm_n[i]), 4), "cos": round(float(cos[i]), 4)} for i in order]
