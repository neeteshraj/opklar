import { ChevronDown, LineChart } from '@/components/icons'
import { type ChartMarker, type ChartSeries, TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, ChartSkeleton, Loading, seriesColor } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ApiError, isShare, type MetricKeys, type MetricPanelQuery, type MetricResult, type PanelQuery, type PanelView, type Params, useApi } from '@/lib/api'
import { isNum, LEVEL_COLOR, metricFormat } from '@/lib/format'
import { iso } from '@/lib/time'

export type MetricQuery = { metric: string; agg?: string; group_by?: string[]; where?: string[]; service?: string[] }
/** A panel's query: a stored PanelQuery, or a metric query (without a source) as pages build them. */
export type AnyQuery = PanelQuery | MetricQuery

const isMetric = (q: AnyQuery): q is MetricQuery | MetricPanelQuery => !('source' in q) || q.source === 'metrics'

/** The endpoint and parameters that answer a query; every source answers with the same series shape. */
function requestOf(q: AnyQuery): { path: string; params: Params } {
  if (isMetric(q)) return { path: `/v1/metrics/${encodeURIComponent(q.metric)}/query`, params: { agg: q.agg, group_by: q.group_by, where: q.where, service: 'service' in q ? q.service : undefined } }
  if (q.source === 'traces') return { path: '/v1/traces/series', params: { measure: q.measure, service: q.service, operation: q.operation, group_by: q.group_by, kind: q.kind, where: q.where, step: q.step } }
  if (q.source === 'logs') return { path: '/v1/logs/series', params: { measure: q.measure, service: q.service, level: q.level, q: q.q, group_by: q.group_by, where: q.where } }
  if (q.source === 'profiles') return { path: '/v1/profiles/series', params: { service: q.service, type: q.type, function: q.function, measure: q.measure } }
  if (q.source === 'uptime') return { path: '/v1/uptime/series', params: { measure: q.measure, stat: q.stat, check: q.check, tag: q.tag, group_by: q.group_by } }
  if (q.source === 'replays') return { path: '/v1/replays/series', params: { measure: q.measure, kind: q.kind, page: q.page, element: q.element, service: q.service, release: q.release, min_visits: q.min_visits, group_by: q.group_by, step: q.step } }
  if (q.source === 'vitals') return { path: '/v1/web-vitals/series', params: { metric: q.metric, stat: q.stat, page: q.page, device: q.device, host: q.host, group_by: q.group_by } }
  return { path: '/v1/exceptions/series', params: { measure: q.measure, service: q.service, type: q.type, fingerprint: q.fingerprint, origin: q.origin, group_by: q.group_by } }
}

/** What an uptime query measures, in words. */
export const UPTIME_LABEL: Record<string, string> = { duration_ms: 'time taken', failed_share: 'failed checks', lcp_ms: 'LCP', ttfb_ms: 'TTFB', load_ms: 'load time', cls: 'CLS' }
const MEASURE_LABEL: Record<string, string> = { rate: 'requests/s', errors: 'errors/s', error_rate: 'error rate', count: 'logs' }
/** A name for what a query shows, for legends and empty states. */
export function queryLabel(q: AnyQuery) {
  if (isMetric(q)) return q.metric
  if (q.source === 'traces') return `${MEASURE_LABEL[q.measure] ?? `${q.measure} latency`}${q.service?.length ? ` · ${q.service.join(', ')}` : ''}${q.operation ? ` · ${q.operation}` : ''}`
  if (q.source === 'profiles') return q.function ? `${q.measure === 'value' ? q.type ?? 'cpu' : `${q.measure === 'self_share' ? 'own ' : ''}share of ${q.type ?? 'cpu'}`} · ${q.function}` : `${q.type ?? 'cpu'} · ${q.service}`
  if (q.source === 'uptime') return `${UPTIME_LABEL[q.measure]}${q.measure === 'failed_share' ? '' : ` ${q.stat ?? 'avg'}`}${q.tag ? ` · ${q.tag}` : q.check?.length ? ` · ${q.check.length} ${q.check.length === 1 ? 'check' : 'checks'}` : ''}`
  if (isShare(q) && q.source === 'replays') return `${q.measure === 'error_free' ? 'visits' : 'people'} free of errors${q.service?.length ? ` · ${q.service.join(', ')}` : ''}${q.release ? ` · ${q.release}` : ''}`
  if (q.source === 'replays') {
    const clicks = q.kind ? `${q.kind} clicks` : 'rage and dead clicks'
    return `${q.measure === 'sessions' ? `sessions with ${clicks}` : clicks}${q.element ? ` · ${q.element}` : ''}${q.page ? ` · ${q.page}` : ''}`
  }
  if (q.source === 'vitals') return `${q.stat === 'poor_share' ? `poor ${q.metric} visits` : `${q.stat ?? 'p75'} ${q.metric}`}${q.page ? ` · ${q.page}` : ''}${q.device ? ` · ${q.device}` : ''}`
  if (q.source === 'exceptions')
    return `${q.measure === 'rate' ? 'exceptions/s' : 'exceptions'}${q.type ? ` · ${q.type}` : ''}${q.service?.length ? ` · ${q.service.join(', ')}` : ''}${q.origin ? ' · where they started' : ''}`
  return `${q.measure === 'rate' ? 'logs/s' : 'logs'}${q.level?.length ? ` · ${q.level.join(', ')}` : ''}${q.service?.length ? ` · ${q.service.join(', ')}` : ''}${q.q ? ` · "${q.q}"` : ''}`
}

/** A rule's query for its chart. A share is judged over the whole window, so each point is one: finer ones may have too few visits for a figure. */
export const asJudged = (q: PanelQuery, c?: { window_minutes: number }): PanelQuery => (c && q.source === 'replays' && isShare(q) ? { ...q, step: c.window_minutes * 60 } : q)

const COUNTED = new Set(['rate', 'increase', 'count', 'errors', 'error_rate'])
const TOTALLED = new Set(['count', 'increase'])

/**
 * Series split only by log level keep the level colours used everywhere else. Services keep distinct
 * series colours here: their hashed colours collide, and lines must be told apart.
 */
function colorOf(labels: Record<string, string>, i: number) {
  const keys = Object.keys(labels)
  if (keys.length === 1 && keys[0] === 'level') return LEVEL_COLOR[labels.level!] ?? seriesColor(i)
  return seriesColor(i)
}

/** One query over the page's time range, laid out on a full time axis: a missing point is a gap. */
export function useMetric(q: AnyQuery | null, range: { from: number; to: number }) {
  const request = q ? requestOf(q) : null
  const result = useApi<MetricResult>(request?.path ?? null, { from: iso(range.from), to: iso(range.to), ...request?.params }, { refetchInterval: 30_000 })
  const step = result.data?.interval_seconds ?? 60
  const times: number[] = []
  for (let t = Math.floor(range.from / 1000 / step) * step; t < range.to / 1000; t += step) times.push(t)
  const agg = result.data?.agg ?? (q && isMetric(q) ? q.agg : undefined) ?? ''
  const unit = result.data?.unit ?? ''
  // Counts and rates in a bucket that is still filling read low, and would show a false drop: leave it out.
  const grows = COUNTED.has(agg) || unit.endsWith('/s') || (!!q && !isMetric(q))
  // Likewise the first bucket when the window starts part-way into it: it holds only part of its time.
  const filling = (t: number) => grows && ((t + step) * 1000 > Date.now() || t * 1000 < range.from)
  const series: (ChartSeries & { labels: Record<string, string>; sum: number })[] = (result.data?.series ?? []).map((s, i) => {
    const byTime = new Map(s.points)
    return {
      labels: s.labels,
      label: Object.values(s.labels).join(' · ') || (q ? queryLabel(q) : ''),
      color: colorOf(s.labels, i),
      values: times.map((t) => (filling(t) ? null : (byTime.get(t) ?? null))),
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

/** One metric query drawn as a line chart, a single number, or a table of series. */
/** Deploys in the range as chart markers: all of them, or only those of `services`. Red when judged worse. */
export function useDeployMarkers(range: { from: number; to: number }, services?: string[], enabled = true): ChartMarker[] {
  // One request per range, shared by every chart on the page; filtered here.
  const { data } = useApi<{ deployments: { service: string; version: string; at: string; verdict: { verdict: string } | null }[] }>(
    enabled ? '/v1/deployments' : null,
    { from: iso(range.from), to: iso(range.to) },
    { staleTime: 60_000 },
  )
  if (!enabled) return []
  return (data?.deployments ?? [])
    .filter((d) => !services?.length || services.includes(d.service))
    .map((d) => ({ at: Date.parse(d.at) / 1000, label: `${services?.length === 1 ? '' : `${d.service} `}${d.version} deployed${d.verdict?.verdict === 'worse' ? ', made it worse' : ''}`, bad: d.verdict?.verdict === 'worse' }))
}

export function MetricView({
  query,
  range,
  view = 'line',
  height = 180,
  empty,
  threshold,
}: { query: AnyQuery; range: { from: number; to: number }; view?: PanelView; height?: number; empty?: string; threshold?: number }) {
  const m = useMetric(query, range)
  const traces = 'source' in query && query.source === 'traces' ? query : null
  const markers = useDeployMarkers(range, traces?.service, !!traces)
  if (m.result.isLoading) return view === 'table' ? <Loading rows={4} /> : <ChartSkeleton height={height} />
  if (m.missing || (m.result.data && m.series.length === 0))
    return <Empty icon={<LineChart className="size-5" />} title={`No ${queryLabel(query)} data`}>{empty ?? 'Nothing reported in this time range.'}</Empty>
  if (m.result.error) return <ErrorBox error={m.result.error} />
  if (view === 'table') return <SeriesTable m={m} />
  if (view === 'stat') return <Stat m={m} height={height} />
  if (view === 'pie') return <Donut m={m} height={height} />
  if (view === 'toplist') return <TopList m={m} height={height} />
  if (view === 'bar') return <TimeSeries times={m.times} series={m.series} height={height} bars format={(v) => m.format(v)} markers={markers} />
  const series = threshold === undefined ? m.series : [...m.series, { label: 'threshold', color: 'var(--error)', dashed: true, values: m.times.map(() => threshold), labels: {} }]
  return <TimeSeries times={m.times} series={series} height={height} format={(v) => m.format(v)} markers={markers} />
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
  const caption = m.headline === 'total' ? 'total in this range' : 'latest'
  if (rows.length === 1)
    return (
      <div className="grid place-items-center content-center gap-2" style={{ minHeight: Math.min(height, 140) }}>
        <span className="num text-[34px] leading-none font-medium tracking-tight">{m.format(value(rows[0]!))}</span>
        <span className="text-[11px] text-faint">{caption}</span>
      </div>
    )
  return (
    <ul className="grid gap-1 py-1" style={{ minHeight: Math.min(height, 140) }}>
      {rows.slice(0, 5).map((r) => (
        <li key={r.label} className="flex items-baseline justify-between gap-3 text-[12.5px]">
          <span className="inline-flex min-w-0 items-center gap-2 text-muted-foreground">
            <span className="size-2 shrink-0 rounded-[2px]" style={{ background: r.color }} />
            <span className="num truncate">{r.label}</span>
          </span>
          <span className="num text-[15px] font-medium">{m.format(value(r))}</span>
        </li>
      ))}
      <li className="text-[11px] text-faint">{rows.length > 5 ? `and ${rows.length - 5} more · ` : ''}{caption}</li>
    </ul>
  )
}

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
  const slices = other > 0 ? [...top, { label: 'other', color: 'var(--faint)', value: other }] : top
  const total = slices.reduce((n, r) => n + r.value, 0)
  if (total === 0) return <Empty title="Nothing to share out" />
  const size = Math.min(height, 168)
  const r = 15.915 // A circle of circumference 100, so each slice's length is its percentage.
  let start = 0
  return (
    <div className="flex items-center gap-5 py-1" style={{ minHeight: size }}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 42 42" className="size-full -rotate-90" role="img" aria-label="Share of each group">
          <circle cx="21" cy="21" r={r} fill="none" stroke="var(--secondary)" strokeWidth="5" />
          {slices.map((s) => {
            const pct = (s.value / total) * 100
            const el = <circle key={s.label} cx="21" cy="21" r={r} fill="none" stroke={s.color} strokeWidth="5" strokeDasharray={`${Math.max(0, pct - 0.6)} ${100 - Math.max(0, pct - 0.6)}`} strokeDashoffset={-start} />
            start += pct
            return el
          })}
        </svg>
        <div className="absolute inset-0 grid place-items-center content-center text-center">
          <span className="num text-[17px] font-medium">{m.format(total)}</span>
          <span className="text-[10.5px] text-faint">{m.headline === 'total' ? 'total' : 'combined'}</span>
        </div>
      </div>
      <ul className="grid min-w-0 flex-1 gap-1.5 text-[12px]">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-[2px]" style={{ background: s.color }} />
            <span className="num min-w-0 flex-1 truncate text-muted-foreground" title={s.label}>{s.label}</span>
            <span className="num text-faint">{Math.round((s.value / total) * 100)}%</span>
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
    <ol className="grid content-start gap-2 py-1" style={{ minHeight: Math.min(height, 140) }}>
      {rows.map((r, i) => (
        <li key={r.label} className="grid gap-1">
          <div className="flex items-baseline gap-2 text-[12px]">
            <span className="num w-4 shrink-0 text-faint">{i + 1}</span>
            <span className="num min-w-0 flex-1 truncate text-muted-foreground" title={r.label}>{r.label}</span>
            <span className="num font-medium">{m.format(r.value)}</span>
          </div>
          <div className="ml-6 h-1.5 overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: r.color }} />
          </div>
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
          cell: (r) => (
            <span className="inline-flex items-center gap-2">
              <span className="size-2 rounded-[2px]" style={{ background: r.color }} />
              <span className="num">{r.label}</span>
            </span>
          ),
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
        <Button variant="outline" size="sm" className="h-8 gap-1.5 rounded-md text-[12px] font-normal">
          <span className="text-muted-foreground">Group by</span>
          <span className="num">{value.length ? value.join(', ') : 'nothing'}</span>
          <ChevronDown className="size-3 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-64 overflow-y-auto">
        {sections.map((s, i) =>
          s.items.length ? (
            <div key={s.label}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="text-[11px] text-faint uppercase">{s.label}</DropdownMenuLabel>
              {s.items.map((k) => (
                <DropdownMenuCheckboxItem
                  key={k.key}
                  className="num text-[12px]"
                  checked={value.includes(k.key)}
                  disabled={!value.includes(k.key) && value.length >= 4}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(on) => onChange(on ? [...value, k.key] : value.filter((v) => v !== k.key))}
                >
                  <span className="flex-1 truncate">{k.key}</span>
                  <span className="text-[11px] text-faint">{k.values.length}{k.values.length >= 25 && '+'}</span>
                </DropdownMenuCheckboxItem>
              ))}
            </div>
          ) : null,
        )}
        {value.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-[12px]" onSelect={() => onChange([])}>
              Clear grouping
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
