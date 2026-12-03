#!/usr/bin/env python3
"""nodehub — command line client for the NodeHub panel (standard library only).

Auth: NODEHUB_URL + NODEHUB_TOKEN env vars, or `nodehub config --url ... --token ...`
(saved to ~/.config/nodehub/config.json, mode 600).

Every command accepts --json for machine-readable output (handy for scripts and AI agents).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

__version__ = "1.0.0"
CONF = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "nodehub" / "config.json"
GB = 1024 ** 3


class CliError(Exception):
    pass


# ------------------------------------------------------------------ http
def settings() -> tuple[str, str]:
    conf = {}
    if CONF.exists():
        conf = json.loads(CONF.read_text())
    url = os.environ.get("NODEHUB_URL") or conf.get("url") or ""
    tok = os.environ.get("NODEHUB_TOKEN") or conf.get("token") or ""
    if not url or not tok:
        raise CliError("set NODEHUB_URL and NODEHUB_TOKEN, or run: nodehub config --url https://panel --token nhk_...")
    return url.rstrip("/"), tok


def request(method: str, path: str, body=None, query: dict | None = None, raw: bool = False):  # noqa: ANN001
    url, tok = settings()
    if query:
        q = {k: v for k, v in query.items() if v is not None and v != ""}
        if q:
            path += "?" + urllib.parse.urlencode(q)
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url + path, data=data, method=method, headers={
        "Authorization": f"Bearer {tok}", "Content-Type": "application/json", "User-Agent": f"nodehub-cli/{__version__}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:  # noqa: S310
            payload = r.read()
            if raw:
                return payload.decode(), dict(r.headers)
            return json.loads(payload) if payload else None
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read()).get("detail")
        except Exception:  # noqa: BLE001
            detail = e.reason
        raise CliError(f"HTTP {e.code}: {detail}") from None
    except urllib.error.URLError as e:
        raise CliError(f"cannot reach {url}: {e.reason}") from None


api = lambda p, **kw: request("GET", "/api/v1/" + p, **kw)  # noqa: E731


# ------------------------------------------------------------------ output
def human(n: int | None) -> str:
    n = n or 0
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if abs(n) < 1024 or unit == "TB":
            return f"{n:.1f} {unit}" if unit != "B" else f"{n} B"
        n /= 1024
    return str(n)


def width(s: str) -> int:
    return sum(2 if ord(c) > 0x2E80 else 1 for c in s)


def table(rows: list[dict], cols: list[tuple[str, str]]) -> None:
    if not rows:
        print("(empty)")
        return
    data = [[str(r.get(k, "") if not callable(k) else k(r)) for k, _ in cols] for r in rows]  # type: ignore[arg-type]
    heads = [h for _, h in cols]
    ws = [max(width(h), *(width(d[i]) for d in data)) for i, h in enumerate(heads)]
    pad = lambda s, w: s + " " * (w - width(s))  # noqa: E731
    print("  ".join(pad(h, w) for h, w in zip(heads, ws)))
    print("  ".join("─" * w for w in ws))
    for d in data:
        print("  ".join(pad(c, w) for c, w in zip(d, ws)))


def out(args, obj, render=None) -> None:  # noqa: ANN001
    if args.json or render is None:
        print(json.dumps(obj, ensure_ascii=False, indent=2))
    else:
        render(obj)


# ------------------------------------------------------------------ resolvers
def resolve_user(ref: str) -> dict:
    if ref.isdigit():
        return api(f"users/{ref}")
    for u in api("users", query={"q": ref, "include_shared": "true"}):
        if u["username"] == ref:
            return api(f"users/{u['id']}")
    raise CliError(f"user not found: {ref}")


def resolve_groups(refs: list[str] | None) -> list[int] | None:
    if refs is None:
        return None
    groups = api("groups")
    ids = []
    for ref in refs:
        g = next((g for g in groups if str(g["id"]) == ref or g["name"] == ref), None)
        if not g:
            raise CliError(f"group not found: {ref}")
        ids.append(g["id"])
    return ids


def resolve_group(ref: str) -> dict:
    return next(g for g in api("groups") if g["id"] == resolve_groups([ref])[0])


def resolve_server(ref: str) -> dict:
    for s in api("servers"):
        if str(s["id"]) == ref or s["name"] == ref:
            return s
    raise CliError(f"server not found: {ref}")


def kv(pairs: list[str] | None) -> dict:
    """--set key=value pairs; values parsed as JSON when possible."""
    res = {}
    for p in pairs or []:
        if "=" not in p:
            raise CliError(f"expected key=value, got {p}")
        k, v = p.split("=", 1)
        try:
            res[k] = json.loads(v)
        except json.JSONDecodeError:
            res[k] = v
    return res


# ------------------------------------------------------------------ commands
def cmd_config(a) -> None:  # noqa: ANN001
    conf = json.loads(CONF.read_text()) if CONF.exists() else {}
    if a.url:
        conf["url"] = a.url.rstrip("/")
    if a.token:
        conf["token"] = a.token
    CONF.parent.mkdir(parents=True, exist_ok=True)
    CONF.write_text(json.dumps(conf, indent=2))
    os.chmod(CONF, 0o600)
    print(f"saved {CONF}")
    me = request("GET", "/api/v1/auth/me")
    print(f"authenticated as {me['actor']} (scope: {me['scope']})")


def cmd_servers(a) -> None:  # noqa: ANN001
    if a.action == "list":
        out(a, api("servers"), lambda rows: table(rows, [
            ("id", "ID"), ("name", "NAME"), ("kind", "KIND"), ("region", "REGION"), ("address", "ADDRESS"),
            (lambda r: ("limited" if r.get("limited") else ("online" if r["online"] else "offline")) if r["kind"] == "agent" else "-", "STATUS"),
            ("xray_version", "XRAY"), ("hy2_version", "HY2"), (lambda r: len(r["endpoints"]), "EPS"),
            (lambda r: f"{human(r.get('used_bytes', 0))}/{human(r['quota_bytes'])}" if r.get("quota_bytes") else human(r["total_up"] + r["total_down"]), "TRAFFIC")]))
    elif a.action == "get":
        out(a, resolve_server(a.ref))
    elif a.action == "create":
        r = request("POST", "/api/v1/servers", {"name": a.name, "address": a.address or "", "region": a.region or "",
                                                "kind": a.kind, "provider": a.provider or "",
                                                "quota_gb": a.quota, "reset_strategy": a.reset, "reset_day": a.reset_day})
        if a.json:
            out(a, r)
        else:
            print(f"created server #{r['id']} {r['name']}")
            if r.get("agent_secret"):
                print(f"\nagent secret (shown once): {r['agent_secret']}\ninstall on the VPS:\n  {r['install']}")
    elif a.action == "update":
        out(a, request("PATCH", f"/api/v1/servers/{resolve_server(a.ref)['id']}", kv(a.set)))
    elif a.action == "delete":
        request("DELETE", f"/api/v1/servers/{resolve_server(a.ref)['id']}")
        print("deleted")
    elif a.action == "rotate-secret":
        out(a, request("POST", f"/api/v1/servers/{resolve_server(a.ref)['id']}/rotate-secret"))
    elif a.action == "reset-traffic":
        out(a, request("POST", f"/api/v1/servers/{resolve_server(a.ref)['id']}/reset-traffic"))
    elif a.action == "agent-config":
        out(a, api(f"servers/{resolve_server(a.ref)['id']}/agent-config"))


def cmd_endpoints(a) -> None:  # noqa: ANN001
    if a.action == "list":
        q = {"server_id": resolve_server(a.server)["id"]} if a.server else None
        out(a, api("endpoints", query=q), lambda rows: table(rows, [
            ("id", "ID"), ("server_name", "SERVER"), ("protocol", "PROTO"), ("transport", "NET"),
            ("security", "SEC"), ("port", "PORT"), ("sni", "SNI"), ("path", "PATH"),
            (lambda r: "managed" if r["managed"] else "static", "MODE"), ("xray_tag", "TAG"),
            (lambda r: "on" if r["enabled"] else "off", "ON")]))
    elif a.action == "create":
        body = {"server_id": resolve_server(a.server)["id"], "protocol": a.protocol, "port": a.port,
                "transport": a.transport, "security": a.security, **kv(a.set)}
        out(a, request("POST", "/api/v1/endpoints", body))
    elif a.action == "update":
        out(a, request("PATCH", f"/api/v1/endpoints/{a.id}", kv(a.set)))
    elif a.action == "delete":
        request("DELETE", f"/api/v1/endpoints/{a.id}")
        print("deleted")


def cmd_import(a) -> None:  # noqa: ANN001
    text = sys.stdin.read() if a.file == "-" else Path(a.file).read_text()
    body = {"text": text, "server_name": a.server_name, "group_ids": resolve_groups(a.group) or []}
    if a.dry_run:
        r = request("POST", "/api/v1/import/preview", body)
        out(a, r, lambda r: (table(r["nodes"], [("type", "TYPE"), ("name", "NAME"), ("server", "SERVER"),
                                                ("port", "PORT"), ("region", "REGION")]),
                             [print("error:", e) for e in r["errors"]]))
    else:
        r = request("POST", "/api/v1/import", body)
        out(a, r, lambda r: print(f"imported {r['created']} node(s) into server #{r['server_id']}"
                                  + (f"; {len(r['errors'])} error(s)" if r["errors"] else "")))


def cmd_groups(a) -> None:  # noqa: ANN001
    if a.action == "list":
        out(a, api("groups"), lambda rows: table(rows, [
            ("id", "ID"), ("name", "NAME"), ("user_count", "USERS"), (lambda r: len(r["endpoint_ids"]), "ENDPOINTS"),
            (lambda r: ",".join(map(str, r["server_ids"])), "SERVERS"),
            (lambda r: "on" if r["shared"] and r["shared"]["enabled"] else "off", "SHARED"), ("description", "DESC")]))
    elif a.action == "get":
        out(a, resolve_group(a.ref))
    elif a.action == "create":
        out(a, request("POST", "/api/v1/groups", {"name": a.name, "description": a.description or "",
                                                  "endpoint_ids": [int(x) for x in a.endpoints or []]}))
    elif a.action == "update":
        body = kv(a.set)
        if a.endpoints is not None:
            body["endpoint_ids"] = [int(x) for x in a.endpoints]
        out(a, request("PATCH", f"/api/v1/groups/{resolve_group(a.ref)['id']}", body))
    elif a.action == "delete":
        request("DELETE", f"/api/v1/groups/{resolve_group(a.ref)['id']}")
        print("deleted")
    elif a.action == "shared-link":
        body = {"enabled": a.state == "on", "quota_gb": a.quota or 0}
        if a.reset is not None:
            body["reset_strategy"] = a.reset
        if a.reset_day is not None:
            body["reset_day"] = a.reset_day
        if a.expire:
            body["expire_at"] = a.expire if "T" in a.expire else f"{a.expire}T23:59:59Z"
        r = request("POST", f"/api/v1/groups/{resolve_group(a.ref)['id']}/shared-link", body)
        out(a, r, lambda r: print(r.get("shared_urls", {}).get("auto", "disabled")))


def _user_body(a) -> dict:  # noqa: ANN001
    b = {}
    for k in ("note", "reset_strategy", "reset_day"):
        v = getattr(a, k.replace("reset_strategy", "reset"), None)
        if v is not None:
            b[k] = v
    if a.quota is not None:
        b["quota_gb"] = a.quota
    if a.expire:
        b["expire_at"] = a.expire if "T" in a.expire else f"{a.expire}T23:59:59+08:00"
    g = resolve_groups(a.group)
    if g is not None:
        b["group_ids"] = g
    return b


def user_rows(rows: list[dict]) -> None:
    table(rows, [("id", "ID"), ("username", "USER"), ("status", "STATUS"),
                 (lambda r: ",".join(g["name"] for g in r["groups"]), "GROUPS"),
                 (lambda r: human(r["used_bytes"]), "USED"),
                 (lambda r: human(r["quota_bytes"]) if r["quota_bytes"] else "∞", "QUOTA"),
                 ("reset_strategy", "RESET"), (lambda r: (r["expire_at"] or "never")[:10], "EXPIRES"), ("note", "NOTE")])


def cmd_users(a) -> None:  # noqa: ANN001
    if a.action == "list":
        g = resolve_groups([a.group])[0] if a.group else None
        out(a, api("users", query={"q": a.q, "status": a.status, "group_id": g}), user_rows)
    elif a.action == "get":
        out(a, resolve_user(a.ref), lambda u: (user_rows([u]), print("\nsubscription:", u["urls"]["auto"])))
    elif a.action == "create":
        body = {"username": a.username, **_user_body(a)}
        r = request("POST", "/api/v1/users", body)
        out(a, r, lambda r: print(f"created user #{r['id']} {r['username']}\nsubscription: {r['urls']['auto']}"))
    elif a.action == "update":
        body = {**_user_body(a), **kv(a.set)}
        if a.no_expire:
            body["clear_expire"] = True
        out(a, request("PATCH", f"/api/v1/users/{resolve_user(a.ref)['id']}", body), lambda u: user_rows([u]))
    elif a.action in ("enable", "disable"):
        r = request("PATCH", f"/api/v1/users/{resolve_user(a.ref)['id']}", {"enabled": a.action == "enable"})
        out(a, r, lambda u: user_rows([u]))
    elif a.action == "delete":
        request("DELETE", f"/api/v1/users/{resolve_user(a.ref)['id']}")
        print("deleted")
    elif a.action == "regen-token":
        r = request("POST", f"/api/v1/users/{resolve_user(a.ref)['id']}/regenerate-token")
        out(a, r, lambda r: print("new subscription:", r["urls"]["auto"]))
    elif a.action == "reset-traffic":
        out(a, request("POST", f"/api/v1/users/{resolve_user(a.ref)['id']}/reset-traffic"), lambda u: user_rows([u]))
    elif a.action == "reset-credentials":
        request("POST", f"/api/v1/users/{resolve_user(a.ref)['id']}/reset-credentials")
        print("credentials rotated")
    elif a.action == "links":
        r = api(f"users/{resolve_user(a.ref)['id']}/links")
        out(a, r, lambda r: [print(x["link"]) for x in r])


def cmd_sub(a) -> None:  # noqa: ANN001
    u = resolve_user(a.ref)
    if a.url_only:
        print(u["urls"][a.target if a.target != "auto" else "auto"])
        return
    text, headers = request("GET", f"/sub/{u['token']}", query={"target": None if a.target == "auto" else a.target},
                            raw=True)
    if a.output:
        Path(a.output).write_text(text)
        print(f"wrote {a.output} ({headers.get('subscription-userinfo') or headers.get('Subscription-Userinfo')})")
    else:
        sys.stdout.write(text)


def cmd_tokens(a) -> None:  # noqa: ANN001
    if a.action == "list":
        out(a, api("tokens"), lambda rows: table(rows, [
            ("id", "ID"), ("name", "NAME"), ("prefix", "PREFIX"), ("scope", "SCOPE"),
            (lambda r: "revoked" if r["revoked"] else "active", "STATE"), (lambda r: (r["last_used_at"] or "never")[:16], "LAST USED"),
            (lambda r: (r["expires_at"] or "never")[:10], "EXPIRES")]))
    elif a.action == "create":
        r = request("POST", "/api/v1/tokens", {"name": a.name, "scope": a.scope, "expires_days": a.days})
        out(a, r, lambda r: print(f"token (shown once): {r['token']}"))
    elif a.action == "revoke":
        request("DELETE", f"/api/v1/tokens/{a.id}")
        print("revoked")


def cmd_traffic(a) -> None:  # noqa: ANN001
    if a.action == "summary":
        def render(s):  # noqa: ANN001, ANN202
            print(f"servers online : {s['servers']['online']}/{s['servers']['agent']} (+{s['servers']['static']} static)")
            print(f"users          : {s['users']}")
            print(f"traffic 24h    : ↑{human(s['traffic_24h']['up'])} ↓{human(s['traffic_24h']['down'])}")
            print(f"traffic 30d    : ↑{human(s['traffic_30d']['up'])} ↓{human(s['traffic_30d']['down'])}")
            for u in s["near_quota"]:
                print(f"near quota     : {u['username']} {human(u['used_bytes'])}/{human(u['quota_bytes'])}")
            for u in s["expiring_soon"]:
                print(f"expiring       : {u['username']} {u['expire_at'][:10]}")
        out(a, api("dashboard/summary"), render)
    elif a.action == "top":
        out(a, api("traffic/top-users", query={"range": a.range, "limit": a.limit}), lambda rows: table(rows, [
            ("username", "USER"), (lambda r: human(r["up"]), "UP"), (lambda r: human(r["down"]), "DOWN"),
            (lambda r: human(r["total"]), "TOTAL")]))
    elif a.action == "servers":
        out(a, api("traffic/servers", query={"range": a.range}), lambda rows: table(rows, [
            ("name", "SERVER"), (lambda r: human(r["up"]), "UP"), (lambda r: human(r["down"]), "DOWN")]))
    elif a.action == "series":
        q = {"range": a.range, "server_id": resolve_server(a.server)["id"] if a.server else None,
             "user_id": resolve_user(a.user)["id"] if a.user else None}
        out(a, api("traffic/series", query=q), lambda s: table(s["points"], [
            ("t", "TIME"), (lambda r: human(r["up"]), "UP"), (lambda r: human(r["down"]), "DOWN")]))


def cmd_audit(a) -> None:  # noqa: ANN001
    out(a, api("audit", query={"limit": a.limit, "action": a.action}), lambda rows: table(rows, [
        ("ts", "TIME"), ("actor", "ACTOR"), ("action", "ACTION"), ("target", "TARGET"), ("ip", "IP")]))


def cmd_mcp(_a) -> None:  # noqa: ANN001
    """stdio ↔ Streamable HTTP bridge for MCP clients that only speak stdio."""
    url, tok = settings()
    session = None
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        headers = {"Authorization": f"Bearer {tok}", "Content-Type": "application/json",
                   "Accept": "application/json, text/event-stream"}
        if session:
            headers["Mcp-Session-Id"] = session
        req = urllib.request.Request(url + "/mcp", data=line.encode(), method="POST", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:  # noqa: S310
                session = r.headers.get("Mcp-Session-Id") or session
                body = r.read().decode()
        except urllib.error.HTTPError as e:
            body = e.read().decode()
            if not body.strip().startswith("{"):
                try:
                    mid = json.loads(line).get("id")
                except Exception:  # noqa: BLE001
                    mid = None
                body = json.dumps({"jsonrpc": "2.0", "id": mid, "error": {"code": -32000, "message": f"HTTP {e.code}"}})
        if body.strip():
            sys.stdout.write(body.strip() + "\n")
            sys.stdout.flush()


# ------------------------------------------------------------------ parser
def build() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="nodehub", description="NodeHub panel CLI")
    p.add_argument("--json", action="store_true", help="JSON output")
    p.add_argument("--version", action="version", version=__version__)
    sp = p.add_subparsers(dest="cmd", required=True)

    c = sp.add_parser("config", help="save panel URL and API token")
    c.add_argument("--url")
    c.add_argument("--token")
    c.set_defaults(fn=cmd_config)

    s = sp.add_parser("servers", aliases=["server", "nodes"], help="servers (VPS)")
    ss = s.add_subparsers(dest="action", required=True)
    ss.add_parser("list")
    for n in ("get", "delete", "rotate-secret", "reset-traffic", "agent-config"):
        ss.add_parser(n).add_argument("ref", help="id or name")
    x = ss.add_parser("create")
    x.add_argument("name")
    x.add_argument("--address")
    x.add_argument("--region")
    x.add_argument("--provider")
    x.add_argument("--kind", choices=["agent", "static"], default="agent")
    x.add_argument("--quota", type=float, default=0, help="per-server cycle quota in GB (0=unlimited)")
    x.add_argument("--reset", choices=["none", "daily", "weekly", "monthly"], default="none")
    x.add_argument("--reset-day", type=int, default=1)
    x = ss.add_parser("update")
    x.add_argument("ref")
    x.add_argument("--set", action="append", metavar="KEY=VALUE")
    s.set_defaults(fn=cmd_servers)

    e = sp.add_parser("endpoints", aliases=["endpoint", "ep"], help="inbound endpoints")
    es = e.add_subparsers(dest="action", required=True)
    es.add_parser("list").add_argument("--server")
    x = es.add_parser("create")
    x.add_argument("--server", required=True)
    x.add_argument("--protocol", required=True, choices=["vless", "vmess", "trojan", "hysteria2", "ss"])
    x.add_argument("--port", required=True, type=int)
    x.add_argument("--transport", default="tcp")
    x.add_argument("--security", default="tls")
    x.add_argument("--set", action="append", metavar="KEY=VALUE", help="e.g. sni=a.com path=/vl xray_tag=vless-ws")
    x = es.add_parser("update")
    x.add_argument("id", type=int)
    x.add_argument("--set", action="append", metavar="KEY=VALUE")
    es.add_parser("delete").add_argument("id", type=int)
    e.set_defaults(fn=cmd_endpoints)

    i = sp.add_parser("import", help="import share links / Clash YAML as static nodes")
    i.add_argument("file", help="file path or - for stdin")
    i.add_argument("--server-name", default="导入节点")
    i.add_argument("--group", action="append", help="group id or name (repeatable)")
    i.add_argument("--dry-run", action="store_true")
    i.set_defaults(fn=cmd_import)

    g = sp.add_parser("groups", aliases=["group"], help="groups")
    gs = g.add_subparsers(dest="action", required=True)
    gs.add_parser("list")
    for n in ("get", "delete"):
        gs.add_parser(n).add_argument("ref")
    x = gs.add_parser("create")
    x.add_argument("name")
    x.add_argument("--description")
    x.add_argument("--endpoints", nargs="*", help="endpoint ids")
    x = gs.add_parser("update")
    x.add_argument("ref")
    x.add_argument("--endpoints", nargs="*")
    x.add_argument("--set", action="append", metavar="KEY=VALUE")
    x = gs.add_parser("shared-link")
    x.add_argument("ref")
    x.add_argument("state", choices=["on", "off"])
    x.add_argument("--quota", type=float, help="GB")
    x.add_argument("--reset", choices=["none", "daily", "weekly", "monthly"])
    x.add_argument("--reset-day", type=int)
    x.add_argument("--expire", help="YYYY-MM-DD or ISO8601")
    g.set_defaults(fn=cmd_groups)

    u = sp.add_parser("users", aliases=["user"], help="users")
    us = u.add_subparsers(dest="action", required=True)
    x = us.add_parser("list")
    x.add_argument("--q")
    x.add_argument("--group")
    x.add_argument("--status", choices=["active", "disabled", "expired", "limited"])
    for n in ("get", "delete", "enable", "disable", "regen-token", "reset-traffic", "reset-credentials", "links"):
        us.add_parser(n).add_argument("ref", help="id or username")
    for n in ("create", "update"):
        x = us.add_parser(n)
        x.add_argument("username" if n == "create" else "ref")
        x.add_argument("--group", action="append", help="group id or name (repeatable)")
        x.add_argument("--quota", type=float, help="GB, 0 = unlimited")
        x.add_argument("--reset", choices=["none", "daily", "weekly", "monthly"])
        x.add_argument("--reset-day", dest="reset_day", type=int)
        x.add_argument("--expire", help="YYYY-MM-DD or ISO datetime")
        x.add_argument("--note")
        if n == "update":
            x.add_argument("--no-expire", action="store_true")
            x.add_argument("--set", action="append", metavar="KEY=VALUE")
    u.set_defaults(fn=cmd_users)

    s2 = sp.add_parser("sub", help="print/download a user's subscription")
    s2.add_argument("ref", help="user id or username")
    s2.add_argument("--target", choices=["auto", "clash", "v2ray", "singbox"], default="clash")
    s2.add_argument("-o", "--output")
    s2.add_argument("--url-only", action="store_true")
    s2.set_defaults(fn=cmd_sub)

    t = sp.add_parser("tokens", aliases=["token"], help="API tokens (admin scope)")
    ts = t.add_subparsers(dest="action", required=True)
    ts.add_parser("list")
    x = ts.add_parser("create")
    x.add_argument("name")
    x.add_argument("--scope", choices=["read", "write", "admin"], default="read")
    x.add_argument("--days", type=int)
    ts.add_parser("revoke").add_argument("id", type=int)
    t.set_defaults(fn=cmd_tokens)

    tr = sp.add_parser("traffic", help="traffic stats")
    trs = tr.add_subparsers(dest="action", required=True)
    trs.add_parser("summary")
    x = trs.add_parser("top")
    x.add_argument("--range", default="7d", choices=["24h", "7d", "30d"])
    x.add_argument("--limit", type=int, default=10)
    trs.add_parser("servers").add_argument("--range", default="24h", choices=["24h", "7d", "30d"])
    x = trs.add_parser("series")
    x.add_argument("--range", default="24h", choices=["24h", "7d", "30d"])
    x.add_argument("--server")
    x.add_argument("--user")
    tr.set_defaults(fn=cmd_traffic)

    au = sp.add_parser("audit", help="audit log (admin scope)")
    au.add_argument("--limit", type=int, default=50)
    au.add_argument("--action")
    au.set_defaults(fn=cmd_audit)

    m = sp.add_parser("mcp", help="run an MCP stdio bridge to the panel's /mcp endpoint")
    m.set_defaults(fn=cmd_mcp)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build().parse_args(argv)
    try:
        args.fn(args)
    except CliError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())
