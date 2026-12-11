from __future__ import annotations

from datetime import datetime

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .models import Endpoint, Group, Server, Setting, User, utcnow
from .services.core import server_geo, server_online
from .services.quota import next_reset, server_limited, user_status
from .services.regions import flag, region_name
from .services.subscription import endpoint_label

GB = 1024 ** 3


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() + "Z" if dt else None


def get_setting(db: Session, key: str, default: str = "") -> str:
    s = db.get(Setting, key)
    return s.value if s and s.value != "" else default


def base_url(request: Request, db: Session) -> str:
    return (get_setting(db, "public_url") or settings.public_url or str(request.base_url)).rstrip("/")


def server_out(s: Server, *, with_endpoints: bool = False) -> dict:
    now = utcnow()
    d = {
        "id": s.id, "name": s.name, "kind": s.kind, "address": s.address, "region": s.region,
        "flag": flag(s.region), "region_name": region_name(s.region) if s.region else "",
        "provider": s.provider, "note": s.note, "enabled": s.enabled, "sort_order": s.sort_order,
        "online": server_online(s, now), "last_seen": iso(s.last_seen), "agent_version": s.agent_version,
        "xray_version": s.xray_version, "hy2_version": s.hy2_version, "system": s.system_info or {},
        "geo": server_geo(s),
        "total_up": s.total_up, "total_down": s.total_down,
        "quota_bytes": s.quota_bytes, "used_up": s.used_up, "used_down": s.used_down, "used_bytes": s.used_bytes,
        "limited": server_limited(s), "reset_strategy": s.reset_strategy, "reset_day": s.reset_day,
        "next_reset": iso(next_reset(s.reset_strategy, s.reset_day, now)),
        "last_reset_at": iso(s.last_reset_at),
        "agent_secret_hint": s.agent_secret_hint,
        "endpoint_count": len(s.endpoints), "created_at": iso(s.created_at),
    }
    if with_endpoints:
        d["endpoints"] = [endpoint_out(e) for e in s.endpoints]
    return d


def endpoint_out(e: Endpoint) -> dict:
    d = {c: getattr(e, c) for c in (
        "id", "server_id", "name", "protocol", "transport", "security", "port", "host", "sni", "path", "ws_host",
        "service_name", "alpn", "fingerprint", "flow", "reality_pbk", "reality_sid", "reality_spx", "allow_insecure",
        "obfs", "hop_ports", "up_mbps", "down_mbps", "ss_method", "managed", "xray_tag", "enabled", "sort_order",
        "dialer_proxy_endpoint_id")}
    d["label"] = endpoint_label(e)
    d["server_name"] = e.server.name if e.server else ""
    dp = e.dialer_proxy
    d["dialer_proxy_name"] = (
        f"{dp.server.name} · {endpoint_label(dp)}" if (dp and dp.server) else (endpoint_label(dp) if dp else "")
    )
    d["has_static_secret"] = bool(e.static_secret)
    d["group_ids"] = [g.id for g in e.groups]
    return d


def group_out(g: Group) -> dict:
    shared = next((u for u in g.users if u.shared_group_id == g.id), None)
    members = [u for u in g.users if u.shared_group_id is None]
    return {
        "id": g.id, "name": g.name, "description": g.description, "color": g.color,
        "endpoint_ids": [e.id for e in g.endpoints],
        "server_ids": sorted({e.server_id for e in g.endpoints}),
        "user_count": len(members), "user_ids": [u.id for u in members],
        "shared": user_out(shared) if shared else None,
        "created_at": iso(g.created_at),
    }


def user_out(u: User, *, secrets: bool = False) -> dict:
    now = utcnow()
    d = {
        "id": u.id, "username": u.username, "note": u.note, "enabled": u.enabled,
        "status": user_status(u, now), "token": u.token,
        "group_ids": [g.id for g in u.groups], "groups": [{"id": g.id, "name": g.name, "color": g.color}
                                                          for g in u.groups],
        "quota_bytes": u.quota_bytes, "used_up": u.used_up, "used_down": u.used_down, "used_bytes": u.used_bytes,
        "lifetime_used": u.lifetime_used, "reset_strategy": u.reset_strategy, "reset_day": u.reset_day,
        "next_reset": iso(next_reset(u.reset_strategy, u.reset_day, now)),
        "last_reset_at": iso(u.last_reset_at), "expire_at": iso(u.expire_at),
        "shared_group_id": u.shared_group_id, "last_sub_at": iso(u.last_sub_at), "last_sub_ua": u.last_sub_ua,
        "created_at": iso(u.created_at), "email": u.email,
    }
    if secrets:
        d.update(uuid=u.uuid, password=u.password)
    return d


def sub_urls(base: str, token: str) -> dict:
    s = f"{base}/sub/{token}"
    return {"page": f"{base}/s/{token}", "auto": s, "clash": f"{s}?target=clash", "v2ray": f"{s}?target=v2ray",
            "singbox": f"{s}?target=singbox"}


def all_groups(db: Session) -> list[Group]:
    return list(db.scalars(select(Group).order_by(Group.id)))
