"""Taiwan market-hours check, with the clock frozen at chosen Taipei times."""
from datetime import datetime, timezone

import pytest

from app.services import market_hours
from app.services.market_hours import TZ_TAIPEI, is_market_open


@pytest.fixture
def freeze_taipei(monkeypatch):
    """Make market_hours see a fixed Taipei wall-clock time, with FORCE_POLL off."""
    monkeypatch.setattr(market_hours.settings, "force_poll", False)

    def freeze(*args, tz=TZ_TAIPEI):
        frozen = datetime(*args, tzinfo=tz)

        class FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return frozen.astimezone(tz) if tz else frozen

        monkeypatch.setattr(market_hours, "datetime", FrozenDatetime)

    return freeze


@pytest.mark.parametrize("when, is_open", [
    ((2026, 9, 28, 8, 59), False),   # Monday, before the open
    ((2026, 9, 28, 9, 0), True),     # the open
    ((2026, 9, 28, 13, 30), True),   # the close is inclusive
    ((2026, 9, 28, 13, 31), False),  # after the close
    ((2026, 9, 26, 10, 0), False),   # Saturday
    ((2026, 9, 27, 10, 0), False),   # Sunday
])
def test_market_hours(freeze_taipei, when, is_open):
    freeze_taipei(*when)
    assert is_market_open() is is_open


def test_uses_taipei_time_not_the_container_clock(freeze_taipei):
    # The container clock is UTC. 10:00 UTC looks like market hours, but it's
    # 18:00 in Taipei, after the close
    freeze_taipei(2026, 9, 28, 10, 0, tz=timezone.utc)
    assert not is_market_open()
    # 01:00 UTC on Monday is 09:00 in Taipei: the open
    freeze_taipei(2026, 9, 28, 1, 0, tz=timezone.utc)
    assert is_market_open()


def test_force_poll_overrides_market_hours(freeze_taipei, monkeypatch):
    freeze_taipei(2026, 9, 27, 3, 0)  # Sunday night
    monkeypatch.setattr(market_hours.settings, "force_poll", True)
    assert is_market_open()
