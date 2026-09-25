'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { formatDate, formatLots, formatNTD, formatPct, toneOf } from '@/lib/format'
import { CandlestickChart, DailyHistogram } from '@/components/Charts'

const INDICES = {
  TAIEX: { name: 'TAIEX', full: 'Taiwan Stock Exchange Capitalization Weighted Stock Index', exchange: 'TWSE-listed' },
  TPEX: { name: 'TPEx Index', full: 'Taipei Exchange Capitalization Weighted Stock Index', exchange: 'TPEx OTC' },
}
const RANGES = [
  { days: 30, label: '1M' },
  { days: 90, label: '3M' },
  { days: 180, label: '6M' },
]
const NO_MARKERS = new Map()

function Stat({ label, value }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-0.5 truncate text-lg font-semibold tabular-nums text-gray-900">{value}</p>
    </div>
  )
}

function Card({ title, subtitle, action, children }) {
  return (
    <section className="min-w-0 rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-5 py-3">
        <div>
          <h2 className="font-semibold text-gray-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-gray-400">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  )
}

function RangeTabs({ value, onChange }) {
  return (
    <div className="flex gap-1">
      {RANGES.map(r => (
        <button
          key={r.days}
          type="button"
          onClick={() => onChange(r.days)}
          className={`rounded-md px-2.5 py-1 text-sm transition-colors ${
            value === r.days ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'
          }`}
        >
          {r.label}
        </button>
      ))}
    </div>
  )
}

// Advancers vs decliners as a proportional bar
function Breadth({ breadth }) {
  const total = breadth.advancers + breadth.decliners + breadth.unchanged
  const pct = n => (total ? (n / total) * 100 : 0)
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-gray-100">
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
      <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        Unknown index. Try <Link href="/market/taiex" className="underline">TAIEX</Link> or{' '}
        <Link href="/market/tpex" className="underline">TPEx Index</Link>.
      </div>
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">{meta.name}</h1>
          <p className="mt-1 text-sm text-gray-500">{meta.full}</p>
          {asOf && <p className="mt-1 text-sm text-gray-400">{asOf}</p>}
        </div>
        {value != null && (
          <div className="text-right">
            <p className={`text-4xl font-semibold tabular-nums ${tone.text}`}>
              {value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
            <p className={`mt-1 text-sm font-medium tabular-nums ${tone.text}`}>
              {tone.arrow} {Math.abs(change).toFixed(2)} ({formatPct(pct)})
            </p>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Couldn&apos;t load {meta.name} ({error}).
        </div>
      )}
      {!error && !detail && <p className="text-sm text-gray-500">Loading…</p>}

      {latest && (
        <>
          <div className="grid grid-cols-2 gap-4 rounded-xl border border-gray-200 bg-white px-5 py-4 sm:grid-cols-5">
            <Stat label="Open" value={latest.open.toLocaleString('en-US', { minimumFractionDigits: 2 })} />
            <Stat label="High" value={latest.high.toLocaleString('en-US', { minimumFractionDigits: 2 })} />
            <Stat label="Low" value={latest.low.toLocaleString('en-US', { minimumFractionDigits: 2 })} />
            <Stat label="Volume" value={formatLots(latest.volume / 1000)} />
            <Stat label="Turnover" value={formatNTD(latest.turnover)} />
          </div>

          <Card title="Daily Price & Volume" action={<RangeTabs value={rangeDays} onChange={setRangeDays} />}>
            <CandlestickChart candles={candles} spikeRatios={NO_MARKERS} rangeDays={rangeDays} />
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card
              title="Market Breadth"
              subtitle={`${meta.exchange} stocks · ${formatDate(detail.breadth.date)}`}
            >
              <Breadth breadth={detail.breadth} />
            </Card>

            <div className="lg:col-span-2">
              <Card
                title="Unusual Volume Activity"
                subtitle={`${meta.exchange} stocks trading at ≥2× their 20-day average volume (and ≥500K shares), per day`}
                action={
                  <Link href="/radar" className="text-sm font-medium text-blue-600 hover:underline">
                    Latest list →
                  </Link>
                }
              >
                {unusualLatest && (
                  <p className="mb-3 text-sm text-gray-500">
                    <span className="text-2xl font-semibold tabular-nums text-orange-600">{unusualLatest.value}</span>{' '}
                    stocks on {formatDate(unusualLatest.time)}
                  </p>
                )}
                <DailyHistogram data={unusual} rangeDays={rangeDays} />
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
