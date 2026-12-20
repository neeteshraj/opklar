import { useNavigate, useSearch } from '@tanstack/react-router'
import { ChevronDown, LineChart, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, WhereChips } from '@/components/kit'
import { useMetric } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { type MetricInfo, type MetricKeys, useApi } from '@/lib/api'
import { ago, isNum } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

const KIND_LABEL: Record<string, string> = { gauge: 'gauge', updown: 'up-down', counter: 'counter', histogram: 'histogram', summary: 'summary' }

export function MetricsPage() {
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
  const m = useMetric(selected ? { metric: selected.metric, agg, group_by: search.group_by, where: search.where } : null, range)
  const shown = useMemo(() => metrics.filter((x) => x.metric.toLowerCase().includes(filter.toLowerCase())), [metrics, filter])

  const stats = m.series.map((s) => {
    const v = s.values.filter(isNum)
    return { ...s, last: v.at(-1) ?? null, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, min: v.length ? Math.min(...v) : null, max: v.length ? Math.max(...v) : null }
  })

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
                    <span className="text-[11px] text-faint">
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
              </div>
              <Panel
                title={
                  <span className="flex items-baseline gap-2">
                    <span className="num">{selected.metric}</span>
                    <span className="text-[11.5px] font-normal text-faint">{selected.description}</span>
                  </span>
                }
                actions={<span className="text-[11.5px] text-faint">last seen {ago(selected.last_seen)}</span>}
                bodyClassName="p-3"
              >
                <ErrorBox error={m.result.error} />
                {m.result.isLoading ? (
                  <Loading rows={6} />
                ) : m.series.length === 0 ? (
                  <Empty icon={<LineChart className="size-5" />} title="No points in this range">Widen the time range or remove a filter.</Empty>
                ) : (
                  <TimeSeries times={m.times} series={m.series} height={300} format={(v) => m.format(v)} />
                )}
                {m.result.data?.truncated && <p className="mt-2 text-[11.5px] text-faint">Showing the 30 largest series. Filter or group by fewer keys to see the rest.</p>}
              </Panel>
              <Panel title="Series" bodyClassName="p-1">
                <DataTable
                  rows={stats}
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
              </Panel>
            </>
          ) : null}
        </div>
      </div>
    </>
  )
}

function GroupBy({ keys, value, onChange }: { keys: MetricKeys['keys']; value: string[]; onChange: (v: string[]) => void }) {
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
