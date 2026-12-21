import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { BellRing, LineChart, Search } from '@/components/icons'
import { useMemo, useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { AddToDashboard } from '@/components/add-to-dashboard'
import { Empty, ErrorBox, Loading, Panel, Segmented, WhereChips } from '@/components/kit'
import { GroupBy, SeriesTable, useMetric } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { type MetricInfo, type MetricKeys, useApi } from '@/lib/api'
import { useCan } from '@/lib/session'
import { ago } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { metricArea } from '@/lib/protocol'

const KIND_LABEL: Record<string, string> = { gauge: 'gauge', updown: 'up-down', counter: 'counter', histogram: 'histogram', summary: 'summary' }

export function MetricsPage() {
  const canEdit = useCan('alerts:write')
  const search = useSearch({ from: '/metrics' })
  const navigate = useNavigate({ from: '/metrics' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange()
  const [filter, setFilter] = useState('')
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  const metrics = catalog.data?.metrics ?? []
  const selected = metrics.find((m) => m.metric === search.metric) ?? metrics[0]
  const agg = selected && search.agg && selected.aggregations.includes(search.agg) ? search.agg : selected?.aggregations[0]
  const keys = useApi<MetricKeys>(selected ? `/v1/metrics/${encodeURIComponent(selected.metric)}/attributes` : null, { from: iso(range.from), to: iso(range.to) })
  const query = selected ? { metric: selected.metric, agg, group_by: search.group_by, where: search.where } : null
  const m = useMetric(query, range)
  // The same span of time just before, drawn dashed under the current one.
  const span = range.to - range.from
  const before = useMetric(search.compare ? query : null, { from: range.from - span, to: range.to - span })
  const overlay = search.compare && m.series.length <= 6
    ? before.series.map((b) => {
        const now = m.series.find((s) => s.label === b.label)
        // Lined up bucket for bucket: the n-th bucket before against the n-th now.
        return { ...b, label: `${b.label} (period before)`, color: now?.color ?? b.color, dashed: true, values: m.times.map((_, i) => b.values[i] ?? null) }
      })
    : []
  const shown = useMemo(() => metrics.filter((x) => x.metric.toLowerCase().includes(filter.toLowerCase())), [metrics, filter])

  return (
    <>
      <PageBar title="Metrics">
        <TimeRangePicker />
      </PageBar>
      <div className="flex min-h-[calc(100svh-48px)]">
        <aside aria-label="Metrics" className="flex w-[272px] shrink-0 flex-col border-r bg-panel">
          <div className="relative border-b p-2">
            <Search className="pointer-events-none absolute top-1/2 left-4.5 size-3.5 -translate-y-1/2 text-faint" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a metric" aria-label="Find a metric" className="num h-8 rounded-md pl-8 text-[12px]" />
          </div>
          {catalog.isLoading ? (
            <Loading rows={10} />
          ) : (
            <ul className="flex-1 overflow-y-auto p-1">
              {shown.map((x) => (
                <li key={x.metric}>
                  <button
                    type="button"
                    aria-current={x.metric === selected?.metric}
                    onClick={() => set({ metric: x.metric, agg: undefined, group_by: undefined })}
                    className={cn('flex w-full flex-col gap-0.5 rounded-[3px] px-2 py-1.5 text-left hover:bg-row-hover', x.metric === selected?.metric && 'bg-accent text-accent-foreground')}
                  >
                    <span className="num truncate text-[12px]">{x.metric}</span>
                    <span className="flex items-center gap-1.5 text-[11px] text-faint">
                      {metricArea(x.metric) && <span className="rounded-[3px] bg-secondary px-1 text-[10px] text-muted-foreground">{metricArea(x.metric)}</span>}
                      {KIND_LABEL[x.kind]}
                      {x.unit && ` · ${x.unit}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <ErrorBox error={catalog.error} />
          {!catalog.isLoading && !selected ? (
            <Empty icon={<LineChart className="size-5" />} title="No metrics yet">
              Send OTLP metrics to /v1/metrics on the ingestion API (HTTP or gRPC). Gauges, sums, histograms and summaries are all kept.
            </Empty>
          ) : selected ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented label="Aggregation" value={agg ?? ''} onChange={(a) => set({ agg: a })} options={selected.aggregations.map((a) => ({ value: a, label: a }))} />
                <GroupBy keys={keys.data?.keys ?? []} value={search.group_by ?? []} onChange={(g) => set({ group_by: g.length ? g : undefined })} />
                <WhereChips where={search.where ?? []} onChange={(w) => set({ where: w.length ? w : undefined })} />
                <label className="ml-auto flex items-center gap-2 text-[12px] text-muted-foreground">
                  <Checkbox checked={!!search.compare} onCheckedChange={(on) => set({ compare: on === true || undefined })} />
                  Compare with the period before
                </label>
              </div>
              <Panel
                title={
                  <span className="flex items-baseline gap-2">
                    <span className="num">{selected.metric}</span>
                    <span className="text-[11.5px] font-normal text-faint">{selected.description}</span>
                  </span>
                }
                actions={
                  <span className="flex items-center gap-3">
                    <span className="text-[11.5px] text-faint">last seen {ago(selected.last_seen)}</span>
                    {canEdit && <Button asChild variant="outline" size="sm" className="h-6 gap-1.5 rounded-md px-2 text-[11.5px] font-normal">
                      <Link to="/alerts" search={{ create: true, metric: selected.metric, agg, group_by: search.group_by, where: search.where }}>
                        <BellRing className="size-3.5" /> Create alert
                      </Link>
                    </Button>}
                    <AddToDashboard panel={{ title: selected.metric, view: 'line', width: 6, query: { source: 'metrics', metric: selected.metric, agg, group_by: search.group_by, where: search.where } }} />
                  </span>
                }
                bodyClassName="p-3"
              >
                <ErrorBox error={m.result.error} />
                {m.result.isLoading ? (
                  <Loading rows={6} />
                ) : m.series.length === 0 ? (
                  <Empty icon={<LineChart className="size-5" />} title="No points in this range">Widen the time range or remove a filter.</Empty>
                ) : (
                  <TimeSeries times={m.times} series={[...m.series, ...overlay]} height={300} format={(v) => m.format(v)} />
                )}
                {m.result.data?.truncated && <p className="mt-2 text-[11.5px] text-faint">Showing the 30 largest series. Filter or group by fewer keys to see the rest.</p>}
              </Panel>
              <Panel title="Series" bodyClassName="p-1">
                <SeriesTable m={m} />
              </Panel>
            </>
          ) : null}
        </div>
      </div>
    </>
  )
}
