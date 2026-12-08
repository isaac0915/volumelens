'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { formatDate, formatLots, formatPct, formatTime, toneOf } from '@/lib/format'
import { useWatchlist } from '@/lib/watchlist'
import WatchButton from '@/components/WatchButton'
import { RvolCell, Section, SkeletonRows, StockCell, TD, TH } from '@/components/DataTable'

const INDEX_NAMES = { TAIEX: 'TAIEX', TPEX: 'TPEx Index' }
const SPARKLINE_DAYS = 60

const STOCKS_POLL_MS = 5000 // live quotes are cached ~10s server-side
const MARKET_POLL_MS = 15000
const SPIKES_POLL_MS = 10 * 60 * 1000
const INDEX_HISTORY_POLL_MS = 10 * 60 * 1000 // daily candles and breadth change once a day

// Poll a JSON endpoint; returns [data, error]. The previous data is kept on error.
// A null url pauses polling.
function usePolling(url, intervalMs) {
  const [state, setState] = useState({ data: null, error: null })

  useEffect(() => {
    if (!url) return
    let cancelled = false
    const load = () => {
      fetch(url)
        .then(res => {
          if (!res.ok) throw new Error(`Request failed: ${res.status}`)
          return res.json()
        })
        .then(json => {
          if (!cancelled) setState({ data: json, error: null })
        })
        .catch(err => {
          if (!cancelled) setState(s => ({ ...s, error: err.message }))
        })
    }
    load()
    const timer = setInterval(load, intervalMs)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [url, intervalMs])

  return [state.data, state.error]
}

// One line of market context instead of a marketing banner: this page is a tool, so data comes first
function StatusBar({ status, market, spikes }) {
  const session = market?.latest_session ? formatDate(market.latest_session) : null
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-gray-500">
      <span className="flex items-center gap-2 font-medium text-gray-900">
        <span className={`h-2 w-2 rounded-full ${status.dot}`} />
        {status.text}
      </span>
      {session && <span>Latest close {session}</span>}
      {market?.tracked_symbols && (
        <span className="tabular-nums">{market.tracked_symbols.toLocaleString('en-US')} stocks scanned</span>
      )}
      {spikes && (
        <span className="tabular-nums">
          <span className="font-medium text-gray-900">{spikes.total}</span> with unusual volume (≥2× 20-day avg)
        </span>
      )}
    </div>
  )
}

function Sparkline({ values, className = '' }) {
  if (!values || values.length < 2) return <div className={`h-8 w-28 ${className}`} />
  const width = 112
  const height = 32
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`)
    .join(' ')
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={`h-8 w-28 ${className}`} aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}

function Breadth({ breadth }) {
  if (!breadth?.date) return null
  const total = breadth.advancers + breadth.decliners + breadth.unchanged || 1
  return (
    <div className="mt-2 text-xs text-gray-500">
      <div className="flex h-1 overflow-hidden rounded-full bg-gray-100">
        <span className="bg-up" style={{ width: `${(breadth.advancers / total) * 100}%` }} />
        <span className="bg-gray-300" style={{ width: `${(breadth.unchanged / total) * 100}%` }} />
        <span className="bg-down" style={{ width: `${(breadth.decliners / total) * 100}%` }} />
      </div>
      <p className="mt-1 tabular-nums">
        <span className="text-up">{breadth.advancers} up</span> · <span className="text-down">{breadth.decliners} down</span> ·{' '}
        {breadth.unchanged} flat <span className="text-gray-400">({formatDate(breadth.date)})</span>
      </p>
    </div>
  )
}

function IndexCell({ index, history, marketOpen }) {
  const tone = toneOf(index.change)
  const closes = history?.candles.slice(-SPARKLINE_DAYS).map(c => c.close)
  // During the session, extend the daily closes with the live value
  if (closes && history.candles.at(-1)?.date < index.date) closes.push(index.value)

  return (
    <Link href={`/market/${index.key.toLowerCase()}`} className="group block min-w-0 px-0 py-3 sm:px-5 sm:first:pl-0">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-gray-900 group-hover:underline">{INDEX_NAMES[index.key] ?? index.key}</p>
        <p className="text-xs text-gray-400">
          {marketOpen ? `${index.time.slice(0, 5)} Taipei` : `Close · ${formatDate(index.date)}`}
        </p>
      </div>
      <div className="mt-1 flex items-end justify-between gap-3">
        <div>
          <p className="text-2xl font-semibold tabular-nums text-gray-900">
            {index.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </p>
          <p className={`text-sm font-medium tabular-nums ${tone.text}`}>
            {tone.arrow} {Math.abs(index.change).toFixed(2)} ({formatPct(index.change_pct)})
          </p>
        </div>
        <Sparkline values={closes} className="text-gray-400" />
      </div>
      <Breadth breadth={history?.breadth} />
    </Link>
  )
}

function IndexSkeleton() {
  return (
    <div className="animate-pulse py-3 sm:px-5 sm:first:pl-0">
      <div className="h-4 w-20 rounded bg-gray-200" />
      <div className="mt-2 h-7 w-40 rounded bg-gray-200" />
      <div className="mt-2 h-4 w-28 rounded bg-gray-100" />
    </div>
  )
}

function SpikesTable({ spikes, error }) {
  if (error && !spikes) return <p className="py-4 text-sm text-red-600">Couldn&apos;t load rankings ({error}).</p>
  if (spikes?.stocks.length === 0) return <p className="py-4 text-sm text-gray-500">No unusual volume on the latest trading day.</p>

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-left">
            <th className={`${TH} w-8 pl-0`}>#</th>
            <th className={TH}>Stock</th>
            <th className={`${TH} text-right`}>Close</th>
            <th className={`${TH} text-right`}>Chg %</th>
            <th className={`${TH} hidden text-right sm:table-cell`}>Volume</th>
            <th className={`${TH} hidden text-right md:table-cell`}>20D Avg</th>
            <th className={`${TH} text-right`}>RVOL</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {!spikes && <SkeletonRows rows={10} cols={8} />}
          {spikes?.stocks.map((stock, i) => {
            const tone = toneOf(stock.change)
            return (
              <tr key={stock.symbol} className="hover:bg-gray-50">
                <td className={`${TD} pl-0 tabular-nums text-gray-400`}>{i + 1}</td>
                <td className={`${TD} max-w-0 w-full`}>
                  <StockCell symbol={stock.symbol} name={stock.name} />
                </td>
                <td className={`${TD} text-right tabular-nums text-gray-900`}>{stock.close.toFixed(2)}</td>
                <td className={`${TD} text-right tabular-nums ${tone.text}`}>{formatPct(stock.change_pct)}</td>
                <td className={`${TD} hidden text-right tabular-nums text-gray-700 sm:table-cell`}>{formatLots(stock.volume)}</td>
                <td className={`${TD} hidden text-right tabular-nums text-gray-500 md:table-cell`}>
                  {formatLots(stock.average_volume)}
                </td>
                <td className={TD}>
                  <RvolCell ratio={stock.ratio} />
                </td>
                <td className="py-1 pl-1 text-right">
                  <WatchButton symbol={stock.symbol} name={stock.name} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function WatchlistTable({ stocks }) {
  if (stocks?.length === 0) {
    return <p className="py-4 text-sm text-gray-500">Star ☆ any stock to add it to your watchlist.</p>
  }

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-gray-200 text-left">
          <th className={`${TH} pl-0`}>Stock</th>
          <th className={`${TH} text-right`}>Last</th>
          <th className={`${TH} text-right`}>Chg %</th>
          <th className="w-8" />
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100">
        {!stocks && <SkeletonRows rows={2} cols={4} />}
        {stocks?.map(stock => {
          // change is vs the previous close, from the live quote or the daily candle
          const change = stock.change ?? 0
          const prevClose = stock.price - change
          const pct = prevClose ? (change / prevClose) * 100 : 0
          const tone = toneOf(change)
          return (
            <tr key={stock.symbol} className="hover:bg-gray-50">
              <td className={`${TD} max-w-0 w-full pl-0`}>
                <StockCell symbol={stock.symbol} name={stock.name} />
              </td>
              <td className={`${TD} text-right tabular-nums text-gray-900`}>{stock.price.toFixed(2)}</td>
              <td className={`${TD} text-right tabular-nums ${tone.text}`}>{formatPct(pct)}</td>
              <td className="py-1 pl-1 text-right">
                <WatchButton symbol={stock.symbol} name={stock.name} />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export default function Home() {
  const { symbols } = useWatchlist()
  const quotesUrl = symbols.length ? `/api/quotes?symbols=${symbols.map(encodeURIComponent).join(',')}` : null
  const [stocksRes, stocksError] = usePolling(quotesUrl, STOCKS_POLL_MS)
  const [marketRes] = usePolling('/api/market', MARKET_POLL_MS)
  const [spikesRes, spikesError] = usePolling('/api/daily-spikes?limit=20', SPIKES_POLL_MS)
  const [taiexRes] = usePolling('/api/indices/taiex', INDEX_HISTORY_POLL_MS)
  const [tpexRes] = usePolling('/api/indices/tpex', INDEX_HISTORY_POLL_MS)

  const marketOpen = stocksRes?.market_open ?? marketRes?.market_open ?? null
  // Filter by the current list so a removed stock disappears before the next fetch
  const stockList = symbols.length === 0 ? [] : stocksRes ? stocksRes.data.filter(s => symbols.includes(s.symbol)) : null
  const market = marketRes?.data
  const indices = market?.indices
  const history = { TAIEX: taiexRes?.data, TPEX: tpexRes?.data }
  const spikes = spikesRes?.data

  // The watchlist shows one timestamp for all rows instead of repeating it per row
  const asOf = stockList?.[0]
    ? stockList[0].source === 'close'
      ? `Close · ${formatDate(stockList[0].updated_at)}`
      : `${formatTime(stockList[0].updated_at)} Taipei`
    : null

  let status = { dot: 'bg-gray-300', text: 'Connecting…' }
  if (stocksError) status = { dot: 'bg-red-500', text: 'Connection issue' }
  else if (marketOpen) status = { dot: 'bg-green-500 animate-pulse', text: 'Market open · live' }
  else if (marketOpen === false) status = { dot: 'bg-gray-400', text: 'Market closed · last close' }

  return (
    <div className="space-y-6">
      <StatusBar status={status} market={market} spikes={spikes} />

      {stocksError && (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          Can&apos;t reach the server ({stocksError}). Showing the last data received.
        </div>
      )}

      <div className="grid grid-cols-1 divide-y divide-gray-200 border-y border-gray-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        {indices
          ? indices.map(index => (
              <IndexCell key={index.key} index={index} history={history[index.key]} marketOpen={marketOpen} />
            ))
          : [0, 1].map(i => <IndexSkeleton key={i} />)}
      </div>

      <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-3">
        <Section
          title="Unusual volume · end of day"
          subtitle={spikes?.date ? `${formatDate(spikes.date)} · top 20 of ${spikes.total}` : null}
          action={
            <Link href="/radar" className="text-xs font-medium text-gray-900 hover:underline">
              Intraday scanner →
            </Link>
          }
          className="lg:col-span-2"
        >
          <SpikesTable spikes={spikes} error={spikesError} />
        </Section>

        <Section title="Watchlist" subtitle={asOf ?? 'Saved in this browser'} className="self-start">
          <WatchlistTable stocks={stockList} />
        </Section>
      </div>
    </div>
  )
}
