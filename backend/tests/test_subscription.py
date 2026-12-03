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
    assert any("美国" in g for g in group_names) and any("香港" in g for g in group_names)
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
