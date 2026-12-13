from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

Protocol = Literal["vless", "vmess", "trojan", "hysteria2", "ss"]
Transport = Literal["tcp", "ws", "grpc", "httpupgrade", "xhttp"]
Security = Literal["none", "tls", "reality"]
Scope = Literal["read", "write", "admin"]
Reset = Literal["none", "daily", "weekly", "monthly"]


class LoginIn(BaseModel):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)


class ServerIn(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    kind: Literal["agent", "static"] = "agent"
    address: str = Field("", max_length=255, description="Public domain/IP used in share links")
    region: str = Field("", max_length=8, description="ISO country code, e.g. US / HK / SG")
    provider: str = ""
    note: str = ""
    enabled: bool = True
    sort_order: int = 0
    quota_gb: float = Field(0, ge=0, description="Per-server cycle quota in GB (0 = unlimited)")
    reset_strategy: Reset = "none"
    reset_day: int = Field(1, ge=1, le=31)


class ServerPatch(BaseModel):
    name: str | None = None
    address: str | None = None
    region: str | None = None
    provider: str | None = None
    note: str | None = None
    enabled: bool | None = None
    sort_order: int | None = None
    quota_gb: float | None = Field(None, ge=0)
    reset_strategy: Reset | None = None
    reset_day: int | None = Field(None, ge=1, le=31)
    google_cn: bool | None = Field(None, description="Manual Google CN override: true=送中, false=正常, null=auto")
    meta_cn: bool | None = Field(None, description="Manual Meta CN override: true=送中, false=正常, null=auto")


class EndpointIn(BaseModel):
    server_id: int
    name: str = ""
    protocol: Protocol
    transport: Transport = "tcp"
    security: Security = "tls"
    port: int = Field(ge=1, le=65535)
    host: str = ""
    sni: str = ""
    path: str = ""
    ws_host: str = ""
    service_name: str = ""
    alpn: str = ""
    fingerprint: str = "chrome"
    flow: str = ""
    reality_pbk: str = ""
    reality_sid: str = ""
    reality_spx: str = ""
    allow_insecure: bool = False
    obfs: str = ""
    obfs_password: str = ""
    hop_ports: str = ""
    up_mbps: int = 0
    down_mbps: int = 0
    ss_method: str = ""
    managed: bool = True
    xray_tag: str = ""
    static_secret: str = ""
    enabled: bool = True
    sort_order: int = 0
    dialer_proxy_endpoint_id: int | None = Field(
        None, description="Optional front-hop endpoint id for proxy chaining (Clash dialer-proxy / sing-box detour)"
    )


class EndpointPatch(BaseModel):
    name: str | None = None
    transport: Transport | None = None
    security: Security | None = None
    port: int | None = Field(None, ge=1, le=65535)
    host: str | None = None
    sni: str | None = None
    path: str | None = None
    ws_host: str | None = None
    service_name: str | None = None
    alpn: str | None = None
    fingerprint: str | None = None
    flow: str | None = None
    reality_pbk: str | None = None
    reality_sid: str | None = None
    reality_spx: str | None = None
    allow_insecure: bool | None = None
    obfs: str | None = None
    obfs_password: str | None = None
    hop_ports: str | None = None
    up_mbps: int | None = None
    down_mbps: int | None = None
    ss_method: str | None = None
    managed: bool | None = None
    xray_tag: str | None = None
    static_secret: str | None = None
    enabled: bool | None = None
    sort_order: int | None = None
    dialer_proxy_endpoint_id: int | None = Field(
        None, description="Front-hop endpoint id for proxy chaining; pass null to clear back to direct"
    )


class ImportIn(BaseModel):
    text: str = Field(max_length=2_000_000, description="Share links (one per line), base64 subscription or Clash YAML")
    server_id: int | None = Field(None, description="Attach to an existing static server")
    server_name: str = Field("导入节点", description="Name of the static server to create when server_id is empty")
    group_ids: list[int] = []


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: str = ""
    color: str = "violet"
    endpoint_ids: list[int] = []


class GroupPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    color: str | None = None
    endpoint_ids: list[int] | None = None


class SharedLinkIn(BaseModel):
    enabled: bool
    quota_gb: float = Field(0, ge=0)
    reset_strategy: Reset | None = None
    reset_day: int | None = Field(None, ge=1, le=31)
    expire_at: datetime | None = None


class UserIn(BaseModel):
    username: str = Field(min_length=1, max_length=64, pattern=r"^[\w.\-@\u4e00-\u9fff]+$")
    note: str = ""
    enabled: bool = True
    group_ids: list[int] = []
    quota_gb: float = Field(0, ge=0, description="0 = unlimited")
    reset_strategy: Reset = "none"
    reset_day: int = Field(1, ge=1, le=31)
    expire_at: datetime | None = None


class UserPatch(BaseModel):
    username: str | None = Field(None, min_length=1, max_length=64, pattern=r"^[\w.\-@\u4e00-\u9fff]+$")
    note: str | None = None
    enabled: bool | None = None
    group_ids: list[int] | None = None
    quota_gb: float | None = Field(None, ge=0)
    reset_strategy: Reset | None = None
    reset_day: int | None = Field(None, ge=1, le=31)
    expire_at: datetime | None = None
    clear_expire: bool = False


class TokenIn(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    scope: Scope = "read"
    expires_days: int | None = Field(None, ge=1, le=3650)


class SettingsIn(BaseModel):
    site_title: str | None = None
    public_url: str | None = None
    sub_update_hours: int | None = Field(None, ge=1, le=168)
    support_url: str | None = None
    announcement: str | None = None


class ClashConfigIn(BaseModel):
    rules_text: str | None = Field(
        None, max_length=200_000,
        description="Clash rules, one per line (# comments allowed; empty string resets to built-in defaults)",
    )
    base_yaml: str | None = Field(
        None, max_length=200_000,
        description="Clash base & DNS YAML excluding proxies/proxy-groups/rules (empty string resets to defaults)",
    )
