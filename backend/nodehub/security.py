"""Password hashing, sessions, API tokens, scopes, CSRF and login rate limiting."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import ApiToken, utcnow

SCOPES = ("read", "write", "admin")
SESSION_COOKIE = "nh_session"
CSRF_COOKIE = "nh_csrf"
CSRF_HEADER = "x-csrf-token"
TOKEN_PREFIX = "nhk_"


# ------------------------------------------------------------------ passwords (stdlib scrypt)
def hash_password(password: str, *, n: int = 2**14, r: int = 8, p: int = 1) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=32)
    return f"scrypt${n}${r}${p}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, n, r, p, salt, dk = stored.split("$")
        if algo != "scrypt":
            return False
        calc = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p),
                              dklen=len(base64.b64decode(dk)))
        return hmac.compare_digest(calc, base64.b64decode(dk))
    except Exception:  # noqa: BLE001
        return False


def sha256(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


# ------------------------------------------------------------------ sessions
def create_session(username: str) -> tuple[str, str]:
    csrf = secrets.token_urlsafe(24)
    now = datetime.now(timezone.utc)
    tok = jwt.encode({"sub": username, "csrf": csrf, "iat": now, "exp": now + timedelta(hours=settings.session_hours),
                      "typ": "session"}, settings.secret_key, algorithm="HS256")
    return tok, csrf


def decode_session(tok: str) -> dict | None:
    try:
        data = jwt.decode(tok, settings.secret_key, algorithms=["HS256"])
        return data if data.get("typ") == "session" else None
    except jwt.PyJWTError:
        return None


# ------------------------------------------------------------------ API tokens
def generate_api_token() -> tuple[str, str, str]:
    raw = TOKEN_PREFIX + secrets.token_urlsafe(32)
    return raw, raw[: len(TOKEN_PREFIX) + 6], sha256(raw)


@dataclass
class Principal:
    actor: str           # "admin:<name>" or "token:<name>#<id>"
    scope: str           # read | write | admin
    via: str             # session | token
    token_id: int | None = None

    def allows(self, needed: str) -> bool:
        return SCOPES.index(self.scope) >= SCOPES.index(needed)


def _principal_from_bearer(raw: str, db: Session) -> Principal | None:
    if not raw.startswith(TOKEN_PREFIX):
        return None
    tok = db.scalar(select(ApiToken).where(ApiToken.token_hash == sha256(raw)))
    if not tok or tok.revoked:
        return None
    if tok.expires_at and tok.expires_at < utcnow():
        return None
    now = utcnow()
    if not tok.last_used_at or (now - tok.last_used_at).total_seconds() > 60:
        tok.last_used_at = now
        db.commit()
    return Principal(actor=f"token:{tok.name}#{tok.id}", scope=tok.scope, via="token", token_id=tok.id)


def resolve_principal(request: Request, db: Session) -> Principal | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return _principal_from_bearer(auth[7:].strip(), db)
    cookie = request.cookies.get(SESSION_COOKIE)
    if cookie:
        data = decode_session(cookie)
        if not data:
            return None
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            # double-submit CSRF: header must equal the csrf claim bound into the signed session
            sent = request.headers.get(CSRF_HEADER, "")
            if not sent or not hmac.compare_digest(sent, data.get("csrf", "")):
                raise HTTPException(403, "CSRF token missing or invalid")
        return Principal(actor=f"admin:{data['sub']}", scope="admin", via="session")
    return None


def require(scope: str):
    def dep(request: Request, db: Session = Depends(get_db)) -> Principal:
        p = resolve_principal(request, db)
        if p is None:
            raise HTTPException(401, "Not authenticated")
        if not p.allows(scope):
            raise HTTPException(403, f"Scope '{scope}' required (token has '{p.scope}')")
        request.state.principal = p
        return p
    return dep


require_read = require("read")
require_write = require("write")
require_admin = require("admin")


# ------------------------------------------------------------------ login rate limit
class LoginLimiter:
    """Sliding window: at most `limit` failed attempts per IP per `window` seconds."""

    def __init__(self, limit: int = 5, window: int = 900):
        self.limit, self.window = limit, window
        self._fails: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> list[float]:
        arr = [t for t in self._fails.get(key, []) if now - t < self.window]
        self._fails[key] = arr
        return arr

    def blocked(self, key: str) -> int:
        """Seconds until unblocked, 0 if allowed."""
        with self._lock:
            now = time.time()
            arr = self._prune(key, now)
            if len(arr) >= self.limit:
                return int(self.window - (now - arr[0])) + 1
            return 0

    def fail(self, key: str) -> None:
        with self._lock:
            self._prune(key, time.time()).append(time.time())

    def reset(self, key: str) -> None:
        with self._lock:
            self._fails.pop(key, None)


login_limiter = LoginLimiter()


def client_ip(request: Request) -> str:
    # Trust X-Forwarded-For only from a local reverse proxy (Caddy in the compose network).
    # Use the rightmost IP appended by the trusted proxy rather than the leftmost entry,
    # which an untrusted client could spoof to bypass login rate limits.
    peer = request.client.host if request.client else ""
    xff = request.headers.get("x-forwarded-for")
    if xff and (peer.startswith(("127.", "172.", "10.", "192.168.")) or peer in ("::1", "testclient")):
        parts = [p.strip() for p in xff.split(",") if p.strip()]
        if parts:
            return parts[-1]
    return peer
