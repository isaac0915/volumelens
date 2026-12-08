"""Live quotes from the MIS endpoint, which often reports the last price as "-"."""
import asyncio
from datetime import date

import pytest

from app.services import mis_quotes

DAY = date(2026, 9, 29)


def snapshot(z, v="10426", d="20260929"):
    """One MIS row for 2330, shaped like a real response."""
    return {
        "c": "2330", "n": "台積電", "d": d, "t": "10:19:25",
        "z": z, "y": "2475.0000", "v": v,
        "o": "2480.0000", "h": "2495.0000", "l": "2470.0000",
        "b": "2485.0000_2480.0000_2475.0000_", "a": "2490.0000_2495.0000_",
    }


@pytest.fixture(autouse=True)
def clean_state(monkeypatch):
    monkeypatch.setattr(mis_quotes, "_last_trade", {})


def fetch(monkeypatch, row):
    monkeypatch.setattr(mis_quotes, "_fetch_batch", lambda channels: [row])
    return asyncio.run(mis_quotes.fetch_quotes({"2330": "TWSE"}, DAY))


def test_uses_last_trade_price(monkeypatch):
    quote = fetch(monkeypatch, snapshot(z="2490.0000"))["2330"]
    assert (quote["price"], quote["change"], quote["volume"]) == (2490.0, 15.0, 10426)


def test_carries_last_trade_forward_when_price_is_dash(monkeypatch):
    fetch(monkeypatch, snapshot(z="2490.0000"))
    quote = fetch(monkeypatch, snapshot(z="-"))["2330"]
    assert quote["price"] == 2490.0


def test_falls_back_to_best_bid_before_any_trade_is_seen(monkeypatch):
    quote = fetch(monkeypatch, snapshot(z="-"))["2330"]
    assert quote["price"] == 2485.0


def test_does_not_carry_a_price_over_from_a_previous_day(monkeypatch):
    mis_quotes._last_trade["2330"] = ("20260924", 2475.0)
    quote = fetch(monkeypatch, snapshot(z="-"))["2330"]
    assert quote["price"] == 2485.0  # best bid, not Sep 24's last trade


def test_skips_symbols_without_trades_today(monkeypatch):
    assert fetch(monkeypatch, snapshot(z="-", v="-")) == {}


def test_skips_quotes_from_a_previous_session(monkeypatch):
    assert fetch(monkeypatch, snapshot(z="2475.0000", d="20260924")) == {}


def test_reports_todays_session_range(monkeypatch):
    quote = fetch(monkeypatch, snapshot(z="2490.0000"))["2330"]
    assert (quote["open"], quote["high"], quote["low"]) == (2480.0, 2495.0, 2470.0)
    assert (quote["prev_close"], quote["date"]) == (2475.0, "2026-09-29")
