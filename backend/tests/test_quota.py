from datetime import datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from nodehub.services.quota import add_usage, apply_reset, needs_reset, next_reset, period_start, user_status

SH = ZoneInfo("Asia/Shanghai")
GB = 1024 ** 3


def U(**kw):
    d = dict(enabled=True, expire_at=None, quota_bytes=0, used_up=0, used_down=0, lifetime_used=0,
             reset_strategy="none", reset_day=1, last_reset_at=None)
    d.update(kw)
    return SimpleNamespace(**d)


NOW = datetime(2026, 3, 15, 10, 0)  # naive UTC = 18:00 Shanghai


def test_status_order():
    assert user_status(U(), NOW) == "active"
    assert user_status(U(enabled=False, quota_bytes=1, used_down=5), NOW) == "disabled"
    assert user_status(U(expire_at=datetime(2026, 3, 15, 9, 59)), NOW) == "expired"
    assert user_status(U(quota_bytes=GB, used_up=GB // 2, used_down=GB // 2), NOW) == "limited"
    assert user_status(U(quota_bytes=GB, used_down=GB - 1), NOW) == "active"
    assert user_status(U(quota_bytes=0, used_down=10 * GB), NOW) == "active"  # unlimited


def test_add_usage_signals_kick_only_on_crossing():
    u = U(quota_bytes=100)
    assert add_usage(u, 10, 50, NOW) is False
    assert add_usage(u, 0, 40, NOW) is True   # crosses → kick
    assert add_usage(u, 0, 40, NOW) is False  # already over → not a new crossing
    assert u.used_up == 10 and u.used_down == 130 and u.lifetime_used == 140


def test_add_usage_ignores_negative():
    u = U()
    add_usage(u, -5, -5, NOW)
    assert u.used_up == 0 and u.used_down == 0


def test_period_daily_in_local_tz():
    # 2026-03-15 01:00 UTC = 09:00 Shanghai → boundary is 2026-03-15 00:00 Shanghai = 03-14 16:00 UTC
    assert period_start("daily", 1, datetime(2026, 3, 15, 1, 0), SH) == datetime(2026, 3, 14, 16, 0)


def test_period_weekly():
    # 2026-03-15 is a Sunday. reset_day=1 (Monday) → Monday 2026-03-09 00:00 Shanghai
    assert period_start("weekly", 1, NOW, SH) == datetime(2026, 3, 8, 16, 0)
    assert period_start("weekly", 7, NOW, SH) == datetime(2026, 3, 14, 16, 0)


def test_period_monthly_and_clamp():
    assert period_start("monthly", 1, NOW, SH) == datetime(2026, 2, 28, 16, 0)
    assert period_start("monthly", 20, NOW, SH) == datetime(2026, 2, 19, 16, 0)
    # reset_day=31 in March → Feb has 28 days → clamps to Feb 28
    assert period_start("monthly", 31, NOW, SH) == datetime(2026, 2, 27, 16, 0)
    assert next_reset("monthly", 31, NOW, SH) == datetime(2026, 3, 30, 16, 0)
    # January rollover
    assert period_start("monthly", 10, datetime(2026, 1, 5), SH) == datetime(2025, 12, 9, 16, 0)


def test_none_strategy_never_resets():
    assert period_start("none", 1, NOW, SH) is None
    assert needs_reset(U(reset_strategy="none"), NOW) is False


def test_needs_and_apply_reset():
    u = U(reset_strategy="monthly", reset_day=1, last_reset_at=datetime(2026, 2, 1), used_down=5 * GB,
          quota_bytes=GB)
    assert user_status(u, NOW) == "limited"
    assert needs_reset(u, NOW)
    apply_reset(u, NOW)
    assert u.used_down == 0 and user_status(u, NOW) == "active"
    assert not needs_reset(u, NOW)
