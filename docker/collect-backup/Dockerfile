FROM python:3.11-slim

WORKDIR /app
COPY backend backend

ENV PYTHONUNBUFFERED=1
ENV COLLECT_BACKUP_STATE_PATH=/data/state.json

CMD ["python", "-m", "backend.collect_backup"]
