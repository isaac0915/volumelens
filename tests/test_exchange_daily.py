"""Parsing of TWSE / TPEx daily closing quotes.

The fixtures are trimmed copies of the real 2026-09-24 responses, keeping one
row per edge case. Tests never touch the network: _get_json is replaced with
a function that returns the fixture.
"""
import json
from datetime import date
from pathlib import Path

import pytest
import requests

from app.services import exchange_daily
from app.services.exchange_daily import _num, fetch_market_day, fetch_tpex_day, fetch_twse_day, is_tracked_symbol

FIXTURES = Path(__file__).parent / "fixtures"
DAY = date(2026, 9, 24)


def load(name):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


@pytest.fixture
def exchange_responses(monkeypatch):
    """Serve the fixtures instead of calling the exchanges."""
    responses = {
        exchange_daily.TWSE_URL: load("twse_mi_index_20260924.json"),
        exchange_daily.TPEX_URL: load("tpex_daily_quotes_20260924.json"),
    }
    monkeypatch.setattr(exchange_daily, "_get_json", lambda url, params: responses[url])
    return responses


# --- helpers -----------------------------------------------------------------

@pytest.mark.parametrize("raw, expected", [
    ("22,871,974", 22871974.0),  # thousands separators
    ("2,475.00", 2475.0),
    ("-0.40 ", -0.40),           # TPEx pads with a trailing space
    ("+0.50", 0.50),
    ("--", None),                # TWSE: no trades
    (" ---", None),              # TPEx: no trades
    ("", None),
])
def test_num(raw, expected):
    assert _num(raw) == expected


@pytest.mark.parametrize("symbol, tracked", [
    ("2330", True),     # common stock
    ("0050", True),     # ETF
    ("00679B", True),   # bond ETF
    ("01001T", False),  # beneficiary security
    ("1101B", False),   # preferred share
    ("700019", False),  # warrant
    ("020001", False),  # ETN
])
def test_is_tracked_symbol(symbol, tracked):
    assert is_tracked_symbol(symbol) is tracked


# --- TWSE ----------------------------------------------------------------------

def test_twse_parses_a_full_row(exchange_responses):
    candles = {c["symbol"]: c for c in fetch_twse_day(DAY)}
    assert candles["2330"] == {
        "symbol": "2330",
        "name": "台積電",
        "exchange": "TWSE",
        "date": DAY,
        "open": 2480.0,
        "high": 2490.0,
        "low": 2470.0,
        "close": 2475.0,
        "volume": 14_557_662,
        "turnover": 36_107_476_243.0,
        "change": -25.0,
    }


def test_twse_reads_the_sign_from_the_html_column(exchange_responses):
    candles = {c["symbol"]: c for c in fetch_twse_day(DAY)}
    assert candles["2330"]["change"] == -25.0   # <p style= color:green>-</p>
    assert candles["1217"]["change"] == 0.04    # <p style= color:red>+</p>
    assert candles["00682U"]["change"] == 0.0   # <p>X</p>: no comparison, keeps the magnitude


def test_twse_skips_untraded_and_untracked_rows(exchange_responses):
    symbols = {c["symbol"] for c in fetch_twse_day(DAY)}
    assert "00625K" not in symbols                  # "--" prices: no trades that day
    assert not symbols & {"01001T", "1101B"}        # beneficiary security, preferred share
    assert symbols == {"2330", "0050", "1217", "00682U"}


def test_twse_non_trading_day_returns_nothing(monkeypatch):
    monkeypatch.setattr(exchange_daily, "_get_json", lambda url, params: {"stat": "很抱歉，沒有符合條件的資料!"})
    assert fetch_twse_day(date(2026, 9, 25)) == []


# --- TPEx ----------------------------------------------------------------------

def test_tpex_parses_rows_and_signed_changes(exchange_responses):
    candles = {c["symbol"]: c for c in fetch_tpex_day(DAY)}
    assert candles["6488"]["name"] == "環球晶"
    assert candles["6488"]["exchange"] == "TPEx"
    assert (candles["6488"]["close"], candles["6488"]["change"], candles["6488"]["volume"]) == (948.0, -2.0, 9_680_905)
    assert candles["1240"]["change"] == 0.50     # "+0.50"
    assert candles["00679B"]["change"] == -0.40  # "-0.40 " with trailing space


def test_tpex_skips_untraded_and_untracked_rows(exchange_responses):
    symbols = {c["symbol"] for c in fetch_tpex_day(DAY)}
    assert symbols == {"6488", "1240", "00679B"}  # not 2064 (no trades), 700019 (warrant), 020001 (ETN)


def test_tpex_non_trading_day_returns_nothing(monkeypatch):
    empty = {"stat": "ok", "tables": [{"title": "上櫃股票行情", "fields": [], "data": []}]}
    monkeypatch.setattr(exchange_daily, "_get_json", lambda url, params: empty)
    assert fetch_tpex_day(date(2026, 9, 25)) == []


def test_market_day_combines_both_exchanges(exchange_responses):
    candles = fetch_market_day(DAY)
    assert {c["exchange"] for c in candles} == {"TWSE", "TPEx"}
    assert len(candles) == 4 + 3


# --- retries -------------------------------------------------------------------

def test_get_json_retries_truncated_responses(monkeypatch):
    """TPEx often cuts off its ~2MB response; the request is retried."""
    calls = []

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {"ok": True}

    def flaky_get(url, **kwargs):
        calls.append(url)
        if len(calls) < 3:
            raise requests.exceptions.ChunkedEncodingError("Response ended prematurely")
        return Response()

    monkeypatch.setattr(exchange_daily.requests, "get", flaky_get)
    monkeypatch.setattr(exchange_daily.time, "sleep", lambda seconds: None)
    assert exchange_daily._get_json("https://example.test", {}) == {"ok": True}
    assert len(calls) == 3


def test_get_json_gives_up_after_max_attempts(monkeypatch):
    def always_fails(url, **kwargs):
        raise requests.exceptions.ConnectionError("down")

    monkeypatch.setattr(exchange_daily.requests, "get", always_fails)
    monkeypatch.setattr(exchange_daily.time, "sleep", lambda seconds: None)
    with pytest.raises(requests.exceptions.ConnectionError):
        exchange_daily._get_json("https://example.test", {})
