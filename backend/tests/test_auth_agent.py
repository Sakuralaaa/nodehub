from nodehub.security import hash_password, verify_password

from .conftest import make_token


def test_password_hash():
    h = hash_password("secret")
    assert h.startswith("scrypt$") and "secret" not in h
    assert verify_password("secret", h) and not verify_password("nope", h)


def test_unauthenticated(client):
    assert client.get("/api/v1/servers").status_code == 401
    assert client.get("/api/v1/servers", headers={"authorization": "Bearer nhk_bogus"}).status_code == 401


def test_login_rate_limit(client):
    for _ in range(5):
        assert client.post("/api/v1/auth/login", json={"username": "admin", "password": "bad"}).status_code == 401
    r = client.post("/api/v1/auth/login", json={"username": "admin", "password": "test-admin-pw"})
    assert r.status_code == 429 and "retry-after" in r.headers


def test_csrf_required_for_cookie_mutations(admin):
    csrf = admin.headers.pop("x-csrf-token")
    assert admin.get("/api/v1/servers").status_code == 200  # reads fine
    assert admin.post("/api/v1/groups", json={"name": "g"}).status_code == 403
    assert admin.post("/api/v1/groups", json={"name": "g"}, headers={"x-csrf-token": "wrong"}).status_code == 403
    assert admin.post("/api/v1/groups", json={"name": "g"}, headers={"x-csrf-token": csrf}).status_code == 200


def test_token_scopes(admin):
    read, write, adm = (make_token(admin, s) for s in ("read", "write", "admin"))
    admin.cookies.clear()
    admin.headers.pop("x-csrf-token")
    H = lambda t: {"authorization": f"Bearer {t}"}  # noqa: E731
    assert admin.get("/api/v1/users", headers=H(read)).status_code == 200
    assert admin.post("/api/v1/groups", json={"name": "g"}, headers=H(read)).status_code == 403
    assert admin.post("/api/v1/groups", json={"name": "g"}, headers=H(write)).status_code == 200
    assert admin.get("/api/v1/tokens", headers=H(write)).status_code == 403
    toks = admin.get("/api/v1/tokens", headers=H(adm))
    assert toks.status_code == 200 and all("token" not in t for t in toks.json())  # raw never listed
    # revoke
    rid = next(t["id"] for t in toks.json() if t["scope"] == "read")
    admin.delete(f"/api/v1/tokens/{rid}", headers=H(adm))
    assert admin.get("/api/v1/users", headers=H(read)).status_code == 401


def test_audit_log_records_and_scrubs(admin):
    admin.post("/api/v1/servers", json={"name": "x"})
    tok = make_token(admin, "write")
    admin.post("/api/v1/users", json={"username": "u1"}, headers={"authorization": f"Bearer {tok}"})
    logs = admin.get("/api/v1/audit").json()
    actions = [a["action"] for a in logs]
    assert "server.create" in actions and "user.create" in actions and "auth.login" in actions
    assert any(a["actor"].startswith("token:t-write") for a in logs)
    assert "nhk_" not in str(logs)


def _agent_setup(admin):
    s = admin.post("/api/v1/servers", json={"name": "LA", "address": "la.example.com"}).json()
    ep = admin.post("/api/v1/endpoints", json={"server_id": s["id"], "protocol": "vless", "transport": "tcp",
                                               "security": "reality", "port": 443, "reality_pbk": "K",
                                               "xray_tag": "vless-in"}).json()
    hy = admin.post("/api/v1/endpoints", json={"server_id": s["id"], "protocol": "hysteria2", "port": 443}).json()
    g = admin.post("/api/v1/groups", json={"name": "g", "endpoint_ids": [ep["id"], hy["id"]]}).json()
    u = admin.post("/api/v1/users", json={"username": "a", "group_ids": [g["id"]], "quota_gb": 1}).json()
    return s, u


def test_agent_auth_config_and_quota_enforcement(admin):
    s, u = _agent_setup(admin)
    H = {"authorization": f"Bearer {s['agent_secret']}", "x-node-id": str(s["id"])}
    assert admin.get("/api/agent/v1/config", headers={**H, "authorization": "Bearer wrong"}).status_code == 401
    cfg = admin.get("/api/agent/v1/config", headers=H).json()
    assert cfg["xray"]["inbounds"][0]["tag"] == "vless-in"
    assert cfg["xray"]["inbounds"][0]["clients"][0]["email"] == f"u{u['id']}"
    assert list(cfg["hysteria2"]["users"].values()) == [f"u{u['id']}"]
    rev1 = cfg["revision"]
    # push traffic below quota
    r = admin.post("/api/agent/v1/report", headers=H, json={"users": {f"u{u['id']}": {"up": 100, "down": 500}}})
    assert r.json()["kick"] == []
    # push traffic over 1 GB → kicked, removed from config
    r = admin.post("/api/agent/v1/report", headers=H,
                   json={"users": {f"u{u['id']}": {"up": 0, "down": 1024 ** 3}}, "xray_version": "26.3.27"})
    assert r.json()["kick"] == [f"u{u['id']}"] and r.json()["revision"] != rev1
    cfg = admin.get("/api/agent/v1/config", headers=H).json()
    assert cfg["xray"]["inbounds"][0]["clients"] == [] and cfg["hysteria2"]["users"] == {}
    user = admin.get(f"/api/v1/users/{u['id']}").json()
    assert user["status"] == "limited" and user["used_down"] == 1024 ** 3 + 500
    srv = admin.get(f"/api/v1/servers/{s['id']}").json()
    assert srv["online"] and srv["xray_version"] == "26.3.27" and srv["total_down"] == 1024 ** 3 + 500
    # series has data
    series = admin.get("/api/v1/traffic/series?range=24h").json()
    assert series["total_down"] == 1024 ** 3 + 500
    # reset traffic → back in config
    admin.post(f"/api/v1/users/{u['id']}/reset-traffic")
    cfg = admin.get("/api/agent/v1/config", headers=H).json()
    assert len(cfg["xray"]["inbounds"][0]["clients"]) == 1


def test_expired_user_online_gets_kicked(admin):
    s, u = _agent_setup(admin)
    H = {"authorization": f"Bearer {s['agent_secret']}", "x-node-id": str(s["id"])}
    admin.patch(f"/api/v1/users/{u['id']}", json={"expire_at": "2020-01-01T00:00:00Z"})
    r = admin.post("/api/agent/v1/report", headers=H, json={"users": {}, "online": [f"u{u['id']}"]})
    assert r.json()["kick"] == [f"u{u['id']}"]


def test_agent_discover(admin):
    s = admin.post("/api/v1/servers", json={"name": "HK"}).json()
    H = {"authorization": f"Bearer {s['agent_secret']}", "x-node-id": str(s["id"])}
    r = admin.post("/api/agent/v1/discover", headers=H, json={"inbounds": [
        {"tag": "vless-ws", "protocol": "vless", "transport": "ws", "security": "tls", "port": 443, "path": "/vl"},
        {"tag": "hy2", "protocol": "hysteria2", "port": 8443, "sni": "hk.example.com"},
        {"tag": "dokodemo", "protocol": "dokodemo-door", "port": 10085}]}).json()
    assert r["created"] == 2
    again = admin.post("/api/agent/v1/discover", headers=H, json={"inbounds": [
        {"tag": "vless-ws", "protocol": "vless", "port": 443, "path": "/new"}]}).json()
    assert again == {"ok": True, "created": 0, "updated": 1}
    eps = admin.get(f"/api/v1/endpoints?server_id={s['id']}").json()
    assert {e["path"] for e in eps if e["protocol"] == "vless"} == {"/new"}
    assert all(e["enabled"] for e in eps)
    # an inbound bound to loopback sits behind a reverse proxy → registered disabled for review
    admin.post("/api/agent/v1/discover", headers=H, json={"inbounds": [
        {"tag": "trojan-ws", "protocol": "trojan", "transport": "ws", "security": "none", "port": 10002,
         "listen": "127.0.0.1", "path": "/tr"}]})
    tr = next(e for e in admin.get(f"/api/v1/endpoints?server_id={s['id']}").json() if e["protocol"] == "trojan")
    assert tr["enabled"] is False and tr["security"] == "tls" and "待确认" in tr["name"]


def test_mcp_endpoint(admin):
    tok = make_token(admin, "write")
    admin.cookies.clear()
    admin.headers.pop("x-csrf-token")
    assert admin.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).status_code == 401
    H = {"authorization": f"Bearer {tok}", "accept": "application/json, text/event-stream"}
    init = admin.post("/mcp", headers=H, json={"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                                "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                                                           "clientInfo": {"name": "t", "version": "1"}}})
    assert init.json()["result"]["serverInfo"]["name"] == "nodehub" and init.headers.get("mcp-session-id")
    assert admin.post("/mcp", headers=H, json={"jsonrpc": "2.0", "method": "notifications/initialized"}
                      ).status_code == 202
    tools = admin.post("/mcp", headers=H, json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).json()
    names = {t["name"] for t in tools["result"]["tools"]}
    assert {"list_users", "create_user", "import_nodes", "traffic_series", "get_subscription"} <= names
    cu = next(t for t in tools["result"]["tools"] if t["name"] == "create_user")
    assert "username" in cu["inputSchema"]["required"]
    r = admin.post("/mcp", headers=H, json={"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
        "name": "create_group", "arguments": {"name": "via-mcp"}}}).json()
    assert r["result"]["isError"] is False and r["result"]["structuredContent"]["name"] == "via-mcp"
    r = admin.post("/mcp", headers=H, json={"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {
        "name": "list_api_tokens", "arguments": {}}}).json()
    assert r["result"]["isError"] is True  # write token can't use admin tools


def test_server_quota_enforcement_and_isolation(admin):
    vmiss = admin.post("/api/v1/servers", json={"name": "VMISS", "address": "la.example.com", "quota_gb": 1,
                                                "reset_strategy": "monthly", "reset_day": 1}).json()
    acck = admin.post("/api/v1/servers", json={"name": "Acck", "address": "hk.example.com", "quota_gb": 3}).json()
    ep1 = admin.post("/api/v1/endpoints", json={"server_id": vmiss["id"], "protocol": "vless", "transport": "tcp",
                                                "security": "reality", "port": 443, "reality_pbk": "K1",
                                                "xray_tag": "vless-in"}).json()
    ep2 = admin.post("/api/v1/endpoints", json={"server_id": acck["id"], "protocol": "vless", "transport": "ws",
                                                "security": "tls", "port": 443, "xray_tag": "vless-ws"}).json()
    g = admin.post("/api/v1/groups", json={"name": "lab", "endpoint_ids": [ep1["id"], ep2["id"]]}).json()
    u = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g["id"]], "quota_gb": 500}).json()
    hv = {"authorization": f"Bearer {vmiss['agent_secret']}", "x-node-id": str(vmiss["id"])}
    ha = {"authorization": f"Bearer {acck['agent_secret']}", "x-node-id": str(acck["id"])}

    # Both servers initially present in subscription & agent config
    assert len(admin.get(f"/api/v1/users/{u['id']}/links").json()) == 2
    assert len(admin.get("/api/agent/v1/config", headers=hv).json()["xray"]["inbounds"][0]["clients"]) == 1
    assert len(admin.get("/api/agent/v1/config", headers=ha).json()["xray"]["inbounds"][0]["clients"]) == 1

    # Push 1 GB on VMISS → VMISS crosses its own 1 GB limit while alice still has 499 GB left
    r = admin.post("/api/agent/v1/report", headers=hv, json={"users": {f"u{u['id']}": {"up": 0, "down": 1024 ** 3}}})
    assert r.json()["kick"] == [f"u{u['id']}"]
    assert admin.get(f"/api/v1/servers/{vmiss['id']}").json()["limited"] is True
    # VMISS agent config now has 0 clients; Acck still has alice
    assert admin.get("/api/agent/v1/config", headers=hv).json()["xray"]["inbounds"][0]["clients"] == []
    assert len(admin.get("/api/agent/v1/config", headers=ha).json()["xray"]["inbounds"][0]["clients"]) == 1
    # Subscription omits VMISS, keeps Acck
    links = admin.get(f"/api/v1/users/{u['id']}/links").json()
    assert len(links) == 1 and "Acck" in links[0]["name"]

    # Reset VMISS cycle traffic → VMISS restored automatically
    admin.post(f"/api/v1/servers/{vmiss['id']}/reset-traffic")
    assert admin.get(f"/api/v1/servers/{vmiss['id']}").json()["limited"] is False
    assert len(admin.get("/api/agent/v1/config", headers=hv).json()["xray"]["inbounds"][0]["clients"]) == 1
    assert len(admin.get(f"/api/v1/users/{u['id']}/links").json()) == 2


def test_docs_disabled_by_default_and_robots_txt(client):
    assert client.get("/api/docs").status_code == 404
    assert client.get("/api/redoc").status_code == 404
    assert client.get("/api/openapi.json").status_code == 404
    r = client.get("/robots.txt")
    assert r.status_code == 200
    assert "text/plain" in r.headers["content-type"]
    assert "Disallow: /" in r.text


def test_login_rate_limit_ignores_spoofed_xff_leftmost(client):
    # Attacker tries spoofing leftmost X-Forwarded-For while real proxy appends rightmost peer IP
    for i in range(5):
        r = client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": "bad"},
            headers={"x-forwarded-for": f"10.99.0.{i}, 198.51.100.77"},
        )
        assert r.status_code == 401
    r = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "test-admin-pw"},
        headers={"x-forwarded-for": "10.99.0.250, 198.51.100.77"},
    )
    assert r.status_code == 429
