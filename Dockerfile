# syntax=docker/dockerfile:1
# ---- 1. web UI (arch-independent static assets; build natively on host)
FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- 2. agent binaries (static, cross-compiled for both architectures natively on host)
FROM --platform=$BUILDPLATFORM golang:1.23-alpine AS agent
WORKDIR /src
COPY agent/ ./
RUN go test ./... \
 && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o /out/nodehub-agent-linux-amd64 . \
 && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags "-s -w" -o /out/nodehub-agent-linux-arm64 .

# ---- 3. panel runtime
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    NODEHUB_DATA_DIR=/data NODEHUB_STATIC_DIR=/app/static NODEHUB_AGENT_DIST_DIR=/app/agent-dist
WORKDIR /app
COPY backend/pyproject.toml backend/
RUN mkdir -p backend/nodehub && touch backend/nodehub/__init__.py \
 && pip install --no-cache-dir setuptools ./backend \
 && useradd -r -u 10001 -d /data nodehub && mkdir -p /data && chown nodehub /data
COPY cli/ /app/cli/
RUN pip install --no-cache-dir --no-deps --no-build-isolation ./cli
COPY backend/nodehub backend/nodehub
RUN pip install --no-cache-dir --no-deps --no-build-isolation --force-reinstall ./backend
COPY --from=web /web/dist /app/static
COPY --from=agent /out /app/agent-dist
COPY agent/install.sh /app/agent/install.sh
COPY deploy/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/healthz',timeout=4)"
WORKDIR /app/backend
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["uvicorn", "nodehub.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
