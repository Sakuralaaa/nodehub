"""Subscription generation: Clash/Mihomo YAML, base64 v2ray links, sing-box JSON."""
from __future__ import annotations

import base64
import json
from collections import OrderedDict

import yaml

from .core import server_geo
from .links import render_link
from .quota import server_limited
from .regions import flag, region_name

PROTO_LABEL = {"vless": "VLESS", "vmess": "VMess", "trojan": "Trojan", "hysteria2": "Hy2", "ss": "SS"}

TEST_URL = "https://www.gstatic.com/generate_204"


# ---------------------------------------------------------------- model -> spec
def endpoint_label(ep) -> str:  # noqa: ANN001
    if ep.name:
        return ep.name
    p = PROTO_LABEL.get(ep.protocol, ep.protocol)
    if ep.protocol == "hysteria2":
        return p
    if ep.security == "reality":
        return f"{p} Reality"
    if ep.transport == "ws":
        return f"{p} WS"
    if ep.transport == "grpc":
        return f"{p} gRPC"
    return f"{p} TLS" if ep.security == "tls" else p


def endpoint_spec(ep, user=None) -> dict:  # noqa: ANN001
    """Build a node spec for an endpoint, with the given user's credentials when the endpoint is managed."""
    srv = ep.server
    name = f"{flag(srv.region)} {srv.name} · {endpoint_label(ep)}".strip()
    if srv.kind == "static" and ep.name:
        name = ep.name
    geo = server_geo(srv)
    spec: dict = {
        "name": name,
        "type": ep.protocol,
        "server": ep.host or srv.address,
        "port": ep.port,
        "_region": srv.region or "",
        "_endpoint_id": ep.id,
        "_dialer_proxy_endpoint_id": getattr(ep, "dialer_proxy_endpoint_id", None),
        "_google_cn": geo["google_cn"],
        "_meta_cn": geo["meta_cn"],
    }
    if ep.managed and user is not None:
        uid, pwd = user.uuid, user.password
    else:
        uid = pwd = ep.static_secret
    if ep.protocol in ("vless", "vmess"):
        spec["uuid"] = uid
    else:
        spec["password"] = pwd
    if ep.protocol == "ss":
        spec["cipher"] = ep.ss_method or "2022-blake3-aes-128-gcm"
        return spec
    if ep.protocol == "hysteria2":
        spec.update(security="tls", sni=ep.sni, insecure=ep.allow_insecure, obfs=ep.obfs,
                    obfs_password=ep.obfs_password, ports=ep.hop_ports,
                    up_mbps=ep.up_mbps, down_mbps=ep.down_mbps)
        return spec
    spec.update(network=ep.transport or "tcp", security=ep.security or "none", sni=ep.sni,
                fp=ep.fingerprint, insecure=ep.allow_insecure,
                alpn=[a for a in (ep.alpn or "").split(",") if a])
    if ep.protocol == "vless" and ep.flow:
        spec["flow"] = ep.flow
    if ep.protocol == "vmess":
        spec["cipher"] = "auto"
    if ep.transport in ("ws", "httpupgrade", "xhttp"):
        spec.update(path=ep.path or "/", host=ep.ws_host or ep.sni)
    if ep.transport == "grpc":
        spec["service_name"] = ep.service_name
    if ep.security == "reality":
        spec.update(pbk=ep.reality_pbk, sid=ep.reality_sid, spx=ep.reality_spx)
    return spec


def _endpoint_available(ep) -> bool:  # noqa: ANN001
    return bool(ep is not None and ep.enabled and ep.server is not None and ep.server.enabled
                and not server_limited(ep.server))


def _dialer_chain(ep) -> list | None:  # noqa: ANN001
    """Return front-hop endpoints [hop1, hop2, ...] if every hop is available and acyclic, else None."""
    chain = []
    seen = {ep.id}
    cur = getattr(ep, "dialer_proxy", None)
    while cur is not None:
        if cur.id in seen or not _endpoint_available(cur):
            return None
        seen.add(cur.id)
        chain.append(cur)
        cur = getattr(cur, "dialer_proxy", None)
    return chain


def user_endpoints(user) -> list:  # noqa: ANN001
    seen, out = set(), []
    for g in user.groups:
        for ep in g.endpoints:
            if ep.id in seen or not _endpoint_available(ep):
                continue
            if _dialer_chain(ep) is None:
                continue
            seen.add(ep.id)
            out.append(ep)
    out.sort(key=lambda e: (e.server.sort_order, e.server.id, e.sort_order, e.id))
    return out


def user_specs(user) -> list[dict]:  # noqa: ANN001
    direct_eps = user_endpoints(user)
    direct_ids = {ep.id for ep in direct_eps}
    relay_map: dict[int, object] = {}
    for ep in direct_eps:
        for hop in _dialer_chain(ep) or []:
            if hop.id not in direct_ids and hop.id not in relay_map:
                relay_map[hop.id] = hop
    relay_eps = sorted(relay_map.values(), key=lambda e: (e.server.sort_order, e.server.id, e.sort_order, e.id))
    specs = [endpoint_spec(ep, user) for ep in direct_eps]
    for ep in relay_eps:
        s = endpoint_spec(ep, user)
        s["_relay_only"] = True
        specs.append(s)
    dedupe_names(specs)
    id_to_name = {s["_endpoint_id"]: s["name"] for s in specs if "_endpoint_id" in s}
    for s in specs:
        dp_id = s.get("_dialer_proxy_endpoint_id")
        if dp_id and dp_id in id_to_name:
            s["dialer_proxy"] = id_to_name[dp_id]
    return specs


def dedupe_names(specs: list[dict]) -> list[dict]:
    counts: dict[str, int] = {}
    for s in specs:
        n = s["name"]
        if n in counts:
            counts[n] += 1
            s["name"] = f"{n} {counts[n]}"
        else:
            counts[n] = 1
    return specs


# ---------------------------------------------------------------- base64
def render_v2ray(specs: list[dict]) -> str:
    visible = [s for s in specs if not s.get("_relay_only")]
    return base64.b64encode("\n".join(render_link(s) for s in visible).encode()).decode()


# ---------------------------------------------------------------- clash / mihomo
def spec_to_clash(s: dict) -> dict:
    t = s["type"]
    p: dict = OrderedDict(name=s["name"], type=t, server=s["server"], port=int(s["port"]))
    if t == "ss":
        p.update(cipher=s["cipher"], password=s["password"], udp=True)
    elif t == "hysteria2":
        p["password"] = s["password"]
        if s.get("ports"):
            p["ports"] = s["ports"]
        if s.get("sni"):
            p["sni"] = s["sni"]
        p["skip-cert-verify"] = bool(s.get("insecure"))
        if s.get("obfs"):
            p["obfs"] = s["obfs"]
            p["obfs-password"] = s.get("obfs_password", "")
        if s.get("up_mbps"):
            p["up"] = f"{s['up_mbps']} Mbps"
        if s.get("down_mbps"):
            p["down"] = f"{s['down_mbps']} Mbps"
        p["alpn"] = ["h3"]
    else:
        if t in ("vless", "vmess"):
            p["uuid"] = s["uuid"]
        if t == "vmess":
            p.update(alterId=0, cipher=s.get("cipher", "auto"))
        if t == "trojan":
            p["password"] = s["password"]
        p["udp"] = True
        net = s.get("network", "tcp")
        if net == "httpupgrade":  # mihomo: ws with v2ray-http-upgrade
            p["network"] = "ws"
        else:
            p["network"] = net
        sec = s.get("security", "none")
        if t != "trojan":
            p["tls"] = sec in ("tls", "reality")
        if sec in ("tls", "reality"):
            if s.get("sni"):
                p["sni" if t == "trojan" else "servername"] = s["sni"]
            alpn = s.get("alpn")
            if alpn:
                p["alpn"] = alpn
            elif sec == "tls" and net in ("ws", "httpupgrade"):
                # Chrome uTLS advertises h2 by default; pin WS/HTTPUpgrade to http/1.1 to avoid h2 negotiation stalls
                p["alpn"] = ["http/1.1"]
            p["client-fingerprint"] = s.get("fp") or "chrome"
            p["skip-cert-verify"] = bool(s.get("insecure"))
        if t == "vless" and s.get("flow"):
            p["flow"] = s["flow"]
        if sec == "reality":
            ro = {"public-key": s.get("pbk", "")}
            if s.get("sid"):
                ro["short-id"] = s["sid"]
            p["reality-opts"] = ro
        if net in ("ws", "httpupgrade"):
            wo: dict = {"path": s.get("path") or "/"}
            if s.get("host"):
                wo["headers"] = {"Host": s["host"]}
            if net == "httpupgrade":
                wo["v2ray-http-upgrade"] = True
            p["ws-opts"] = wo
        if net == "grpc":
            p["grpc-opts"] = {"grpc-service-name": s.get("service_name", "")}
        if net == "xhttp":
            p["xhttp-opts"] = {"path": s.get("path") or "/", **({"host": s["host"]} if s.get("host") else {})}
    if s.get("dialer_proxy"):
        p["dialer-proxy"] = s["dialer_proxy"]
    return dict(p)


G_SELECT = "🚀 节点选择"
G_AUTO = "♻️ 自动选择"
G_GOOGLE = "🔍 Google"
G_META = "🌐 Meta"
G_AI = "🤖 AI 服务"

CLASH_TARGETS = [G_SELECT, G_GOOGLE, G_META, G_AI, G_AUTO, "DIRECT", "REJECT"]
CLASH_RESERVED_BASE_KEYS = {"proxies", "proxy-groups", "rules"}

CLASH_RULES = [
    "AND,((NETWORK,udp),(DST-PORT,443)),REJECT",
    "GEOSITE,private,DIRECT",
    "GEOIP,private,DIRECT,no-resolve",
    f"GEOSITE,openai,{G_AI}",
    f"GEOSITE,anthropic,{G_AI}",
    f"DOMAIN-SUFFIX,perplexity.ai,{G_AI}",
    f"GEOSITE,google-gemini,{G_GOOGLE}",
    f"GEOSITE,youtube,{G_GOOGLE}",
    f"GEOSITE,google,{G_GOOGLE}",
    f"GEOSITE,facebook,{G_META}",
    f"GEOSITE,instagram,{G_META}",
    f"GEOSITE,whatsapp,{G_META}",
    f"DOMAIN-SUFFIX,threads.net,{G_META}",
    f"DOMAIN-SUFFIX,threads.com,{G_META}",
    f"DOMAIN-SUFFIX,meta.com,{G_META}",
    f"DOMAIN-SUFFIX,meta.ai,{G_META}",
    "GEOSITE,microsoft@cn,DIRECT",
    "GEOSITE,apple@cn,DIRECT",
    "GEOSITE,cn,DIRECT",
    f"GEOSITE,geolocation-!cn,{G_SELECT}",
    "GEOIP,CN,DIRECT",
    f"MATCH,{G_SELECT}",
]


def _default_clash_base() -> dict:
    return {
        "mixed-port": 7890,
        "allow-lan": False,
        "mode": "rule",
        "log-level": "info",
        "ipv6": True,
        "unified-delay": True,
        "tcp-concurrent": True,
        "find-process-mode": "off",
        "external-controller": "127.0.0.1:9090",
        "profile": {"store-selected": True, "store-fake-ip": True},
        "geodata-mode": True,
        "geox-url": {
            "geoip": "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.dat",
            "geosite": "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geosite.dat",
            "mmdb": "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/country.mmdb",
        },
        "sniffer": {
            "enable": True,
            "sniff": {
                "HTTP": {"ports": [80, "8080-8880"], "override-destination": True},
                "TLS": {"ports": [443, 8443]},
                "QUIC": {"ports": [443, 8443]},
            },
        },
        "dns": {
            "enable": True,
            "ipv6": False,
            "enhanced-mode": "fake-ip",
            "fake-ip-range": "198.18.0.1/16",
            "fake-ip-filter": [
                "*.lan", "+.local", "+.msftconnecttest.com", "+.msftncsi.com",
                "time.*.com", "+.stun.*.*", "+.ntp.org",
            ],
            "default-nameserver": ["223.5.5.5", "119.29.29.29"],
            "nameserver": ["223.5.5.5", "119.29.29.29"],
            "proxy-server-nameserver": ["223.5.5.5", "119.29.29.29"],
            "direct-nameserver": ["223.5.5.5", "119.29.29.29"],
            "nameserver-policy": {
                "geosite:cn,private": ["223.5.5.5", "119.29.29.29"],
                "geosite:geolocation-!cn": [
                    f"https://1.1.1.1/dns-query#{G_SELECT}",
                    f"https://8.8.8.8/dns-query#{G_SELECT}",
                ],
            },
        },
    }


def default_clash_rules_text() -> str:
    return "\n".join(CLASH_RULES)


def default_clash_base_yaml() -> str:
    return yaml.safe_dump(_default_clash_base(), allow_unicode=True, sort_keys=False, width=4096)


def parse_clash_rules(text: str, *, valid_targets: set[str] | None = None) -> list[str]:
    """Parse newline-separated Clash rules (comments & blank lines ignored; optional leading '- ' stripped)."""
    rules: list[str] = []
    targets = valid_targets if valid_targets is not None else set(CLASH_TARGETS)
    for lineno, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("- "):
            line = line[2:].strip()
        if len(line) >= 2 and line[0] == line[-1] and line[0] in ("'", '"'):
            line = line[1:-1].strip()
        parts = [p.strip() for p in line.split(",")]
        kind = parts[0].upper()
        if kind == "MATCH":
            if len(parts) != 2 or not parts[1]:
                raise ValueError(f"Line {lineno}: MATCH rule must be 'MATCH,<target>'")
            target = parts[1]
        else:
            if len(parts) < 3 or not parts[1]:
                raise ValueError(f"Line {lineno}: invalid rule format '{line}' (expected TYPE,VALUE,TARGET)")
            target = parts[-2] if parts[-1].lower() in ("no-resolve", "src") and len(parts) >= 4 else parts[-1]
        if targets and target not in targets:
            raise ValueError(f"Line {lineno}: unknown target '{target}' (allowed: {', '.join(CLASH_TARGETS)})")
        rules.append(line)
    if not rules:
        raise ValueError("rules cannot be empty (leave blank to reset to defaults)")
    return rules


def parse_clash_base_yaml(text: str) -> dict:
    """Parse and validate custom Clash base/DNS YAML (excluding proxies/proxy-groups/rules)."""
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as e:
        raise ValueError(f"Invalid YAML: {e}") from e
    if not isinstance(data, dict):
        raise ValueError("Clash base config must be a YAML mapping (key: value)")
    bad = sorted(CLASH_RESERVED_BASE_KEYS & set(data.keys()))
    if bad:
        raise ValueError(f"Reserved keys not allowed in base YAML (managed automatically): {', '.join(bad)}")
    return data


def _geo_group_members(visible_specs: list[dict], names: list[str], flag_key: str) -> list[str]:
    """Exclude nodes flagged as CN-routed (送中) for a service; if any were excluded,
    place clean nodes ahead of G_SELECT so the group never defaults to a flagged node."""
    any_cn = any(s.get(flag_key) for s in visible_specs)
    if not any_cn:
        return [G_SELECT, *names]
    clean = [s["name"] for s in visible_specs if not s.get(flag_key)]
    return [*(clean or names), G_SELECT]


def region_groups(specs: list[dict]) -> "OrderedDict[str, list[str]]":
    groups: OrderedDict[str, list[str]] = OrderedDict()
    for s in specs:
        code = s.get("_region") or ""
        label = f"{flag(code)} {region_name(code)}节点" if code else "🌐 其他节点"
        groups.setdefault(label, []).append(s["name"])
    return groups


def render_clash(specs: list[dict], *, title: str = "NodeHub",
                 custom_rules: str | list[str] | None = None,
                 custom_base: str | dict | None = None) -> str:
    proxies = [spec_to_clash(s) for s in specs]
    visible_specs = [s for s in specs if not s.get("_relay_only")]
    names = [s["name"] for s in visible_specs] or ["DIRECT"]

    def url_test(name: str, members: list[str]) -> dict:
        return {"name": name, "type": "url-test", "proxies": members, "url": TEST_URL,
                "interval": 300, "tolerance": 50, "lazy": True}

    google_members = _geo_group_members(visible_specs, names, "_google_cn")
    meta_members = _geo_group_members(visible_specs, names, "_meta_cn")
    groups: list[dict] = [
        {"name": G_SELECT, "type": "select", "proxies": [G_AUTO, *names, "DIRECT"]},
        {"name": G_GOOGLE, "type": "select", "proxies": google_members},
        {"name": G_META, "type": "select", "proxies": meta_members},
        {"name": G_AI, "type": "select", "proxies": [G_SELECT, *names]},
        url_test(G_AUTO, names),
    ]

    base = _default_clash_base()
    if isinstance(custom_base, dict):
        base = {k: v for k, v in custom_base.items() if k not in CLASH_RESERVED_BASE_KEYS}
    elif isinstance(custom_base, str) and custom_base.strip():
        try:
            base = parse_clash_base_yaml(custom_base)
        except ValueError:
            base = _default_clash_base()

    rules = list(CLASH_RULES)
    if isinstance(custom_rules, list):
        rules = custom_rules
    elif isinstance(custom_rules, str) and custom_rules.strip():
        try:
            rules = parse_clash_rules(custom_rules, valid_targets=set())
        except ValueError:
            rules = list(CLASH_RULES)

    doc = OrderedDict(base)
    doc["proxies"] = proxies
    doc["proxy-groups"] = groups
    doc["rules"] = rules

    yaml.add_representer(OrderedDict, lambda d, data: d.represent_mapping("tag:yaml.org,2002:map", data.items()),
                         Dumper=yaml.SafeDumper)
    header = f"# {title} — generated by NodeHub. Do not edit; it is overwritten on update.\n"
    return header + yaml.safe_dump(dict(doc), allow_unicode=True, sort_keys=False, width=4096)


# ---------------------------------------------------------------- sing-box (1.11+ format)
def spec_to_singbox(s: dict) -> dict:
    t = s["type"]
    o: dict = {"type": "shadowsocks" if t == "ss" else t, "tag": s["name"], "server": s["server"],
               "server_port": int(s["port"])}
    if t == "ss":
        o.update(method=s["cipher"], password=s["password"])
    elif t == "hysteria2":
        o["password"] = s["password"]
        tls = {"enabled": True, "alpn": ["h3"], "insecure": bool(s.get("insecure"))}
        if s.get("sni"):
            tls["server_name"] = s["sni"]
        o["tls"] = tls
        if s.get("obfs"):
            o["obfs"] = {"type": s["obfs"], "password": s.get("obfs_password", "")}
        if s.get("ports"):
            o["server_ports"] = [p.replace("-", ":") for p in s["ports"].split(",")]
        if s.get("up_mbps"):
            o["up_mbps"] = s["up_mbps"]
        if s.get("down_mbps"):
            o["down_mbps"] = s["down_mbps"]
    else:
        if t in ("vless", "vmess"):
            o["uuid"] = s["uuid"]
        if t == "vmess":
            o.update(security="auto", alter_id=0)
        if t == "trojan":
            o["password"] = s["password"]
        if t == "vless" and s.get("flow"):
            o["flow"] = s["flow"]
        sec = s.get("security", "none")
        if sec in ("tls", "reality"):
            tls = {"enabled": True, "insecure": bool(s.get("insecure")),
                   "utls": {"enabled": True, "fingerprint": s.get("fp") or "chrome"}}
            if s.get("sni"):
                tls["server_name"] = s["sni"]
            if s.get("alpn"):
                tls["alpn"] = s["alpn"]
            if sec == "reality":
                tls["reality"] = {"enabled": True, "public_key": s.get("pbk", ""), "short_id": s.get("sid", "")}
            o["tls"] = tls
        net = s.get("network", "tcp")
        if net == "ws":
            tr = {"type": "ws", "path": s.get("path") or "/"}
            if s.get("host"):
                tr["headers"] = {"Host": s["host"]}
            o["transport"] = tr
        elif net == "httpupgrade":
            o["transport"] = {"type": "httpupgrade", "path": s.get("path") or "/", "host": s.get("host", "")}
        elif net == "grpc":
            o["transport"] = {"type": "grpc", "service_name": s.get("service_name", "")}
    if s.get("dialer_proxy"):
        o["detour"] = s["dialer_proxy"]
    return o


RULESET_BASE = "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo"


def render_singbox(specs: list[dict]) -> str:
    outs = [spec_to_singbox(s) for s in specs]
    visible_specs = [s for s in specs if not s.get("_relay_only")]
    names = [s["name"] for s in visible_specs]
    google_members = _geo_group_members(visible_specs, names, "_google_cn")
    meta_members = _geo_group_members(visible_specs, names, "_meta_cn")
    rs = lambda tag, kind: {"type": "remote", "tag": tag, "format": "binary",  # noqa: E731
                            "url": f"{RULESET_BASE}/{kind}/{tag.split('-', 1)[1]}.srs",
                            "download_detour": G_SELECT}
    cfg = {
        "log": {"level": "warn", "timestamp": True},
        "dns": {
            "servers": [
                {"type": "https", "tag": "dns-remote", "server": "1.1.1.1", "detour": G_SELECT},
                {"type": "https", "tag": "dns-local", "server": "223.5.5.5"},
            ],
            "rules": [{"rule_set": ["geosite-cn"], "server": "dns-local"}],
            "final": "dns-remote",
            "strategy": "prefer_ipv4",
        },
        "inbounds": [
            {"type": "tun", "tag": "tun-in", "address": ["172.19.0.1/30", "fdfe:dcba:9876::1/126"],
             "auto_route": True, "strict_route": True, "stack": "mixed"},
            {"type": "mixed", "tag": "mixed-in", "listen": "127.0.0.1", "listen_port": 7890},
        ],
        "outbounds": [
            {"type": "selector", "tag": G_SELECT, "outbounds": [G_AUTO, *names, "direct"],
             "default": G_AUTO},
            {"type": "selector", "tag": G_GOOGLE, "outbounds": google_members},
            {"type": "selector", "tag": G_META, "outbounds": meta_members},
            {"type": "selector", "tag": G_AI, "outbounds": [G_SELECT, *names]},
            {"type": "urltest", "tag": G_AUTO, "outbounds": names or ["direct"], "url": TEST_URL,
             "interval": "5m", "tolerance": 50},
            *outs,
            {"type": "direct", "tag": "direct"},
        ],
        "route": {
            "rules": [
                {"action": "sniff"},
                {"protocol": "dns", "action": "hijack-dns"},
                {"ip_is_private": True, "outbound": "direct"},
                {"rule_set": ["geosite-category-ads-all"], "action": "reject"},
                {"rule_set": ["geosite-openai", "geosite-anthropic"], "outbound": G_AI},
                {"rule_set": ["geosite-google-gemini", "geosite-youtube", "geosite-google"], "outbound": G_GOOGLE},
                {"rule_set": ["geosite-facebook", "geosite-instagram", "geosite-whatsapp", "geosite-meta"],
                 "outbound": G_META},
                {"rule_set": ["geosite-cn", "geoip-cn"], "outbound": "direct"},
            ],
            "rule_set": [rs("geosite-category-ads-all", "geosite"), rs("geosite-openai", "geosite"),
                         rs("geosite-anthropic", "geosite"), rs("geosite-google-gemini", "geosite"),
                         rs("geosite-youtube", "geosite"), rs("geosite-google", "geosite"),
                         rs("geosite-facebook", "geosite"), rs("geosite-instagram", "geosite"),
                         rs("geosite-whatsapp", "geosite"), rs("geosite-meta", "geosite"),
                         rs("geosite-cn", "geosite"), rs("geoip-cn", "geoip")],
            "final": G_SELECT,
            "auto_detect_interface": True,
            "default_domain_resolver": "dns-local",
        },
        "experimental": {"cache_file": {"enabled": True}},
    }
    return json.dumps(cfg, ensure_ascii=False, indent=2)


def detect_target(user_agent: str) -> str:
    ua = (user_agent or "").lower()
    if any(k in ua for k in ("clash", "mihomo", "stash", "meta", "flclash", "verge", "nyanpasu")):
        return "clash"
    if "sing-box" in ua or "sfa" in ua or "sfi" in ua or "hiddify" in ua:
        return "singbox"
    return "v2ray"
