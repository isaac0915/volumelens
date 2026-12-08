'use client'

import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { formatDate, formatDateTime, formatLots, formatPct, formatTime, toneOf } from '@/lib/format'
import { ChartTheme, PriceLineChart, VolumeBarChart, CandlestickChart } from '@/components/Charts'
import WatchButton from '@/components/WatchButton'
import { ErrorBox, RvolCell, Section, Segmented, TD, TH } from '@/components/DataTable'

const RANGES = [
  { value: 30, label: '1M' },
  { value: 90, label: '3M' },
  { value: 180, label: '6M' },
]
// Same definition as the backend's /api/daily-spikes
const SPIKE_MULTIPLIER = 2
const SPIKE_MIN_LOTS = 500
const AVERAGE_DAYS = 20

// Each candle's volume vs the average of its previous 20 trading days (relative volume)
function withVolumeRatios(candles) {
  return candles.map((c, i) => {
    const prev = candles.slice(Math.max(0, i - AVERAGE_DAYS), i)
    const avg = prev.length ? prev.reduce((sum, p) => sum + p.volume, 0) / prev.length : null
    return { ...c, avgVolume: avg, ratio: avg && prev.length >= 10 ? c.volume / avg : null }
  })
}

function Stat({ label, value, className = '' }) {
  return (
    <div className="min-w-0 px-4 py-3 first:pl-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`mt-0.5 truncate text-base font-semibold tabular-nums text-gray-900 ${className}`}>{value}</p>
    </div>
  )
}

export default function StockDetailPage() {
  const { symbol } = useParams()
  const [detail, setDetail] = useState(null)
  // Keyed by symbol so a previous stock's quote never shows while the next one loads
  const [quoteState, setQuoteState] = useState({ symbol: null, quote: null })
  const [error, setError] = useState(null)
  const [rangeDays, setRangeDays] = useState(90)

  useEffect(() => {
    let cancelled = false

    // Live price from the same source as the watchlist, so both always agree
    // A failed request still marks the quote as settled, so the page falls back to
    // the latest close instead of waiting; the next poll retries
    const fetchQuote = () => {
      fetch(`/api/quotes?symbols=${encodeURIComponent(symbol)}`)
        .then(res => (res.ok ? res.json() : null))
        .catch(() => null)
        .then(data => {
          if (cancelled) return
          setQuoteState(prev => ({
            symbol,
            quote: data ? (data.data[0] ?? null) : prev.symbol === symbol ? prev.quote : null,
          }))
        })
    }

    const fetchDetail = () => {
      fetch(`/api/stocks/${symbol}/detail`)
        .then(res => {
          if (!res.ok) throw new Error(res.status === 404 ? 'not found' : `Request failed: ${res.status}`)
          return res.json()
        })
        .then(data => {
          if (!cancelled) {
            setDetail(data.data)
            setError(null)
          }
        })
        .catch(err => {
          if (!cancelled) setError(err.message)
        })
    }

    // The live price moves every few seconds; daily candles and scanner alerts don't
    fetchQuote()
    fetchDetail()
    const quoteTimer = setInterval(fetchQuote, 5000)
    const detailTimer = setInterval(fetchDetail, 60000)
    return () => {
      cancelled = true
      clearInterval(quoteTimer)
      clearInterval(detailTimer)
    }
  }, [symbol])

  // Until the first quote arrives we can't tell whether to show today's live session or
  // the latest close, so the session-dependent parts wait instead of flashing yesterday
  const quoteReady = quoteState.symbol === symbol
  const quote = quoteReady ? quoteState.quote : null

  // The API returns candle volume in shares; the page works in lots (1 lot = 1,000 shares)
  // like the rest of the API, and formatLots() renders shares
  const candles = useMemo(
    () => withVolumeRatios((detail?.daily_candles ?? []).map(c => ({
      time: c.date, open: c.open, high: c.high, low: c.low, close: c.close,
      change: c.change, volume: Math.round(c.volume / 1000),
    }))),
    [detail?.daily_candles],
  )
  const spikes = useMemo(
    () => candles.filter(c => c.ratio >= SPIKE_MULTIPLIER && c.volume >= SPIKE_MIN_LOTS),
    [candles],
  )
  // date -> RVOL, for chart markers
  const spikeRatios = useMemo(() => new Map(spikes.map(c => [c.time, c.ratio])), [spikes])

  const latest = candles[candles.length - 1]
  // Only a live quote overrides the daily close; outside market hours /api/quotes
  // returns the same latest close the candles already show
  const live = quote?.source === 'live' ? quote : null
  // Intraday quotes (one per minute) from the latest session the poller recorded
  const points = detail
    ? detail.history.map(q => ({ time: q.recorded_at, price: q.price, volume: q.volume }))
    : []
  // Only show intraday charts for the latest trading day, not a stale session
  const showIntraday = points.length > 0 && latest && detail.session_date >= latest.time

  // Header price: the live quote when the poller tracks this symbol, else the latest close
  const price = live?.price ?? latest?.close
  const change = live?.change ?? latest?.change ?? 0
  const prevClose = price != null ? price - change : null
  const pct = prevClose ? (change / prevClose) * 100 : 0
  const tone = toneOf(change)
  const asOf = live
    ? `Live · ${formatTime(live.updated_at)} Taipei`
    : latest ? `Close · ${formatDate(latest.time, { weekday: 'short', month: 'short', day: 'numeric' })}` : null

  // The stats row describes one session: today's while a live quote exists, otherwise
  // the latest close. Mixing them (a live price above yesterday's open/high/low) misleads.
  let session = null
  if (live?.open != null) {
    const prior = candles.filter(c => c.time < live.date).slice(-AVERAGE_DAYS)
    const avg = prior.length >= 10 ? prior.reduce((sum, c) => sum + c.volume, 0) / prior.length : null
    session = {
      label: `Today · ${formatDate(live.date, { weekday: 'short', month: 'short', day: 'numeric' })} · live`,
      open: live.open, high: live.high, low: live.low, volume: live.volume, avg,
      // Cumulative volume so far vs a full-day average, the same measure the intraday scanner uses
      ratio: avg ? live.volume / avg : null,
      ratioLabel: 'Rel. Volume (so far)',
    }
  } else if (latest) {
    session = {
      label: `${formatDate(latest.time, { weekday: 'short', month: 'short', day: 'numeric' })} · close`,
      open: latest.open, high: latest.high, low: latest.low, volume: latest.volume, avg: latest.avgVolume,
      ratio: latest.ratio,
      ratioLabel: 'Rel. Volume',
    }
  }

  const cutoff = latest ? new Date(latest.time) : null
  cutoff?.setDate(cutoff.getDate() - rangeDays)
  const inRange = cutoff ? candles.filter(c => new Date(c.time) >= cutoff) : []
  const rangeHigh = inRange.length ? Math.max(...inRange.map(c => c.high)) : null
  const rangeLow = inRange.length ? Math.min(...inRange.map(c => c.low)) : null
  const recentSpikes = spikes.filter(c => cutoff && new Date(c.time) >= cutoff).reverse()

  const name = detail?.name ?? quote?.name ?? symbol

  return (
    <div className="space-y-6">
      <ChartTheme />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-baseline gap-2">
            <h1 className="text-2xl font-semibold text-gray-900">{name}</h1>
            <span className="font-mono text-base text-gray-500">{symbol}</span>
            {detail?.exchange && (
              <span className="rounded border border-gray-200 px-1.5 py-0.5 text-xs text-gray-500">{detail.exchange}</span>
            )}
          </div>
          {quoteReady && asOf ? (
            <p className="mt-1 text-sm text-gray-500">{asOf}</p>
          ) : (
            <div className="mt-2 h-4 w-32 animate-pulse rounded bg-gray-100" />
          )}
          <div className="mt-3">
            <WatchButton symbol={symbol} name={name} withLabel />
          </div>
        </div>
        {!quoteReady && (
          <div className="flex flex-col items-end gap-2">
            <div className="h-8 w-32 animate-pulse rounded bg-gray-100" />
            <div className="h-4 w-24 animate-pulse rounded bg-gray-100" />
          </div>
        )}
        {quoteReady && price != null && (
          <div className="text-right">
            <p className="text-3xl font-semibold tabular-nums text-gray-900">{price.toFixed(2)}</p>
            <p className={`mt-1 text-sm font-medium tabular-nums ${tone.text}`}>
              {tone.arrow} {Math.abs(change).toFixed(2)} ({formatPct(pct)})
            </p>
          </div>
        )}
      </div>

      {error && (
        <ErrorBox>
          {error === 'not found' ? (
            <>
              VolumeLens doesn&apos;t cover {symbol}. It tracks TWSE-listed and TPEx OTC stocks and ETFs;
              emerging-board (興櫃) stocks, warrants and bonds aren&apos;t included.
            </>
          ) : (
            <>Couldn&apos;t load this stock ({error}).</>
          )}
        </ErrorBox>
      )}

      {!error && !detail && <p className="text-sm text-gray-500">Loading…</p>}

      {detail && (
        <>
          {!quoteReady && (
            <div>
              <div className="mb-1 h-4 w-40 animate-pulse rounded bg-gray-100" />
              <div className="h-16 animate-pulse border-y border-gray-200 bg-gray-50" />
            </div>
          )}
          {quoteReady && session && (
            <div>
              <p className="mb-1 text-xs font-medium text-gray-500">{session.label}</p>
              <div className="grid grid-cols-3 divide-x divide-gray-200 border-y border-gray-200 sm:grid-cols-6">
                <Stat label="Open" value={session.open.toFixed(2)} />
                <Stat label="High" value={session.high.toFixed(2)} />
                <Stat label="Low" value={session.low.toFixed(2)} />
                <Stat label="Volume" value={formatLots(session.volume)} />
                <Stat label="Avg Vol (20D)" value={session.avg ? formatLots(session.avg) : '–'} />
                <Stat
                  label={session.ratioLabel}
                  value={session.ratio ? `${session.ratio.toFixed(2)}×` : '–'}
                  className={session.ratio >= SPIKE_MULTIPLIER ? 'text-orange-600' : ''}
                />
              </div>
            </div>
          )}

          <Section title="Daily price & volume" action={<Segmented options={RANGES} value={rangeDays} onChange={setRangeDays} />}>
            {candles.length > 0 ? (
              <div className="pt-4">
                <CandlestickChart candles={candles} spikeRatios={spikeRatios} rangeDays={rangeDays} />
                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-500">
                  <span>Period high <span className="font-medium tabular-nums text-gray-900">{rangeHigh?.toFixed(2)}</span></span>
                  <span>Period low <span className="font-medium tabular-nums text-gray-900">{rangeLow?.toFixed(2)}</span></span>
                  <span>Unusual volume days <span className="font-medium tabular-nums text-orange-600">{recentSpikes.length}</span></span>
                  <span className="text-gray-400">
                    <span className="text-orange-600">▼</span> RVOL ≥ {SPIKE_MULTIPLIER}× the 20-day average and ≥ 500K shares
                  </span>
                </div>
              </div>
            ) : (
              <p className="py-4 text-sm text-gray-500">No daily data yet.</p>
            )}
          </Section>

          <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-2">
            <Section title="Unusual volume days" subtitle={`${recentSpikes.length} in this period`}>
              {recentSpikes.length === 0 ? (
                <p className="py-3 text-sm text-gray-500">None in this period.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 text-left">
                      <th className={`${TH} pl-0`}>Date</th>
                      <th className={`${TH} text-right`}>Volume</th>
                      <th className={`${TH} text-right`}>Chg %</th>
                      <th className={`${TH} text-right`}>RVOL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {recentSpikes.map(c => {
                      const t = toneOf(c.change)
                      const prev = c.close - c.change
                      return (
                        <tr key={c.time}>
                          <td className={`${TD} pl-0 tabular-nums text-gray-700`}>
                            {formatDate(c.time, { month: 'short', day: 'numeric', year: 'numeric' })}
                          </td>
                          <td className={`${TD} text-right tabular-nums text-gray-700`}>{formatLots(c.volume)}</td>
                          <td className={`${TD} text-right tabular-nums ${t.text}`}>{prev ? formatPct((c.change / prev) * 100) : ''}</td>
                          <td className={`${TD} pr-0`}>
                            <RvolCell ratio={c.ratio} />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </Section>

            <Section title="Intraday scanner alerts" subtitle={detail.alerts.length ? `${detail.alerts.length} recent` : null}>
              {detail.alerts.length === 0 ? (
                <p className="py-3 text-sm text-gray-500">The intraday scanner hasn&apos;t flagged this stock recently.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 text-left">
                      <th className={`${TH} pl-0`}>Detected (Taipei)</th>
                      <th className={`${TH} text-right`}>RVOL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {detail.alerts.map((a, i) => (
                      <tr key={i}>
                        <td className={`${TD} pl-0 tabular-nums text-gray-700`}>{formatDateTime(a.detected_at)}</td>
                        <td className={`${TD} pr-0`}>
                          <RvolCell ratio={a.ratio} bar={false} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
          </div>

          {showIntraday && (
            <Section title={`Intraday · ${formatDate(detail.session_date)}`}>
              <div className="space-y-6 pt-4">
                <PriceLineChart points={points} />
                <VolumeBarChart points={points} />
              </div>
            </Section>
          )}
        </>
      )}
    </div>
  )
}
