'use client'

import { useEffect, useState } from 'react'
import { formatDate, formatLots, formatPct, formatTime, marketHoursLocal, toneOf } from '@/lib/format'
import WatchButton from '@/components/WatchButton'
import { EmptyState, ErrorBox, RvolCell, Section, Segmented, SkeletonRows, StockCell, TD, TH } from '@/components/DataTable'

const INTRADAY_RANGES = [
  { value: 1, label: 'Today' },
  { value: 3, label: '3 days' },
  { value: 7, label: '7 days' },
]
const POLL_MS = 60000 // the scanner completes a full pass about once a minute

function useJson(url) {
  const [state, setState] = useState({ data: null, error: null, url: null })

  useEffect(() => {
    let cancelled = false
    const load = () => {
      fetch(url)
        .then(res => {
          if (!res.ok) throw new Error(`Request failed: ${res.status}`)
          return res.json()
        })
        .then(json => {
          if (!cancelled) setState({ data: json.data, error: null, url })
        })
        .catch(err => {
          if (!cancelled) setState(s => ({ ...s, error: err.message, url }))
        })
    }
    load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [url])

  // Don't show the previous URL's data while a new range loads
  return state.url === url ? [state.data, state.error] : [null, null]
}

function EndOfDay() {
  const [data, error] = useJson('/api/daily-spikes?limit=100')

  if (error) return <ErrorBox>Couldn&apos;t load end-of-day data ({error}).</ErrorBox>
  if (data?.stocks.length === 0) return <EmptyState title="No unusual volume on the latest trading day." />

  return (
    <Section
      title={data ? formatDate(data.date, { weekday: 'short', month: 'short', day: 'numeric' }) : 'Loading…'}
      subtitle={data && `${data.total} stocks${data.total > data.stocks.length ? ` · top ${data.stocks.length} shown` : ''}`}
    >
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
            {!data && <SkeletonRows rows={15} cols={8} />}
            {data?.stocks.map((stock, i) => {
              const tone = toneOf(stock.change)
              return (
                <tr key={stock.symbol} className="hover:bg-gray-50">
                  <td className={`${TD} pl-0 tabular-nums text-gray-400`}>{i + 1}</td>
                  <td className={`${TD} w-full max-w-0`}>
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
    </Section>
  )
}

function Intraday() {
  const [days, setDays] = useState(7)
  const [groups, error] = useJson(`/api/alerts?days=${days}`)

  // How many days in the selected range each symbol was flagged
  const flaggedDays = {}
  for (const group of groups ?? []) {
    for (const stock of group.stocks) flaggedDays[stock.symbol] = (flaggedDays[stock.symbol] ?? 0) + 1
  }

  return (
    <div className="space-y-8">
      <Segmented options={INTRADAY_RANGES} value={days} onChange={setDays} />

      {error && <ErrorBox>Couldn&apos;t load scanner alerts ({error}).</ErrorBox>}
      {!error && !groups && <p className="text-sm text-gray-500">Loading…</p>}
      {groups?.length === 0 && (
        <EmptyState title="No intraday alerts in this period.">
          The scanner only runs while the market is open,{' '}
          <span suppressHydrationWarning>{marketHoursLocal()}</span> your time.
          The End of Day tab shows the latest session.
        </EmptyState>
      )}

      {groups?.map(group => (
        <Section
          key={group.date}
          title={formatDate(group.date, { weekday: 'short', month: 'short', day: 'numeric' })}
          subtitle={`${group.stocks.length} stocks`}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left">
                  <th className={`${TH} pl-0`}>Stock</th>
                  <th className={`${TH} hidden text-right sm:table-cell`}>Peak Volume</th>
                  <th className={`${TH} hidden text-right md:table-cell`}>20D Avg</th>
                  <th className={`${TH} hidden text-right sm:table-cell`}>Last Seen</th>
                  <th className={`${TH} text-right`}>RVOL</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {group.stocks.map(stock => (
                  <tr key={stock.symbol} className="hover:bg-gray-50">
                    <td className={`${TD} w-full max-w-0 pl-0`}>
                      <StockCell symbol={stock.symbol} name={stock.name}>
                        {flaggedDays[stock.symbol] > 1 && (
                          <span className="shrink-0 rounded bg-purple-50 px-1.5 py-0.5 text-xs font-medium text-purple-700">
                            {flaggedDays[stock.symbol]}-day streak
                          </span>
                        )}
                      </StockCell>
                    </td>
                    <td className={`${TD} hidden text-right tabular-nums text-gray-700 sm:table-cell`}>{formatLots(stock.max_volume)}</td>
                    <td className={`${TD} hidden text-right tabular-nums text-gray-500 md:table-cell`}>
                      {formatLots(stock.average_volume)}
                    </td>
                    <td className={`${TD} hidden text-right tabular-nums text-gray-500 sm:table-cell`}>
                      {formatTime(stock.last_detected_at)}
                    </td>
                    <td className={TD}>
                      <RvolCell ratio={stock.ratio} />
                    </td>
                    <td className="py-1 pl-1 text-right">
                      <WatchButton symbol={stock.symbol} name={stock.name} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ))}
    </div>
  )
}

export default function UnusualVolumePage() {
  const [tab, setTab] = useState('eod')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Unusual Volume</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-500">
          Stocks trading at 2× or more of their 20-day average daily volume (relative volume, RVOL), with at least
          500K shares traded, across ~2,300 TWSE-listed and TPEx OTC stocks and ETFs (emerging-board stocks aren&apos;t covered). End of Day ranks the latest session&apos;s close;
          Intraday lists what the scanner flagged during market hours, once per stock per day at its peak RVOL.
        </p>
      </div>

      <div className="flex gap-1 border-b border-gray-200">
        {[
          { key: 'eod', label: 'End of Day' },
          { key: 'intraday', label: 'Intraday' },
        ].map(t => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === t.key ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'eod' ? <EndOfDay /> : <Intraday />}
    </div>
  )
}
