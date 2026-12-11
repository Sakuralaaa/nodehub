from __future__ import annotations

import asyncio
import logging
import re
import secrets
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from .api import public, resources, system
from .config import settings
from .db import SessionLocal, init_db
from .mcp import router as mcp_router
from .models import Admin
from .security import hash_password, verify_password
from .services.core import run_maintenance

log = logging.getLogger("nodehub")

_SECRET_PATH = re.compile(r"/(sub|s|api/public/sub)/[A-Za-z0-9_\-]{8,64}")


class RedactFilter(logging.Filter):
    """Subscription tokens live in URLs; scrub them from access logs."""

    def filter(self, record: logging.LogRecord) -> bool:
        if record.args and isinstance(record.args, tuple):
            record.args = tuple(_SECRET_PATH.sub(r"/\1/***", a) if isinstance(a, str) else a for a in record.args)
        elif isinstance(record.msg, str):
            record.msg = _SECRET_PATH.sub(r"/\1/***", record.msg)
        return True


def ensure_admin() -> None:
    with SessionLocal() as db:
        admin = db.scalar(select(Admin).where(Admin.username == settings.admin_user))
        desired_hash = settings.admin_password_hash
        if not desired_hash and settings.admin_password:
            if admin and verify_password(settings.admin_password, admin.password_hash):
                return
            desired_hash = hash_password(settings.admin_password)
        if admin is None:
            if not desired_hash:
                pw = secrets.token_urlsafe(12)
                f = settings.data_dir / "initial_admin_password.txt"
                f.write_text(pw + "\n")
                f.chmod(0o600)
                desired_hash = hash_password(pw)
                log.warning("NODEHUB_ADMIN_PASSWORD not set; generated one and wrote it to %s", f)
            db.add(Admin(username=settings.admin_user, password_hash=desired_hash))
        elif desired_hash and admin.password_hash != desired_hash:
            admin.password_hash = desired_hash
        db.commit()


async def maintenance_loop() -> None:
    while True:
        try:
            with SessionLocal() as db:
                res = run_maintenance(db)
                if res["resets"] or res.get("server_resets"):
                    log.info("traffic reset: %d users, %d servers", res["resets"], res.get("server_resets", 0))
        except Exception:  # noqa: BLE001
            log.exception("maintenance failed")
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(app: FastAPI):  # noqa: ANN201
    logging.getLogger("uvicorn.access").addFilter(RedactFilter())
    init_db()
    ensure_admin()
    task = None if settings.disable_scheduler else asyncio.create_task(maintenance_loop())
    yield
    if task:
        task.cancel()


app = FastAPI(
    title="NodeHub API",
    version="1.0.0",
    description=(
        "Self-hosted proxy node management & subscription panel.\n\n"
        "Authenticate with `Authorization: Bearer nhk_…` (API token, scopes read < write < admin) "
        "or the admin session cookie (+ `X-CSRF-Token` header for mutations)."
    ),
    lifespan=lifespan,
    docs_url="/api/docs" if settings.enable_docs else None,
    redoc_url="/api/redoc" if settings.enable_docs else None,
    openapi_url="/api/openapi.json" if settings.enable_docs else None,
)


@app.middleware("http")
async def security_headers(request: Request, call_next):  # noqa: ANN001, ANN201
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    if not request.url.path.startswith("/api/docs") and not request.url.path.startswith("/api/redoc"):
        resp.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; "
            "connect-src 'self'; frame-ancestors 'none'")
    return resp


app.include_router(system.router)
app.include_router(resources.router)
app.include_router(public.router)
app.include_router(mcp_router)


@app.get("/healthz", include_in_schema=False)
def healthz():
    return {"ok": True}


@app.get("/robots.txt", include_in_schema=False)
def robots_txt():
    return PlainTextResponse("User-agent: *\nDisallow: /\n")


# ---------------------------------------------------------------- SPA
STATIC = settings.static_dir
if (STATIC / "assets").exists():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
def spa(full_path: str):
    if full_path.startswith(("api/", "sub/", "mcp", "agent/")):
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    f = (STATIC / full_path).resolve()
    if full_path and f.is_file() and STATIC in f.parents:
        return FileResponse(f)
    index = STATIC / "index.html"
    if index.exists():
        return FileResponse(index, headers={"cache-control": "no-cache"})
    return JSONResponse({"detail": "frontend not built"}, status_code=404)


def run() -> None:  # entry point: `nodehub-server`
    import uvicorn

    # Keep proxy_headers=False so request.client.host remains the genuine TCP peer;
    # nodehub.security.client_ip() extracts the rightmost X-Forwarded-For only from local proxies.
    uvicorn.run("nodehub.main:app", host="0.0.0.0", port=8000, proxy_headers=False)


if __name__ == "__main__":
    run()
