import { AlertTriangle, ArrowDown, ArrowUp, Check, Copy, Inbox, Plus, X } from '@/components/icons'
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export function Panel({ title, actions, children, className, bodyClassName }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn('min-w-0 rounded-md border bg-card', className)}>
      {(title || actions) && (
        <header className="flex h-9 items-center justify-between gap-3 border-b px-3">
          <h2 className="truncate text-[12.5px] font-medium text-foreground">{title}</h2>
          {actions && <div className="flex items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

/** A compact figure for a header strip: label above, monospace value below. */
// Set by a StatStrip whose figures are still loading: its Stats show placeholders, never a misleading 0.
const StatsLoading = createContext(false)

export function Stat({ label, value, tone, hint }: { label: string; value: ReactNode; tone?: 'error' | 'warn' | 'ok'; hint?: ReactNode }) {
  const loading = useContext(StatsLoading)
  return (
    <div className="min-w-0 px-4 py-2.5">
      <div className="truncate text-[11.5px] text-muted-foreground">{label}</div>
      {loading ? (
        <div className="grid gap-1.5 pt-1.5 pb-0.5" aria-busy aria-label={`${label}: loading`}>
          <div className="placeholder h-4 w-20 rounded-md" />
          <div className="placeholder h-2 w-14 rounded-full" />
        </div>
      ) : (
        <>
          <div className={cn('num mt-0.5 truncate text-[17px] font-medium', tone === 'error' && 'text-error', tone === 'warn' && 'text-warn', tone === 'ok' && 'text-ok')}>{value}</div>
          {hint && <div className="mt-0.5 truncate text-[11px] text-faint">{hint}</div>}
        </>
      )}
    </div>
  )
}

export function StatStrip({ children, loading = false }: { children: ReactNode; loading?: boolean }) {
  return (
    <StatsLoading.Provider value={loading}>
      <div className="grid grid-flow-col divide-x rounded-md border bg-card [grid-auto-columns:minmax(0,1fr)]">{children}</div>
    </StatsLoading.Provider>
  )
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-14 text-center">
      <div className="mb-1 text-faint">{icon ?? <Inbox className="size-5" />}</div>
      <p className="text-[13px] font-medium">{title}</p>
      {children && <div className="max-w-md text-[12.5px] text-muted-foreground">{children}</div>}
    </div>
  )
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-error/30 bg-error/8 px-3 py-2 text-[12.5px] text-error">
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      {error instanceof Error ? error.message : String(error)}
    </div>
  )
}

// Widths for placeholder rows: uneven, like the names and numbers they stand in for.
const WIDTHS = [62, 48, 71, 55, 66, 43, 58, 69, 51, 60, 46, 64]

/** Rows that stand in for a table or list while it loads, fading towards the bottom. */
export function Loading({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col p-2" aria-busy aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-8 items-center gap-4 px-2" style={{ opacity: 1 - i * (0.6 / rows) }}>
          <div className="placeholder h-2.5 rounded-full" style={{ width: `${WIDTHS[i % WIDTHS.length]! * 0.45}%` }} />
          <div className="ml-auto placeholder h-2.5 w-14 rounded-full" />
          <div className="placeholder h-2.5 w-10 rounded-full" />
        </div>
      ))}
    </div>
  )
}

/** A chart's place while its series load: a faint grid and a ghost of a line, shimmering. */
export function ChartSkeleton({ height = 180 }: { height?: number }) {
  return (
    <div className="relative px-1 pt-6" style={{ height: height + 24 }} aria-busy aria-label="Loading chart">
      <div className="absolute inset-x-1 top-6 bottom-5 grid grid-rows-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="border-t border-grid" />
        ))}
      </div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="absolute inset-x-1 top-6 bottom-5 h-[calc(100%-44px)] w-[calc(100%-8px)]" aria-hidden>
        <path d="M0 30 C 10 28, 15 18, 25 22 S 40 12, 50 20 S 65 26, 75 14 S 90 18, 100 10" fill="none" stroke="var(--muted)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="placeholder absolute inset-x-1 top-6 bottom-5 rounded-md opacity-40" />
      <div className="absolute inset-x-1 bottom-0 flex justify-between">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="placeholder h-2 w-9 rounded-full" />
        ))}
      </div>
    </div>
  )
}

// Every service keeps one colour everywhere (waterfall, map, charts), derived from its name.
const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s7)', 'var(--s8)', 'var(--s6)']
export function serviceColor(name: string) {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return SERIES[h % SERIES.length]!
}
export const seriesColor = (i: number) => SERIES[i % SERIES.length]!

export function ServiceName({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      <span className="size-2 shrink-0 rounded-[2px]" style={{ background: serviceColor(name) }} />
      <span className="truncate">{name}</span>
    </span>
  )
}

export function errorTone(rate: number) {
  return rate >= 0.05 ? 'text-error' : rate >= 0.01 ? 'text-warn' : 'text-muted-foreground'
}

export type Column<T> = {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  sort?: (row: T) => number | string
  align?: 'right'
  width?: string
}

/** Dense sortable table. Click a header to sort; click again to reverse. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  initialSort,
  empty,
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  initialSort?: { key: string; desc: boolean }
  empty?: ReactNode
}) {
  const [sort, setSort] = useState(initialSort)
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort?.key)
    if (!col?.sort) return rows
    const get = col.sort
    return [...rows].sort((a, b) => {
      const x = get(a)
      const y = get(b)
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
      return sort!.desc ? -d : d
    })
  }, [rows, columns, sort])
  if (rows.length === 0) return <>{empty ?? <Empty title="Nothing here for this time range" />}</>
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full border-collapse text-left text-[12.5px]">
        <thead>
          <tr className="border-b">
            {columns.map((c) => (
              <th key={c.key} style={{ width: c.width }} className={cn('h-8 px-3 font-normal whitespace-nowrap text-muted-foreground', c.align === 'right' && 'text-right')}>
                {c.sort ? (
                  <button
                    type="button"
                    onClick={() => setSort((s) => ({ key: c.key, desc: s?.key === c.key ? !s.desc : true }))}
                    className={cn('inline-flex items-center gap-1 hover:text-foreground', sort?.key === c.key && 'text-foreground')}
                  >
                    {c.header}
                    {sort?.key === c.key && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                  </button>
                ) : (
                  c.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick && (() => onRowClick(row))}
              onKeyDown={onRowClick && ((e) => e.key === 'Enter' && onRowClick(row))}
              tabIndex={onRowClick ? 0 : undefined}
              className={cn('table-row-h h-8 border-b border-border/60 last:border-0', onRowClick && 'cursor-pointer outline-none hover:bg-row-hover focus-visible:bg-row-hover')}
            >
              {columns.map((c) => (
                <td key={c.key} className={cn('px-3 whitespace-nowrap', c.align === 'right' && 'num text-right')}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex h-7 rounded-md border bg-panel p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('rounded-[3px] px-2.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground', value === o.value && 'bg-secondary text-foreground')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Attribute filters as removable key:value chips, plus a box to add one. */
export function WhereChips({ where, onChange }: { where: string[]; onChange: (w: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const valid = /^[^:]+:/.test(draft)
  return (
    <div className="flex flex-wrap items-center gap-1">
      {where.map((w, i) => (
        <span key={`${w}${i}`} className="num inline-flex h-7 items-center gap-1 rounded-md border bg-accent pr-1 pl-2 text-[12px] text-accent-foreground">
          {w}
          <button type="button" aria-label={`Remove filter ${w}`} onClick={() => onChange(where.filter((_, j) => j !== i))} className="grid size-5 place-items-center rounded-[3px] hover:bg-primary/15">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) {
            onChange([...where, draft.trim()])
            setDraft('')
          }
        }}
      >
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="attribute:value" aria-label="Add an attribute filter" className="num h-8 w-40 rounded-md text-[12px]" />
        <Button type="submit" variant="outline" size="icon" className="size-8 rounded-md" disabled={!valid} aria-label="Add filter">
          <Plus className="size-3.5" />
        </Button>
      </form>
    </div>
  )
}

/** A small trend line: area and line, scaled to its own range, stretched to the width it is given. */
export function Sparkline({ values, color = 'var(--s1)', height = 28, className = 'w-full' }: { values: (number | null)[]; color?: string; height?: number; className?: string }) {
  const points = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null && Number.isFinite(p[1]))
  if (points.length < 2) return <div className={className} style={{ height }} />
  const max = Math.max(...points.map(([, v]) => v))
  const min = Math.min(0, ...points.map(([, v]) => v))
  const span = max - min || 1
  const w = values.length - 1
  const xy = points.map(([i, v]) => `${((i / w) * 100).toFixed(2)},${(100 - ((v - min) / span) * 92 - 4).toFixed(2)}`)
  const id = `spark-${color.replace(/[^a-z0-9]/gi, '')}`
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={cn('shrink-0', className)} style={{ height }} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`${xy[0]!.split(',')[0]},100 ${xy.join(' ')} ${xy.at(-1)!.split(',')[0]},100`} fill={`url(#${id})`} />
      <polyline points={xy.join(' ')} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * The change from the previous period, coloured by whether it is good news: `better` says which
 * direction is better for this figure (more requests: up; more errors: down).
 */
export function Delta({ now, before, better }: { now: number | null; before: number | null; better: 'up' | 'down' }) {
  if (now === null || before === null) return null
  if (before === 0 && now === 0) return <span className="text-[11px] text-faint">no change</span>
  if (before === 0) return <span className="text-[11px] text-faint">new</span>
  const change = (now - before) / Math.abs(before)
  if (Math.abs(change) < 0.005) return <span className="text-[11px] text-faint">no change</span>
  const good = (change > 0) === (better === 'up')
  return (
    <span className={cn('num inline-flex items-center gap-0.5 text-[11px] font-medium', good ? 'text-ok' : 'text-error')}>
      {change > 0 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
      {Math.abs(change) >= 10 ? `${Math.round(change)}×` : `${Math.round(Math.abs(change) * 100)}%`}
    </span>
  )
}

/** Copies a value, and says so for a moment. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 shrink-0 rounded-md text-muted-foreground"
      aria-label={`Copy ${label}`}
      onClick={() => {
        navigator.clipboard.writeText(value).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        })
      }}
    >
      {done ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
    </Button>
  )
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60', on ? 'bg-primary' : 'bg-muted-foreground/30')}>
      <i className={cn('absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform', on && 'translate-x-4')} />
    </button>
  )
}
