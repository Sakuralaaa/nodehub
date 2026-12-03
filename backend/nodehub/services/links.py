"""Share-link parsing and rendering.

Everything in NodeHub's subscription layer works on a plain dict ("node spec"):

    {
      "name": str, "type": "vless"|"vmess"|"trojan"|"hysteria2"|"ss",
      "server": str, "port": int,
      "uuid": str,            # vless / vmess
      "password": str,        # trojan / hysteria2 / ss
      "cipher": str,          # ss method
      "network": "tcp"|"ws"|"grpc"|"httpupgrade"|"xhttp",
      "security": "none"|"tls"|"reality",
      "sni": str, "alpn": [str], "fp": str, "flow": str, "insecure": bool,
      "path": str, "host": str,             # ws / httpupgrade / xhttp
      "service_name": str,                  # grpc
      "pbk": str, "sid": str, "spx": str,   # reality
      "obfs": str, "obfs_password": str,    # hysteria2
      "ports": str,                         # hysteria2 port hopping "20000-30000"
      "up_mbps": int, "down_mbps": int,
    }

Only keys that matter are set.  The renderers for Clash / sing-box consume the same dicts.
"""
from __future__ import annotations

import base64
import json
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit

SUPPORTED_SCHEMES = ("vless", "vmess", "trojan", "hysteria2", "hy2", "ss")


class LinkError(ValueError):
    pass


# ----------------------------------------------------------------- helpers
def b64decode_loose(s: str) -> bytes:
    s = s.strip().replace("\n", "").replace("\r", "")
    s = s.replace("-", "+").replace("_", "/")
    s += "=" * (-len(s) % 4)
    return base64.b64decode(s)


def b64encode_str(s: str) -> str:
    return base64.b64encode(s.encode()).decode()


def _q(qs: dict, key: str, default: str = "") -> str:
    v = qs.get(key)
    return v[0] if v else default


def _truthy(v: str) -> bool:
    return str(v).lower() in ("1", "true", "yes")


def _host_for_url(h: str) -> str:
    return f"[{h}]" if ":" in h and not h.startswith("[") else h


def _split_alpn(v: str) -> list[str]:
    return [a.strip() for a in v.split(",") if a.strip()] if v else []


def _clean(d: dict) -> dict:
    return {k: v for k, v in d.items() if v not in (None, "", [], {})}


# ----------------------------------------------------------------- parsing
def parse_link(link: str) -> dict:
    link = link.strip()
    if "://" not in link:
        raise LinkError("not a share link")
    scheme = link.split("://", 1)[0].lower()
    if scheme not in SUPPORTED_SCHEMES:
        raise LinkError(f"unsupported scheme: {scheme}")
    if scheme == "vmess":
        return _parse_vmess(link)
    if scheme == "ss":
        return _parse_ss(link)
    return _parse_url_style(link, scheme)


def _parse_url_style(link: str, scheme: str) -> dict:
    u = urlsplit(link)
    qs = parse_qs(u.query, keep_blank_values=True)
    name = unquote(u.fragment) if u.fragment else ""
    cred = unquote(u.username or "")
    if u.password is not None:  # hysteria2 allows user:pass form
        cred = f"{cred}:{unquote(u.password)}"
    if not u.hostname:
        raise LinkError("missing host")
    # hysteria2 port can be "443,20000-30000" which urlsplit cannot parse as int
    netloc_host = u.netloc.rsplit("@", 1)[-1]
    port_part = netloc_host.rsplit("]", 1)[-1].rsplit(":", 1)[-1] if ":" in netloc_host.rsplit("]", 1)[-1] else ""
    ports = ""
    try:
        port = int(port_part) if port_part else 443
    except ValueError:
        first = port_part.split(",")[0].split("-")[0]
        port = int(first)
        ports = port_part
    spec: dict = {"name": name, "server": u.hostname, "port": port}
    if scheme == "vless":
        spec.update(type="vless", uuid=cred)
    elif scheme == "trojan":
        spec.update(type="trojan", password=cred)
    else:
        spec.update(type="hysteria2", password=cred)
        spec["security"] = "tls"
        spec["sni"] = _q(qs, "sni") or _q(qs, "peer")
        spec["insecure"] = _truthy(_q(qs, "insecure", "0"))
        spec["obfs"] = _q(qs, "obfs")
        spec["obfs_password"] = _q(qs, "obfs-password")
        spec["ports"] = ports or _q(qs, "mport")
        if _q(qs, "alpn"):
            spec["alpn"] = _split_alpn(_q(qs, "alpn"))
        return _clean(spec) | {"insecure": spec["insecure"]}

    net = _q(qs, "type", "tcp") or "tcp"
    security = _q(qs, "security", "tls" if scheme == "trojan" else "none") or "none"
    spec.update(
        network=net,
        security=security,
        sni=_q(qs, "sni") or _q(qs, "peer"),
        alpn=_split_alpn(_q(qs, "alpn")),
        fp=_q(qs, "fp"),
        flow=_q(qs, "flow"),
        insecure=_truthy(_q(qs, "allowInsecure", "0")) or _truthy(_q(qs, "insecure", "0")),
        path=unquote(_q(qs, "path")) if net in ("ws", "httpupgrade", "xhttp", "h2") else "",
        host=_q(qs, "host"),
        service_name=_q(qs, "serviceName"),
        pbk=_q(qs, "pbk"),
        sid=_q(qs, "sid"),
        spx=unquote(_q(qs, "spx")),
    )
    out = _clean(spec)
    out["insecure"] = spec["insecure"]
    return out


def _parse_vmess(link: str) -> dict:
    body = link.split("://", 1)[1]
    try:
        j = json.loads(b64decode_loose(body.split("#")[0]).decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        raise LinkError(f"bad vmess payload: {e}") from e
    net = j.get("net") or "tcp"
    tls = str(j.get("tls") or "").lower()
    spec = {
        "name": j.get("ps", ""),
        "type": "vmess",
        "server": j.get("add", ""),
        "port": int(j.get("port") or 443),
        "uuid": j.get("id", ""),
        "cipher": j.get("scy") or "auto",
        "network": net,
        "security": "tls" if tls in ("tls", "reality") else "none",
        "sni": j.get("sni") or "",
        "alpn": _split_alpn(j.get("alpn") or ""),
        "fp": j.get("fp") or "",
        "path": (j.get("path") or "") if net in ("ws", "httpupgrade", "xhttp", "h2") else "",
        "host": j.get("host") or "",
        "service_name": (j.get("path") or "") if net == "grpc" else "",
    }
    if not spec["server"] or not spec["uuid"]:
        raise LinkError("vmess link missing add/id")
    out = _clean(spec)
    out["insecure"] = _truthy(j.get("allowInsecure", j.get("skip-cert-verify", "0")))
    return out


def _parse_ss(link: str) -> dict:
    body = link.split("://", 1)[1]
    name = ""
    if "#" in body:
        body, frag = body.split("#", 1)
        name = unquote(frag)
    body = body.split("?", 1)[0].rstrip("/")
    if "@" in body:  # SIP002: base64(method:pass)@host:port  (userinfo may also be plain)
        userinfo, hostport = body.rsplit("@", 1)
        userinfo = unquote(userinfo)
        try:
            decoded = b64decode_loose(userinfo).decode()
            if ":" not in decoded:
                raise ValueError
        except Exception:  # noqa: BLE001
            decoded = userinfo
        method, password = decoded.split(":", 1)
    else:  # legacy: base64(method:pass@host:port)
        decoded = b64decode_loose(body).decode()
        mp, hostport = decoded.rsplit("@", 1)
        method, password = mp.split(":", 1)
    host, port = hostport.rsplit(":", 1)
    return {
        "name": name, "type": "ss", "server": host.strip("[]"), "port": int(port),
        "cipher": method, "password": password,
    }


def parse_many(text: str) -> tuple[list[dict], list[str]]:
    """Parse newline-separated links, or a base64 subscription blob. Returns (specs, errors)."""
    text = text.strip()
    if text and "://" not in text:
        try:
            text = b64decode_loose(text).decode("utf-8")
        except Exception:  # noqa: BLE001
            pass
    specs, errors = [], []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        try:
            specs.append(parse_link(line))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{line[:40]}…: {e}")
    return specs, errors


# ----------------------------------------------------------------- rendering
def render_link(spec: dict) -> str:
    t = spec["type"]
    name = quote(spec.get("name", ""), safe="")
    host = _host_for_url(spec["server"])
    if t == "vmess":
        j = {
            "v": "2", "ps": spec.get("name", ""), "add": spec["server"], "port": str(spec["port"]),
            "id": spec["uuid"], "aid": "0", "scy": spec.get("cipher", "auto"),
            "net": spec.get("network", "tcp"), "type": "none",
            "host": spec.get("host", ""),
            "path": spec.get("service_name", "") if spec.get("network") == "grpc" else spec.get("path", ""),
            "tls": "tls" if spec.get("security") == "tls" else "",
            "sni": spec.get("sni", ""), "alpn": ",".join(spec.get("alpn", [])), "fp": spec.get("fp", ""),
        }
        return "vmess://" + b64encode_str(json.dumps(j, ensure_ascii=False, separators=(",", ":")))
    if t == "ss":
        user = base64.urlsafe_b64encode(f"{spec['cipher']}:{spec['password']}".encode()).decode().rstrip("=")
        return f"ss://{user}@{host}:{spec['port']}#{name}"
    if t == "hysteria2":
        q = {"sni": spec.get("sni", ""), "obfs": spec.get("obfs", ""),
             "obfs-password": spec.get("obfs_password", ""), "mport": spec.get("ports", "")}
        if spec.get("insecure"):
            q["insecure"] = "1"
        if spec.get("alpn"):
            q["alpn"] = ",".join(spec["alpn"])
        qs = urlencode({k: v for k, v in q.items() if v})
        return f"hysteria2://{quote(spec['password'], safe='')}@{host}:{spec['port']}/?{qs}#{name}"
    # vless / trojan
    cred = spec["uuid"] if t == "vless" else spec["password"]
    net = spec.get("network", "tcp")
    q: dict = {"type": net, "security": spec.get("security", "none")}
    if t == "vless":
        q["encryption"] = "none"
        if spec.get("flow"):
            q["flow"] = spec["flow"]
    for k_src, k_dst in (("sni", "sni"), ("fp", "fp"), ("pbk", "pbk"), ("sid", "sid"), ("spx", "spx"),
                         ("host", "host"), ("path", "path"), ("service_name", "serviceName")):
        if spec.get(k_src):
            q[k_dst] = spec[k_src]
    if spec.get("alpn"):
        q["alpn"] = ",".join(spec["alpn"])
    if spec.get("insecure"):
        q["allowInsecure"] = "1"
    return f"{t}://{quote(cred, safe='')}@{host}:{spec['port']}?{urlencode(q, quote_via=quote)}#{name}"


# ----------------------------------------------------------------- clash import
def clash_proxy_to_spec(p: dict) -> dict:
    t = p.get("type")
    if t not in ("vless", "vmess", "trojan", "hysteria2", "ss"):
        raise LinkError(f"unsupported clash proxy type: {t}")
    spec: dict = {"name": p.get("name", ""), "type": t, "server": p["server"], "port": int(p["port"])}
    if t == "ss":
        spec.update(cipher=p.get("cipher", ""), password=str(p.get("password", "")))
        return spec
    if t == "hysteria2":
        spec.update(password=str(p.get("password", "")), security="tls", sni=p.get("sni", ""),
                    insecure=bool(p.get("skip-cert-verify")), obfs=p.get("obfs", ""),
                    obfs_password=p.get("obfs-password", ""), ports=str(p.get("ports", "") or ""))
        return _clean(spec) | {"insecure": spec["insecure"]}
    net = p.get("network", "tcp")
    ws = p.get("ws-opts") or {}
    reality = p.get("reality-opts") or {}
    tls = bool(p.get("tls")) or t == "trojan"
    spec.update(
        network=net,
        security="reality" if reality else ("tls" if tls else "none"),
        sni=p.get("servername") or p.get("sni") or "",
        alpn=p.get("alpn") or [],
        fp=p.get("client-fingerprint", ""),
        flow=p.get("flow", ""),
        insecure=bool(p.get("skip-cert-verify")),
        path=ws.get("path", ""),
        host=(ws.get("headers") or {}).get("Host", ""),
        service_name=(p.get("grpc-opts") or {}).get("grpc-service-name", ""),
        pbk=reality.get("public-key", ""),
        sid=reality.get("short-id", ""),
    )
    if t in ("vless", "vmess"):
        spec["uuid"] = p.get("uuid", "")
    if t == "vmess":
        spec["cipher"] = p.get("cipher", "auto")
    if t == "trojan":
        spec["password"] = str(p.get("password", ""))
    return _clean(spec) | {"insecure": spec["insecure"]}


def parse_clash_yaml(text: str) -> tuple[list[dict], list[str]]:
    import yaml

    try:
        doc = yaml.safe_load(text) or {}
    except yaml.YAMLError as e:
        raise LinkError(f"invalid YAML: {e}") from e
    proxies = doc.get("proxies") if isinstance(doc, dict) else None
    if not isinstance(proxies, list):
        raise LinkError("YAML has no 'proxies' list")
    specs, errors = [], []
    for p in proxies:
        try:
            specs.append(clash_proxy_to_spec(p))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{p.get('name', '?') if isinstance(p, dict) else '?'}: {e}")
    return specs, errors


def parse_any(text: str) -> tuple[list[dict], list[str]]:
    """Auto-detect Clash YAML vs share links."""
    s = text.strip()
    if "proxies:" in s and "://" not in s.split("proxies:", 1)[0]:
        return parse_clash_yaml(s)
    return parse_many(s)
