#!/usr/bin/env python3
"""Capture UI screenshots (light + dark) of a running panel with demo data.

  NODEHUB_URL=http://127.0.0.1:8000 NODEHUB_ADMIN_PASSWORD=... python3 scripts/screenshots.py
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import httpx
from playwright.sync_api import sync_playwright

URL = os.environ.get("NODEHUB_URL", "http://127.0.0.1:8000")
PW = os.environ.get("NODEHUB_ADMIN_PASSWORD", "demo-admin")
OUT = Path(__file__).resolve().parents[1] / "docs" / "screenshots"
ONLY = set(sys.argv[1:])


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    c = httpx.Client(base_url=URL, trust_env=False)
    r = c.post("/api/v1/auth/login", json={"username": "admin", "password": PW})
    r.raise_for_status()
    users = c.get("/api/v1/users").json()
    krah = next(u for u in users if u["username"] == "krah")
    wang = next(u for u in users if u["username"] == "wang.xiaoming")
    pages = [
        ("dashboard", "/", None),
        ("nodes", "/nodes", None),
        ("groups", "/groups", None),
        ("users", "/users", None),
        ("user-detail", "/users", f"text={krah['username']}"),
        ("tokens", "/tokens", None),
        ("audit", "/audit", None),
        ("subscription-page", f"/s/{wang['token']}", None),
        ("login", "/login", None),
    ]
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--no-sandbox"])
        for theme in ("light", "dark"):
            ctx = b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1, locale="zh-CN",
                                color_scheme=theme)
            ctx.add_cookies([{"name": k, "value": v, "url": URL} for k, v in c.cookies.items()])
            ctx.add_init_script(f"localStorage.setItem('nh-theme','{theme}');localStorage.setItem('nh-lang','zh')")
            page = ctx.new_page()
            for name, path, click in pages:
                if ONLY and name not in ONLY:
                    continue
                if name == "login":
                    ctx.clear_cookies()
                page.goto(URL + path, wait_until="networkidle")
                page.wait_for_timeout(900)
                if click:
                    page.locator("td").get_by_text(krah["username"], exact=True).first.click()
                    page.wait_for_timeout(1200)
                full = name not in ("user-detail",)
                page.screenshot(path=str(OUT / f"{name}-{theme}.png"), full_page=full)
                print("saved", name, theme)
            if not ONLY or "english" in ONLY:
                e = b.new_context(viewport={"width": 1440, "height": 900}, locale="en-US", color_scheme=theme)
                e.add_cookies([{"name": k, "value": v, "url": URL} for k, v in c.cookies.items()])
                e.add_init_script(f"localStorage.setItem('nh-theme','{theme}');localStorage.setItem('nh-lang','en')")
                ep = e.new_page()
                ep.goto(URL + "/", wait_until="networkidle")
                ep.wait_for_timeout(900)
                ep.screenshot(path=str(OUT / f"dashboard-en-{theme}.png"), full_page=True)
                e.close()
            if not ONLY or "mobile" in ONLY:
                m = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="zh-CN",
                                  color_scheme=theme)
                m.add_init_script(f"localStorage.setItem('nh-theme','{theme}')")
                mp = m.new_page()
                mp.goto(URL + f"/s/{wang['token']}", wait_until="networkidle")
                mp.wait_for_timeout(900)
                mp.screenshot(path=str(OUT / f"subscription-mobile-{theme}.png"), full_page=True)
                m.close()
            ctx.close()
        b.close()


if __name__ == "__main__":
    main()
