import { ChevronDown, LineChart } from '@/components/icons'
import { type ChartMarker, type ChartSeries, TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, ChartSkeleton, Loading, seriesColor } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ApiError, type MetricKeys, type MetricResult, type PanelView, useApi } from '@/lib/api'
import { isNum, LEVEL_COLOR, metricFormat } from '@/lib/format'
import { type AnyQuery, isMetric, queryLabel, requestOf } from '@/lib/query'
import { iso, isWhole, stepsOf } from '@/lib/time'

const COUNTED = new Set(['rate', 'increase', 'count', 'errors', 'error_rate'])
const TOTALLED = new Set(['count', 'increase'])

/** Series split by log level or by HTTP status say with their colour what went wrong; all others are only told apart. */
function colorOf(labels: Record<string, string>, i: number) {
  const [[key, value] = ['', ''], ...more] = Object.entries(labels)
  if (!more.length && key === 'level') return LEVEL_COLOR[value] ?? seriesColor(i)
  if (!more.length && /status_code$/.test(key) && /^[45]\d\d$/.test(value)) return value < '500' ? 'var(--amber)' : 'var(--red)'
  return seriesColor(i)
}

/** One query over the page's time range, laid out on a full time axis: a missing point is a gap. */
export function useMetric(q: AnyQuery | null, range: { from: number; to: number }) {
  const request = q ? requestOf(q) : null
  const result = useApi<MetricResult>(request?.path ?? null, { from: iso(range.from), to: iso(range.to), ...request?.params }, { refetchInterval: 30_000 })
  const step = result.data?.interval_seconds ?? 60
  const times = stepsOf(range, step)
  const agg = result.data?.agg ?? (q && isMetric(q) ? q.agg : undefined) ?? ''
  const unit = result.data?.unit ?? ''
  // What is counted reads low in a step that is cut off or still filling. A level, such as memory in use, does not.
  const grows = COUNTED.has(agg) || unit.endsWith('/s') || (!!q && !isMetric(q))
  const series: (ChartSeries & { labels: Record<string, string>; sum: number })[] = (result.data?.series ?? []).map((s, i) => {
    const byTime = new Map(s.points)
    return {
      labels: s.labels,
      label: Object.values(s.labels).join(', ') || (q ? queryLabel(q) : ''),
      color: colorOf(s.labels, i),
      values: times.map((t) => (grows && !isWhole(t, step, range) ? null : (byTime.get(t) ?? null))),
      // Totals keep the bucket still filling: what it holds so far did happen.
      sum: s.points.reduce((n, [t, v]) => (t >= (times[0] ?? 0) && v !== null ? n + v : n), 0),
    }
  })
  const format = metricFormat(unit, agg)
  const missing = result.error instanceof ApiError && result.error.status === 404
  // A single number: the total over the range for counts, else the latest complete value.
  const headline: 'total' | 'latest' = TOTALLED.has(agg) ? 'total' : 'latest'
  return { result, times, series, format, missing, headline }
}

type Metric = ReturnType<typeof useMetric>

/** Deploys in the range as chart markers: all of them, or only those of `services`. Red when judged worse. */
export function useDeployMarkers(range: { from: number; to: number }, services?: string[], enabled = true): ChartMarker[] {
  // One request per range, shared by every chart on the page; filtered here.
  const { data } = useApi<{ deployments: { service: string; version: string; at: string; back?: true; verdict: { verdict: string } | null }[] }>(
    enabled ? '/v1/deployments' : null,
    { from: iso(range.from), to: iso(range.to) },
    { staleTime: 60_000 },
  )
  if (!enabled) return []
  return (data?.deployments ?? [])
    .filter((d) => !services?.length || services.includes(d.service))
    .map((d) => ({ at: Date.parse(d.at) / 1000, label: `${d.back ? 'back to ' : ''}${d.service} ${d.version}`, bad: d.verdict?.verdict === 'worse' }))
}

/** One query drawn as lines, bars, a single number, a ring, a ranking or a table. */
export function MetricView({
  query,
  range,
  view = 'line',
  height = 180,
  empty,
  limit,
}: { query: AnyQuery; range: { from: number; to: number }; view?: PanelView; height?: number; empty?: string; limit?: { value: number; label: string; below?: boolean } }) {
  const m = useMetric(query, range)
  const traces = 'source' in query && query.source === 'traces' ? query : null
  const markers = useDeployMarkers(range, traces?.service, !!traces)
  if (m.result.isLoading) return view === 'table' ? <Loading rows={4} /> : <ChartSkeleton height={height} />
  if (m.missing || (m.result.data && m.series.length === 0))
    return <Empty icon={<LineChart />} title={`No ${queryLabel(query)} data`}>{empty ?? 'Nothing reported in this time range.'}</Empty>
  if (m.result.error) return <ErrorBox error={m.result.error} />
  if (view === 'table') return <SeriesTable m={m} />
  if (view === 'stat') return <Stat m={m} height={height} />
  if (view === 'pie') return <Donut m={m} height={height} />
  if (view === 'toplist') return <TopList m={m} height={height} />
  if (view === 'bar') return <TimeSeries times={m.times} series={m.series} height={height} bars sums={'measure' in query && query.measure === 'count'} format={(v) => m.format(v)} markers={markers} />
  return <TimeSeries times={m.times} series={m.series} height={height} format={(v) => m.format(v)} markers={markers} limit={limit} />
}
export const MetricChart = MetricView

const summarise = (m: Metric) =>
  m.series.map((s) => {
    const v = s.values.filter(isNum)
    return { ...s, last: v.at(-1) ?? null, total: s.sum, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, min: v.length ? Math.min(...v) : null, max: v.length ? Math.max(...v) : null }
  })

/** The latest value: one large number, or the largest few series when the query is grouped. */
function Stat({ m, height }: { m: Metric; height: number }) {
  const value = (r: ReturnType<typeof summarise>[number]) => (m.headline === 'total' ? r.total : r.last)
  const rows = summarise(m).sort((a, b) => (value(b) ?? -Infinity) - (value(a) ?? -Infinity))
  const caption = m.headline === 'total' ? 'in this range' : 'latest'
  if (rows.length === 1)
    return (
      <p className="num flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-semibold tracking-[-0.03em]">{m.format(value(rows[0]!))}</span>
        <span className="text-sm text-muted-foreground">{caption}</span>
      </p>
    )
  return (
    <ul className="grid content-start gap-2" style={{ minHeight: Math.min(height, 140) }}>
      {rows.slice(0, 5).map((r) => (
        <li key={r.label} className="flex items-baseline justify-between gap-3">
          <Key color={r.color} label={r.label} />
          <span className="num text-lg font-semibold tracking-[-0.012em]">{m.format(value(r))}</span>
        </li>
      ))}
      <li className="text-sm text-muted-foreground">{rows.length > 5 ? `and ${rows.length - 5} more, ` : ''}{caption}</li>
    </ul>
  )
}

/** The colour of a series and its name. */
const Key = ({ color, label }: { color: string; label: string }) => (
  <span className="inline-flex min-w-0 items-center gap-2" title={label}>
    <span className="size-[9px] shrink-0 rounded-full" style={{ background: color }} />
    <span className="truncate">{label}</span>
  </span>
)

// One figure per series for the share and ranking views: the total over the range for counts, else the mean.
const figures = (m: Metric) => {
  const rows = summarise(m).map((r) => ({ label: r.label, color: r.color, value: (m.headline === 'total' ? r.total : r.avg) ?? 0 }))
  return rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value)
}

/** Each group's share of the whole, as a ring: the largest six, the rest together as "other". */
function Donut({ m, height }: { m: Metric; height: number }) {
  const all = figures(m)
  const top = all.slice(0, 6)
  const other = all.slice(6).reduce((n, r) => n + r.value, 0)
  const slices = other > 0 ? [...top, { label: 'other', color: 'var(--bar)', value: other }] : top
  const total = slices.reduce((n, r) => n + r.value, 0)
  if (total === 0) return <Empty title="Nothing to share out" />
  const size = Math.min(height, 168)
  const r = 15.915 // A circle of circumference 100, so each slice's length is its percentage.
  let start = 0
  return (
    <div className="flex items-center gap-5 py-1" style={{ minHeight: size }}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 42 42" className="size-full -rotate-90" role="img" aria-label="Share of each group">
          <circle cx="21" cy="21" r={r} fill="none" stroke="var(--fill)" strokeWidth="5" />
          {slices.map((s) => {
            const pct = (s.value / total) * 100
            const el = <circle key={s.label} cx="21" cy="21" r={r} fill="none" stroke={s.color} strokeWidth="5" strokeDasharray={`${Math.max(0, pct - 0.6)} ${100 - Math.max(0, pct - 0.6)}`} strokeDashoffset={-start} />
            start += pct
            return el
          })}
        </svg>
        <div className="absolute inset-0 grid place-items-center content-center text-center">
          <span className="num text-xl font-semibold tracking-[-0.02em]">{m.format(total)}</span>
          <span className="text-xs text-muted-foreground">{m.headline === 'total' ? 'total' : 'together'}</span>
        </div>
      </div>
      <ul className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1.5 text-sm">
        {slices.map((s) => (
          <li key={s.label} className="flex items-baseline justify-between gap-3">
            <Key color={s.color} label={s.label} />
            <span className="num text-muted-foreground">{Math.round((s.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Groups ranked by their figure, as bars against the largest. */
function TopList({ m, height }: { m: Metric; height: number }) {
  const rows = figures(m).slice(0, 10)
  const max = rows[0]?.value ?? 1
  return (
    <ol className="grid content-start gap-3" style={{ minHeight: Math.min(height, 140) }}>
      {rows.map((r) => (
        <li key={r.label} className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate" title={r.label}>{r.label}</span>
            <span className="num text-sm text-muted-foreground">{m.format(r.value)}</span>
          </div>
          <span className="h-2 min-w-1 rounded-full bg-foreground" style={{ width: `${(r.value / max) * 100}%` }} />
        </li>
      ))}
    </ol>
  )
}

/** Each series' last, average, smallest and largest value over the range. */
export function SeriesTable({ m }: { m: Metric }) {
  return (
    <DataTable
      rows={summarise(m)}
      rowKey={(r) => r.label}
      initialSort={{ key: 'last', desc: true }}
      columns={[
        {
          key: 'series',
          header: 'Series',
          cell: (r) => <Key color={r.color} label={r.label} />,
          sort: (r) => r.label,
        },
        { key: 'last', header: 'Last', align: 'right', cell: (r) => m.format(r.last), sort: (r) => r.last ?? -Infinity },
        { key: 'avg', header: 'Avg', align: 'right', cell: (r) => m.format(r.avg), sort: (r) => r.avg ?? -Infinity },
        { key: 'min', header: 'Min', align: 'right', cell: (r) => m.format(r.min), sort: (r) => r.min ?? -Infinity },
        { key: 'max', header: 'Max', align: 'right', cell: (r) => m.format(r.max), sort: (r) => r.max ?? -Infinity },
      ]}
    />
  )
}

/** Picks up to four attribute or resource keys to split a metric by. */
export function GroupBy({ keys, value, onChange }: { keys: MetricKeys['keys']; value: string[]; onChange: (v: string[]) => void }) {
  const sections = [
    { label: 'Attributes', items: keys.filter((k) => k.source !== 'resource') },
    { label: 'Resource', items: keys.filter((k) => k.source === 'resource') },
  ]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <span className="text-muted-foreground">Group by</span>
          {value.length ? value.join(', ') : 'nothing'}
          <ChevronDown className="size-3 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-64 overflow-y-auto">
        {sections.map((s, i) =>
          s.items.length ? (
            <div key={s.label}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel>{s.label}</DropdownMenuLabel>
              {s.items.map((k) => (
                <DropdownMenuCheckboxItem
                  key={k.key}
                  checked={value.includes(k.key)}
                  disabled={!value.includes(k.key) && value.length >= 4}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(on) => onChange(on ? [...value, k.key] : value.filter((v) => v !== k.key))}
                >
                  <span className="flex-1 truncate">{k.key}</span>
                  <span className="num text-xs text-muted-foreground">{k.values.length}{k.values.length >= 25 && '+'}</span>
                </DropdownMenuCheckboxItem>
              ))}
            </div>
          ) : null,
        )}
        {value.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])}>
              Clear grouping
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
