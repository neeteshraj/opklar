import { Link } from '@tanstack/react-router'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronUp, Copy, Inbox, Plus, X } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** The three lights: broken, watch it, working. Grey is for what has nothing to say yet. */
export type Tone = 'red' | 'amber' | 'green' | 'grey'
const LAMP: Record<Tone, string> = { red: 'bg-red', amber: 'bg-amber', green: 'bg-green', grey: 'bg-bar' }
const SOFT: Record<Tone, string> = { red: 'bg-red-soft text-error', amber: 'bg-amber-soft text-warn', green: 'bg-green-soft text-ok', grey: 'bg-fill text-muted-foreground' }

/** The light beside a name. `says` is for those who cannot see it, wherever no word beside it says the same. */
export function Lamp({ tone, says, className }: { tone: Tone; says?: string; className?: string }) {
  return <span className={cn('inline-block size-[9px] shrink-0 rounded-full', LAMP[tone], className)}>{says && <span className="sr-only">{says}</span>}</span>
}

/** How something stands: a light and the words for it. Every page has one in its title line. */
export function State({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex min-w-0 items-center gap-2', className)}><Lamp tone={tone} /><span className="truncate">{children}</span></span>
}

/** A word or two on a soft ground: what kind of thing a row is, or how it stands. */
export function Tag({ tone = 'grey', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap', SOFT[tone], className)}>{children}</span>
}

/** The level of a log line. Only what went wrong has a colour. */
export function Level({ level, children, className }: { level: string; children?: ReactNode; className?: string }) {
  return <span className={cn('text-xs font-medium', level === 'error' || level === 'fatal' ? 'text-error' : level === 'warn' ? 'text-warn' : 'text-muted-foreground', className)}>{children ?? level}</span>
}

/** A part of a page: its name, what one can do with it, and what it shows, open on the page. A `tile` lies on grey instead. */
export function Panel({ title, actions, children, className, bodyClassName, tile = false }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; tile?: boolean }) {
  return (
    <section className={cn('min-w-0', tile && 'rounded-xl bg-panel p-5', className)}>
      {(title || actions) && (
        <header className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3">
          <h2 className={cn('min-w-0 truncate tracking-[-0.012em]', tile ? 'text-base font-medium text-muted-foreground' : 'text-lg font-semibold')}>{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

/** Settings, the way a Mac lists them: rows on one grey sheet. */
export function Group({ title, note, actions, children, className }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3', className)}>
      {(title || actions) && (
        <header className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 className="min-w-0 text-lg font-semibold tracking-[-0.012em]">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {note && <p className="-mt-2 max-w-[68ch] text-base text-pretty text-muted-foreground">{note}</p>}
      <div className="divide-y rounded-xl bg-panel px-5">{children}</div>
    </section>
  )
}

/** One setting: its name and what it does on the left, the control on the right. */
export function GroupRow({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-h-[52px] flex-wrap items-center justify-between gap-x-8 gap-y-2 py-3', className)}>
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-base font-medium">{label}</div>
        {hint && <div className="max-w-[62ch] text-sm text-pretty text-muted-foreground">{hint}</div>}
      </div>
      {children && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

// Set by a StatStrip whose figures are still loading: its Stats show placeholders, never a misleading 0.
const StatsLoading = createContext(false)

/** One figure: what it is above it, and what to make of it below. */
export function Stat({ label, value, tone, hint }: { label: ReactNode; value: ReactNode; tone?: 'error' | 'warn' | 'ok'; hint?: ReactNode }) {
  const loading = useContext(StatsLoading)
  return (
    <div className="min-w-0">
      <div className="truncate text-sm text-muted-foreground">{label}</div>
      {loading ? (
        <div className="grid gap-2 pt-2.5 pb-1" aria-busy aria-label="Loading">
          <div className="placeholder h-5 w-24 rounded-md" />
          <div className="placeholder h-2.5 w-16 rounded-full" />
        </div>
      ) : (
        <>
          <div className={cn('num mt-1 truncate text-2xl font-semibold tracking-[-0.03em]', tone === 'error' && 'text-error', tone === 'warn' && 'text-warn')}>{value}</div>
          {hint && <div className="mt-0.5 line-clamp-2 text-sm text-pretty text-muted-foreground">{hint}</div>}
        </>
      )}
    </div>
  )
}

/** Figures side by side; on a narrow page they stand in two or three rows. */
export function StatStrip({ children, loading = false, className }: { children: ReactNode; loading?: boolean; className?: string }) {
  return (
    <StatsLoading.Provider value={loading}>
      <div className={cn('grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-8 gap-y-7', className)}>{children}</div>
    </StatsLoading.Provider>
  )
}

/** Nothing to show, and what would make something show. `slim` is one line, for a part of a page that has others. */
export function Empty({ icon, title, slim = false, children }: { icon?: ReactNode; title: string; slim?: boolean; children?: ReactNode }) {
  if (slim) return <div className="max-w-[72ch] pb-1 text-pretty text-muted-foreground"><span className="font-medium text-foreground">{title}.</span> {children}</div>
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 grid size-12 place-items-center rounded-full bg-fill text-muted-foreground [&_svg]:size-[22px]">{icon ?? <Inbox />}</div>
      <p className="text-lg font-semibold tracking-[-0.012em] text-balance">{title}</p>
      {children && <div className="mt-1 max-w-md text-base text-pretty text-muted-foreground">{children}</div>}
    </div>
  )
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl bg-red-soft px-4 py-3 text-base text-error">
      <AlertTriangle className="mt-0.5" />
      <span className="min-w-0 break-words">{error instanceof Error ? error.message : String(error)}</span>
    </div>
  )
}

// Widths for placeholder rows: uneven, like the names and numbers they stand in for.
const WIDTHS = [62, 48, 71, 55, 66, 43, 58, 69, 51, 60, 46, 64]

/** Rows that stand in for a table or list while it loads, fading towards the bottom. */
export function Loading({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col" aria-busy aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-11 items-center gap-6 border-b border-border last:border-0" style={{ opacity: 1 - i * (0.7 / rows) }}>
          <div className="placeholder h-3 rounded-full" style={{ width: `${WIDTHS[i % WIDTHS.length]! * 0.45}%` }} />
          <div className="placeholder ml-auto h-3 w-14 rounded-full" />
          <div className="placeholder h-3 w-10 rounded-full" />
        </div>
      ))}
    </div>
  )
}

/** A chart's place while its series load: its lines, and a soft shape where the data will be. */
export function ChartSkeleton({ height = 180 }: { height?: number }) {
  return (
    <div className="relative" style={{ height: height + 34 }} aria-busy aria-label="Loading chart">
      <div className="placeholder absolute top-0 left-0 h-5 w-24 rounded-md" />
      <div className="absolute inset-x-0 top-[34px] bottom-6 grid grid-rows-3 border-b border-input">
        {[0, 1, 2].map((i) => <div key={i} className="border-t border-grid" />)}
      </div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="placeholder absolute inset-x-0 top-[34px] h-[calc(100%-58px)] w-full bg-transparent!" aria-hidden>
        <path d="M0 30C10 28 15 18 25 22S40 12 50 20S65 26 75 14S90 18 100 10V40H0Z" fill="var(--fill)" />
      </svg>
    </div>
  )
}

/** The way from a part of a page to the page with all of it. */
export const More = ({ to, params, search, children }: { to: string; params?: Record<string, string>; search?: Record<string, unknown>; children: ReactNode }) => (
  <Button asChild variant="ghost" size="sm" className="-mr-3 text-muted-foreground"><Link to={to} params={params as never} search={search as never}>{children} <ArrowRight /></Link></Button>
)

/** What a part says once its answers are in. Until then nothing is "clear" or "none": it loads, or says what failed. */
export function Once({ of, rows = 5, children }: { of: { data?: unknown; error: unknown }[]; rows?: number; children: ReactNode }) {
  const failed = of.find((a) => a.error)
  return (
    <>
      {failed && <ErrorBox error={failed.error} />}
      {of.every((a) => a.data) ? children : !failed && <Loading rows={rows} />}
    </>
  )
}

const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)']
/** The colour of the nth line of a chart; the order is the one checked for colour blindness. */
export const seriesColor = (i: number) => SERIES[i % SERIES.length]!

export function ServiceName({ name, className }: { name: string; className?: string }) {
  return <span className={cn('truncate font-medium text-foreground', className)}>{name}</span>
}

/** Only a share of errors worth a look stands out. */
export function errorTone(rate: number) {
  return rate >= 0.05 ? 'font-semibold text-error' : rate >= 0.01 ? 'font-medium text-warn' : ''
}
/** The same three steps as a light. */
export const toneOf = (rate: number): Tone => (rate >= 0.05 ? 'red' : rate >= 0.01 ? 'amber' : 'green')

export type Column<T> = {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  sort?: (row: T) => number | string
  align?: 'right'
  width?: string
  /** On its cells and its header: to leave a minor column out where the table is narrow. */
  className?: string
}

/** An open table one can sort. Press a header to sort; press again to turn it round. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  initialSort,
  empty,
  fold,
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  initialSort?: { key: string; desc: boolean }
  empty?: ReactNode
  /** How many rows show until one asks for all. */
  fold?: number
}) {
  const [sort, setSort] = useState(initialSort)
  const [all, setAll] = useState(false)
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
  const folded = !!fold && !all && sorted.length > fold
  const table = (
    <div className="scrollbar-thin -mx-3 overflow-x-auto">
      <table className="cells">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} style={{ width: c.width }} className={cn(c.align === 'right' && 'text-right', c.className)} aria-sort={sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                {c.sort ? (
                  <button
                    type="button"
                    onClick={() => setSort((s) => ({ key: c.key, desc: s?.key === c.key ? !s.desc : true }))}
                    className={cn('inline-flex items-center gap-1 hover:text-foreground', sort?.key === c.key && 'font-medium text-foreground')}
                  >
                    {c.header}
                    {sort?.key === c.key && (sort.desc ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />)}
                  </button>
                ) : (
                  c.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(folded ? sorted.slice(0, fold) : sorted).map((row) => (
            <tr key={rowKey(row)} onClick={onRowClick && (() => onRowClick(row))} onKeyDown={onRowClick && ((e) => e.key === 'Enter' && e.target === e.currentTarget && onRowClick(row))} tabIndex={onRowClick ? 0 : undefined}>
              {columns.map((c) => (
                <td key={c.key} className={cn('whitespace-nowrap', c.align === 'right' && 'num text-right', c.className)}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
  if (!folded) return table
  return (
    <>
      {table}
      <Button variant="ghost" size="sm" className="mt-2 -ml-3.5 text-muted-foreground" onClick={() => setAll(true)}>Show all {sorted.length}</Button>
    </>
  )
}

/** Where a track is wider than its place, the chosen one is brought to the middle of it whenever another is chosen. */
export function useChosenInView() {
  const track = useRef<HTMLDivElement>(null)
  const last = useRef<Element>(null)
  useEffect(() => {
    const on = track.current?.querySelector<HTMLElement>('[data-state=active], [aria-pressed=true]')
    if (!track.current || !on || on === last.current) return
    last.current = on
    track.current.scrollLeft = on.offsetLeft - track.current.offsetLeft - (track.current.clientWidth - on.offsetWidth) / 2
  })
  return track
}

// A grey track with a few choices; the chosen one stands out of it.
export const TRACK = 'scrollbar-thin inline-flex h-8 w-fit max-w-full shrink-0 items-center overflow-x-auto rounded-full bg-fill p-0.5'
export const CHOICE = 'inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap text-muted-foreground -outline-offset-2 transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-45'

/** One of a few. On a phone they go on in a second line where there is no room, so that all of them are in sight. */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string }) {
  return (
    <div ref={useChosenInView()} role="group" aria-label={label} className={cn(TRACK, 'max-sm:h-auto max-sm:flex-wrap max-sm:rounded-2xl')}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} className={cn(CHOICE, value === o.value && 'bg-raised text-foreground shadow-chosen')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A field of a form: its name above it, and under it a hint, or what is wrong with it. */
export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', className)}>
      <span className="text-sm font-medium">{label}</span>
      {children}
      {error ? <p role="alert" className="text-sm text-pretty text-error">{error}</p> : hint && <p className="text-sm text-pretty text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** A filter that is on, and the way to take it off. */
export function Chip({ children, onRemove, label }: { children: ReactNode; onRemove: () => void; label: string }) {
  return (
    <span className="num inline-flex h-8 max-w-full items-center gap-1 rounded-full bg-fill pr-1 pl-3 text-sm">
      <span className="truncate">{children}</span>
      <button type="button" aria-label={label} onClick={onRemove} className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-fill-hover hover:text-foreground">
        <X className="size-3" />
      </button>
    </span>
  )
}

/** Attribute filters as removable key:value chips, plus a box to add one. */
export function WhereChips({ where, onChange }: { where: string[]; onChange: (w: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const valid = /^[^:]+:/.test(draft)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {where.map((w, i) => (
        <Chip key={`${w}${i}`} label={`Remove filter ${w}`} onRemove={() => onChange(where.filter((_, j) => j !== i))}>{w}</Chip>
      ))}
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) {
            onChange([...where, draft.trim()])
            setDraft('')
          }
        }}
      >
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="attribute:value" aria-label="Add an attribute filter" className="h-8 w-44 text-sm" />
        <Button type="submit" variant="outline" size="icon-sm" disabled={!valid} aria-label="Add filter">
          <Plus />
        </Button>
      </form>
    </div>
  )
}

/** A small trend line, scaled to its own range and stretched to the width it is given. With `area`, filled down to the floor. */
export function Sparkline({ values, color = 'var(--spark)', height = 24, className = 'w-full', area = false }: { values: (number | null)[]; color?: string; height?: number; className?: string; area?: boolean }) {
  const points = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null && Number.isFinite(p[1]))
  if (points.length < 2) return <div className={className} style={{ height }} />
  const max = Math.max(...points.map(([, v]) => v))
  const min = Math.min(0, ...points.map(([, v]) => v))
  const span = max - min || 1
  const w = values.length - 1
  const xy = points.map(([i, v]) => `${((i / w) * 100).toFixed(2)},${(100 - ((v - min) / span) * 92 - 4).toFixed(2)}`)
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={cn('shrink-0 overflow-visible', className)} style={{ height }} aria-hidden="true">
      {area && <polygon points={`${xy[0]!.split(',')[0]},100 ${xy.join(' ')} ${xy.at(-1)!.split(',')[0]},100`} fill={color} fillOpacity="0.07" />}
      <polyline points={xy.join(' ')} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}

/** How full or how much, as a bar on a grey track. */
export function Meter({ value, tone, className }: { value: number | null; tone?: 'red' | 'amber'; className?: string }) {
  return (
    <span className={cn('block h-2 overflow-hidden rounded-full bg-foreground/10', className)}>
      <span className={cn('block h-full rounded-full', tone === 'red' ? 'bg-red' : tone === 'amber' ? 'bg-amber' : 'bg-foreground')} style={{ width: `${Math.min(100, Math.max(0, (value ?? 0) * 100))}%` }} />
    </span>
  )
}

/**
 * The change from the previous period in words, coloured by whether it is good news: `better` says which
 * direction is better for this figure (errors: down), left out where neither is (requests); `words` what up and down are called.
 */
export function Delta({ now, before, better, words = ['more', 'less'] }: { now: number | null; before: number | null; better?: 'up' | 'down'; words?: [up: string, down: string] }) {
  if (now === null || before === null) return null
  if (before === 0 && now === 0) return <span className="text-sm text-muted-foreground">as before</span>
  if (before === 0) return <span className="text-sm text-muted-foreground">none before</span>
  const change = (now - before) / Math.abs(before)
  if (Math.abs(change) < 0.005) return <span className="text-sm text-muted-foreground">as before</span>
  const good = (change > 0) === (better === 'up')
  return (
    <span className={cn('num text-sm font-medium', !better ? 'text-muted-foreground' : good ? 'text-ok' : 'text-error')}>
      {change >= 9 ? `${Math.round(change + 1)} times as much` : `${Math.max(1, Math.round(Math.abs(change) * 100))}% ${words[change > 0 ? 0 : 1]}`}
    </span>
  )
}

/** Copies a value, and says so for a moment. */
export function CopyButton({ value, label, title, className }: { value: string; label: string; title?: string; className?: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn('text-muted-foreground', className)}
      title={title}
      aria-label={done ? `Copied ${label}` : `Copy ${label}`}
      onClick={() => {
        navigator.clipboard.writeText(value).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        })
      }}
    >
      {done ? <Check className="text-ok" /> : <Copy />}
    </Button>
  )
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className={cn('relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50', on ? 'bg-green' : 'bg-input')}>
      <i className={cn('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-[0_1px_3px_rgb(12_14_18/0.28)] transition-transform', on && 'translate-x-4')} />
    </button>
  )
}
