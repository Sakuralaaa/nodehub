from __future__ import annotations

import secrets
import uuid as uuidlib
from datetime import datetime, timezone

from sqlalchemy import (JSON, BigInteger, Boolean, Column, DateTime, ForeignKey, Integer, String, Table, Text,
                        UniqueConstraint)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_token(n: int = 18) -> str:
    return secrets.token_urlsafe(n)


group_endpoints = Table(
    "group_endpoints", Base.metadata,
    Column("group_id", ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
    Column("endpoint_id", ForeignKey("endpoints.id", ondelete="CASCADE"), primary_key=True),
)
user_groups = Table(
    "user_groups", Base.metadata,
    Column("user_id", ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("group_id", ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
)


class Admin(Base):
    __tablename__ = "admins"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Server(Base):
    """A VPS (kind=agent) or a container of statically imported nodes (kind=static)."""
    __tablename__ = "servers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(16), default="agent")  # agent | static
    address: Mapped[str] = mapped_column(String(255), default="")  # public host/IP used in links
    region: Mapped[str] = mapped_column(String(8), default="")  # ISO country code, e.g. US/HK/SG
    provider: Mapped[str] = mapped_column(String(64), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    agent_secret_hash: Mapped[str] = mapped_column(String(128), default="")
    agent_secret_hint: Mapped[str] = mapped_column(String(16), default="")
    last_seen: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    agent_version: Mapped[str] = mapped_column(String(32), default="")
    xray_version: Mapped[str] = mapped_column(String(32), default="")
    hy2_version: Mapped[str] = mapped_column(String(32), default="")
    system_info: Mapped[dict] = mapped_column(JSON, default=dict)
    geo_status: Mapped[dict] = mapped_column(JSON, default=dict)   # agent-reported Google/Meta CN geo probe
    geo_override: Mapped[dict] = mapped_column(JSON, default=dict)  # optional manual google_cn / meta_cn overrides
    total_up: Mapped[int] = mapped_column(BigInteger, default=0)
    total_down: Mapped[int] = mapped_column(BigInteger, default=0)
    quota_bytes: Mapped[int] = mapped_column(BigInteger, default=0)  # 0 = unlimited
    used_up: Mapped[int] = mapped_column(BigInteger, default=0)      # current cycle upload
    used_down: Mapped[int] = mapped_column(BigInteger, default=0)    # current cycle download
    reset_strategy: Mapped[str] = mapped_column(String(16), default="none")  # none|daily|weekly|monthly
    reset_day: Mapped[int] = mapped_column(Integer, default=1)       # weekly: 1=Mon..7=Sun; monthly: 1..31
    last_reset_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=utcnow)
    config_revision: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    endpoints: Mapped[list[Endpoint]] = relationship(back_populates="server", cascade="all, delete-orphan",
                                                     order_by="Endpoint.sort_order")

    @property
    def used_bytes(self) -> int:
        return (self.used_up or 0) + (self.used_down or 0)


class Endpoint(Base):
    """One inbound on a server (or a statically imported node)."""
    __tablename__ = "endpoints"
    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("servers.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(96), default="")
    protocol: Mapped[str] = mapped_column(String(16))  # vless | vmess | trojan | hysteria2 | ss
    transport: Mapped[str] = mapped_column(String(16), default="tcp")  # tcp | ws | grpc | httpupgrade | xhttp
    security: Mapped[str] = mapped_column(String(16), default="tls")  # none | tls | reality
    port: Mapped[int] = mapped_column(Integer)
    host: Mapped[str] = mapped_column(String(255), default="")  # override of server.address in links
    sni: Mapped[str] = mapped_column(String(255), default="")
    path: Mapped[str] = mapped_column(String(255), default="")
    ws_host: Mapped[str] = mapped_column(String(255), default="")
    service_name: Mapped[str] = mapped_column(String(128), default="")
    alpn: Mapped[str] = mapped_column(String(64), default="")
    fingerprint: Mapped[str] = mapped_column(String(32), default="chrome")
    flow: Mapped[str] = mapped_column(String(32), default="")
    reality_pbk: Mapped[str] = mapped_column(String(128), default="")
    reality_sid: Mapped[str] = mapped_column(String(64), default="")
    reality_spx: Mapped[str] = mapped_column(String(128), default="")
    allow_insecure: Mapped[bool] = mapped_column(Boolean, default=False)
    obfs: Mapped[str] = mapped_column(String(32), default="")
    obfs_password: Mapped[str] = mapped_column(String(128), default="")
    hop_ports: Mapped[str] = mapped_column(String(64), default="")
    up_mbps: Mapped[int] = mapped_column(Integer, default=0)
    down_mbps: Mapped[int] = mapped_column(Integer, default=0)
    ss_method: Mapped[str] = mapped_column(String(48), default="")
    # agent-managed endpoints get per-user credentials; static ones use static_secret for everybody
    managed: Mapped[bool] = mapped_column(Boolean, default=True)
    xray_tag: Mapped[str] = mapped_column(String(96), default="")
    static_secret: Mapped[str] = mapped_column(String(255), default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    # Optional front-hop endpoint for proxy chaining (Clash dialer-proxy / sing-box detour)
    dialer_proxy_endpoint_id: Mapped[int | None] = mapped_column(
        ForeignKey("endpoints.id", ondelete="SET NULL"), nullable=True, default=None
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    server: Mapped[Server] = relationship(back_populates="endpoints")
    groups: Mapped[list[Group]] = relationship(secondary=group_endpoints, back_populates="endpoints")
    dialer_proxy: Mapped[Endpoint | None] = relationship(
        "Endpoint", remote_side="Endpoint.id", foreign_keys=[dialer_proxy_endpoint_id]
    )


class Group(Base):
    __tablename__ = "groups"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    color: Mapped[str] = mapped_column(String(16), default="violet")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    endpoints: Mapped[list[Endpoint]] = relationship(secondary=group_endpoints, back_populates="groups")
    users: Mapped[list[User]] = relationship(secondary=user_groups, back_populates="groups")


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    note: Mapped[str] = mapped_column(Text, default="")  # device note
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    token: Mapped[str] = mapped_column(String(64), unique=True, default=new_token)
    uuid: Mapped[str] = mapped_column(String(36), default=lambda: str(uuidlib.uuid4()))
    password: Mapped[str] = mapped_column(String(64), default=lambda: secrets.token_urlsafe(16))
    quota_bytes: Mapped[int] = mapped_column(BigInteger, default=0)  # 0 = unlimited
    used_up: Mapped[int] = mapped_column(BigInteger, default=0)
    used_down: Mapped[int] = mapped_column(BigInteger, default=0)
    lifetime_used: Mapped[int] = mapped_column(BigInteger, default=0)
    reset_strategy: Mapped[str] = mapped_column(String(16), default="none")  # none|daily|weekly|monthly
    reset_day: Mapped[int] = mapped_column(Integer, default=1)  # weekly: 1=Mon..7=Sun; monthly: 1..31
    last_reset_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=utcnow)
    expire_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # non-null for the hidden account backing a group's shared subscription link
    shared_group_id: Mapped[int | None] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), nullable=True)
    last_sub_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_sub_ua: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    groups: Mapped[list[Group]] = relationship(secondary=user_groups, back_populates="users")

    @property
    def email(self) -> str:
        """Identifier used as Xray client email and Hysteria2 auth id."""
        return f"u{self.id}"

    @property
    def used_bytes(self) -> int:
        return (self.used_up or 0) + (self.used_down or 0)


class TrafficSample(Base):
    """Hourly traffic buckets. user_id=0 means the server-level total."""
    __tablename__ = "traffic_samples"
    __table_args__ = (UniqueConstraint("bucket", "server_id", "user_id", name="uq_sample"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    bucket: Mapped[datetime] = mapped_column(DateTime, index=True)
    server_id: Mapped[int] = mapped_column(Integer, index=True)
    user_id: Mapped[int] = mapped_column(Integer, index=True, default=0)
    up: Mapped[int] = mapped_column(BigInteger, default=0)
    down: Mapped[int] = mapped_column(BigInteger, default=0)


class ApiToken(Base):
    __tablename__ = "api_tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64))
    prefix: Mapped[str] = mapped_column(String(16), index=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True)
    scope: Mapped[str] = mapped_column(String(8), default="read")  # read | write | admin
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    actor: Mapped[str] = mapped_column(String(96))
    action: Mapped[str] = mapped_column(String(64))
    target: Mapped[str] = mapped_column(String(128), default="")
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
    ip: Mapped[str] = mapped_column(String(64), default="")


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text, default="")
