"""Seed demo data: `python -m nodehub.seed [--reset]`.

Creates three servers mirroring a typical setup (LA Reality/TLS, HK WS, SG WS, Hysteria2 everywhere),
a static imported node, groups, users and ~30 days of synthetic hourly traffic.
"""
from __future__ import annotations

import math
import random
import sys
from datetime import timedelta

from sqlalchemy import delete

from .config import settings
from .db import Base, SessionLocal, engine, init_db
from .models import ApiToken, AuditLog, Endpoint, Group, Server, TrafficSample, User, utcnow
from .security import generate_api_token, sha256
from .services.quota import period_start

GB = 1024 ** 3


def ep(**kw) -> Endpoint:  # noqa: ANN003
    kw.setdefault("managed", True)
    if kw["protocol"] != "hysteria2":
        kw.setdefault("xray_tag", f"{kw['protocol']}-{kw.get('transport', 'tcp')}-{kw['port']}")
    else:
        kw.update(security="tls", transport="udp")
    return Endpoint(**kw)


def main(reset: bool = False) -> None:
    if reset:
        Base.metadata.drop_all(engine)
    init_db()
    rnd = random.Random(42)
    with SessionLocal() as db:
        for t in (TrafficSample,):
            db.execute(delete(t))
        la = Server(name="VMISS 洛杉矶", region="US", provider="VMISS", address="la.example.com", sort_order=1,
                    note="Xray 26.3.27 · Nginx 127.0.0.1:9443 回落站", xray_version="26.3.27", hy2_version="2.12.2",
                    agent_version="1.0.0", agent_secret_hash=sha256("nhs_demo_la"), agent_secret_hint="o_la",
                    system_info={"os": "Debian 12", "arch": "amd64", "load": [0.21, 0.18, 0.15],
                                 "uptime": 1_874_000, "xray_running": True, "hy2_running": True})
        hk = Server(name="Acck 香港", region="HK", provider="Acck", address="hk.example.com", sort_order=2,
                    xray_version="26.10.29", hy2_version="2.13.0", agent_version="1.0.0",
                    agent_secret_hash=sha256("nhs_demo_hk"), agent_secret_hint="o_hk",
                    system_info={"os": "Ubuntu 24.04", "arch": "amd64", "load": [0.42, 0.37, 0.30],
                                 "uptime": 932_000, "xray_running": True, "hy2_running": True})
        sg = Server(name="AWS 新加坡", region="SG", provider="AWS Lightsail", address="sg.example.com", sort_order=3,
                    xray_version="26.3.27", hy2_version="2.9.2", agent_version="1.0.0",
                    agent_secret_hash=sha256("nhs_demo_sg"), agent_secret_hint="o_sg",
                    system_info={"os": "Amazon Linux 2023", "arch": "arm64", "load": [0.08, 0.1, 0.09],
                                 "uptime": 4_210_000, "xray_running": True, "hy2_running": True})
        jp = Server(name="朋友分享 · 东京", kind="static", region="JP", sort_order=4, note="静态导入，无流量统计")
        db.add_all([la, hk, sg, jp])
        db.flush()
        now = utcnow()
        la.last_seen = now - timedelta(seconds=25)
        hk.last_seen = now - timedelta(seconds=48)
        sg.last_seen = now - timedelta(minutes=37)  # offline for the demo

        la.endpoints = [
            ep(protocol="vless", transport="tcp", security="reality", port=443, sni="www.microsoft.com",
               flow="xtls-rprx-vision", reality_pbk="Z84J2IelR9ch3k8VtlVhhs5ycBUlXA7wHBWcBrjqnAw",
               reality_sid="6ba85179e30d4fc2", sort_order=1),
            ep(protocol="trojan", transport="tcp", security="tls", port=8443, sni="la.example.com", sort_order=2),
            ep(protocol="vmess", transport="tcp", security="tls", port=2096, sni="la.example.com", sort_order=3),
            ep(protocol="hysteria2", port=443, sni="la.example.com", sort_order=4, up_mbps=100, down_mbps=500),
        ]
        for srv, host in ((hk, "hk.example.com"), (sg, "sg.example.com")):
            srv.endpoints = [
                ep(protocol="vless", transport="ws", security="tls", port=443, sni=host, path="/vl", sort_order=1),
                ep(protocol="trojan", transport="ws", security="tls", port=443, sni=host, path="/tr", sort_order=2),
                ep(protocol="vmess", transport="ws", security="tls", port=443, sni=host, path="/vm", sort_order=3),
                ep(protocol="hysteria2", port=8443, sni=host, sort_order=4),
            ]
        jp.endpoints = [Endpoint(protocol="trojan", transport="tcp", security="tls", port=443, host="jp.friend.example",
                                 sni="jp.friend.example", name="🇯🇵 东京 Trojan", managed=False,
                                 static_secret="friend-shared-pass")]
        db.flush()

        all_eps = la.endpoints + hk.endpoints + sg.endpoints
        family = Group(name="家庭", description="家人日常使用，全部节点", color="emerald", endpoints=all_eps)
        research = Group(name="科研组", description="仅美国 + 新加坡 2 台节点，用于学术访问", color="violet",
                         endpoints=la.endpoints + sg.endpoints)
        friends = Group(name="朋友", description="香港 WS + 东京静态节点", color="amber",
                        endpoints=hk.endpoints + jp.endpoints)
        guest = Group(name="临时访客", description="仅 Hysteria2", color="sky",
                      endpoints=[e for e in all_eps if e.protocol == "hysteria2"])
        db.add_all([family, research, friends, guest])
        db.flush()

        specs = [
            ("krah", [family], 0, "none", 1, None, "MacBook / iPhone", True),
            ("mom", [family], 100, "monthly", 1, None, "iPad", True),
            ("dad", [family], 100, "monthly", 1, None, "Android 手机", True),
            ("zhang.wei", [research], 200, "monthly", 15, 120, "实验室工作站", True),
            ("li.na", [research], 200, "monthly", 15, 120, "ThinkPad", True),
            ("chen.lab", [research], 50, "weekly", 1, 40, "服务器 · 批量下载", True),
            ("wang.xiaoming", [friends], 60, "monthly", 1, 4, "Windows 台式机", True),
            ("alice", [friends], 30, "monthly", 1, 200, "iPhone 15", True),
            ("bob", [friends], 20, "monthly", 1, -3, "旧账号", True),
            ("guest-01", [guest], 10, "none", 1, 6, "访客 Wi-Fi", True),
            ("intern", [research], 30, "monthly", 1, 60, "已离职，停用", False),
        ]
        users = []
        for name, groups, quota, strat, day, exp_days, note, enabled in specs:
            u = User(username=name, groups=groups, quota_bytes=int(quota * GB), reset_strategy=strat, reset_day=day,
                     expire_at=(now + timedelta(days=exp_days)) if exp_days is not None else None, note=note,
                     enabled=enabled,
                     last_reset_at=period_start(strat, day, now) or (now - timedelta(days=30)))
            db.add(u)
            users.append(u)
        db.flush()

        # synthetic hourly traffic over 30 days
        weight = {"krah": 3.2, "mom": 0.8, "dad": 0.6, "zhang.wei": 2.4, "li.na": 1.7, "chen.lab": 2.9,
                  "wang.xiaoming": 1.3, "alice": 0.9, "bob": 0.5, "guest-01": 0.3, "intern": 0.0}
        srv_of = {}
        for u in users:
            ids = sorted({e.server_id for g in u.groups for e in g.endpoints if e.server_id in (la.id, hk.id, sg.id)})
            srv_of[u.id] = ids
        start = (now - timedelta(days=30)).replace(minute=0, second=0, microsecond=0)
        totals: dict = {}
        cycle_used: dict = {}
        h = 0
        t = start
        while t <= now:
            local_hour = (t.hour + 8) % 24
            diurnal = 0.25 + 0.75 * max(0.0, math.sin((local_hour - 7) / 24 * 2 * math.pi)) ** 1.4
            if 20 <= local_hour <= 23:
                diurnal *= 1.5
            for u in users:
                w = weight[u.username]
                if not w or not srv_of[u.id]:
                    continue
                if u.username == "bob" and t > now - timedelta(days=3):
                    continue
                base = w * diurnal * rnd.uniform(0.3, 1.6) * 38 * 1024 ** 2
                if rnd.random() < 0.02:
                    base *= rnd.uniform(4, 9)  # bursts
                sid = rnd.choice(srv_of[u.id])
                if sid == sg.id and t > now - timedelta(minutes=37):
                    sid = srv_of[u.id][0]
                down = int(base)
                up = int(base * rnd.uniform(0.06, 0.18))
                db.add(TrafficSample(bucket=t, server_id=sid, user_id=u.id, up=up, down=down))
                k = (t, sid)
                a = totals.setdefault(k, [0, 0])
                a[0] += up
                a[1] += down
                if u.last_reset_at and t >= u.last_reset_at:
                    c = cycle_used.setdefault(u.id, [0, 0])
                    c[0] += up
                    c[1] += down
            t += timedelta(hours=1)
            h += 1
        for (bucket, sid), (up, down) in totals.items():
            db.add(TrafficSample(bucket=bucket, server_id=sid, user_id=0, up=up, down=down))
        for s in (la, hk, sg):
            s.total_up = sum(v[0] for (b, sid), v in totals.items() if sid == s.id)
            s.total_down = sum(v[1] for (b, sid), v in totals.items() if sid == s.id)
        for u in users:
            up, down = cycle_used.get(u.id, [0, 0])
            u.used_up, u.used_down = up, down
            u.lifetime_used = up + down
        # make a couple of users near / over quota for the demo
        by = {u.username: u for u in users}
        by["chen.lab"].used_up, by["chen.lab"].used_down = int(4.1 * GB), int(46.4 * GB)   # limited
        by["wang.xiaoming"].used_up, by["wang.xiaoming"].used_down = int(3.2 * GB), int(49.9 * GB)  # 88%
        by["guest-01"].used_up, by["guest-01"].used_down = int(0.4 * GB), int(7.9 * GB)
        # last subscription fetch
        uas = ["clash-verge/v2.2.3", "Shadowrocket/2.2.65", "SFI/1.11.4 (sing-box)", "v2rayNG/1.9.30", "mihomo/1.19.34"]
        for u in users:
            if u.enabled and u.username not in ("bob",):
                u.last_sub_at = now - timedelta(minutes=rnd.randint(3, 60 * 30))
                u.last_sub_ua = rnd.choice(uas)
        # group shared link (research group)
        shared = User(username=f"group-{research.id}-shared", shared_group_id=research.id, note="科研组 共享链接",
                      quota_bytes=300 * GB, groups=[research], last_reset_at=now - timedelta(days=3),
                      used_up=int(1.2 * GB), used_down=int(18.4 * GB))
        db.add(shared)
        # API tokens (raw values are discarded — demo only)
        for name, scope, used in (("claude-desktop", "write", 2), ("grafana-readonly", "read", 40), ("ops-cli", "admin", 600)):
            _raw, prefix, h = generate_api_token()
            db.add(ApiToken(name=name, prefix=prefix, token_hash=h, scope=scope, created_at=now - timedelta(days=12),
                            last_used_at=now - timedelta(minutes=used)))
        for mins, actor, action, target, detail in (
            (5, "token:claude-desktop#1", "user.update", f"user:{by['wang.xiaoming'].id}", {"quota_gb": 60}),
            (18, "admin:admin", "group.update", f"group:{research.id}", {"endpoint_ids": "[…]"}),
            (42, "agent:VMISS 洛杉矶", "agent.discover", f"server:{la.id}", {"created": 0, "updated": 4}),
            (65, "admin:admin", "user.create", f"user:{by['guest-01'].id}", {"username": "guest-01", "quota_gb": 10}),
            (70, "anonymous", "auth.login_failed", "admin", {}),
            (71, "admin:admin", "auth.login", "admin", {}),
            (300, "token:ops-cli#3", "user.regenerate_token", f"user:{by['alice'].id}", {}),
            (900, "admin:admin", "import", f"server:{jp.id}", {"count": 1}),
        ):
            db.add(AuditLog(ts=now - timedelta(minutes=mins), actor=actor, action=action, target=target, detail=detail,
                            ip="203.0.113.24" if actor != "agent:VMISS 洛杉矶" else "198.51.100.7"))
        db.commit()
    print(f"seeded demo data into {settings.db_url}")


if __name__ == "__main__":
    main(reset="--reset" in sys.argv)
