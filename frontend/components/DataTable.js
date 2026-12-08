import Link from 'next/link'
import { rvolStyle } from '@/lib/format'

// Shared building blocks for the data-first layout: sections are separated by
// rules instead of bordered cards, and tabular data uses real <table>s.

export function Section({ title, subtitle, action, children, className = '' }) {
  return (
    <section className={`min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-gray-900 pb-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-900">{title}</h2>
          {subtitle && <span className="text-xs text-gray-500">{subtitle}</span>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

export const TH = 'whitespace-nowrap px-2 py-2 text-xs font-medium text-gray-500'
export const TD = 'px-2 py-1.5'

// Symbol + name linking to the stock page; the watchlist star goes in its own
// cell, since a button can't be nested inside a link
export function StockCell({ symbol, name, children }) {
  return (
    <Link href={`/stock/${symbol}`} className="flex min-w-0 items-baseline gap-2 hover:underline">
      <span className="w-14 shrink-0 font-mono text-xs text-gray-500">{symbol}</span>
      <span className="truncate font-medium text-gray-900">{name}</span>
      {children}
    </Link>
  )
}

// RVOL as a number plus a bar on a log scale, so a 25x outlier doesn't flatten everything else
export function RvolCell({ ratio, bar = true }) {
  const width = Math.min(1, Math.log(ratio) / Math.log(30)) * 100
  return (
    <div className="flex items-center justify-end gap-2">
      {bar && (
        <span className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-gray-100 sm:block">
          <span className="block h-full rounded-full bg-orange-400" style={{ width: `${width}%` }} />
        </span>
      )}
      <span className={`w-14 rounded px-1.5 py-0.5 text-right text-xs font-semibold tabular-nums ${rvolStyle(ratio)}`}>
        {ratio.toFixed(1)}×
      </span>
    </div>
  )
}

export function SkeletonRows({ rows, cols }) {
  return Array.from({ length: rows }, (_, i) => (
    <tr key={i}>
      <td colSpan={cols} className="py-2">
        <div className="h-4 animate-pulse rounded bg-gray-100" />
      </td>
    </tr>
  ))
}

// Small segmented control, matching the US/TW color toggle in the nav
export function Segmented({ options, value, onChange }) {
  return (
    <div className="inline-flex rounded-md border border-gray-200 p-0.5 text-xs font-medium">
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`rounded px-2.5 py-1 transition-colors ${
            value === o.value ? 'bg-gray-900 text-white' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function EmptyState({ title, children }) {
  return (
    <div className="py-10 text-center">
      <p className="font-medium text-gray-700">{title}</p>
      {children && <p className="mt-2 text-sm text-gray-500">{children}</p>}
    </div>
  )
}

export function ErrorBox({ children }) {
  return <div className="rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{children}</div>
}
