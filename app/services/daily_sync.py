"""Keep stock_candles up to date with TWSE + TPEx daily closing quotes.

run_daily_sync() is a reconciliation loop rather than a once-a-day job: every
30 minutes it checks the last CATCH_UP_DAYS weekdays and fetches any day that
isn't complete yet. That covers days the server was down, exchanges publishing
late, and partial failures, without tracking any state beyond known holidays.
"""
import asyncio
import logging
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.core.database import AsyncSessionLocal
from app.models.stock import Stock
from app.models.stock_candle import StockCandle
from app.services.exchange_daily import fetch_tpex_day, fetch_twse_day

logger = logging.getLogger(__name__)

_TZ_TAIPEI = ZoneInfo("Asia/Taipei")
SYNC_AFTER = time(15, 30)   # both exchanges have published the day's quotes by then
CHECK_INTERVAL = 30 * 60    # seconds between reconciliation passes
CATCH_UP_DAYS = 10          # how far back each pass looks for missing days
THROTTLE_SECONDS = 3        # TWSE blocks IPs that send more than a few requests per 5s
INSERT_CHUNK = 1000         # 9 params per row; asyncpg caps a statement at 32,767 params
# A full day is ~2,300 rows (TWSE ~1,300 + TPEx ~1,000). Fewer means one exchange
# failed or hasn't published yet, so the day is fetched again.
COMPLETE_DAY_ROWS = 2000

# Weekdays both exchanges returned no data for, so they aren't re-requested
_known_holidays: set[date] = set()


def today_taipei() -> date:
    return datetime.now(_TZ_TAIPEI).date()


async def _count_rows(session, day: date) -> int:
    result = await session.execute(select(func.count()).where(StockCandle.date == day))
    return result.scalar_one()


CANDLE_COLUMNS = ("symbol", "date", "open", "high", "low", "close", "volume", "turnover", "change")


async def _upsert_stocks(session, candles: list[dict]) -> None:
    """Record each symbol's latest name and exchange."""
    rows = [
        {"symbol": c["symbol"], "name": c["name"], "exchange": c["exchange"], "updated_at": datetime.utcnow()}
        for c in candles
    ]
    for i in range(0, len(rows), INSERT_CHUNK):
        stmt = insert(Stock).values(rows[i:i + INSERT_CHUNK])
        stmt = stmt.on_conflict_do_update(
            index_elements=["symbol"],
            set_={"name": stmt.excluded.name, "exchange": stmt.excluded.exchange, "updated_at": stmt.excluded.updated_at},
        )
        await session.execute(stmt)


async def _insert_candles(session, candles: list[dict]) -> int:
    rows = [{k: c[k] for k in CANDLE_COLUMNS} for c in candles]
    inserted = 0
    for i in range(0, len(rows), INSERT_CHUNK):
        stmt = insert(StockCandle).values(rows[i:i + INSERT_CHUNK]).on_conflict_do_nothing(
            index_elements=["symbol", "date"]
        )
        inserted += (await session.execute(stmt)).rowcount
    await _upsert_stocks(session, candles)
    await session.commit()
    return inserted


# Market indices are stored in stock_candles too. They have no stocks row, so
# rankings, the scanner and search (which all join stocks) never include them.
INDEX_SYMBOLS = {"TAIEX": "IX0001", "TPEX": "IX0043"}


async def sync_indices(client, start: date, end: date, force: bool = False) -> int:
    """Fetch TAIEX / TPEx index daily candles from Fugle (one call per index).

    Unless forced, it only calls Fugle when the indices lag the latest stored
    stock trading day, so the 30-minute loop fetches once per new session.
    """
    async with AsyncSessionLocal() as session:
        if not force:
            latest_stock_day = (await session.execute(
                select(func.max(StockCandle.date)).where(StockCandle.symbol.notin_(INDEX_SYMBOLS.values()))
            )).scalar_one()
            latest_index_days = [
                (await session.execute(select(func.max(StockCandle.date)).where(StockCandle.symbol == sym))).scalar_one()
                for sym in INDEX_SYMBOLS.values()
            ]
            if latest_stock_day is None or all(d is not None and d >= latest_stock_day for d in latest_index_days):
                return 0

        inserted = 0
        for sym in INDEX_SYMBOLS.values():
            result = await asyncio.to_thread(lambda s=sym: client.stock.historical.candles(**{
                "symbol": s,
                "from": start.isoformat(),
                "to": end.isoformat(),
                "fields": "open,high,low,close,volume,turnover,change",
            }))
            rows = [
                {"symbol": sym, "date": date.fromisoformat(d["date"]), **{k: d[k] for k in CANDLE_COLUMNS[2:]}}
                for d in result.get("data", [])
            ]
            if rows:
                stmt = insert(StockCandle).values(rows).on_conflict_do_nothing(index_elements=["symbol", "date"])
                inserted += (await session.execute(stmt)).rowcount
        await session.commit()

    if inserted:
        logger.info(f"[sync] indices +{inserted} rows")
    return inserted


async def sync_day(session, day: date) -> str:
    """Fetch one day if it isn't stored yet. Returns 'complete', 'holiday' or 'incomplete'."""
    if day in _known_holidays:
        return "holiday"
    existing = await _count_rows(session, day)
    if existing >= COMPLETE_DAY_ROWS:
        return "complete"

    got_data = failed = False
    for name, fetch in [("TWSE", fetch_twse_day), ("TPEx", fetch_tpex_day)]:
        try:
            candles = await asyncio.to_thread(fetch, day)
        except Exception as e:
            failed = True
            logger.warning(f"[sync] {day} {name} failed: {str(e).splitlines()[0][:200]}")
            continue
        if candles:
            got_data = True
            inserted = await _insert_candles(session, candles)
            logger.info(f"[sync] {day} {name} +{inserted} rows")
        await asyncio.sleep(THROTTLE_SECONDS)

    if failed:
        return "incomplete"
    if not got_data and existing == 0:
        _known_holidays.add(day)
        return "holiday"
    return "complete" if await _count_rows(session, day) >= COMPLETE_DAY_ROWS else "incomplete"


async def ensure_stock_list(latest: date) -> None:
    """Fill the stocks table from the most recent trading day if it's empty.

    Normally it's refreshed whenever sync_day fetches a new day, but days that
    are already complete are never re-fetched (e.g. right after a backfill).
    """
    async with AsyncSessionLocal() as session:
        if (await session.execute(select(func.count()).select_from(Stock))).scalar_one() > 0:
            return
        for n in range(CATCH_UP_DAYS):
            day = latest - timedelta(days=n)
            if day.weekday() >= 5 or day in _known_holidays:
                continue
            candles = []
            for fetch in (fetch_twse_day, fetch_tpex_day):
                candles += await asyncio.to_thread(fetch, day)
                await asyncio.sleep(THROTTLE_SECONDS)
            if candles:
                await _insert_candles(session, candles)
                logger.info(f"[sync] stock list loaded from {day}: {len(candles)} symbols")
                return


async def sync_range(start: date, end: date, verbose: bool = False) -> dict[date, str]:
    """Sync every weekday in [start, end]; weekends are skipped without a request."""
    days = [start + timedelta(days=n) for n in range((end - start).days + 1)]
    weekdays = [d for d in days if d.weekday() < 5]
    statuses: dict[date, str] = {}
    async with AsyncSessionLocal() as session:
        for i, day in enumerate(weekdays, 1):
            statuses[day] = await sync_day(session, day)
            if verbose:
                logger.info(f"[sync] [{i}/{len(weekdays)}] {day} {statuses[day]}")
    return statuses


async def run_daily_sync(client) -> None:
    while True:
        now = datetime.now(_TZ_TAIPEI)
        # Today's quotes only exist after the close is published
        end = now.date() if now.time() >= SYNC_AFTER else now.date() - timedelta(days=1)
        try:
            await ensure_stock_list(end)
            statuses = await sync_range(end - timedelta(days=CATCH_UP_DAYS), end)
            pending = [str(d) for d, s in statuses.items() if s == "incomplete"]
            if pending:
                logger.info(f"[sync] still incomplete, will retry: {', '.join(pending)}")
            await sync_indices(client, end - timedelta(days=CATCH_UP_DAYS), end)
        except Exception:
            logger.exception("[sync] pass failed")
        await asyncio.sleep(CHECK_INTERVAL)
