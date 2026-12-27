FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY requirements.txt .
RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir --no-deps --index-url https://download.pytorch.org/whl/cpu torch==2.11.0 \
    && python -m pip install --no-cache-dir -r requirements.txt \
    && python -m pip check

COPY api.py catalog.py ./
COPY huong_dan_thu_tuc/*.py huong_dan_thu_tuc/
COPY phan_anh/*.py phan_anh/

EXPOSE 8001
CMD ["python", "-m", "uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
