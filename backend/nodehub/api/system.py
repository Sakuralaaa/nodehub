"""Auth, dashboard, traffic analytics, API tokens, audit log, settings."""
from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Admin, ApiToken, AuditLog, Endpoint, Group, Server, Setting, TrafficSample, User, utcnow
from ..schemas import ClashConfigIn, LoginIn, SettingsIn, TokenIn
from ..security import (CSRF_COOKIE, SESSION_COOKIE, Principal, client_ip, create_session, generate_api_token,
                        login_limiter, require_admin, require_read, require_write, resolve_principal, verify_password)
from ..serializers import get_setting, iso
from ..services.core import audit, server_online
from ..services.quota import server_limited, user_status
from ..services.subscription import (CLASH_TARGETS, default_clash_base_yaml, default_clash_rules_text, endpoint_spec,
                                     parse_clash_base_yaml, parse_clash_rules, render_clash)

router = APIRouter(prefix="/api/v1")

RANGES = {"24h": (timedelta(hours=24), "hour"), "7d": (timedelta(days=7), "day"),
          "30d": (timedelta(days=30), "day")}


# ============================================================ auth
@router.post("/auth/login", tags=["auth"], summary="Admin login (sets HttpOnly session cookie + CSRF cookie)")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    wait = login_limiter.blocked(ip)
    if wait:
        raise HTTPException(429, f"Too many failed attempts. Retry in {wait}s",
                            headers={"Retry-After": str(wait)})
    admin = db.scalar(select(Admin).where(Admin.username == body.username))
    if not admin or not verify_password(body.password, admin.password_hash):
        login_limiter.fail(ip)
        audit(db, request, "auth.login_failed", body.username[:64], actor="anonymous")
        db.commit()
        raise HTTPException(401, "用户名或密码错误 / invalid credentials")
    login_limiter.reset(ip)
    tok, csrf = create_session(admin.username)
    max_age = settings.session_hours * 3600
    response.set_cookie(SESSION_COOKIE, tok, httponly=True, secure=settings.cookie_secure, samesite="strict",
                        max_age=max_age, path="/")
    response.set_cookie(CSRF_COOKIE, csrf, httponly=False, secure=settings.cookie_secure, samesite="strict",
                        max_age=max_age, path="/")
    audit(db, request, "auth.login", admin.username, actor=f"admin:{admin.username}")
    db.commit()
    return {"ok": True, "username": admin.username, "csrf": csrf}


@router.post("/auth/logout", tags=["auth"])
def logout(response: Response):
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return {"ok": True}


@router.get("/auth/me", tags=["auth"])
def me(request: Request, db: Session = Depends(get_db)):
    p: Principal | None = resolve_principal(request, db)
    if not p:
        raise HTTPException(401, "Not authenticated")
    return {"actor": p.actor, "scope": p.scope, "via": p.via}


# ============================================================ dashboard / traffic
def _series(db: Session, rng: str, *, server_id: int | None = None, user_id: int | None = None,
            per: str | None = None) -> dict:
    if rng not in RANGES:
        raise HTTPException(422, "range must be 24h, 7d or 30d")
    span, step = RANGES[rng]
    now = utcnow()
    if step == "hour":
        end = now.replace(minute=0, second=0, microsecond=0)
        start = end - timedelta(hours=23)
    else:
        end = now.replace(hour=0, minute=0, second=0, microsecond=0)
        start = end - timedelta(days=span.days - 1)
    q = select(TrafficSample).where(TrafficSample.bucket >= start)
    if user_id is not None:
        q = q.where(TrafficSample.user_id == user_id)
    elif per == "user":
        q = q.where(TrafficSample.user_id != 0)
    else:
        q = q.where(TrafficSample.user_id == 0)
    if server_id is not None:
        q = q.where(TrafficSample.server_id == server_id)
    rows = list(db.scalars(q))

    def key(b):  # noqa: ANN001, ANN202
        return b.replace(minute=0, second=0, microsecond=0) if step == "hour" else b.replace(
            hour=0, minute=0, second=0, microsecond=0)

    # time axis
    axis, t = [], key(start)
    while t <= now:
        axis.append(t)
        t += timedelta(hours=1) if step == "hour" else timedelta(days=1)
    names: dict[int, str] = {}
    if per == "server":
        names = {s.id: s.name for s in db.scalars(select(Server))}
    buckets: dict = {a: {"up": 0, "down": 0} for a in axis}
    for r in rows:
        k = key(r.bucket)
        if k not in buckets:
            continue
        buckets[k]["up"] += r.up
        buckets[k]["down"] += r.down
        if per == "server":
            n = names.get(r.server_id, f"#{r.server_id}")
            buckets[k][n] = buckets[k].get(n, 0) + r.up + r.down
    active = sorted({k for v in buckets.values() for k in v if k not in ("up", "down")})
    for v in buckets.values():
        for k in active:
            v.setdefault(k, 0)
    points = [{"t": iso(a), **v} for a, v in buckets.items()]
    return {"range": rng, "step": step, "points": points, "series": active,
            "total_up": sum(p["up"] for p in points), "total_down": sum(p["down"] for p in points)}


@router.get("/traffic/series", tags=["traffic"],
            summary="Traffic time series. per=server stacks by server; user_id filters one user")
def traffic_series(range: str = "24h", server_id: int | None = None, user_id: int | None = None,  # noqa: A002
                   per: str | None = None, db: Session = Depends(get_db), _=Depends(require_read)):
    return _series(db, range, server_id=server_id, user_id=user_id, per=per)


@router.get("/traffic/top-users", tags=["traffic"], summary="Users ranked by traffic in a time range")
def top_users(range: str = "7d", limit: int = 10, db: Session = Depends(get_db),  # noqa: A002
              _=Depends(require_read)):
    span, _s = RANGES.get(range, RANGES["7d"])
    start = utcnow() - span
    rows = db.execute(select(TrafficSample.user_id, func.sum(TrafficSample.up), func.sum(TrafficSample.down))
                      .where(TrafficSample.bucket >= start, TrafficSample.user_id != 0)
                      .group_by(TrafficSample.user_id)
                      .order_by((func.sum(TrafficSample.up) + func.sum(TrafficSample.down)).desc())
                      .limit(limit)).all()
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_([r[0] for r in rows])))}
    return [{"user_id": uid, "username": users[uid].username if uid in users else f"#{uid}",
             "up": int(up or 0), "down": int(down or 0), "total": int((up or 0) + (down or 0)),
             "quota_bytes": users[uid].quota_bytes if uid in users else 0,
             "used_bytes": users[uid].used_bytes if uid in users else 0}
            for uid, up, down in rows]


@router.get("/traffic/servers", tags=["traffic"], summary="Per-server traffic totals in a time range")
def server_traffic(range: str = "24h", db: Session = Depends(get_db), _=Depends(require_read)):  # noqa: A002
    span, _s = RANGES.get(range, RANGES["24h"])
    now = utcnow()
    if range == "24h":
        start = now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=23)
    else:
        start = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=span.days - 1)
    rows = dict((sid, (int(u or 0), int(d or 0))) for sid, u, d in db.execute(
        select(TrafficSample.server_id, func.sum(TrafficSample.up), func.sum(TrafficSample.down))
        .where(TrafficSample.bucket >= start, TrafficSample.user_id == 0).group_by(TrafficSample.server_id)))
    return [{"server_id": s.id, "name": s.name, "region": s.region, "up": rows.get(s.id, (0, 0))[0],
             "down": rows.get(s.id, (0, 0))[1]} for s in db.scalars(select(Server).order_by(Server.sort_order,
                                                                                              Server.id))]


@router.get("/dashboard/summary", tags=["traffic"], summary="Headline numbers for the dashboard")
def summary(db: Session = Depends(get_db), _=Depends(require_read)):
    now = utcnow()
    servers = list(db.scalars(select(Server)))
    users = list(db.scalars(select(User).where(User.shared_group_id.is_(None))))
    statuses: dict[str, int] = {}
    for u in users:
        st = user_status(u, now)
        statuses[st] = statuses.get(st, 0) + 1
    hour_now = now.replace(minute=0, second=0, microsecond=0)
    day_start = hour_now - timedelta(hours=23)
    prev_start = day_start - timedelta(hours=24)
    day = db.execute(select(func.sum(TrafficSample.up), func.sum(TrafficSample.down)).where(
        TrafficSample.bucket >= day_start, TrafficSample.user_id == 0)).one()
    prev = db.execute(select(func.sum(TrafficSample.up), func.sum(TrafficSample.down)).where(
        TrafficSample.bucket >= prev_start, TrafficSample.bucket < day_start,
        TrafficSample.user_id == 0)).one()
    month = db.execute(select(func.sum(TrafficSample.up), func.sum(TrafficSample.down)).where(
        TrafficSample.bucket >= now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=29),
        TrafficSample.user_id == 0)).one()
    near = [u for u in users if u.quota_bytes and u.used_bytes / u.quota_bytes >= 0.8
            and user_status(u, now) == "active"]
    expiring = [u for u in users if u.expire_at and now < u.expire_at < now + timedelta(days=7)]
    agent_servers = [s for s in servers if s.kind == "agent"]
    servers_near_quota = [s for s in agent_servers if s.quota_bytes and s.used_bytes / s.quota_bytes >= 0.8]
    return {
        "servers": {"total": len(servers), "agent": len(agent_servers),
                    "online": sum(1 for s in agent_servers if server_online(s, now)),
                    "limited": sum(1 for s in agent_servers if server_limited(s)),
                    "static": len(servers) - len(agent_servers)},
        "endpoints": db.scalar(select(func.count(Endpoint.id))) or 0,
        "groups": db.scalar(select(func.count(Group.id))) or 0,
        "users": {"total": len(users), **statuses},
        "traffic_24h": {"up": int(day[0] or 0), "down": int(day[1] or 0)},
        "traffic_prev_24h": {"up": int(prev[0] or 0), "down": int(prev[1] or 0)},
        "traffic_30d": {"up": int(month[0] or 0), "down": int(month[1] or 0)},
        "near_quota": [{"id": u.id, "username": u.username, "used_bytes": u.used_bytes,
                        "quota_bytes": u.quota_bytes} for u in near][:8],
        "expiring_soon": [{"id": u.id, "username": u.username, "expire_at": iso(u.expire_at)} for u in expiring][:8],
        "servers_near_quota": [{"id": s.id, "name": s.name, "used_bytes": s.used_bytes,
                                "quota_bytes": s.quota_bytes, "limited": server_limited(s)}
                               for s in servers_near_quota][:8],
    }


# ============================================================ API tokens (admin)
def _token_out(t: ApiToken) -> dict:
    return {"id": t.id, "name": t.name, "prefix": t.prefix, "scope": t.scope, "created_at": iso(t.created_at),
            "last_used_at": iso(t.last_used_at), "expires_at": iso(t.expires_at), "revoked": t.revoked}


@router.get("/tokens", tags=["tokens"])
def list_tokens(db: Session = Depends(get_db), _=Depends(require_admin)):
    return [_token_out(t) for t in db.scalars(select(ApiToken).order_by(ApiToken.id.desc()))]


@router.post("/tokens", tags=["tokens"], summary="Create a scoped API token. The raw token is returned ONCE.")
def create_token(body: TokenIn, request: Request, db: Session = Depends(get_db), _=Depends(require_admin)):
    raw, prefix, h = generate_api_token()
    t = ApiToken(name=body.name, prefix=prefix, token_hash=h, scope=body.scope,
                 expires_at=utcnow() + timedelta(days=body.expires_days) if body.expires_days else None)
    db.add(t)
    db.flush()
    audit(db, request, "token.create", f"token:{t.id}", {"name": t.name, "scope": t.scope})
    db.commit()
    return _token_out(t) | {"token": raw}


@router.delete("/tokens/{tid}", tags=["tokens"], summary="Revoke an API token")
def revoke_token(tid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_admin)):
    t = db.get(ApiToken, tid)
    if not t:
        raise HTTPException(404, "token not found")
    t.revoked = True
    audit(db, request, "token.revoke", f"token:{tid}", {"name": t.name})
    db.commit()
    return _token_out(t)


# ============================================================ audit / settings
@router.get("/audit", tags=["audit"], summary="Audit log of admin/API actions")
def audit_log(limit: int = 100, offset: int = 0, action: str = "", db: Session = Depends(get_db),
              _=Depends(require_admin)):
    q = select(AuditLog).order_by(AuditLog.id.desc()).limit(min(limit, 500)).offset(offset)
    if action:
        q = q.where(AuditLog.action.startswith(action))
    return [{"id": a.id, "ts": iso(a.ts), "actor": a.actor, "action": a.action, "target": a.target,
             "detail": a.detail, "ip": a.ip} for a in db.scalars(q)]


SETTING_KEYS = ("site_title", "public_url", "sub_update_hours", "support_url", "announcement")


@router.get("/settings", tags=["settings"])
def get_settings(db: Session = Depends(get_db), _=Depends(require_admin)):
    return {k: get_setting(db, k) for k in SETTING_KEYS} | {"timezone": settings.timezone}


@router.put("/settings", tags=["settings"])
def put_settings(body: SettingsIn, request: Request, db: Session = Depends(get_db), _=Depends(require_admin)):
    for k, v in body.model_dump(exclude_unset=True).items():
        s = db.get(Setting, k) or Setting(key=k)
        s.value = "" if v is None else str(v)
        db.merge(s)
    audit(db, request, "settings.update", "", body.model_dump(exclude_unset=True))
    db.commit()
    return {k: get_setting(db, k) for k in SETTING_KEYS}


# ============================================================ clash rules & template
def _clash_config_out(db: Session) -> dict:
    raw_rules = get_setting(db, "clash_rules")
    raw_base = get_setting(db, "clash_base_yaml")
    def_rules = default_clash_rules_text()
    def_base = default_clash_base_yaml()
    return {
        "rules_text": raw_rules or def_rules,
        "base_yaml": raw_base or def_base,
        "custom_rules": bool(raw_rules),
        "custom_base": bool(raw_base),
        "default_rules_text": def_rules,
        "default_base_yaml": def_base,
        "available_targets": list(CLASH_TARGETS),
    }


@router.get("/clash-config", tags=["settings"], summary="Get Clash rules and base/DNS YAML template")
def get_clash_config(db: Session = Depends(get_db), _=Depends(require_read)):
    return _clash_config_out(db)


@router.put("/clash-config", tags=["settings"], summary="Update Clash rules and/or base/DNS YAML (takes effect immediately)")
def put_clash_config(body: ClashConfigIn, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    data = body.model_dump(exclude_unset=True)
    changed: dict[str, object] = {}
    if "rules_text" in data:
        raw = (data["rules_text"] or "").strip()
        if raw:
            try:
                parsed = parse_clash_rules(raw)
            except ValueError as e:
                raise HTTPException(422, str(e)) from e
            changed["rules_count"] = len(parsed)
        else:
            changed["rules_reset"] = True
        s = db.get(Setting, "clash_rules") or Setting(key="clash_rules")
        s.value = raw
        db.merge(s)
    if "base_yaml" in data:
        raw = (data["base_yaml"] or "").strip()
        if raw:
            try:
                parse_clash_base_yaml(raw)
            except ValueError as e:
                raise HTTPException(422, str(e)) from e
            changed["custom_base"] = True
        else:
            changed["base_reset"] = True
        s = db.get(Setting, "clash_base_yaml") or Setting(key="clash_base_yaml")
        s.value = raw
        db.merge(s)
    audit(db, request, "settings.clash_config", "", changed)
    db.commit()
    return _clash_config_out(db)


@router.post("/clash-config/preview", tags=["settings"], summary="Validate draft Clash rules/base YAML and render a sample profile")
def preview_clash_config(body: ClashConfigIn, db: Session = Depends(get_db), _=Depends(require_read)):
    raw_rules = body.rules_text if body.rules_text is not None else get_setting(db, "clash_rules")
    raw_base = body.base_yaml if body.base_yaml is not None else get_setting(db, "clash_base_yaml")
    parsed_rules: list[str] | None = None
    parsed_base: dict | None = None
    if raw_rules and raw_rules.strip():
        try:
            parsed_rules = parse_clash_rules(raw_rules)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
    if raw_base and raw_base.strip():
        try:
            parsed_base = parse_clash_base_yaml(raw_base)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
    eps = list(db.scalars(select(Endpoint).where(Endpoint.enabled.is_(True)).limit(6)))
    specs = []
    for ep in eps:
        if ep.server and ep.server.enabled:
            sp = endpoint_spec(ep)
            if "uuid" in sp:
                sp["uuid"] = "00000000-0000-0000-0000-000000000000"
            if "password" in sp:
                sp["password"] = "********"
            if "obfs_password" in sp and sp["obfs_password"]:
                sp["obfs_password"] = "********"
            specs.append(sp)
    if not specs:
        specs = [{"name": "🇺🇸 Sample · VLESS Reality", "type": "vless", "server": "example.com", "port": 443,
                  "uuid": "00000000-0000-0000-0000-000000000000", "network": "tcp", "security": "reality",
                  "sni": "www.microsoft.com", "pbk": "sample-key", "fp": "chrome", "_region": "US"}]
    title = get_setting(db, "site_title", "NodeHub")
    rendered = render_clash(specs, title=title, custom_rules=parsed_rules, custom_base=parsed_base)
    return {"yaml": rendered, "rule_count": len(parsed_rules) if parsed_rules is not None else len(default_clash_rules_text().splitlines())}
