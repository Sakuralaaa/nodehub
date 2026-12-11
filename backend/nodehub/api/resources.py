"""Servers, endpoints, static import, groups, users."""
from __future__ import annotations

import secrets
import uuid as uuidlib
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..models import Endpoint, Group, Server, User, new_token, utcnow
from ..schemas import (EndpointIn, EndpointPatch, GroupIn, GroupPatch, ImportIn, ServerIn, ServerPatch, SharedLinkIn,
                       UserIn, UserPatch)
from ..security import require_read, require_write, sha256
from ..serializers import (GB, base_url, endpoint_out, group_out, server_out, sub_urls, user_out)
from ..services.core import audit, build_agent_config
from ..services.links import LinkError, parse_any, render_link
from ..services.quota import user_status
from ..services.regions import guess_region
from ..services.subscription import endpoint_spec

router = APIRouter(prefix="/api/v1")


def _get(db: Session, model, oid: int):  # noqa: ANN001
    obj = db.get(model, oid)
    if obj is None:
        raise HTTPException(404, f"{model.__name__} {oid} not found")
    return obj


# ============================================================ servers
@router.get("/servers", tags=["servers"], summary="List servers (VPS) with status")
def list_servers(db: Session = Depends(get_db), _=Depends(require_read)):
    rows = db.scalars(
        select(Server).options(
            selectinload(Server.endpoints).selectinload(Endpoint.groups),
            selectinload(Server.endpoints).selectinload(Endpoint.dialer_proxy).selectinload(Endpoint.server),
        ).order_by(Server.sort_order, Server.id)
    )
    return [server_out(s, with_endpoints=True) for s in rows]


@router.post("/servers", tags=["servers"], summary="Register a server. Returns the agent secret ONCE.")
def create_server(body: ServerIn, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    data = body.model_dump()
    quota_gb = data.pop("quota_gb", 0) or 0
    if data.get("reset_strategy") == "weekly":
        data["reset_day"] = min(max(data.get("reset_day", 1), 1), 7)
    s = Server(**data, quota_bytes=int(quota_gb * GB))
    if not s.region:
        s.region = guess_region(s.name)
    secret = None
    if s.kind == "agent":
        secret = "nhs_" + secrets.token_urlsafe(32)
        s.agent_secret_hash, s.agent_secret_hint = sha256(secret), secret[-4:]
    db.add(s)
    db.flush()
    audit(db, request, "server.create", f"server:{s.id}", {"name": s.name, "quota_gb": quota_gb})
    db.commit()
    out = server_out(s, with_endpoints=True)
    if secret:
        out["agent_secret"] = secret
        out["install"] = _install_cmd(request, db, s, secret)
    return out


def _install_cmd(request: Request, db: Session, s: Server, secret: str) -> str:
    base = base_url(request, db)
    return (f"curl -fsSL {base}/agent/install.sh | sudo bash -s -- --panel {base} "
            f"--node-id {s.id} --secret {secret}")


@router.get("/servers/{sid}", tags=["servers"])
def get_server(sid: int, db: Session = Depends(get_db), _=Depends(require_read)):
    return server_out(_get(db, Server, sid), with_endpoints=True)


@router.patch("/servers/{sid}", tags=["servers"])
def patch_server(sid: int, body: ServerPatch, request: Request, db: Session = Depends(get_db),
                 _=Depends(require_write)):
    s = _get(db, Server, sid)
    data = body.model_dump(exclude_unset=True)
    if "quota_gb" in data:
        s.quota_bytes = int((data.pop("quota_gb") or 0) * GB)
    if "google_cn" in data or "meta_cn" in data:
        ov = dict(s.geo_override) if isinstance(s.geo_override, dict) else {}
        for key in ("google_cn", "meta_cn"):
            if key in data:
                val = data.pop(key)
                if val is None:
                    ov.pop(key, None)
                else:
                    ov[key] = bool(val)
        s.geo_override = ov
    for k, v in data.items():
        setattr(s, k, v)
    if s.reset_strategy == "weekly":
        s.reset_day = min(max(s.reset_day, 1), 7)
    audit(db, request, "server.update", f"server:{sid}", body.model_dump(exclude_unset=True))
    db.commit()
    return server_out(s, with_endpoints=True)


@router.post("/servers/{sid}/reset-traffic", tags=["servers"],
             summary="Zero a server's current-cycle traffic usage (restores it if over quota)")
def reset_server_traffic(sid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    s = _get(db, Server, sid)
    s.used_up = s.used_down = 0
    s.last_reset_at = utcnow()
    audit(db, request, "server.reset_traffic", f"server:{sid}", {"name": s.name})
    db.commit()
    return server_out(s, with_endpoints=True)


@router.delete("/servers/{sid}", tags=["servers"])
def delete_server(sid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    s = _get(db, Server, sid)
    ep_ids = [e.id for e in s.endpoints]
    if ep_ids:
        db.execute(update(Endpoint).where(Endpoint.dialer_proxy_endpoint_id.in_(ep_ids))
                   .values(dialer_proxy_endpoint_id=None))
    db.delete(s)
    audit(db, request, "server.delete", f"server:{sid}", {"name": s.name})
    db.commit()
    return {"ok": True}


@router.post("/servers/{sid}/rotate-secret", tags=["servers"],
             summary="Generate a new agent secret (old one stops working). Returns it ONCE.")
def rotate_secret(sid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    s = _get(db, Server, sid)
    if s.kind != "agent":
        raise HTTPException(400, "static servers have no agent")
    secret = "nhs_" + secrets.token_urlsafe(32)
    s.agent_secret_hash, s.agent_secret_hint = sha256(secret), secret[-4:]
    audit(db, request, "server.rotate_secret", f"server:{sid}")
    db.commit()
    return {"agent_secret": secret, "install": _install_cmd(request, db, s, secret)}


@router.post("/servers/{sid}/check-geo", tags=["servers"],
             summary="Request the server's agent to run a Google/Meta CN geo-probe on its next heartbeat")
def check_server_geo(sid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    s = _get(db, Server, sid)
    if s.kind != "agent":
        raise HTTPException(400, "static servers have no agent; set google_cn / meta_cn manually")
    cur = dict(s.geo_status) if isinstance(s.geo_status, dict) else {}
    cur["check_requested"] = True
    s.geo_status = cur
    audit(db, request, "server.check_geo", f"server:{sid}", {"name": s.name})
    db.commit()
    return server_out(s, with_endpoints=True)


@router.get("/servers/{sid}/agent-config", tags=["servers"],
            summary="Preview the client lists the agent on this server will apply")
def preview_agent_config(sid: int, db: Session = Depends(get_db), _=Depends(require_write)):
    return build_agent_config(db, _get(db, Server, sid))


# ============================================================ endpoints
@router.get("/endpoints", tags=["endpoints"])
def list_endpoints(server_id: int | None = None, db: Session = Depends(get_db), _=Depends(require_read)):
    q = select(Endpoint).options(
        selectinload(Endpoint.server),
        selectinload(Endpoint.groups),
        selectinload(Endpoint.dialer_proxy).selectinload(Endpoint.server),
    ).order_by(Endpoint.server_id, Endpoint.sort_order, Endpoint.id)
    if server_id:
        q = q.where(Endpoint.server_id == server_id)
    return [endpoint_out(e) for e in db.scalars(q)]


def _to_naive_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _validate_ep(e: Endpoint, srv: Server | None = None, db: Session | None = None) -> None:
    if srv is not None and srv.kind == "static":
        e.managed = False
    if e.protocol == "hysteria2":
        e.security, e.transport = "tls", "udp"
    if e.security == "reality" and not e.reality_pbk:
        raise HTTPException(422, "reality endpoints need reality_pbk (public key)")
    if not e.managed and not e.static_secret:
        raise HTTPException(422, "static (unmanaged) endpoints need static_secret (uuid/password)")
    if e.managed and e.protocol not in ("hysteria2",) and not e.xray_tag:
        e.xray_tag = f"nh-{e.protocol}-{e.transport}-{e.port}"
    if e.dialer_proxy_endpoint_id is not None and db is not None:
        if e.id is not None and e.dialer_proxy_endpoint_id == e.id:
            raise HTTPException(422, "endpoint cannot use itself as dialer_proxy")
        target = db.get(Endpoint, e.dialer_proxy_endpoint_id)
        if target is None:
            raise HTTPException(422, f"dialer_proxy_endpoint_id {e.dialer_proxy_endpoint_id} not found")
        visited = {e.id} if e.id is not None else set()
        cur: Endpoint | None = target
        while cur is not None:
            if cur.id in visited:
                raise HTTPException(422, "dialer_proxy cycle detected")
            visited.add(cur.id)
            if len(visited) > 8:
                raise HTTPException(422, "dialer_proxy chain too deep")
            cur = db.get(Endpoint, cur.dialer_proxy_endpoint_id) if cur.dialer_proxy_endpoint_id else None


@router.post("/endpoints", tags=["endpoints"], summary="Create an endpoint (inbound) on a server")
def create_endpoint(body: EndpointIn, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    srv = _get(db, Server, body.server_id)
    e = Endpoint(**body.model_dump())
    _validate_ep(e, srv, db)
    db.add(e)
    db.flush()
    audit(db, request, "endpoint.create", f"endpoint:{e.id}", body.model_dump())
    db.commit()
    db.refresh(e)
    return endpoint_out(e)


@router.patch("/endpoints/{eid}", tags=["endpoints"])
def patch_endpoint(eid: int, body: EndpointPatch, request: Request, db: Session = Depends(get_db),
                   _=Depends(require_write)):
    e = _get(db, Endpoint, eid)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(e, k, v)
    _validate_ep(e, e.server, db)
    audit(db, request, "endpoint.update", f"endpoint:{eid}", body.model_dump(exclude_unset=True))
    db.commit()
    db.refresh(e)
    return endpoint_out(e)


@router.delete("/endpoints/{eid}", tags=["endpoints"])
def delete_endpoint(eid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    e = _get(db, Endpoint, eid)
    db.execute(update(Endpoint).where(Endpoint.dialer_proxy_endpoint_id == eid).values(dialer_proxy_endpoint_id=None))
    db.delete(e)
    audit(db, request, "endpoint.delete", f"endpoint:{eid}")
    db.commit()
    return {"ok": True}


# ============================================================ static import
def _spec_to_endpoint(spec: dict, server_id: int) -> Endpoint:
    t = spec["type"]
    return Endpoint(
        server_id=server_id, name=spec.get("name", "")[:96], protocol=t,
        transport="udp" if t == "hysteria2" else spec.get("network", "tcp"),
        security="tls" if t == "hysteria2" else spec.get("security", "none"),
        port=int(spec["port"]), host=spec["server"], sni=spec.get("sni", ""), path=spec.get("path", ""),
        ws_host=spec.get("host", ""), service_name=spec.get("service_name", ""),
        alpn=",".join(spec.get("alpn", [])), fingerprint=spec.get("fp", "") or "chrome", flow=spec.get("flow", ""),
        reality_pbk=spec.get("pbk", ""), reality_sid=spec.get("sid", ""), reality_spx=spec.get("spx", ""),
        allow_insecure=bool(spec.get("insecure")), obfs=spec.get("obfs", ""),
        obfs_password=spec.get("obfs_password", ""), hop_ports=spec.get("ports", ""),
        ss_method=spec.get("cipher", "") if t == "ss" else "", managed=False,
        static_secret=spec.get("uuid") or spec.get("password", ""),
    )


@router.post("/import/preview", tags=["import"], summary="Parse share links / Clash YAML without saving")
def import_preview(body: ImportIn, _=Depends(require_read)):
    try:
        specs, errors = parse_any(body.text)
    except LinkError as e:
        raise HTTPException(422, str(e)) from e
    return {"nodes": [{k: v for k, v in s.items() if k not in ("uuid", "password", "obfs_password")}
                      | {"region": guess_region(s.get("name", ""))} for s in specs], "errors": errors}


@router.post("/import", tags=["import"],
             summary="Import static nodes (no agent, no traffic stats) into a static server")
def import_nodes(body: ImportIn, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    try:
        specs, errors = parse_any(body.text)
    except LinkError as e:
        raise HTTPException(422, str(e)) from e
    if not specs:
        raise HTTPException(422, {"message": "no nodes found", "errors": errors})
    if body.server_id:
        srv = _get(db, Server, body.server_id)
    else:
        srv = Server(name=body.server_name or "导入节点", kind="static",
                     region=guess_region(specs[0].get("name", "")))
        db.add(srv)
        db.flush()
    created = []
    for i, spec in enumerate(specs):
        e = _spec_to_endpoint(spec, srv.id)
        e.sort_order = i
        db.add(e)
        db.flush()
        created.append(e)
    if body.group_ids:
        for g in db.scalars(select(Group).where(Group.id.in_(body.group_ids))):
            g.endpoints.extend(created)
    audit(db, request, "import", f"server:{srv.id}", {"count": len(created)})
    db.commit()
    return {"server_id": srv.id, "created": len(created), "endpoint_ids": [e.id for e in created],
            "errors": errors}


# ============================================================ groups
def _group_with_urls(request: Request, db: Session, g: Group) -> dict:
    out = group_out(g)
    if out["shared"]:
        out["shared_urls"] = sub_urls(base_url(request, db), out["shared"]["token"])
    return out


@router.get("/groups", tags=["groups"])
def list_groups(request: Request, db: Session = Depends(get_db), _=Depends(require_read)):
    return [_group_with_urls(request, db, g) for g in db.scalars(select(Group).order_by(Group.id))]


def _set_endpoints(db: Session, g: Group, ids: list[int]) -> None:
    eps = list(db.scalars(select(Endpoint).where(Endpoint.id.in_(ids)))) if ids else []
    missing = set(ids) - {e.id for e in eps}
    if missing:
        raise HTTPException(422, f"unknown endpoint ids: {sorted(missing)}")
    g.endpoints = eps


@router.post("/groups", tags=["groups"], summary="Create a group selecting a subset of endpoints")
def create_group(body: GroupIn, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    if db.scalar(select(Group).where(Group.name == body.name)):
        raise HTTPException(409, "group name exists")
    g = Group(name=body.name, description=body.description, color=body.color)
    db.add(g)
    _set_endpoints(db, g, body.endpoint_ids)
    db.flush()
    audit(db, request, "group.create", f"group:{g.id}", body.model_dump())
    db.commit()
    return group_out(g)


@router.get("/groups/{gid}", tags=["groups"])
def get_group(gid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_read)):
    return _group_with_urls(request, db, _get(db, Group, gid))


@router.patch("/groups/{gid}", tags=["groups"])
def patch_group(gid: int, body: GroupPatch, request: Request, db: Session = Depends(get_db),
                _=Depends(require_write)):
    g = _get(db, Group, gid)
    data = body.model_dump(exclude_unset=True)
    if "endpoint_ids" in data:
        _set_endpoints(db, g, data.pop("endpoint_ids") or [])
    for k, v in data.items():
        setattr(g, k, v)
    audit(db, request, "group.update", f"group:{gid}", body.model_dump(exclude_unset=True))
    db.commit()
    return group_out(g)


@router.delete("/groups/{gid}", tags=["groups"])
def delete_group(gid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    g = _get(db, Group, gid)
    for u in [u for u in g.users if u.shared_group_id == gid]:
        db.delete(u)
    db.delete(g)
    audit(db, request, "group.delete", f"group:{gid}", {"name": g.name})
    db.commit()
    return {"ok": True}


@router.post("/groups/{gid}/shared-link", tags=["groups"],
             summary="Enable/disable a group-level shared subscription link (backed by a hidden shared account)")
def group_shared_link(gid: int, body: SharedLinkIn, request: Request, db: Session = Depends(get_db),
                      _=Depends(require_write)):
    g = _get(db, Group, gid)
    shared = db.scalar(select(User).where(User.shared_group_id == gid))
    if body.enabled:
        if shared is None:
            shared = User(username=f"group-{gid}-shared", shared_group_id=gid, note=f"{g.name} 共享链接")
            shared.groups = [g]
            db.add(shared)
        shared.enabled = True
        shared.quota_bytes = int(body.quota_gb * GB)
        if body.reset_strategy is not None:
            shared.reset_strategy = body.reset_strategy
        if body.reset_day is not None:
            shared.reset_day = body.reset_day
        if shared.reset_strategy == "weekly":
            shared.reset_day = min(max(shared.reset_day, 1), 7)
        shared.expire_at = _to_naive_utc(body.expire_at)
    elif shared is not None:
        shared.enabled = False
    audit(db, request, "group.shared_link", f"group:{gid}",
          {"enabled": body.enabled, "quota_gb": body.quota_gb,
           "reset_strategy": shared.reset_strategy if shared else None})
    db.commit()
    out = group_out(g)
    if shared is not None:
        out["shared_urls"] = sub_urls(base_url(request, db), shared.token)
    return out


# ============================================================ users
@router.get("/users", tags=["users"], summary="List users (filter by q, group_id, status)")
def list_users(q: str = "", group_id: int | None = None, status: str | None = Query(None),
               include_shared: bool = False, db: Session = Depends(get_db), _=Depends(require_read)):
    stmt = select(User).options(selectinload(User.groups)).order_by(User.id)
    if not include_shared:
        stmt = stmt.where(User.shared_group_id.is_(None))
    if q:
        stmt = stmt.where(or_(User.username.contains(q), User.note.contains(q)))
    rows = list(db.scalars(stmt))
    if group_id:
        rows = [u for u in rows if any(g.id == group_id for g in u.groups)]
    now = utcnow()
    if status:
        rows = [u for u in rows if user_status(u, now) == status]
    return [user_out(u) for u in rows]


def _set_groups(db: Session, u: User, ids: list[int]) -> None:
    gs = list(db.scalars(select(Group).where(Group.id.in_(ids)))) if ids else []
    missing = set(ids) - {g.id for g in gs}
    if missing:
        raise HTTPException(422, f"unknown group ids: {sorted(missing)}")
    u.groups = gs


@router.post("/users", tags=["users"], summary="Create a user (gets own subscription token + credentials)")
def create_user(body: UserIn, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    if db.scalar(select(User).where(User.username == body.username)):
        raise HTTPException(409, "username exists")
    reset_day = min(max(body.reset_day, 1), 7) if body.reset_strategy == "weekly" else body.reset_day
    u = User(username=body.username, note=body.note, enabled=body.enabled, quota_bytes=int(body.quota_gb * GB),
             reset_strategy=body.reset_strategy, reset_day=reset_day,
             expire_at=_to_naive_utc(body.expire_at))
    _set_groups(db, u, body.group_ids)
    db.add(u)
    db.flush()
    audit(db, request, "user.create", f"user:{u.id}", body.model_dump(mode="json"))
    db.commit()
    return user_out(u) | {"urls": sub_urls(base_url(request, db), u.token)}


@router.get("/users/{uid}", tags=["users"], summary="User detail incl. credentials and subscription URLs")
def get_user(uid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_read)):
    u = _get(db, User, uid)
    return user_out(u, secrets=True) | {"urls": sub_urls(base_url(request, db), u.token)}


@router.patch("/users/{uid}", tags=["users"])
def patch_user(uid: int, body: UserPatch, request: Request, db: Session = Depends(get_db),
               _=Depends(require_write)):
    u = _get(db, User, uid)
    data = body.model_dump(exclude_unset=True)
    if "group_ids" in data:
        _set_groups(db, u, data.pop("group_ids") or [])
    if "quota_gb" in data:
        u.quota_bytes = int((data.pop("quota_gb") or 0) * GB)
    if data.pop("clear_expire", False):
        u.expire_at = None
        data.pop("expire_at", None)
    if data.get("expire_at"):
        data["expire_at"] = _to_naive_utc(data["expire_at"])
    if "username" in data and data["username"] != u.username and \
            db.scalar(select(User).where(User.username == data["username"])):
        raise HTTPException(409, "username exists")
    for k, v in data.items():
        setattr(u, k, v)
    if u.reset_strategy == "weekly":
        u.reset_day = min(max(u.reset_day, 1), 7)
    audit(db, request, "user.update", f"user:{uid}", body.model_dump(exclude_unset=True, mode="json"))
    db.commit()
    return user_out(u)


@router.delete("/users/{uid}", tags=["users"])
def delete_user(uid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    u = _get(db, User, uid)
    db.delete(u)
    audit(db, request, "user.delete", f"user:{uid}", {"username": u.username})
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/regenerate-token", tags=["users"],
             summary="Revoke the subscription link and issue a new one")
def regenerate_token(uid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    u = _get(db, User, uid)
    u.token = new_token()
    audit(db, request, "user.regenerate_token", f"user:{uid}")
    db.commit()
    return {"token": u.token, "urls": sub_urls(base_url(request, db), u.token)}


@router.post("/users/{uid}/reset-credentials", tags=["users"],
             summary="Rotate the user's proxy UUID/password (old clients stop working after agents sync)")
def reset_credentials(uid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    u = _get(db, User, uid)
    u.uuid, u.password = str(uuidlib.uuid4()), secrets.token_urlsafe(16)
    audit(db, request, "user.reset_credentials", f"user:{uid}")
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/reset-traffic", tags=["users"], summary="Zero the user's current-cycle usage")
def reset_traffic(uid: int, request: Request, db: Session = Depends(get_db), _=Depends(require_write)):
    u = _get(db, User, uid)
    u.used_up = u.used_down = 0
    u.last_reset_at = utcnow()
    audit(db, request, "user.reset_traffic", f"user:{uid}")
    db.commit()
    return user_out(u)


@router.get("/users/{uid}/links", tags=["users"], summary="Share links for every node the user can use")
def user_links(uid: int, db: Session = Depends(get_db), _=Depends(require_read)):
    from ..services.subscription import user_specs

    u = _get(db, User, uid)
    return [{"name": s["name"], "type": s["type"], "dialer_proxy": s.get("dialer_proxy", ""),
             "link": render_link(s)} for s in user_specs(u) if not s.get("_relay_only")]


@router.get("/endpoints/{eid}/link", tags=["endpoints"], summary="Share link of a static endpoint")
def endpoint_link(eid: int, db: Session = Depends(get_db), _=Depends(require_read)):
    e = _get(db, Endpoint, eid)
    if e.managed:
        raise HTTPException(400, "managed endpoints have per-user links; use /users/{id}/links")
    return {"link": render_link(endpoint_spec(e))}
