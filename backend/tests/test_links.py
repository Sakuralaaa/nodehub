import base64
import json

import pytest

from nodehub.services.links import LinkError, parse_any, parse_clash_yaml, parse_link, parse_many, render_link

UUID = "b831381d-6324-4d53-ad4f-8cda48b30811"


def test_vless_reality():
    link = (f"vless://{UUID}@la.example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality"
            "&sni=www.microsoft.com&fp=chrome&pbk=Z84J2IelR9ch3k8VtlVhhs5ycBUlXA7wHBWcBrjqnAw&sid=6ba85179e30d4fc2"
            "&type=tcp#%F0%9F%87%BA%F0%9F%87%B8%20LA%20Reality")
    s = parse_link(link)
    assert s["type"] == "vless" and s["uuid"] == UUID and s["port"] == 443
    assert s["security"] == "reality" and s["pbk"].startswith("Z84J") and s["sid"] == "6ba85179e30d4fc2"
    assert s["flow"] == "xtls-rprx-vision" and s["sni"] == "www.microsoft.com"
    assert s["name"] == "🇺🇸 LA Reality"


def test_vless_ws_tls_path_decoding():
    s = parse_link(f"vless://{UUID}@hk.example.com:443?type=ws&security=tls&path=%2Fvl%3Fed%3D2048&host=hk.example.com"
                   "&sni=hk.example.com#HK")
    assert s["network"] == "ws" and s["path"] == "/vl?ed=2048" and s["host"] == "hk.example.com"


def test_trojan_defaults_to_tls():
    s = parse_link("trojan://p%40ss@sg.example.com:8443?sni=sg.example.com#SG")
    assert s["password"] == "p@ss" and s["security"] == "tls" and s["network"] == "tcp"


def test_vmess_json():
    j = {"v": "2", "ps": "VMess WS", "add": "hk.example.com", "port": "443", "id": UUID, "aid": "0", "net": "ws",
         "path": "/vm", "host": "hk.example.com", "tls": "tls", "sni": "hk.example.com"}
    s = parse_link("vmess://" + base64.b64encode(json.dumps(j).encode()).decode())
    assert s["type"] == "vmess" and s["network"] == "ws" and s["path"] == "/vm" and s["security"] == "tls"


@pytest.mark.parametrize("scheme", ["hysteria2", "hy2"])
def test_hysteria2(scheme):
    s = parse_link(f"{scheme}://secret@la.example.com:443/?sni=la.example.com&obfs=salamander&obfs-password=xx"
                   "&insecure=1#Hy2")
    assert s["type"] == "hysteria2" and s["password"] == "secret" and s["obfs"] == "salamander"
    assert s["insecure"] is True


def test_hysteria2_port_hopping():
    s = parse_link("hy2://pw@1.2.3.4:443,20000-30000/?sni=a.com#x")
    assert s["port"] == 443 and s["ports"] == "443,20000-30000"


def test_ss_sip002_and_legacy():
    a = parse_link("ss://" + base64.urlsafe_b64encode(b"aes-256-gcm:pw").decode().rstrip("=") + "@1.2.3.4:8388#SS")
    assert a == {"name": "SS", "type": "ss", "server": "1.2.3.4", "port": 8388, "cipher": "aes-256-gcm",
                 "password": "pw"}
    b = parse_link("ss://" + base64.b64encode(b"chacha20-ietf-poly1305:pw@5.6.7.8:443").decode() + "#L")
    assert b["cipher"] == "chacha20-ietf-poly1305" and b["server"] == "5.6.7.8"
    c = parse_link("ss://2022-blake3-aes-128-gcm:abc%3D%3D@9.9.9.9:443#plain")
    assert c["cipher"] == "2022-blake3-aes-128-gcm" and c["password"] == "abc=="


@pytest.mark.parametrize("link", [
    f"vless://{UUID}@la.example.com:443?type=tcp&security=reality&sni=www.microsoft.com&pbk=KEY&sid=ab&fp=chrome"
    "&flow=xtls-rprx-vision#a",
    "trojan://pw@h.com:443?type=ws&security=tls&path=%2Ftr&host=h.com&sni=h.com#b",
    "hysteria2://pw@h.com:443/?sni=h.com#c",
    "ss://YWVzLTI1Ni1nY206cHc@1.2.3.4:8388#d",
])
def test_roundtrip(link):
    s = parse_link(link)
    s2 = parse_link(render_link(s))
    assert s == s2


def test_vmess_roundtrip():
    j = {"ps": "v", "add": "h.com", "port": "443", "id": UUID, "net": "ws", "path": "/vm", "tls": "tls", "host": "h.com"}
    s = parse_link("vmess://" + base64.b64encode(json.dumps(j).encode()).decode())
    assert parse_link(render_link(s)) == s


def test_parse_many_base64_blob_and_errors():
    blob = base64.b64encode(b"trojan://a@h.com:443#1\nfoo://bad\n\nhy2://b@h.com:443#2").decode()
    specs, errors = parse_many(blob)
    assert [s["name"] for s in specs] == ["1", "2"] and len(errors) == 1


def test_unsupported_scheme():
    with pytest.raises(LinkError):
        parse_link("socks5://x@y:1")


CLASH = """
proxies:
  - {name: LA, type: vless, server: la.example.com, port: 443, uuid: %s, network: tcp, tls: true,
     servername: www.microsoft.com, flow: xtls-rprx-vision, client-fingerprint: chrome,
     reality-opts: {public-key: KEY, short-id: ab}}
  - {name: HK, type: vmess, server: hk.example.com, port: 443, uuid: %s, alterId: 0, cipher: auto, tls: true,
     network: ws, ws-opts: {path: /vm, headers: {Host: hk.example.com}}}
  - {name: H2, type: hysteria2, server: sg.example.com, port: 443, password: pw, sni: sg.example.com}
  - {name: SS, type: ss, server: 1.1.1.1, port: 8388, cipher: aes-128-gcm, password: pw}
  - {name: W, type: wireguard, server: 1.1.1.1, port: 51820}
""" % (UUID, UUID)


def test_clash_yaml_import():
    specs, errors = parse_clash_yaml(CLASH)
    assert [s["type"] for s in specs] == ["vless", "vmess", "hysteria2", "ss"]
    assert specs[0]["security"] == "reality" and specs[0]["pbk"] == "KEY"
    assert specs[1]["path"] == "/vm" and specs[1]["host"] == "hk.example.com"
    assert len(errors) == 1 and "wireguard" in errors[0]
    # auto-detect
    specs2, _ = parse_any(CLASH)
    assert len(specs2) == 4
