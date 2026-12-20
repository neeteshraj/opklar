import { ChevronDown, LineChart } from 'lucide-react'
import { type ChartSeries, TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, Loading, seriesColor } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ApiError, type MetricKeys, type MetricResult, type PanelView, useApi } from '@/lib/api'
import { isNum, metricFormat } from '@/lib/format'
import { iso } from '@/lib/time'

export type MetricQuery = { metric: string; agg?: string; group_by?: string[]; where?: string[]; service?: string[] }

/** One metric query over the page's time range, laid out on a full time axis: a missing point is a gap. */
export function useMetric(q: MetricQuery | null, range: { from: number; to: number }) {
  const result = useApi<MetricResult>(
    q ? `/v1/metrics/${encodeURIComponent(q.metric)}/query` : null,
    { from: iso(range.from), to: iso(range.to), agg: q?.agg, group_by: q?.group_by, where: q?.where, service: q?.service },
    { refetchInterval: 30_000 },
  )
  const step = result.data?.interval_seconds ?? 60
  const times: number[] = []
  for (let t = Math.floor(range.from / 1000 / step) * step; t < range.to / 1000; t += step) times.push(t)
  const series: (ChartSeries & { labels: Record<string, string> })[] = (result.data?.series ?? []).map((s, i) => {
    const byTime = new Map(s.points)
    return {
      labels: s.labels,
      label: Object.values(s.labels).join(' · ') || (q?.metric ?? ''),
      color: seriesColor(i),
      values: times.map((t) => byTime.get(t) ?? null),
    }
  })
  const format = metricFormat(result.data?.unit ?? '', result.data?.agg ?? q?.agg ?? '')
  const missing = result.error instanceof ApiError && result.error.status === 404
  return { result, times, series, format, missing }
}

type Metric = ReturnType<typeof useMetric>

/** One metric query drawn as a line chart, a single number, or a table of series. */
export function MetricView({
  query,
  range,
  view = 'line',
  height = 180,
  empty,
  threshold,
}: { query: MetricQuery; range: { from: number; to: number }; view?: PanelView; height?: number; empty?: string; threshold?: number }) {
  const m = useMetric(query, range)
  if (m.result.isLoading) return <Loading rows={4} />
  if (m.missing || (m.result.data && m.series.length === 0))
    return <Empty icon={<LineChart className="size-5" />} title={`No ${query.metric} data`}>{empty ?? 'Nothing reported in this time range.'}</Empty>
  if (m.result.error) return <ErrorBox error={m.result.error} />
  if (view === 'table') return <SeriesTable m={m} />
  if (view === 'stat') return <Stat m={m} height={height} />
  const series = threshold === undefined ? m.series : [...m.series, { label: 'threshold', color: 'var(--error)', dashed: true, values: m.times.map(() => threshold), labels: {} }]
  return <TimeSeries times={m.times} series={series} height={height} format={(v) => m.format(v)} />
}
export const MetricChart = MetricView

const summarise = (m: Metric) =>
  m.series.map((s) => {
    const v = s.values.filter(isNum)
    return { ...s, last: v.at(-1) ?? null, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, min: v.length ? Math.min(...v) : null, max: v.length ? Math.max(...v) : null }
  })

/** The latest value: one large number, or the largest few series when the query is grouped. */
function Stat({ m, height }: { m: Metric; height: number }) {
  const rows = summarise(m).sort((a, b) => (b.last ?? -Infinity) - (a.last ?? -Infinity))
  if (rows.length === 1)
    return (
      <div className="grid place-items-center" style={{ minHeight: Math.min(height, 140) }}>
        <span className="num text-[34px] leading-none font-medium tracking-tight">{m.format(rows[0]!.last)}</span>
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
          <span className="num text-[15px] font-medium">{m.format(r.last)}</span>
        </li>
      ))}
      {rows.length > 5 && <li className="text-[11.5px] text-faint">and {rows.length - 5} more</li>}
    </ul>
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
