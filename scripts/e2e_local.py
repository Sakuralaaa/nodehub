#!/usr/bin/env python3
"""End-to-end test on one machine with real Xray + Hysteria2 binaries.

panel (uvicorn) ← agent (Go) → xray server (VLESS Reality + VLESS WS) + hysteria2 server
clients: xray client (socks) and hysteria client (socks) download a blob through the proxies.

Checks: migrate dry-run/apply keeps the legacy client working, discovery registers endpoints, the agent pushes
per-user traffic, quota exhaustion kicks the user from both Xray (rmu) and Hysteria2 (auth reject + /kick).

Usage: XRAY=/path/xray HYSTERIA=/path/hysteria AGENT=/path/nodehub-agent python3 scripts/e2e_local.py
"""
from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
W = Path(os.environ.get("E2E_DIR", "/tmp/nodehub-e2e"))
XRAY = os.environ.get("XRAY", "/tmp/bins/xray")
HY = os.environ.get("HYSTERIA", "/tmp/bins/hysteria")
AGENT = os.environ.get("AGENT", "/tmp/nha")
PANEL = "http://127.0.0.1:18000"
PRIV, PUB = "0Cx0cjPVCde2auW-aKhgHevoA_lg1kJF5PQcCN4TXkw", "bWlaDS3NFpUmdIkZX-GNooZJB7oXVKhVqxYzNG_6TRk"
LEGACY_UUID = "0f9d0c7a-1111-4a4a-9b9b-222222222222"
procs: list[subprocess.Popen] = []
# curl applies NO_PROXY / *_PROXY to --socks5 too; give it a clean environment
CURL_ENV = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(("  ✓ " if ok else "  ✗ ") + name + (f"  ({detail})" if detail else ""), flush=True)


def spawn(name: str, cmd: list[str], **kw) -> subprocess.Popen:  # noqa: ANN003
    log = open(W / f"{name}.log", "w")  # noqa: SIM115
    p = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, **kw)
    procs.append(p)
    return p


def wait_port(url: str, t: float = 20) -> None:
    end = time.time() + t
    while time.time() < end:
        try:
            httpx.get(url, timeout=1, trust_env=False)
            return
        except Exception:  # noqa: BLE001
            time.sleep(0.3)
    raise RuntimeError(f"timeout waiting for {url}")


def fetch(socks_port: int, size_path: str = "/blob") -> int:
    r = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code} %{size_download}", "--max-time", "8",
                        "--socks5-hostname", f"127.0.0.1:{socks_port}", f"http://127.0.0.1:18090{size_path}"],
                       capture_output=True, text=True, env=CURL_ENV)
    code, size = (r.stdout.split() + ["0", "0"])[:2]
    return int(size) if code == "200" else -1


def main() -> int:
    shutil.rmtree(W, ignore_errors=True)
    for d in ("data", "xray", "hy", "agent", "www", "client"):
        (W / d).mkdir(parents=True)
    (W / "www/blob").write_bytes(os.urandom(2 * 1024 * 1024))
    spawn("www", [sys.executable, "-m", "http.server", "18090", "--bind", "127.0.0.1", "-d", str(W / "www")])

    # ---------------- panel
    env = dict(os.environ, NODEHUB_DATA_DIR=str(W / "data"), NODEHUB_ADMIN_PASSWORD="e2e-pass",
               NODEHUB_STATIC_DIR=str(ROOT / "frontend/dist"), PYTHONPATH=str(ROOT / "backend"))
    spawn("panel", [sys.executable, "-m", "uvicorn", "nodehub.main:app", "--port", "18000"], env=env,
          cwd=ROOT / "backend")
    wait_port(PANEL + "/healthz")
    c = httpx.Client(base_url=PANEL, timeout=20, trust_env=False)
    r = c.post("/api/v1/auth/login", json={"username": "admin", "password": "e2e-pass"})
    c.headers["x-csrf-token"] = r.json()["csrf"]
    srv = c.post("/api/v1/servers", json={"name": "VMISS 洛杉矶 (e2e)", "address": "127.0.0.1"}).json()
    check("panel: server registered, agent secret issued", srv["agent_secret"].startswith("nhs_"))

    # ---------------- original configs (pre-NodeHub, like the user's boxes)
    xray_cfg = {
        "log": {"loglevel": "warning"},
        "inbounds": [
            {"port": 24443, "listen": "127.0.0.1", "protocol": "vless",
             "settings": {"clients": [{"id": LEGACY_UUID, "flow": "xtls-rprx-vision"}], "decryption": "none"},
             "streamSettings": {"network": "tcp", "security": "reality", "realitySettings": {
                 "dest": "www.microsoft.com:443", "serverNames": ["www.microsoft.com"], "privateKey": PRIV,
                 "shortIds": ["", "6ba85179e30d4fc2"]}}},
            {"tag": "vless-ws", "port": 24080, "listen": "127.0.0.1", "protocol": "vless",
             "settings": {"clients": [{"id": LEGACY_UUID}], "decryption": "none"},
             "streamSettings": {"network": "ws", "wsSettings": {"path": "/vl"}}},
        ],
        # Xray ≥26.5 freedom blocks private targets by default; allow only the local test web server
        "outbounds": [{"protocol": "freedom", "settings": {"finalRules": [
            {"action": "allow", "network": "tcp", "ip": ["127.0.0.1/32"], "port": "18090"}]}}],
    }
    (W / "xray/config.json").write_text(json.dumps(xray_cfg, indent=2))
    subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
                    "-nodes", "-days", "3", "-subj", "/CN=hy.test", "-keyout", str(W / "hy/key.pem"),
                    "-out", str(W / "hy/cert.pem")], check=True, capture_output=True)
    (W / "hy/config.yaml").write_text(f"""listen: 127.0.0.1:25443

tls:
  cert: {W}/hy/cert.pem
  key: {W}/hy/key.pem

auth:
  type: password
  password: legacy-hy-pass

masquerade:
  type: string
  string:
    content: hello
""")
    agent_cfg = {
        "panel_url": PANEL, "node_id": srv["id"], "secret": srv["agent_secret"], "interval_seconds": 10,
        "state_file": str(W / "agent/state.json"), "backup_dir": str(W / "agent/backups"),
        "xray": {"enabled": True, "bin": XRAY, "config": str(W / "xray/config.json"),
                 "template": str(W / "agent/xray.template.json"), "api": "127.0.0.1:20085", "service": "none",
                 "hot_reload": True},
        "hysteria2": {"enabled": True, "bin": HY, "config": str(W / "hy/config.yaml"), "service": "none",
                      "auth_listen": "127.0.0.1:28980", "traffic_api": "127.0.0.1:28981"},
    }
    cfgp = W / "agent/config.json"
    cfgp.write_text(json.dumps(agent_cfg, indent=2))

    # ---------------- migrate: dry run, then apply
    before = (W / "xray/config.json").read_text()
    dr = subprocess.run([AGENT, "migrate", "-c", str(cfgp)], capture_output=True, text=True)
    (W / "migrate-dryrun.log").write_text(dr.stdout + dr.stderr)
    check("migrate dry-run leaves configs untouched", dr.returncode == 0 and
          (W / "xray/config.json").read_text() == before, dr.stderr[-200:])
    check("migrate dry-run validates proposal with xray -test", "xray -test OK" in dr.stdout)
    ap = subprocess.run([AGENT, "migrate", "-c", str(cfgp), "--apply"], capture_output=True, text=True)
    (W / "migrate-apply.log").write_text(ap.stdout + ap.stderr)
    check("migrate --apply succeeds and registers inbounds", ap.returncode == 0 and "registered 3 inbound" in ap.stdout,
          (ap.stdout + ap.stderr)[-300:])
    backups = list((W / "agent/backups").glob("*/*.orig"))
    check("original configs backed up", len(backups) == 2)
    eps = c.get(f"/api/v1/endpoints?server_id={srv['id']}").json()
    # loopback-bound inbounds are registered disabled until the admin confirms their public port/TLS
    check("discovery: loopback inbounds registered disabled", all(not e["enabled"] for e in eps if e["protocol"] != "hysteria2"))
    for e in eps:
        if not e["enabled"]:
            c.patch(f"/api/v1/endpoints/{e['id']}", json={
                "enabled": True, "name": "", "security": "reality" if e["reality_pbk"] else "none"})
    eps = c.get(f"/api/v1/endpoints?server_id={srv['id']}").json()
    reality = next((e for e in eps if e["security"] == "reality"), None)
    check("discovery: Reality endpoint with derived public key", bool(reality) and reality["reality_pbk"] == PUB
          and reality["reality_sid"] == "6ba85179e30d4fc2")
    hy_ep = next((e for e in eps if e["protocol"] == "hysteria2"), None)
    check("discovery: Hysteria2 endpoint", bool(hy_ep) and hy_ep["port"] == 25443)
    c.patch(f"/api/v1/endpoints/{hy_ep['id']}", json={"allow_insecure": True, "sni": "hy.test"})

    g = c.post("/api/v1/groups", json={"name": "e2e", "endpoint_ids": [e["id"] for e in eps]}).json()
    u = c.post("/api/v1/users", json={"username": "e2e-user", "group_ids": [g["id"]], "quota_gb": 0.05}).json()
    ud = c.get(f"/api/v1/users/{u['id']}").json()

    # ---------------- run agent, then services
    spawn("agent", [AGENT, "run", "-c", str(cfgp)])
    time.sleep(2.5)
    live = json.loads((W / "xray/config.json").read_text())
    emails = [cl.get("email") for ib in live["inbounds"] for cl in ib.get("settings", {}).get("clients", [])]
    check("agent rendered panel user into xray config", f"u{u['id']}" in emails and any(
        e.startswith("legacy-") for e in emails), str(emails))
    spawn("xray", [XRAY, "run", "-c", str(W / "xray/config.json")])
    spawn("hysteria", [HY, "server", "-c", str(W / "hy/config.yaml")])
    time.sleep(1.5)

    def xray_client(name: str, uid: str, port: int, reality_mode: bool) -> None:
        if reality_mode:
            ob = {"protocol": "vless", "settings": {"vnext": [{"address": "127.0.0.1", "port": 24443, "users": [
                {"id": uid, "flow": "xtls-rprx-vision", "encryption": "none"}]}]},
                  "streamSettings": {"network": "tcp", "security": "reality", "realitySettings": {
                      "serverName": "www.microsoft.com", "fingerprint": "chrome", "publicKey": PUB,
                      "shortId": "6ba85179e30d4fc2"}}}
        else:
            ob = {"protocol": "vless", "settings": {"vnext": [{"address": "127.0.0.1", "port": 24080, "users": [
                {"id": uid, "encryption": "none"}]}]},
                  "streamSettings": {"network": "ws", "wsSettings": {"path": "/vl"}}}
        cfg = {"log": {"loglevel": "warning"}, "inbounds": [{"port": port, "listen": "127.0.0.1", "protocol": "socks",
                                                             "settings": {"udp": False}}], "outbounds": [ob]}
        p = W / f"client/{name}.json"
        p.write_text(json.dumps(cfg))
        spawn(f"client-{name}", [XRAY, "run", "-c", str(p)])

    def hy_client(name: str, auth: str, port: int) -> subprocess.Popen:
        p = W / f"client/{name}.yaml"
        p.write_text(f"server: 127.0.0.1:25443\nauth: {auth}\ntls:\n  sni: hy.test\n  insecure: true\n"
                     f"socks5:\n  listen: 127.0.0.1:{port}\n")
        return spawn(f"client-{name}", [HY, "client", "-c", str(p)])

    xray_client("user-ws", ud["uuid"], 21080, False)
    xray_client("user-reality", ud["uuid"], 21082, True)
    xray_client("legacy-ws", LEGACY_UUID, 21083, False)
    hy_client("user-hy", ud["password"], 21081)
    hy_client("legacy-hy", "legacy-hy-pass", 21084)
    hy_client("bad-hy", "wrong-pass", 21085)
    time.sleep(3)

    blob = 2 * 1024 * 1024
    check("user via VLESS WS downloads", fetch(21080) == blob)
    rl = fetch(21082)
    check("user via VLESS Reality downloads", rl == blob, "needs outbound internet for reality dest" if rl < 0 else "")
    check("legacy (pre-migration) VLESS client still works", fetch(21083) == blob)
    check("user via Hysteria2 downloads (HTTP auth backend)", fetch(21081) == blob)
    check("legacy Hysteria2 password still works", fetch(21084) == blob)
    check("wrong Hysteria2 password rejected", fetch(21085) == -1)

    time.sleep(21)  # two report cycles
    ud = c.get(f"/api/v1/users/{u['id']}").json()
    expected = blob * (3 if rl == blob else 2)
    check("panel recorded user traffic from xray + hy2", ud["used_down"] >= expected,
          f"used_down={ud['used_down']} expected≥{expected}")
    sv = c.get(f"/api/v1/servers/{srv['id']}").json()
    check("server online with versions + totals", sv["online"] and sv["xray_version"] and sv["hy2_version"]
          and sv["total_down"] > 0, f"xray={sv['xray_version']} hy2={sv['hy2_version']} total={sv['total_down']}")
    series = c.get("/api/v1/traffic/series", params={"range": "24h", "user_id": u["id"]}).json()
    check("per-user traffic series populated", series["total_down"] >= expected)

    # ---------------- quota exhaustion → kick everywhere
    c.patch(f"/api/v1/users/{u['id']}", json={"quota_gb": (ud["used_bytes"] + 1024 * 1024) / 1024 ** 3})
    fetch(21081)  # push over quota via hy2
    time.sleep(13)
    ud = c.get(f"/api/v1/users/{u['id']}").json()
    check("user marked limited after exceeding quota", ud["status"] == "limited", ud["status"])
    time.sleep(2)
    live = json.loads((W / "xray/config.json").read_text())
    emails = [cl.get("email") for ib in live["inbounds"] for cl in ib.get("settings", {}).get("clients", [])]
    check("user removed from xray config", f"u{u['id']}" not in emails)
    inb = subprocess.run([XRAY, "api", "inbounduser", "-s", "127.0.0.1:20085", "-tag=vless-ws"],
                         capture_output=True, text=True).stdout
    check("user removed from running xray via API (rmu)", f"u{u['id']}" not in inb and "legacy-" in inb)
    check("limited user blocked on VLESS WS", fetch(21080) == -1)
    hy_client("user-hy2", ud["password"], 21086)
    time.sleep(2)
    check("limited user rejected by Hysteria2 auth", fetch(21086) == -1)
    check("legacy clients unaffected", fetch(21083) == blob and fetch(21084) == blob)
    al = c.get("/api/v1/audit").json()
    check("audit log has agent discovery", any(a["action"] == "agent.discover" for a in al))

    # ---------------- reset → user restored (hot add via adu)
    c.post(f"/api/v1/users/{u['id']}/reset-traffic")
    time.sleep(13)
    check("after reset, user is re-added and can connect", fetch(21080) == blob)
    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n{passed}/{len(results)} checks passed")
    (W / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=1))
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    try:
        rc = main()
    finally:
        for p in procs:
            try:
                p.send_signal(signal.SIGTERM)
                p.wait(timeout=3)
            except Exception:  # noqa: BLE001
                p.kill()
    sys.exit(rc)
