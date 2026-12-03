"""Quota / expiry / reset-cycle logic. Pure functions, easy to test."""
from __future__ import annotations

import calendar
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from ..config import settings

RESET_STRATEGIES = ("none", "daily", "weekly", "monthly")


def _tz() -> ZoneInfo:
    return ZoneInfo(settings.timezone)


def _to_local(naive_utc: datetime, tz: ZoneInfo) -> datetime:
    return naive_utc.replace(tzinfo=ZoneInfo("UTC")).astimezone(tz)


def _to_naive_utc(aware: datetime) -> datetime:
    return aware.astimezone(ZoneInfo("UTC")).replace(tzinfo=None)


def period_start(strategy: str, reset_day: int, now_utc: datetime, tz: ZoneInfo | None = None) -> datetime | None:
    """Most recent reset boundary <= now (naive UTC), computed in the panel's local timezone.

    weekly: reset_day 1=Monday … 7=Sunday.  monthly: reset_day 1..31, clamped to month length
    (reset_day=31 resets on Feb 28/29, Apr 30, …).
    """
    if strategy not in ("daily", "weekly", "monthly"):
        return None
    tz = tz or _tz()
    local = _to_local(now_utc, tz)
    midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
    if strategy == "daily":
        start = midnight
    elif strategy == "weekly":
        wd = min(max(reset_day, 1), 7) - 1
        start = midnight - timedelta(days=(midnight.weekday() - wd) % 7)
    else:
        day = min(max(reset_day, 1), 31)

        def boundary(y: int, m: int) -> datetime:
            d = min(day, calendar.monthrange(y, m)[1])
            return midnight.replace(year=y, month=m, day=d)

        start = boundary(local.year, local.month)
        if start > local:
            y, m = (local.year, local.month - 1) if local.month > 1 else (local.year - 1, 12)
            start = boundary(y, m)
    return _to_naive_utc(start)


def next_reset(strategy: str, reset_day: int, now_utc: datetime, tz: ZoneInfo | None = None) -> datetime | None:
    tz = tz or _tz()
    ps = period_start(strategy, reset_day, now_utc, tz)
    if ps is None:
        return None
    probe = now_utc
    # walk forward day by day until the boundary moves (≤ 32 iterations)
    for _ in range(40):
        probe = probe + timedelta(days=1)
        nb = period_start(strategy, reset_day, probe, tz)
        if nb and nb > ps:
            return nb
    return None


def needs_reset(user, now_utc: datetime) -> bool:  # noqa: ANN001
    ps = period_start(user.reset_strategy, user.reset_day, now_utc)
    if ps is None:
        return False
    return user.last_reset_at is None or user.last_reset_at < ps


def apply_reset(user, now_utc: datetime) -> None:  # noqa: ANN001
    user.used_up = 0
    user.used_down = 0
    user.last_reset_at = now_utc


def user_status(user, now_utc: datetime) -> str:  # noqa: ANN001
    """active | disabled | expired | limited"""
    if not user.enabled:
        return "disabled"
    if user.expire_at and user.expire_at <= now_utc:
        return "expired"
    if user.quota_bytes and (user.used_up or 0) + (user.used_down or 0) >= user.quota_bytes:
        return "limited"
    return "active"


def is_active(user, now_utc: datetime) -> bool:  # noqa: ANN001
    return user_status(user, now_utc) == "active"


def server_limited(server) -> bool:  # noqa: ANN001
    """True when a server has a traffic quota configured and current-cycle usage reached/exceeded it."""
    return bool(server.quota_bytes and (server.used_up or 0) + (server.used_down or 0) >= server.quota_bytes)


def add_server_usage(server, up: int, down: int) -> bool:  # noqa: ANN001
    """Add current-cycle traffic to a server; returns True if this call pushed it over quota."""
    was_limited = server_limited(server)
    up, down = max(int(up), 0), max(int(down), 0)
    server.used_up = (server.used_up or 0) + up
    server.used_down = (server.used_down or 0) + down
    return not was_limited and server_limited(server)


def add_usage(user, up: int, down: int, now_utc: datetime) -> bool:  # noqa: ANN001
    """Add traffic; returns True if this call pushed an active user over the edge (→ kick)."""
    was_active = is_active(user, now_utc)
    up, down = max(int(up), 0), max(int(down), 0)
    user.used_up = (user.used_up or 0) + up
    user.used_down = (user.used_down or 0) + down
    user.lifetime_used = (user.lifetime_used or 0) + up + down
    return was_active and not is_active(user, now_utc)
