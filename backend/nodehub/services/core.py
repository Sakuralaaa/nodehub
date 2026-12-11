"""Shared domain operations: audit, traffic recording, agent config, maintenance."""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timedelta

from fastapi import Request
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from ..config import settings
from ..models import AuditLog, Endpoint, Group, Server, TrafficSample, User, utcnow
from .quota import add_server_usage, add_usage, apply_reset, is_active, needs_reset, server_limited

log = logging.getLogger("nodehub")

SENSITIVE_KEYS = {"password", "secret", "token", "uuid", "admin_password", "static_secret", "obfs_password"}


def scrub(d):  # noqa: ANN001
    if isinstance(d, dict):
        return {k: ("***" if k in SENSITIVE_KEYS else scrub(v)) for k, v in d.items()}
    if isinstance(d, list):
        return [scrub(x) for x in d]
    return d


def audit(db: Session, request: Request | None, action: str, target: str = "", detail: dict | None = None,
          actor: str | None = None) -> None:
    p = getattr(request.state, "principal", None) if request is not None else None
    from ..security import client_ip

    db.add(AuditLog(actor=actor or (p.actor if p else "system"), action=action, target=target,
                    detail=scrub(detail or {}), ip=client_ip(request) if request is not None else ""))


def hour_bucket(ts: datetime) -> datetime:
    return ts.replace(minute=0, second=0, microsecond=0)


def add_sample(db: Session, bucket: datetime, server_id: int, user_id: int, up: int, down: int) -> None:
    if up <= 0 and down <= 0:
        return
    s = db.scalar(select(TrafficSample).where(TrafficSample.bucket == bucket, TrafficSample.server_id == server_id,
                                              TrafficSample.user_id == user_id))
    if s is None:
        db.add(TrafficSample(bucket=bucket, server_id=server_id, user_id=user_id, up=up, down=down))
        db.flush()
    else:
        s.up += up
        s.down += down


def server_online(srv: Server, now: datetime | None = None) -> bool:
    if srv.kind != "agent" or not srv.last_seen:
        return False
    return ((now or utcnow()) - srv.last_seen).total_seconds() < settings.node_offline_seconds


def server_geo(srv: Server) -> dict:
    """Effective Google & Meta CN-region (送中) status, combining agent probe with manual overrides."""
    st = srv.geo_status if isinstance(srv.geo_status, dict) else {}
    ov = srv.geo_override if isinstance(srv.geo_override, dict) else {}
    g_reg = str(st.get("google_region") or "").upper()
    m_reg = str(st.get("meta_region") or "").upper()
    g_ov = ov.get("google_cn") if isinstance(ov.get("google_cn"), bool) else None
    m_ov = ov.get("meta_cn") if isinstance(ov.get("meta_cn"), bool) else None
    g_cn = g_ov if g_ov is not None else (g_reg == "CN")
    m_cn = m_ov if m_ov is not None else (m_reg == "CN")
    return {
        "google_region": g_reg,
        "google_cn": bool(g_cn),
        "google_override": g_ov,
        "meta_region": m_reg,
        "meta_cn": bool(m_cn),
        "meta_override": m_ov,
        "checked_at": st.get("checked_at") or None,
        "check_requested": bool(st.get("check_requested")),
    }


# ------------------------------------------------------------------ agent config
def _dependent_endpoints(db: Session, root: Endpoint) -> list[Endpoint]:
    """Return `root` plus all enabled endpoints (on enabled, non-limited servers) that transitively
    chain through `root` via `dialer_proxy_endpoint_id`, so the front-hop agent authorizes their users."""
    out: list[Endpoint] = [root]
    seen: set[int] = {root.id}
    frontier: list[int] = [root.id]
    while frontier:
        children = list(db.scalars(
            select(Endpoint)
            .where(Endpoint.dialer_proxy_endpoint_id.in_(frontier), Endpoint.enabled.is_(True))
            .options(selectinload(Endpoint.server), selectinload(Endpoint.groups).selectinload(Group.users))
        ))
        next_frontier: list[int] = []
        for child in children:
            if child.id in seen:
                continue
            if not child.server or not child.server.enabled or server_limited(child.server):
                continue
            seen.add(child.id)
            out.append(child)
            next_frontier.append(child.id)
        frontier = next_frontier
    return out


def users_for_endpoint(db: Session, ep: Endpoint, now: datetime) -> list[User]:
    seen: dict[int, User] = {}
    for dep in _dependent_endpoints(db, ep):
        for g in dep.groups:
            for u in g.users:
                if u.id not in seen and is_active(u, now):
                    seen[u.id] = u
    return sorted(seen.values(), key=lambda u: u.id)


def build_agent_config(db: Session, srv: Server) -> dict:
    now = utcnow()
    srv = db.scalar(select(Server).where(Server.id == srv.id).options(
        selectinload(Server.endpoints).selectinload(Endpoint.groups).selectinload(Group.users)))
    inbounds_meta: dict[str, dict] = {}
    inbounds_clients: dict[str, dict[str, tuple[int, dict]]] = {}
    hy2_users: dict[str, str] = {}
    srv_active = bool(srv.enabled) and not server_limited(srv)
    for ep in srv.endpoints:
        if not ep.managed:
            continue
        users = users_for_endpoint(db, ep, now) if (srv_active and ep.enabled) else []
        if ep.protocol == "hysteria2":
            for u in users:
                hy2_users[u.password] = u.email
            continue
        if not ep.xray_tag:
            continue
        inbounds_meta.setdefault(ep.xray_tag, {"tag": ep.xray_tag, "protocol": ep.protocol})
        bucket = inbounds_clients.setdefault(ep.xray_tag, {})
        for u in users:
            c: dict = {"email": u.email}
            if ep.protocol in ("vless", "vmess"):
                c["id"] = u.uuid
                if ep.protocol == "vless" and ep.flow:
                    c["flow"] = ep.flow
            else:
                c["password"] = u.password
            bucket[u.email] = (u.id, c)
    inbounds = [
        {**meta, "clients": [c for _, c in sorted(inbounds_clients[tag].values(), key=lambda item: item[0])]}
        for tag, meta in inbounds_meta.items()
    ]
    body = {"xray": {"inbounds": inbounds}, "hysteria2": {"users": hy2_users}}
    rev = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16]
    return {"revision": rev, "report_interval": 60, **body}


def ingest_report(db: Session, srv: Server, payload: dict) -> list[str]:
    """Apply an agent report. Returns emails to kick (users that crossed their quota in this report)."""
    now = utcnow()
    bucket = hour_bucket(now)
    kick: list[str] = []
    users_traffic: dict = payload.get("users") or {}
    ids = [int(e[1:]) for e in users_traffic if isinstance(e, str) and e.startswith("u") and e[1:].isdigit()]
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
    for email, t in users_traffic.items():
        if not (isinstance(email, str) and email.startswith("u") and email[1:].isdigit()):
            continue
        u = users.get(int(email[1:]))
        if not u:
            continue
        up, down = int(t.get("up", 0)), int(t.get("down", 0))
        if add_usage(u, up, down, now):
            kick.append(email)
        add_sample(db, bucket, srv.id, u.id, up, down)
    # node totals: prefer explicit totals, fall back to user sum
    tot = payload.get("total") or {}
    n_up = int(tot.get("up", 0)) if tot else sum(int(t.get("up", 0)) for t in users_traffic.values())
    n_down = int(tot.get("down", 0)) if tot else sum(int(t.get("down", 0)) for t in users_traffic.values())
    srv.total_up += max(n_up, 0)
    srv.total_down += max(n_down, 0)
    crossed_srv = add_server_usage(srv, n_up, n_down)
    srv_blocked = (not srv.enabled) or server_limited(srv)
    add_sample(db, bucket, srv.id, 0, max(n_up, 0), max(n_down, 0))
    srv.last_seen = now
    for k in ("agent_version", "xray_version", "hy2_version"):
        if payload.get(k):
            setattr(srv, k, str(payload[k])[:32])
    if isinstance(payload.get("system"), dict):
        srv.system_info = {k: v for k, v in payload["system"].items() if k in
                           ("uptime", "load", "os", "arch", "hostname", "xray_running", "hy2_running", "online")}
    if isinstance(payload.get("geo"), dict):
        raw = payload["geo"]
        cur = dict(srv.geo_status) if isinstance(srv.geo_status, dict) else {}
        for key in ("google_region", "meta_region"):
            if key in raw:
                val = str(raw.get(key) or "").strip().upper()
                cur[key] = val if (len(val) == 2 and val.isalpha()) else ""
        checked = str(raw.get("checked_at") or "").strip()[:40]
        if checked:
            if checked != cur.get("checked_at"):
                cur["check_requested"] = False
            cur["checked_at"] = checked
        srv.geo_status = cur
    # if this server is disabled or over its own quota, kick every active user on THIS server only
    if srv_blocked:
        for email in users_traffic:
            if isinstance(email, str) and email.startswith("u") and email[1:].isdigit() and email not in kick:
                kick.append(email)
        if crossed_srv:
            srv_full = db.scalar(select(Server).where(Server.id == srv.id).options(
                selectinload(Server.endpoints).selectinload(Endpoint.groups)))
            if srv_full:
                for ep in srv_full.endpoints:
                    if not ep.managed or not ep.enabled:
                        continue
                    for u in users_for_endpoint(db, ep, now):
                        if u.email not in kick:
                            kick.append(u.email)
    # anyone still online but no longer allowed (expired/disabled, or server blocked) also gets kicked
    for email in payload.get("online") or []:
        if isinstance(email, str) and email.startswith("u") and email[1:].isdigit():
            u = users.get(int(email[1:])) or db.get(User, int(email[1:]))
            if srv_blocked or u is None or not is_active(u, now):
                if email not in kick:
                    kick.append(email)
    return kick


# ------------------------------------------------------------------ maintenance
def run_maintenance(db: Session) -> dict:
    now = utcnow()
    resets = 0
    server_resets = 0
    for u in db.scalars(select(User).where(User.reset_strategy != "none")):
        if needs_reset(u, now):
            apply_reset(u, now)
            resets += 1
    for s in db.scalars(select(Server).where(Server.reset_strategy != "none")):
        if needs_reset(s, now):
            apply_reset(s, now)
            server_resets += 1
    cutoff = now - timedelta(days=settings.retention_days)
    db.execute(delete(TrafficSample).where(TrafficSample.bucket < cutoff))
    db.commit()
    return {"resets": resets, "server_resets": server_resets}
