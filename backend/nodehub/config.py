"""Runtime configuration, read from environment variables (prefix NODEHUB_)."""
from __future__ import annotations

import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path


def _env(name: str, default: str = "") -> str:
    return os.environ.get(f"NODEHUB_{name}", default)


def _bool(v: str) -> bool:
    return v.lower() in ("1", "true", "yes", "on")


@dataclass
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(_env("DATA_DIR", "./data")).resolve())
    db_url: str = field(default_factory=lambda: _env("DB_URL", ""))
    admin_user: str = field(default_factory=lambda: _env("ADMIN_USER", "admin"))
    # Plain password (hashed at startup, never stored in plain) or a pre-computed scrypt hash.
    admin_password: str = field(default_factory=lambda: _env("ADMIN_PASSWORD", ""))
    admin_password_hash: str = field(default_factory=lambda: _env("ADMIN_PASSWORD_HASH", ""))
    secret_key: str = field(default_factory=lambda: _env("SECRET_KEY", ""))
    public_url: str = field(default_factory=lambda: _env("PUBLIC_URL", "").rstrip("/"))
    cookie_secure: bool = field(default_factory=lambda: _bool(_env("COOKIE_SECURE", "false")))
    session_hours: int = field(default_factory=lambda: int(_env("SESSION_HOURS", "24")))
    timezone: str = field(default_factory=lambda: _env("TIMEZONE", "Asia/Shanghai"))
    sub_update_hours: int = field(default_factory=lambda: int(_env("SUB_UPDATE_HOURS", "12")))
    node_offline_seconds: int = field(default_factory=lambda: int(_env("NODE_OFFLINE_SECONDS", "180")))
    agent_dist_dir: Path = field(default_factory=lambda: Path(_env("AGENT_DIST_DIR", "./agent-dist")).resolve())
    static_dir: Path = field(default_factory=lambda: Path(_env("STATIC_DIR", "./static")).resolve())
    retention_days: int = field(default_factory=lambda: int(_env("RETENTION_DAYS", "120")))
    disable_scheduler: bool = field(default_factory=lambda: _bool(_env("DISABLE_SCHEDULER", "false")))
    enable_docs: bool = field(default_factory=lambda: _bool(_env("ENABLE_DOCS", "false")))

    def __post_init__(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        if not self.db_url:
            self.db_url = f"sqlite:///{self.data_dir / 'nodehub.db'}"
        if not self.secret_key:
            # Persist a generated key so sessions survive restarts.
            kf = self.data_dir / ".secret_key"
            if kf.exists():
                self.secret_key = kf.read_text().strip()
            else:
                self.secret_key = secrets.token_urlsafe(48)
                kf.write_text(self.secret_key)
                os.chmod(kf, 0o600)


settings = Settings()
