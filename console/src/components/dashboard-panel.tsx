// A panel of a dashboard: a grey tile with a quiet name and the figure or the chart large inside. The dashboard and the
// preview in its dialog draw the same one.
import type { CSSProperties, ReactNode } from 'react'
import { type ChartMarker, TimeSeries } from '@/components/chart'
import { happens } from '@/components/dashboard-rules'
import { ChartSkeleton, DataTable, Loading } from '@/components/kit'
import { MetricView, useDeployMarkers, useMetric } from '@/components/metric-chart'
import { FEW, figureColumns, inkOf, type Line, linesOf, type Metric, SIX_KEYS, slowed } from '@/components/metric-lines'
import type { DashboardPanel, PanelQuery } from '@/lib/api'
import { compact, fmt, isNum } from '@/lib/format'
import { isWhole } from '@/lib/time'
import { cn } from '@/lib/utils'

type Range = { from: number; to: number }

export const TILE = 'group/tile @container/tile relative flex min-w-0 flex-col gap-4 rounded-xl bg-panel p-5'

export const PanelName = ({ children, note }: { children: string; note?: ReactNode }) => (
  <span className="flex min-w-0 items-baseline gap-2 text-muted-foreground">
    <h2 className="min-w-0 truncate text-base font-normal @max-[11rem]/tile:whitespace-normal" title={children}>{children}</h2>
    {note && <span className="shrink-0 text-xs">{note}</span>}
  </span>
)

/** How high a chart, a ring and a list are, with all that belongs to them: tiles side by side end together. */
const HEIGHT = 248
/** What goes on below the edge fades out there: it is a matter of scrolling. */
const FADES = '[mask-image:linear-gradient(black_calc(100%-1.75rem),transparent)]'

/** Where nothing happened in a step it is 0 there; one that is only partly in the range says nothing. */
function withZeros(m: Metric, q: PanelQuery, range: Range): Metric {
  if (!happens(q)) return m
  const whole = m.times.map((t) => isWhole(t, m.result.data?.interval_seconds ?? 60, range))
  return { ...m, series: m.series.map((s) => ({ ...s, values: s.values.map((v, i) => (whole[i] ? (v ?? 0) : null)) })) }
}

/** The inside of a panel's tile. */
export function PanelBody({ query, view, width, range }: Pick<DashboardPanel, 'query' | 'view' | 'width'> & { range: Range }) {
  const m = withZeros(useMetric(query, range), query, range)
  const traces = query.source === 'traces' ? query : null
  const markers = useDeployMarkers(range, traces?.service, !!traces && (view === 'line' || view === 'bar'))
  if (m.result.isLoading) {
    if (view === 'stat') return <span className="placeholder my-1 h-7 w-28 rounded-md" aria-busy aria-label="Loading" />
    if (view === 'pie') return <span className="placeholder my-10 size-42 rounded-full" aria-busy aria-label="Loading" />
    return view === 'table' || view === 'toplist' ? <Loading rows={5} /> : <ChartSkeleton height={HEIGHT - 34} />
  }
  if (m.result.error && !m.missing) return <p role="alert" className="text-pretty text-error">{m.result.error.message}</p>
  if (!m.series.length) return <p className="text-muted-foreground">Nothing in this time range</p>
  if (view === 'stat') return <Figures m={m} />
  if (view === 'table') return <LinesTable m={m} tall={width === 12} />
  if (view === 'pie') return <div style={GREYS} className={cn('my-auto max-w-md [&_ul]:grid-cols-[minmax(0,1fr)]', width === 3 && '[&_.text-xl]:text-base')}><MetricView query={query} range={range} view="pie" height={width === 3 ? 96 : 168} /></div>
  if (view === 'toplist') return <div className={cn('scrollbar-thin -mr-3 overflow-y-auto pr-3 pb-7', FADES)} style={{ maxHeight: HEIGHT }}><MetricView query={query} range={range} view="toplist" height={0} /></div>
  return <Chart m={m} bars={view === 'bar'} width={width} markers={markers} />
}

/** One large number, or the five largest by name. */
function Figures({ m }: { m: Metric }) {
  const total = m.headline === 'total'
  const valueOf = (s: Metric['series'][number]) => (total ? s.sum : (s.values.findLast(isNum) ?? null))
  // A large number has the room to be written out: 110,515 and not 111K.
  const print = (v: number | null) => (isNum(v) && v >= 10_000 && v < 10_000_000 && m.format(v) === compact(v) ? fmt(Math.round(v)) : m.format(v))
  if (m.series.length === 1)
    return (
      <p className="num -mt-2 flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-semibold tracking-[-0.03em] @max-[11rem]/tile:text-2xl">{print(valueOf(m.series[0]!))}</span>
        {!total && <span className="text-sm text-muted-foreground">latest</span>}
      </p>
    )
  const rows = [...m.series].sort((a, b) => (valueOf(b) ?? -Infinity) - (valueOf(a) ?? -Infinity))
  return (
    <ul className="grid gap-2">
      {rows.slice(0, 5).map((s) => (
        <li key={s.label} className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate" title={s.label}>{s.label}</span>
          <span className="num text-lg font-semibold tracking-[-0.012em]">{print(valueOf(s))}</span>
        </li>
      ))}
      {rows.length > 5 && <li className="text-sm text-muted-foreground">and {rows.length - 5} more</li>}
    </ul>
  )
}

/** Bars standing on each other: the largest is the grey ground, then two darker ones, all others as one, and on top what a level or a status says went wrong. */
const SHADES = ['var(--bar)', 'var(--spark)', 'var(--muted-foreground)', 'var(--fill-hover)']
function stacked(lines: Line[], times: number[]) {
  if (lines.length === 1) return [{ ...lines[0]!, color: lines[0]!.color.replace(/--s\d/, '--bar') }]
  const [plain, telling] = [lines.filter((l) => /--s\d/.test(l.color)), lines.filter((l) => !/--s\d/.test(l.color))]
  const named = plain.slice(0, plain.length > 4 ? 3 : 4)
  const others = plain.slice(named.length)
  const together = others.length ? [{ label: `${others.length} others`, color: '', values: times.map((_, i) => others.reduce<number | null>((n, l) => (l.values[i] == null ? n : (n ?? 0) + l.values[i]!), null)) }] : []
  return [...[...named, ...together].map((l, i) => ({ ...l, color: SHADES[i]! })), ...telling]
}

/** Lines, or bars, over time. How many keys a row holds is a guess. Among many lines those that do not fit are left out, so tiles side by side end together; of a few, each needs its key. */
const KEYS_A_ROW = { 3: 1, 4: 2, 6: 4, 8: 6, 12: 8 }
function Chart({ m, bars, width, markers }: { m: Metric; bars: boolean; width: DashboardPanel['width']; markers: ChartMarker[] }) {
  const slow = bars ? null : slowed(m)
  const lines = linesOf(m, (label) => label === slow?.line.label)
  const ink = inkOf(lines)
  const series = bars ? stacked(lines, m.times) : lines.map((l) => ({ ...l, color: ink(l) }))
  // One row of bars says how many there were at each moment. How many in all is a panel of its own.
  const quiet = bars && series.length === 1
  const many = !bars && series.length > FEW
  const below = quiet ? 18 : series.length === 1 ? 34 : 2 + 24 * Math.min(3, Math.ceil(Math.min(series.length, 6) / KEYS_A_ROW[width]))
  return (
    <div className={cn(quiet && '-mt-4', many && [SIX_KEYS, '@4xl/board:[&>div>div:last-child]:max-h-(--keys) @4xl/board:[&>div>div:last-child]:overflow-hidden'])} style={{ '--keys': `${below}px` } as CSSProperties}>
      <TimeSeries times={m.times} series={series} height={HEIGHT - below} bars={bars} quiet={quiet} sums={m.headline === 'total' && series.length > 1} format={(v) => m.format(v)} markers={markers} />
    </div>
  )
}

/** The parts of a ring in ink and greys, from the largest to the smallest. */
const GREYS = Object.fromEntries([76, 58, 44, 34, 27].map((share, i) => [`--s${i + 2}`, `color-mix(in oklab, var(--foreground) ${share}%, var(--panel))`])) as CSSProperties

/** What each line comes to. A long table scrolls in its tile. A narrow one keeps to the first figures and cuts the names. */
function LinesTable({ m, tall }: { m: Metric; tall: boolean }) {
  const figures = figureColumns(m)
  const by = Object.keys(m.series[0]!.labels).map((k) => (k.includes('.') ? k : `${k[0]!.toUpperCase()}${k.slice(1)}`))
  return (
    <div className={cn('-mt-2 @max-md/tile:[&_:is(th,td):nth-child(n+4)]:hidden @max-[17rem]/tile:[&_:is(th,td):nth-child(3)]:hidden @max-md/tile:[&_td:first-child]:w-full @max-md/tile:[&_td:first-child]:max-w-0 [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-1 [&_thead]:bg-panel [&>div]:max-h-(--h) [&>div]:pb-7', FADES)} style={{ '--h': tall ? '30rem' : `${HEIGHT + 8}px` } as CSSProperties}>
      <DataTable
        rows={linesOf(m)}
        rowKey={(l) => l.label}
        initialSort={{ key: figures[0]!.key, desc: true }}
        columns={[{ key: 'line', header: by.join(', ') || 'Name', cell: (l) => <span className="block max-w-[48ch] truncate" title={l.label}>{l.label}</span>, sort: (l) => l.label }, ...figures]}
      />
    </div>
  )
}
