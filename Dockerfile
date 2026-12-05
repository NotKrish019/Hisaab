# Production image for Google Cloud Run.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    APP_ENV=production \
    PORT=8080 \
    HF_HOME=/app/models

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY public ./public
COPY knowledge ./knowledge

# Download the OCR, speech-to-text, and TTS models at build time so they are baked into the image:
# no model download on cold start, and nothing large lives in the git repo.
RUN python -c "from app.ocr import RapidOcrEngine; RapidOcrEngine()" \
 && python -c "from faster_whisper import WhisperModel as W; W('base', compute_type='int8'); W('turbo', compute_type='int8')" \
 && python -c "from app.tts import ensure_kokoro_files; ensure_kokoro_files()"

# Run as an unprivileged user; models are read-only from here on.
RUN useradd --create-home --uid 1001 hisaab \
 && chown -R hisaab:hisaab /app/models
USER hisaab
ENV HOME=/home/hisaab \
    HF_HUB_OFFLINE=1

EXPOSE 8080
CMD ["sh", "-c", "exec uvicorn --factory app.main:create_production_app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
