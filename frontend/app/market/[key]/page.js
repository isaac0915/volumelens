'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { formatDate, formatLots, formatNTD, formatPct, toneOf } from '@/lib/format'
import { CandlestickChart, DailyHistogram } from '@/components/Charts'
import { ErrorBox, Section, Segmented } from '@/components/DataTable'

const INDICES = {
  TAIEX: { name: 'TAIEX', full: 'Taiwan Stock Exchange Capitalization Weighted Stock Index', exchange: 'TWSE-listed' },
  TPEX: { name: 'TPEx Index', full: 'Taipei Exchange Capitalization Weighted Stock Index', exchange: 'TPEx OTC' },
}
const RANGES = [
  { value: 30, label: '1M' },
  { value: 90, label: '3M' },
  { value: 180, label: '6M' },
]
const NO_MARKERS = new Map()
const fmtIndex = v => (v == null ? '–' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

function Stat({ label, value }) {
  return (
    <div className="min-w-0 px-4 py-3 first:pl-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-0.5 truncate text-base font-semibold tabular-nums text-gray-900">{value}</p>
    </div>
  )
}

// Advancers vs decliners as a proportional bar
function Breadth({ breadth }) {
  const total = breadth.advancers + breadth.decliners + breadth.unchanged
  const pct = n => (total ? (n / total) * 100 : 0)
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-gray-100">
        <div className="bg-up" style={{ width: `${pct(breadth.advancers)}%` }} />
        <div className="bg-gray-300" style={{ width: `${pct(breadth.unchanged)}%` }} />
        <div className="bg-down" style={{ width: `${pct(breadth.decliners)}%` }} />
      </div>
      <div className="mt-3 grid grid-cols-3 text-sm">
        <div>
          <p className="text-xs text-gray-500">Advancing</p>
          <p className="font-semibold tabular-nums text-up">{breadth.advancers.toLocaleString('en-US')}</p>
        </div>
        <div className="text-center">
          <p className="text-xs text-gray-500">Unchanged</p>
          <p className="font-semibold tabular-nums text-gray-700">{breadth.unchanged.toLocaleString('en-US')}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-gray-500">Declining</p>
          <p className="font-semibold tabular-nums text-down">{breadth.decliners.toLocaleString('en-US')}</p>
        </div>
      </div>
    </div>
  )
}

export default function IndexPage() {
  const { key: rawKey } = useParams()
  const key = String(rawKey).toUpperCase()
  const meta = INDICES[key]
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [rangeDays, setRangeDays] = useState(90)

  useEffect(() => {
    if (!meta) return
    let cancelled = false
    const load = () => {
      fetch(`/api/indices/${key}`)
        .then(res => {
          if (!res.ok) throw new Error(`Request failed: ${res.status}`)
          return res.json()
        })
        .then(json => {
          if (!cancelled) {
            setData(json)
            setError(null)
          }
        })
        .catch(err => {
          if (!cancelled) setError(err.message)
        })
    }
    load()
    const timer = setInterval(load, 15000) // the backend caches index quotes for 15s
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [key, meta])

  const detail = data?.data
  // Index volume is in shares; CandlestickChart takes lots like the stock page
  const candles = useMemo(
    () => (detail?.candles ?? []).map(c => ({
      time: c.date, open: c.open, high: c.high, low: c.low, close: c.close, volume: Math.round(c.volume / 1000),
    })),
    [detail?.candles],
  )
  const unusual = useMemo(
    () => (detail?.unusual_counts ?? []).map(d => ({ time: d.date, value: d.count })),
    [detail?.unusual_counts],
  )

  if (!meta) {
    return (
      <ErrorBox>
        Unknown index. Try <Link href="/market/taiex" className="underline">TAIEX</Link> or{' '}
        <Link href="/market/tpex" className="underline">TPEx Index</Link>.
      </ErrorBox>
    )
  }

  const latest = detail?.candles[detail.candles.length - 1]
  // Prefer the live quote while it's from the latest (or a newer) session
  const live = detail?.live && latest && detail.live.date >= latest.date ? detail.live : null
  const value = live?.value ?? latest?.close
  const change = live?.change ?? latest?.change ?? 0
  const pct = value != null && value - change ? (change / (value - change)) * 100 : 0
  const tone = toneOf(change)
  const asOf = data?.market_open && live
    ? `Live · ${live.time?.slice(0, 5)} Taipei`
    : latest ? `Close · ${formatDate(latest.date, { weekday: 'short', month: 'short', day: 'numeric' })}` : null
  const unusualLatest = unusual[unusual.length - 1]
  // A live quote from a session newer than the latest daily candle, with its range
  const liveSession = data?.market_open && live && live.date > latest?.date && live.open != null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">{meta.name}</h1>
          <p className="mt-1 text-sm text-gray-500">{meta.full}</p>
          {asOf && <p className="mt-0.5 text-sm text-gray-500">{asOf}</p>}
        </div>
        {value != null && (
          <div className="text-right">
            <p className="text-3xl font-semibold tabular-nums text-gray-900">
              {value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
            <p className={`mt-1 text-sm font-medium tabular-nums ${tone.text}`}>
              {tone.arrow} {Math.abs(change).toFixed(2)} ({formatPct(pct)})
            </p>
          </div>
        )}
      </div>

      {error && (
        <ErrorBox>Couldn&apos;t load {meta.name} ({error}).</ErrorBox>
      )}
      {!error && !detail && <p className="text-sm text-gray-500">Loading…</p>}

      {latest && (
        <>
          {/* One session per row: today's live range during market hours (MIS has no live
              index volume, so the previous close stands in), else the latest close */}
          <div>
            <p className="mb-1 text-xs font-medium text-gray-500">
              {liveSession
                ? `Today · ${formatDate(live.date, { weekday: 'short', month: 'short', day: 'numeric' })} · live`
                : `${formatDate(latest.date, { weekday: 'short', month: 'short', day: 'numeric' })} · close`}
            </p>
            {liveSession ? (
              <div className="grid grid-cols-2 divide-x divide-gray-200 border-y border-gray-200 sm:grid-cols-4">
                <Stat label="Open" value={fmtIndex(live.open)} />
                <Stat label="High" value={fmtIndex(live.high)} />
                <Stat label="Low" value={fmtIndex(live.low)} />
                <Stat label="Prev Close" value={fmtIndex(live.prev_close)} />
              </div>
            ) : (
              <div className="grid grid-cols-2 divide-x divide-gray-200 border-y border-gray-200 sm:grid-cols-5">
                <Stat label="Open" value={fmtIndex(latest.open)} />
                <Stat label="High" value={fmtIndex(latest.high)} />
                <Stat label="Low" value={fmtIndex(latest.low)} />
                <Stat label="Volume" value={formatLots(latest.volume / 1000)} />
                <Stat label="Turnover" value={formatNTD(latest.turnover)} />
              </div>
            )}
          </div>

          <Section title="Daily price & volume" action={<Segmented options={RANGES} value={rangeDays} onChange={setRangeDays} />}>
            <div className="pt-4">
              <CandlestickChart candles={candles} spikeRatios={NO_MARKERS} rangeDays={rangeDays} />
            </div>
          </Section>

          <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-3">
            <Section title="Market breadth" subtitle={`${meta.exchange} · ${formatDate(detail.breadth.date)}`}>
              <div className="pt-4">
                <Breadth breadth={detail.breadth} />
              </div>
            </Section>

            <Section
              title="Unusual volume activity"
              subtitle={`${meta.exchange} stocks at ≥2× 20-day avg volume, per day`}
              action={
                <Link href="/radar" className="text-xs font-medium text-gray-900 hover:underline">
                  Latest list →
                </Link>
              }
              className="lg:col-span-2"
            >
              <div className="pt-4">
                {unusualLatest && (
                  <p className="mb-3 text-sm text-gray-500">
                    <span className="text-2xl font-semibold tabular-nums text-gray-900">{unusualLatest.value}</span>{' '}
                    stocks on {formatDate(unusualLatest.time)}
                  </p>
                )}
                <DailyHistogram data={unusual} rangeDays={rangeDays} />
              </div>
            </Section>
          </div>
        </>
      )}
    </div>
  )
}
