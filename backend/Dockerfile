FROM python:3.11-slim

WORKDIR /app/backend

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SAFARSAATHI_AUTO_IMPORT_GTFS=true

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY data/gtfs/ATTRIBUTION.md ./data/gtfs/ATTRIBUTION.md
COPY data/attractions ./data/attractions

RUN mkdir -p /app/backend/data/gtfs

EXPOSE 8000

HEALTHCHECK --interval=5s --timeout=5s --start-period=5s --retries=5 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"8000\")}/api/health', timeout=3)" || exit 1

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
