import base64
import json

import yaml

from nodehub.services.links import parse_link
from nodehub.services.subscription import render_clash, render_singbox, render_v2ray

from .conftest import make_token  # noqa: F401


def _setup(admin):
    s = admin.post("/api/v1/servers", json={"name": "VMISS 洛杉矶", "address": "la.example.com"}).json()
    assert s["region"] == "US"
    hk = admin.post("/api/v1/servers", json={"name": "Acck 香港", "address": "hk.example.com"}).json()
    reality = admin.post("/api/v1/endpoints", json={
        "server_id": s["id"], "protocol": "vless", "transport": "tcp", "security": "reality", "port": 443,
        "sni": "www.microsoft.com", "flow": "xtls-rprx-vision", "reality_pbk": "bWlaDS3NFpUmdIkZX-GNooZJB7oXVKhVqxYzNG_6TRk", "reality_sid": "ab",
        "xray_tag": "vless-reality"}).json()
    hy2 = admin.post("/api/v1/endpoints", json={"server_id": s["id"], "protocol": "hysteria2", "port": 443,
                                                "sni": "la.example.com"}).json()
    ws = admin.post("/api/v1/endpoints", json={"server_id": hk["id"], "protocol": "vmess", "transport": "ws",
                                               "security": "tls", "port": 443, "sni": "hk.example.com",
                                               "path": "/vm"}).json()
    tr = admin.post("/api/v1/endpoints", json={"server_id": hk["id"], "protocol": "trojan", "transport": "ws",
                                               "security": "tls", "port": 443, "sni": "hk.example.com",
                                               "path": "/tr"}).json()
    g_all = admin.post("/api/v1/groups", json={"name": "all", "endpoint_ids": [reality["id"], hy2["id"], ws["id"],
                                                                                 tr["id"]]}).json()
    g_us = admin.post("/api/v1/groups", json={"name": "us-only", "endpoint_ids": [reality["id"]]}).json()
    return s, hk, g_all, g_us


def test_group_permission_separation(admin):
    _s, _hk, g_all, g_us = _setup(admin)
    a = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_all["id"]]}).json()
    b = admin.post("/api/v1/users", json={"username": "bob", "group_ids": [g_us["id"]]}).json()
    la = admin.get(f"/api/v1/users/{a['id']}/links").json()
    lb = admin.get(f"/api/v1/users/{b['id']}/links").json()
    assert len(la) == 4 and len(lb) == 1
    assert lb[0]["type"] == "vless"
    # each user's own credentials are embedded
    ua = admin.get(f"/api/v1/users/{a['id']}").json()
    ub = admin.get(f"/api/v1/users/{b['id']}").json()
    assert parse_link(lb[0]["link"])["uuid"] == ub["uuid"] != ua["uuid"]


def test_clash_output_and_headers(admin):
    _s, _hk, g_all, _ = _setup(admin)
    u = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_all["id"]], "quota_gb": 100,
                                          "expire_at": "2030-01-01T00:00:00Z"}).json()
    r = admin.get(f"/sub/{u['token']}?target=clash")
    assert r.status_code == 200
    ui = r.headers["subscription-userinfo"]
    assert "total=107374182400" in ui and "expire=1893456000" in ui and "upload=0" in ui
    assert r.headers["profile-update-interval"] == "12"
    assert "filename*=UTF-8''" in r.headers["content-disposition"]
    doc = yaml.safe_load(r.text)
    names = [p["name"] for p in doc["proxies"]]
    assert len(names) == 4 and len(set(names)) == 4
    reality = next(p for p in doc["proxies"] if p["type"] == "vless")
    assert reality["reality-opts"]["public-key"].startswith("bWlaDS3N") and reality["flow"] == "xtls-rprx-vision"
    assert reality["tls"] is True and reality["servername"] == "www.microsoft.com"
    vm = next(p for p in doc["proxies"] if p["type"] == "vmess")
    assert vm["ws-opts"]["path"] == "/vm" and vm["network"] == "ws"
    # every proxy group member must exist
    group_names = {g["name"] for g in doc["proxy-groups"]}
    valid = set(names) | group_names | {"DIRECT", "REJECT"}
    for g in doc["proxy-groups"]:
        assert g["proxies"], g["name"]
        for m in g["proxies"]:
            assert m in valid, (g["name"], m)
    assert any(g["type"] == "url-test" for g in doc["proxy-groups"])
    assert group_names == {"🚀 节点选择", "🔍 Google", "🌐 Meta", "🤖 AI 服务", "♻️ 自动选择"}
    assert "GEOSITE,cn,DIRECT" in doc["rules"] and "MATCH,🚀 节点选择" in doc["rules"]
    # every rule target must be a group or builtin
    for rule in doc["rules"]:
        parts = rule.split(",")
        target = parts[-1] if parts[-1] != "no-resolve" else parts[-2]
        assert target in group_names | {"DIRECT", "REJECT"}, rule


def test_v2ray_and_singbox(admin):
    _s, _hk, g_all, _ = _setup(admin)
    u = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_all["id"]]}).json()
    r = admin.get(f"/sub/{u['token']}?target=v2ray")
    lines = base64.b64decode(r.text).decode().splitlines()
    assert {line.split("://")[0] for line in lines} == {"vless", "hysteria2", "vmess", "trojan"}
    r = admin.get(f"/sub/{u['token']}?target=singbox")
    cfg = json.loads(r.text)
    tags = {o["tag"] for o in cfg["outbounds"]}
    for o in cfg["outbounds"]:
        for m in o.get("outbounds", []):
            assert m in tags, m
    vless = next(o for o in cfg["outbounds"] if o["type"] == "vless")
    assert vless["tls"]["reality"]["public_key"].startswith("bWlaDS3N")


def test_ua_autodetect_and_html_redirect(admin):
    _s, _hk, g_all, _ = _setup(admin)
    u = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_all["id"]]}).json()
    r = admin.get(f"/sub/{u['token']}", headers={"user-agent": "clash-verge/v2.0"})
    assert r.text.startswith("# ") and "proxies:" in r.text
    r = admin.get(f"/sub/{u['token']}", headers={"user-agent": "Mozilla/5.0", "accept": "text/html"},
                  follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"] == f"/s/{u['token']}"


def test_disabled_or_over_quota_user_gets_no_real_nodes(admin):
    _s, _hk, g_all, _ = _setup(admin)
    u = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_all["id"]]}).json()
    admin.patch(f"/api/v1/users/{u['id']}", json={"enabled": False})
    doc = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    assert len(doc["proxies"]) == 1 and "停用" in doc["proxies"][0]["name"]


def test_token_regeneration_revokes_old_link(admin):
    _s, _hk, g_all, _ = _setup(admin)
    u = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_all["id"]]}).json()
    new = admin.post(f"/api/v1/users/{u['id']}/regenerate-token").json()["token"]
    assert admin.get(f"/sub/{u['token']}").status_code == 404
    assert admin.get(f"/sub/{new}").status_code == 200


def test_group_shared_link(admin):
    _s, _hk, _g_all, g_us = _setup(admin)
    out = admin.post(f"/api/v1/groups/{g_us['id']}/shared-link",
                     json={"enabled": True, "quota_gb": 50, "reset_strategy": "monthly", "reset_day": 15}).json()
    assert out["shared"]["reset_strategy"] == "monthly" and out["shared"]["reset_day"] == 15
    assert out["shared"]["next_reset"] is not None
    tok = out["shared"]["token"]
    doc = yaml.safe_load(admin.get(f"/sub/{tok}?target=clash").text)
    assert len(doc["proxies"]) == 1
    # shared accounts are hidden from the normal user list
    assert all(u["shared_group_id"] is None for u in admin.get("/api/v1/users").json())


def test_static_import_flow(admin):
    text = ("trojan://friendpw@jp.example.com:443?sni=jp.example.com#%F0%9F%87%AF%F0%9F%87%B5%20Tokyo\n"
            "hy2://pw2@jp.example.com:8443/?sni=jp.example.com#JP-Hy2\nnot-a-link")
    prev = admin.post("/api/v1/import/preview", json={"text": text}).json()
    assert len(prev["nodes"]) == 2 and prev["nodes"][0]["region"] == "JP" and "password" not in prev["nodes"][0]
    g = admin.post("/api/v1/groups", json={"name": "static"}).json()
    res = admin.post("/api/v1/import", json={"text": text, "server_name": "JP", "group_ids": [g["id"]]}).json()
    assert res["created"] == 2
    u = admin.post("/api/v1/users", json={"username": "x", "group_ids": [g["id"]]}).json()
    links = admin.get(f"/api/v1/users/{u['id']}/links").json()
    assert parse_link(links[0]["link"])["password"] == "friendpw"  # static secret, not user's


def test_render_functions_pure():
    specs = [{"name": "a", "type": "trojan", "server": "h", "port": 443, "password": "p", "network": "tcp",
              "security": "tls", "sni": "h", "_region": "US"}]
    assert yaml.safe_load(render_clash(specs))["proxies"][0]["sni"] == "h"
    assert base64.b64decode(render_v2ray(specs)).decode().startswith("trojan://p@h:443")
    assert json.loads(render_singbox(specs))["outbounds"]


def test_clash_validates_with_mihomo_if_available(admin, tmp_path):
    """Opt-in: MIHOMO_BIN=/path/to/mihomo pytest (needs network once to fetch geodata)."""
    import os
    import shutil
    import subprocess

    import pytest

    binp = os.environ.get("MIHOMO_BIN") or shutil.which("mihomo")
    if not binp:
        pytest.skip("mihomo not installed")
    _s, _hk, g_all, _ = _setup(admin)
    u = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_all["id"]]}).json()
    f = tmp_path / "c.yaml"
    f.write_text(admin.get(f"/sub/{u['token']}?target=clash").text)
    r = subprocess.run([binp, "-d", str(tmp_path), "-f", str(f), "-t"], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout + r.stderr


def test_proxy_chaining_clash_singbox_and_agent_sync(admin):
    hk = admin.post("/api/v1/servers", json={"name": "V6VPS 香港", "address": "hk-entry.example.com", "region": "HK"}).json()
    us = admin.post("/api/v1/servers", json={"name": "Dedirock 洛杉矶", "address": "us-exit.example.com", "region": "US"}).json()

    entry_hy2 = admin.post("/api/v1/endpoints", json={
        "server_id": hk["id"], "name": "Hy2", "protocol": "hysteria2", "port": 8443, "sni": "hk-entry.example.com"
    }).json()
    entry_vl = admin.post("/api/v1/endpoints", json={
        "server_id": hk["id"], "name": "VLESS", "protocol": "vless", "transport": "ws", "security": "tls",
        "port": 443, "sni": "hk-entry.example.com", "path": "/vl", "xray_tag": "vless-ws-tls"
    }).json()
    # Landing server has BOTH a direct endpoint and a chained endpoint sharing the same xray_tag
    exit_direct = admin.post("/api/v1/endpoints", json={
        "server_id": us["id"], "name": "VLESS 直连", "protocol": "vless", "transport": "ws", "security": "tls",
        "port": 443, "sni": "us-exit.example.com", "path": "/vl", "xray_tag": "vless-ws-tls"
    }).json()
    exit_chained_vl = admin.post("/api/v1/endpoints", json={
        "server_id": us["id"], "name": "VLESS 经HK", "protocol": "vless", "transport": "ws", "security": "tls",
        "port": 443, "sni": "us-exit.example.com", "path": "/vl", "xray_tag": "vless-ws-tls",
        "dialer_proxy_endpoint_id": entry_hy2["id"]
    }).json()
    exit_chained_hy2 = admin.post("/api/v1/endpoints", json={
        "server_id": us["id"], "name": "Hy2 经HK", "protocol": "hysteria2", "port": 8443, "sni": "us-exit.example.com",
        "dialer_proxy_endpoint_id": entry_vl["id"]
    }).json()
    assert exit_chained_vl["dialer_proxy_endpoint_id"] == entry_hy2["id"]
    assert "V6VPS 香港" in exit_chained_vl["dialer_proxy_name"]

    # Group ONLY grants the chained landing endpoints (NOT the HK entry endpoints directly)
    g_chain = admin.post("/api/v1/groups", json={
        "name": "chain-only", "endpoint_ids": [exit_chained_vl["id"], exit_chained_hy2["id"]]
    }).json()
    g_direct = admin.post("/api/v1/groups", json={
        "name": "us-direct", "endpoint_ids": [exit_direct["id"]]
    }).json()
    u_chain = admin.post("/api/v1/users", json={"username": "alice", "group_ids": [g_chain["id"]]}).json()
    u_direct = admin.post("/api/v1/users", json={"username": "bob", "group_ids": [g_direct["id"]]}).json()

    # 1) Clash profile includes relay-only HK entries in `proxies` so `dialer-proxy` resolves,
    #    but hides them from selector/url-test/region groups.
    clash_doc = yaml.safe_load(admin.get(f"/sub/{u_chain['token']}?target=clash").text)
    proxies_by_name = {p["name"]: p for p in clash_doc["proxies"]}
    assert len(proxies_by_name) == 4  # 2 chained landing + 2 relay-only entries
    vl_node = next(p for p in clash_doc["proxies"] if "VLESS 经HK" in p["name"])
    hy2_node = next(p for p in clash_doc["proxies"] if "Hy2 经HK" in p["name"])
    assert vl_node["dialer-proxy"] in proxies_by_name and "V6VPS 香港 · Hy2" in vl_node["dialer-proxy"]
    assert hy2_node["dialer-proxy"] in proxies_by_name and "V6VPS 香港 · VLESS" in hy2_node["dialer-proxy"]
    groups_by_name = {g["name"]: g for g in clash_doc["proxy-groups"]}
    # Only the 2 US landing nodes appear in 自动选择 & 美国节点; HK entry-only relays are hidden
    assert set(groups_by_name["♻️ 自动选择"]["proxies"]) == {vl_node["name"], hy2_node["name"]}
    assert not any("香港" in name for name in groups_by_name)
    # Landing region is US, so 🤖 AI 服务 gets the chained US nodes automatically!
    assert vl_node["name"] in groups_by_name["🤖 AI 服务"]["proxies"]

    # 2) sing-box emits `detour` matching the exact relay outbound tag
    sb_cfg = json.loads(admin.get(f"/sub/{u_chain['token']}?target=singbox").text)
    sb_by_tag = {o["tag"]: o for o in sb_cfg["outbounds"]}
    assert sb_by_tag[vl_node["name"]]["detour"] == vl_node["dialer-proxy"]
    assert sb_by_tag[hy2_node["name"]]["detour"] == hy2_node["dialer-proxy"]
    assert sb_by_tag[vl_node["dialer-proxy"]]["type"] == "hysteria2"
    assert sb_by_tag[hy2_node["dialer-proxy"]]["type"] == "vless"
    assert set(sb_by_tag["♻️ 自动选择"]["outbounds"]) == {vl_node["name"], hy2_node["name"]}

    # 3) v2ray & public sub page skip relay-only helper entries
    v2_lines = base64.b64decode(admin.get(f"/sub/{u_chain['token']}?target=v2ray").text).decode().splitlines()
    assert len(v2_lines) == 2
    pub = admin.get(f"/api/public/sub/{u_chain['token']}").json()
    assert len(pub["nodes"]) == 2
    assert all(n["dialer_proxy"] for n in pub["nodes"])

    # 4) Agent config on HK entry server automatically authorizes `alice` (via dependent landing endpoints),
    #    and agent config on US landing server merges duplicate `xray_tag` without duplicate inbound entries!
    hk_cfg = admin.get(f"/api/v1/servers/{hk['id']}/agent-config").json()
    assert u_chain["email"] in hk_cfg["hysteria2"]["users"].values()
    hk_vl_ib = next(ib for ib in hk_cfg["xray"]["inbounds"] if ib["tag"] == "vless-ws-tls")
    assert [c["email"] for c in hk_vl_ib["clients"]] == [u_chain["email"]]

    us_cfg = admin.get(f"/api/v1/servers/{us['id']}/agent-config").json()
    us_vl_inbounds = [ib for ib in us_cfg["xray"]["inbounds"] if ib["tag"] == "vless-ws-tls"]
    assert len(us_vl_inbounds) == 1  # merged cleanly, no duplicate tag
    assert {c["email"] for c in us_vl_inbounds[0]["clients"]} == {u_chain["email"], u_direct["email"]}

    # 5) Disabling the HK entry endpoint hides the dependent US chained endpoint from subscription
    admin.patch(f"/api/v1/endpoints/{entry_hy2['id']}", json={"enabled": False})
    clash_after = yaml.safe_load(admin.get(f"/sub/{u_chain['token']}?target=clash").text)
    assert not any("VLESS 经HK" in p["name"] for p in clash_after["proxies"])
    assert any("Hy2 经HK" in p["name"] for p in clash_after["proxies"])


def test_proxy_chaining_validation_and_cleanup(admin):
    s = admin.post("/api/v1/servers", json={"name": "Node A", "address": "a.example.com", "region": "HK"}).json()
    ep1 = admin.post("/api/v1/endpoints", json={
        "server_id": s["id"], "name": "EP1", "protocol": "hysteria2", "port": 8443
    }).json()
    ep2 = admin.post("/api/v1/endpoints", json={
        "server_id": s["id"], "name": "EP2", "protocol": "hysteria2", "port": 8444,
        "dialer_proxy_endpoint_id": ep1["id"]
    }).json()
    # Self-chain rejected
    assert admin.patch(f"/api/v1/endpoints/{ep1['id']}", json={"dialer_proxy_endpoint_id": ep1["id"]}).status_code == 422
    # Cycle ep1 -> ep2 -> ep1 rejected
    assert admin.patch(f"/api/v1/endpoints/{ep1['id']}", json={"dialer_proxy_endpoint_id": ep2["id"]}).status_code == 422
    # Non-existent dialer_proxy rejected
    assert admin.patch(f"/api/v1/endpoints/{ep1['id']}", json={"dialer_proxy_endpoint_id": 999999}).status_code == 422
    # Clearing back to null works
    cleared = admin.patch(f"/api/v1/endpoints/{ep2['id']}", json={"dialer_proxy_endpoint_id": None}).json()
    assert cleared["dialer_proxy_endpoint_id"] is None and cleared["dialer_proxy_name"] == ""
    # Re-link and delete entry endpoint -> landing endpoint's dialer_proxy is cleanly reset to None
    admin.patch(f"/api/v1/endpoints/{ep2['id']}", json={"dialer_proxy_endpoint_id": ep1["id"]})
    assert admin.delete(f"/api/v1/endpoints/{ep1['id']}").status_code == 200
    eps = admin.get("/api/v1/endpoints").json()
    ep2_after = next(e for e in eps if e["id"] == ep2["id"])
    assert ep2_after["dialer_proxy_endpoint_id"] is None


def test_proxy_chaining_shared_entry_and_db_migration(admin, tmp_path):
    from sqlalchemy import inspect as sa_inspect, text

    from nodehub.db import _migrate_schema, make_engine

    # 1) Legacy DB migration adds dialer_proxy_endpoint_id idempotently even when servers is already up to date
    db_file = tmp_path / "legacy.db"
    eng = make_engine(f"sqlite:///{db_file}")
    with eng.begin() as conn:
        conn.execute(text(
            "CREATE TABLE servers (id INTEGER PRIMARY KEY, quota_bytes BIGINT DEFAULT 0 NOT NULL, "
            "used_up BIGINT DEFAULT 0 NOT NULL, used_down BIGINT DEFAULT 0 NOT NULL, "
            "reset_strategy VARCHAR(16) DEFAULT 'none' NOT NULL, reset_day INTEGER DEFAULT 1 NOT NULL, "
            "last_reset_at DATETIME)"
        ))
        conn.execute(text("CREATE TABLE endpoints (id INTEGER PRIMARY KEY, name VARCHAR(96))"))
    _migrate_schema(eng)
    _migrate_schema(eng)  # idempotent second run
    cols = {c["name"] for c in sa_inspect(eng).get_columns("endpoints")}
    assert "dialer_proxy_endpoint_id" in cols
    eng.dispose()

    # 2) When entry endpoint IS ALSO in the group, it appears once in proxies and is reused by dialer-proxy
    hk = admin.post("/api/v1/servers", json={"name": "Acck 香港", "address": "acck.example.com", "region": "HK"}).json()
    us = admin.post("/api/v1/servers", json={"name": "CentrixNodes 纽约", "address": "ny.example.com", "region": "US"}).json()
    entry = admin.post("/api/v1/endpoints", json={
        "server_id": hk["id"], "name": "Hy2", "protocol": "hysteria2", "port": 8443
    }).json()
    landing = admin.post("/api/v1/endpoints", json={
        "server_id": us["id"], "name": "VLESS 经Acck", "protocol": "vless", "transport": "ws", "security": "tls",
        "port": 443, "path": "/vl", "xray_tag": "vless-ws", "dialer_proxy_endpoint_id": entry["id"]
    }).json()
    g = admin.post("/api/v1/groups", json={"name": "both", "endpoint_ids": [entry["id"], landing["id"]]}).json()
    u = admin.post("/api/v1/users", json={"username": "charlie", "group_ids": [g["id"]]}).json()
    doc = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    assert len(doc["proxies"]) == 2  # no duplicate entry proxy
    entry_p = next(p for p in doc["proxies"] if "Acck 香港" in p["name"])
    landing_p = next(p for p in doc["proxies"] if "CentrixNodes 纽约" in p["name"])
    assert landing_p["dialer-proxy"] == entry_p["name"]
    groups = {gr["name"]: gr["proxies"] for gr in doc["proxy-groups"]}
    assert entry_p["name"] in groups["♻️ 自动选择"] and landing_p["name"] in groups["♻️ 自动选择"]
    assert entry_p["name"] in groups["🔍 Google"] and landing_p["name"] in groups["🤖 AI 服务"]
    assert entry_p["name"] in groups["🤖 AI 服务"]  # all nodes available in AI group (incl. HK)


def test_google_and_meta_cn_geo_filtering(admin):
    jp = admin.post("/api/v1/servers", json={"name": "Tokyo", "address": "jp.example.com", "region": "JP"}).json()
    us = admin.post("/api/v1/servers", json={"name": "LA", "address": "us.example.com", "region": "US"}).json()
    ep_jp = admin.post("/api/v1/endpoints", json={
        "server_id": jp["id"], "name": "VLESS", "protocol": "vless", "transport": "ws", "security": "tls",
        "port": 443, "path": "/vl", "xray_tag": "vl"
    }).json()
    ep_us = admin.post("/api/v1/endpoints", json={
        "server_id": us["id"], "name": "VLESS", "protocol": "vless", "transport": "ws", "security": "tls",
        "port": 443, "path": "/vl", "xray_tag": "vl", "dialer_proxy_endpoint_id": ep_jp["id"]
    }).json()
    g = admin.post("/api/v1/groups", json={"name": "geo-test", "endpoint_ids": [ep_jp["id"], ep_us["id"]]}).json()
    u = admin.post("/api/v1/users", json={"username": "geo_user", "group_ids": [g["id"]]}).json()

    # 1) Agents report: Tokyo -> Google CN, Meta JP; LA (chained via Tokyo) -> Google US, Meta CN
    r1 = admin.post("/api/agent/v1/report", headers={
        "Authorization": f"Bearer {jp['agent_secret']}", "X-Node-Id": str(jp["id"])
    }, json={"geo": {"google_region": "CN", "meta_region": "JP", "checked_at": "2026-12-11T16:00:00Z"}})
    assert r1.status_code == 200 and r1.json()["check_geo"] is False
    r2 = admin.post("/api/agent/v1/report", headers={
        "Authorization": f"Bearer {us['agent_secret']}", "X-Node-Id": str(us["id"])
    }, json={"geo": {"google_region": "US", "meta_region": "CN", "checked_at": "2026-12-11T16:00:00Z"}})
    assert r2.status_code == 200

    # Verify Clash filtering (chained LA uses LA's exit geo, NOT Tokyo's!)
    clash = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    grps = {gr["name"]: gr["proxies"] for gr in clash["proxy-groups"]}
    jp_name = next(p["name"] for p in clash["proxies"] if "Tokyo" in p["name"])
    us_name = next(p["name"] for p in clash["proxies"] if "LA" in p["name"])
    # Google excludes Tokyo (Google CN) and defaults to LA first
    assert jp_name not in grps["🔍 Google"] and grps["🔍 Google"][0] == us_name
    # Meta excludes LA (Meta CN) and defaults to Tokyo first
    assert us_name not in grps["🌐 Meta"] and grps["🌐 Meta"][0] == jp_name
    # Both remain in 节点选择 and AI 服务
    assert jp_name in grps["🚀 节点选择"] and us_name in grps["🚀 节点选择"]
    assert jp_name in grps["🤖 AI 服务"] and us_name in grps["🤖 AI 服务"]

    # Verify sing-box matches Clash filtering
    sb = json.loads(admin.get(f"/sub/{u['token']}?target=singbox").text)
    sb_map = {o["tag"]: o for o in sb["outbounds"]}
    assert jp_name not in sb_map["🔍 Google"]["outbounds"] and sb_map["🔍 Google"]["outbounds"][0] == us_name
    assert us_name not in sb_map["🌐 Meta"]["outbounds"] and sb_map["🌐 Meta"]["outbounds"][0] == jp_name

    # 2) Manual override: force Tokyo Google OK -> both appear in Google and G_SELECT is first again
    patched = admin.patch(f"/api/v1/servers/{jp['id']}", json={"google_cn": False}).json()
    assert patched["geo"]["google_cn"] is False and patched["geo"]["google_override"] is False
    clash2 = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    grps2 = {gr["name"]: gr["proxies"] for gr in clash2["proxy-groups"]}
    assert jp_name in grps2["🔍 Google"] and grps2["🔍 Google"][0] == "🚀 节点选择"

    # 3) Fallback when ALL servers are Google CN -> group stays non-empty
    admin.patch(f"/api/v1/servers/{jp['id']}", json={"google_cn": None})  # back to auto CN
    admin.patch(f"/api/v1/servers/{us['id']}", json={"google_cn": True})
    clash3 = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    grps3 = {gr["name"]: gr["proxies"] for gr in clash3["proxy-groups"]}
    assert jp_name in grps3["🔍 Google"] and us_name in grps3["🔍 Google"]

    # 4) On-demand check-geo endpoint sets check_geo=True on next heartbeat once and clears it
    chk = admin.post(f"/api/v1/servers/{jp['id']}/check-geo")
    assert chk.status_code == 200 and chk.json()["geo"]["check_requested"] is True
    r3 = admin.post("/api/agent/v1/report", headers={
        "Authorization": f"Bearer {jp['agent_secret']}", "X-Node-Id": str(jp["id"])
    }, json={})
    assert r3.status_code == 200 and r3.json()["check_geo"] is True
    r4 = admin.post("/api/agent/v1/report", headers={
        "Authorization": f"Bearer {jp['agent_secret']}", "X-Node-Id": str(jp["id"])
    }, json={})
    assert r4.status_code == 200 and r4.json()["check_geo"] is False


def test_clash_config_live_editing_and_defaults(admin):
    _s, _hk, g_all, _ = _setup(admin)
    u = admin.post("/api/v1/users", json={"username": "rules-u", "group_ids": [g_all["id"]]}).json()

    # 1) Default template has fast DNS/routing settings
    cfg = admin.get("/api/v1/clash-config").json()
    assert cfg["custom_rules"] is False and cfg["custom_base"] is False
    doc0 = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    assert doc0["ipv6"] is True and doc0["find-process-mode"] == "off"
    assert doc0["dns"]["ipv6"] is False and doc0["dns"]["nameserver"] == ["223.5.5.5", "119.29.29.29"]
    assert doc0["rules"][0] == "AND,((NETWORK,udp),(DST-PORT,443)),REJECT"
    assert doc0["rules"].index("GEOSITE,geolocation-!cn,🚀 节点选择") < doc0["rules"].index("GEOIP,CN,DIRECT")
    assert any("#🚀 节点选择" in s for s in doc0["dns"]["nameserver-policy"]["geosite:geolocation-!cn"])
    # WS+TLS endpoints automatically default alpn to http/1.1
    ws_proxy = next(p for p in doc0["proxies"] if p.get("network") == "ws")
    assert ws_proxy["alpn"] == ["http/1.1"]

    # 2) Validation rejects unknown targets and reserved base keys
    assert admin.put("/api/v1/clash-config", json={"rules_text": "DOMAIN,a.com,NO_SUCH_GROUP"}).status_code == 422
    assert admin.put("/api/v1/clash-config", json={"base_yaml": "proxies: []\n"}).status_code == 422

    # 3) Custom rules and base YAML take effect immediately in subscriptions & preview
    custom_rules = "# custom\nDOMAIN-SUFFIX,arxiv.org,DIRECT\nGEOSITE,cn,DIRECT\nMATCH,🚀 节点选择"
    custom_base = "mixed-port: 7891\nmode: rule\nipv6: true\n"
    prev = admin.post("/api/v1/clash-config/preview", json={"rules_text": custom_rules, "base_yaml": custom_base})
    assert prev.status_code == 200 and prev.json()["rule_count"] == 3
    saved = admin.put("/api/v1/clash-config", json={"rules_text": custom_rules, "base_yaml": custom_base}).json()
    assert saved["custom_rules"] is True and saved["custom_base"] is True

    doc1 = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    assert doc1["mixed-port"] == 7891 and doc1["ipv6"] is True
    assert doc1["rules"] == ["DOMAIN-SUFFIX,arxiv.org,DIRECT", "GEOSITE,cn,DIRECT", "MATCH,🚀 节点选择"]

    # 4) Empty string resets back to built-in defaults
    reset = admin.put("/api/v1/clash-config", json={"rules_text": "", "base_yaml": ""}).json()
    assert reset["custom_rules"] is False and reset["custom_base"] is False
    doc2 = yaml.safe_load(admin.get(f"/sub/{u['token']}?target=clash").text)
    assert doc2["mixed-port"] == 7890 and "GEOSITE,geolocation-!cn,🚀 节点选择" in doc2["rules"]
