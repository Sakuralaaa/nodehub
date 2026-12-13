"""Unauthenticated-by-session surfaces: subscription feeds and the node agent protocol."""
from __future__ import annotations

import hmac
import re
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import FileResponse, PlainTextResponse, RedirectResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Endpoint, Server, User, utcnow
from ..security import sha256
from ..serializers import base_url, get_setting, iso, sub_urls
from ..services.core import audit, build_agent_config, ingest_report
from ..services.links import render_link
from ..services.quota import is_active, next_reset, user_status
from ..services.subscription import detect_target, render_clash, render_singbox, render_v2ray, user_specs

router = APIRouter()
AGENT_DIR = Path(__file__).resolve().parents[3] / "agent"


def _user_by_token(db: Session, token: str) -> User:
    if not re.fullmatch(r"[A-Za-z0-9_\-]{8,64}", token or ""):
        raise HTTPException(404, "not found")
    u = db.scalar(select(User).where(User.token == token))
    if u is None:
        raise HTTPException(404, "not found")
    return u


def userinfo_header(u: User) -> str:
    exp = int(u.expire_at.timestamp()) if u.expire_at else 0
    # naive UTC → epoch
    if u.expire_at:
        from datetime import timezone
        exp = int(u.expire_at.replace(tzinfo=timezone.utc).timestamp())
    return f"upload={u.used_up}; download={u.used_down}; total={u.quota_bytes}; expire={exp}"


@router.get("/sub/{token}", tags=["subscription"],
            summary="Subscription feed. target=clash|v2ray|singbox (auto-detected from User-Agent if omitted)")
def subscription(token: str, request: Request, target: str | None = None, db: Session = Depends(get_db)):
    u = _user_by_token(db, token)
    ua = request.headers.get("user-agent", "")
    accept = request.headers.get("accept", "")
    if target is None and "text/html" in accept and "mozilla" in ua.lower() and detect_target(ua) == "v2ray":
        return RedirectResponse(f"/s/{token}", status_code=302)
    target = (target or detect_target(ua)).lower()
    now = utcnow()
    specs = user_specs(u) if is_active(u, now) else []
    title = get_setting(db, "site_title", "NodeHub")
    if not specs:
        # keep clients happy with a valid, empty-but-informative profile
        st = user_status(u, now)
        specs_note = {"limited": "流量已用尽", "expired": "已过期", "disabled": "已停用"}.get(st, "暂无可用节点")
        specs = [{"name": f"⚠️ {specs_note}", "type": "ss", "server": "127.0.0.1", "port": 1,
                  "cipher": "aes-128-gcm", "password": "disabled", "_region": ""}]
    if target in ("clash", "mihomo", "meta", "stash"):
        body = render_clash(
            specs,
            title=title,
            custom_rules=get_setting(db, "clash_rules"),
            custom_base=get_setting(db, "clash_base_yaml"),
        )
        mt, ext = "text/yaml; charset=utf-8", "yaml"
    elif target in ("singbox", "sing-box"):
        body, mt, ext = render_singbox(specs), "application/json; charset=utf-8", "json"
    else:
        body, mt, ext = render_v2ray(specs), "text/plain; charset=utf-8", "txt"
    u.last_sub_at, u.last_sub_ua = now, ua[:255]
    db.commit()
    interval = get_setting(db, "sub_update_hours", str(settings.sub_update_hours))
    fname = f"{title}-{u.username}.{ext}"
    headers = {
        "subscription-userinfo": userinfo_header(u),
        "profile-update-interval": str(interval),
        "content-disposition": f"attachment; filename*=UTF-8''{quote(fname)}",
        "profile-title": "base64:" + __import__("base64").b64encode(title.encode()).decode(),
        "cache-control": "no-store",
    }
    if get_setting(db, "support_url"):
        headers["profile-web-page-url"] = get_setting(db, "support_url")
    return Response(body, media_type=mt, headers=headers)


@router.get("/api/public/sub/{token}", tags=["subscription"], summary="Data for the public subscription page")
def sub_info(token: str, request: Request, db: Session = Depends(get_db)):
    u = _user_by_token(db, token)
    now = utcnow()
    base = base_url(request, db)
    nodes = []
    for s in user_specs(u):
        if s.get("_relay_only"):
            continue
        nodes.append({"name": s["name"], "type": s["type"], "region": s.get("_region", ""),
                      "dialer_proxy": s.get("dialer_proxy", ""),
                      "link": render_link(s) if is_active(u, now) else ""})
    return {
        "username": u.username, "status": user_status(u, now), "used_up": u.used_up, "used_down": u.used_down,
        "quota_bytes": u.quota_bytes, "expire_at": iso(u.expire_at), "reset_strategy": u.reset_strategy,
        "next_reset": iso(next_reset(u.reset_strategy, u.reset_day, now)),
        "groups": [g.name for g in u.groups], "nodes": nodes, "urls": sub_urls(base, u.token),
        "site_title": get_setting(db, "site_title", "NodeHub"), "announcement": get_setting(db, "announcement"),
        "support_url": get_setting(db, "support_url"),
    }


# ============================================================ agent protocol
def agent_server(request: Request, db: Session = Depends(get_db),
                 x_node_id: int = Header(..., alias="X-Node-Id")) -> Server:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        raise HTTPException(401, "missing node secret")
    srv = db.get(Server, x_node_id)
    if srv is None or srv.kind != "agent" or not srv.agent_secret_hash or \
            not hmac.compare_digest(srv.agent_secret_hash, sha256(auth[7:].strip())):
        raise HTTPException(401, "invalid node credentials")
    return srv


@router.get("/api/agent/v1/config", tags=["agent"], summary="Agent pulls desired client lists")
def agent_config(srv: Server = Depends(agent_server), db: Session = Depends(get_db)):
    cfg = build_agent_config(db, srv)
    srv.last_seen = utcnow()
    srv.config_revision = cfg["revision"]
    db.commit()
    return cfg


@router.post("/api/agent/v1/report", tags=["agent"], summary="Agent pushes traffic deltas & status")
async def agent_report(request: Request, srv: Server = Depends(agent_server), db: Session = Depends(get_db)):
    payload = await request.json()
    if not isinstance(payload, dict):
        raise HTTPException(422, "payload must be an object")
    kick = ingest_report(db, srv, payload)
    st = srv.geo_status if isinstance(srv.geo_status, dict) else {}
    check_geo = bool(st.get("check_requested"))
    if check_geo:
        cur = dict(st)
        cur["check_requested"] = False
        srv.geo_status = cur
    db.commit()
    cfg = build_agent_config(db, srv)
    return {"ok": True, "kick": kick, "revision": cfg["revision"], "check_geo": check_geo}


@router.post("/api/agent/v1/discover", tags=["agent"],
             summary="Agent registers inbounds discovered during migration (matched by xray_tag)")
async def agent_discover(request: Request, srv: Server = Depends(agent_server), db: Session = Depends(get_db)):
    payload = await request.json()
    created, updated = 0, 0
    existing = {e.xray_tag: e for e in srv.endpoints if e.xray_tag and e.dialer_proxy_endpoint_id is None}
    for e in srv.endpoints:
        if e.xray_tag and e.xray_tag not in existing:
            existing[e.xray_tag] = e
    existing_hy2 = next(
        (e for e in srv.endpoints if e.protocol == "hysteria2" and e.managed and e.dialer_proxy_endpoint_id is None),
        next((e for e in srv.endpoints if e.protocol == "hysteria2" and e.managed), None),
    )
    for ib in payload.get("inbounds", []):
        proto = ib.get("protocol")
        if proto not in ("vless", "vmess", "trojan", "hysteria2"):
            continue
        tag = ib.get("tag") or ""
        ep = existing_hy2 if proto == "hysteria2" else existing.get(tag)
        fields = {k: ib[k] for k in ("transport", "security", "port", "sni", "path", "ws_host", "service_name",
                                     "alpn", "flow", "reality_pbk", "reality_sid", "obfs", "obfs_password",
                                     "fingerprint") if ib.get(k) not in (None, "")}
        if ep is None:
            ep = Endpoint(server_id=srv.id, protocol=proto, managed=True, xray_tag=tag,
                          port=int(ib.get("port") or 443), sort_order=len(srv.endpoints) + created)
            for k, v in fields.items():
                setattr(ep, k, v)
            if proto == "hysteria2":
                ep.security, ep.transport, ep.xray_tag = "tls", "udp", ""
            listen = str(ib.get("listen") or "")
            if listen.startswith(("127.", "/", "@")) or listen in ("::1", "localhost"):
                # behind a reverse proxy: the inbound port is not the public one → admin must confirm first
                ep.enabled = False
                ep.name = f"{proto.upper()} {ep.transport or ''} (待确认公网端口)".strip()
                ep.security = "tls" if ep.transport in ("ws", "grpc", "httpupgrade", "xhttp") else ep.security
            db.add(ep)
            created += 1
        else:
            for k, v in fields.items():
                setattr(ep, k, v)
            updated += 1
    for k in ("xray_version", "hy2_version", "agent_version"):
        if payload.get(k):
            setattr(srv, k, str(payload[k])[:32])
    audit(db, request, "agent.discover", f"server:{srv.id}", {"created": created, "updated": updated},
          actor=f"agent:{srv.name}")
    db.commit()
    return {"ok": True, "created": created, "updated": updated}


# ============================================================ agent distribution
@router.get("/agent/install.sh", tags=["agent"], summary="Agent install script", response_class=PlainTextResponse)
def install_script():
    p = AGENT_DIR / "install.sh"
    if not p.exists():
        p = Path("/app/agent/install.sh")
    return PlainTextResponse(p.read_text(), media_type="text/x-shellscript")


@router.get("/agent/download/{name}", tags=["agent"], summary="Download a prebuilt agent binary")
def agent_download(name: str):
    if not re.fullmatch(r"nodehub-agent-linux-(amd64|arm64)", name):
        raise HTTPException(404, "unknown artifact")
    for d in (settings.agent_dist_dir, AGENT_DIR / "dist"):
        f = d / name
        if f.exists():
            return FileResponse(f, media_type="application/octet-stream", filename=name)
    raise HTTPException(404, "agent binary not built; run `make agent` or use the docker image")
