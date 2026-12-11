from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


def make_engine(url: str):
    kw = {}
    if url.startswith("sqlite"):
        kw["connect_args"] = {"check_same_thread": False, "timeout": 30}
    eng = create_engine(url, future=True, **kw)
    if url.startswith("sqlite"):
        @event.listens_for(eng, "connect")
        def _pragmas(dbapi_conn, _rec):  # noqa: ANN001
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL")
            cur.execute("PRAGMA foreign_keys=ON")
            cur.execute("PRAGMA synchronous=NORMAL")
            cur.close()
    return eng


engine = make_engine(settings.db_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _migrate_schema(eng) -> None:  # noqa: ANN001
    """Lightweight idempotent column additions for existing SQLite/SQL databases."""
    insp = inspect(eng)
    tables = set(insp.get_table_names())
    table_additions = {
        "servers": [
            ("quota_bytes", "BIGINT DEFAULT 0 NOT NULL"),
            ("used_up", "BIGINT DEFAULT 0 NOT NULL"),
            ("used_down", "BIGINT DEFAULT 0 NOT NULL"),
            ("reset_strategy", "VARCHAR(16) DEFAULT 'none' NOT NULL"),
            ("reset_day", "INTEGER DEFAULT 1 NOT NULL"),
            ("last_reset_at", "DATETIME"),
            ("geo_status", "JSON DEFAULT '{}' NOT NULL"),
            ("geo_override", "JSON DEFAULT '{}' NOT NULL"),
        ],
        "endpoints": [
            ("dialer_proxy_endpoint_id", "INTEGER REFERENCES endpoints(id) ON DELETE SET NULL"),
        ],
    }
    stmts: list[str] = []
    for table, additions in table_additions.items():
        if table not in tables:
            continue
        cols = {c["name"] for c in insp.get_columns(table)}
        for name, ddl in additions:
            if name not in cols:
                stmts.append(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
    if not stmts:
        return
    with eng.begin() as conn:
        for stmt in stmts:
            conn.execute(text(stmt))


def init_db() -> None:
    from . import models  # noqa: F401

    Base.metadata.create_all(engine)
    _migrate_schema(engine)
