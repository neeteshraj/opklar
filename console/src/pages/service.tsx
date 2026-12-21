import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, Database, Globe, Star, StarFilled, Waypoints } from '@/components/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { MetricChart, useDeployMarkers, useMetric } from '@/components/metric-chart'
import { DataTable, Empty, ErrorBox, errorTone, Loading, Panel, Segmented, ServiceName, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, type Dependencies, type ServiceDetail, useApi } from '@/lib/api'
import { apdexOf, compact, duration, percent, rate } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { ExceptionsTab, LogsTab, VersionsTab } from './service-tabs'
import { ProtocolBadge } from '@/components/protocol-badge'

export function ServicePage() {
  const { service } = useParams({ from: '/services/$service' })
  const search = useSearch({ from: '/services/$service' })
  const navigate = useNavigate({ from: '/services/$service' })
  const range = useTimeRange('1h', '7d')
  const window = { from: iso(range.from), to: iso(range.to) }
  const deploys = useDeployMarkers(range, [service])
  const tab = search.tab ?? 'overview'
  const detail = useApi<ServiceDetail>(`/v1/services/${encodeURIComponent(service)}`, window, { refetchInterval: 30_000 })
  const deps = useApi<Dependencies>(tab === 'dependencies' ? `/v1/services/${encodeURIComponent(service)}/dependencies` : null, window)

  // The API returns only buckets that had spans. An idle minute is zero requests and zero errors, and a
  // gap in latency, not a straight line drawn across it.
  const step = detail.data?.interval_seconds ?? 60
  const byTime = new Map((detail.data?.series ?? []).map((p) => [Date.parse(p.time) / 1000, p]))
  const times: number[] = []
  for (let t = Math.floor(range.from / 1000 / step) * step; t < range.to / 1000; t += step) times.push(t)
  const series = times.map((t) => byTime.get(t) ?? { time: '', apdex: null, rate_per_second: 0, error_rate: 0, p50_ms: null, p95_ms: null, p99_ms: null })
  // The bucket still filling holds a handful of requests: a false drop in the rate and noise in the rest.
  // Whole buckets only: the one still filling and one the window starts part-way into both read low.
  const settled = (i: number) => (times[i]! + step) * 1000 <= range.to && times[i]! * 1000 >= range.from
  const chart = <T,>(get: (p: (typeof series)[number]) => T) => series.map((p, i) => (settled(i) ? get(p) : null))
  const ops = detail.data?.operations ?? []
  // The figures up top use the same requests as the charts (what callers see), not every span recorded.
  const totalCalls = series.reduce((n, p) => n + p.rate_per_second * step, 0)
  const totalErrors = series.reduce((n, p) => n + p.error_rate * p.rate_per_second * step, 0)
  const last = (k: 'p50_ms' | 'p95_ms' | 'p99_ms') => {
    const v = series.map((p) => p[k]).filter((x): x is number => x !== null && x > 0)
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
  }
  const canConfigure = useCan('services:configure')
  const queryClient = useQueryClient()
  const keyOps = ops.filter((o) => o.key)
  const [onlyKey, setOnlyKey] = useState<'all' | 'key'>('all')
  // Saves the threshold and key operations together, as the API stores them.
  const saveSettings = async (change: { apdex_ms?: number; key_operations?: string[] }) => {
    if (!detail.data) return
    try {
      await api(`/v1/services/${encodeURIComponent(service)}/settings`, {}, { method: 'PUT', body: { apdex_ms: detail.data.apdex_threshold_ms, key_operations: detail.data.key_operations, ...change } })
      await queryClient.invalidateQueries({ queryKey: [`/v1/services/${encodeURIComponent(service)}`] })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save')
    }
  }
  const toggleKey = (name: string) => {
    const current = detail.data?.key_operations ?? []
    saveSettings({ key_operations: current.includes(name) ? current.filter((n) => n !== name) : [...current, name] })
  }
  const star = canConfigure ? toggleKey : undefined
  const toTraces = (extra: Record<string, unknown> = {}) =>
    navigate({ to: '/traces', search: { range: search.range, from: search.from, to: search.to, service: [service], ...extra } })

  return (
    <>
      <PageBar
        back={
          <Link to="/services" search={{ range: search.range, from: search.from, to: search.to }} aria-label="All services" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={<ServiceName name={service} />}
      >
        <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => toTraces()}>
          <Waypoints className="size-3.5" /> Traces
        </Button>
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="flex flex-col gap-3 p-4">
        <ErrorBox error={detail.error} />
        <StatStrip loading={detail.isLoading}>
          <Stat label="Throughput" value={rate(totalCalls / ((range.to - range.from) / 1000))} hint={`${compact(totalCalls)} requests`} />
          <Stat label="Error rate" value={percent(totalCalls ? totalErrors / totalCalls : 0)} tone={totalCalls && totalErrors / totalCalls >= 0.05 ? 'error' : undefined} hint={`${compact(totalErrors)} errors`} />
          <Stat label="p50" value={duration(last('p50_ms'))} hint="average over the range" />
          <Stat label="p95" value={duration(last('p95_ms'))} />
          <Stat label="p99" value={duration(last('p99_ms'))} />
          <Stat label="Apdex" value={<span className={apdexOf(detail.data?.apdex).tone}>{apdexOf(detail.data?.apdex).text}</span>} hint={detail.data ? `${apdexOf(detail.data.apdex).rating}, T = ${duration(detail.data.apdex_threshold_ms)}` : undefined} />
        </StatStrip>

        <Tabs value={tab} onValueChange={(v) => navigate({ search: (s) => ({ ...s, tab: v as typeof tab }), replace: true })}>
          <TabsList className="h-8 rounded-md">
            <TabsTrigger value="overview" className="rounded-[3px] text-[12.5px]">Overview</TabsTrigger>
            <TabsTrigger value="operations" className="rounded-[3px] text-[12.5px]">Operations <span className="num ml-1 text-faint">{ops.length}</span></TabsTrigger>
            <TabsTrigger value="runtime" className="rounded-[3px] text-[12.5px]">Runtime</TabsTrigger>
            <TabsTrigger value="dependencies" className="rounded-[3px] text-[12.5px]">Dependencies</TabsTrigger>
            <TabsTrigger value="versions" className="rounded-[3px] text-[12.5px]">Versions</TabsTrigger>
            <TabsTrigger value="logs" className="rounded-[3px] text-[12.5px]">Logs</TabsTrigger>
            <TabsTrigger value="exceptions" className="rounded-[3px] text-[12.5px]">Exceptions</TabsTrigger>
          </TabsList>
        </Tabs>

        {tab === 'overview' &&
          (detail.isLoading ? (
            <Loading />
          ) : (
            <>
              <div className="grid gap-3 xl:grid-cols-2">
                <Panel title="Latency" bodyClassName="p-3">
                  <TimeSeries
                    times={times}
                    markers={deploys}
                    format={(v) => duration(v)}
                    series={[
                      { label: 'p50', color: 'var(--s2)', values: chart((p) => p.p50_ms) },
                      { label: 'p95', color: 'var(--s1)', values: chart((p) => p.p95_ms) },
                      { label: 'p99', color: 'var(--s3)', values: chart((p) => p.p99_ms) },
                    ]}
                  />
                </Panel>
                <Panel title="Throughput" bodyClassName="p-3">
                  <TimeSeries times={times} markers={deploys} area format={(v) => rate(v)} series={[{ label: 'requests', color: 'var(--s1)', values: chart((p) => p.rate_per_second) }]} />
                </Panel>
                <Panel title="Error rate" bodyClassName="p-3">
                  <TimeSeries times={times} markers={deploys} area format={(v) => percent(v)} series={[{ label: 'errors', color: 'var(--error)', values: chart((p) => p.error_rate) }]} />
                </Panel>
                <Panel title="Apdex" actions={detail.data && <ApdexThreshold value={detail.data.apdex_threshold_ms} editable={canConfigure} onSave={(apdex_ms) => saveSettings({ apdex_ms })} />} bodyClassName="p-3">
                  <TimeSeries times={times} markers={deploys} format={(v) => v.toFixed(2)} series={[{ label: 'apdex', color: 'var(--ok)', values: chart((p) => p.apdex) }]} />
                </Panel>
                <Panel title={<span className="inline-flex items-center gap-1.5"><StarFilled className="size-3.5 text-warn" />Key operations</span>} bodyClassName="p-1">
                  {keyOps.length ? (
                    <OperationsTable rows={keyOps} onOpen={(name) => toTraces({ operation: name })} onStar={star} compactView />
                  ) : (
                    <Empty icon={<Star className="size-5" />} title="No key operations yet">
                      {canConfigure ? 'Star the operations that matter most, here or on the Operations tab, to keep them in view.' : 'Someone who can configure services stars the operations that matter most, and they show here.'}
                    </Empty>
                  )}
                </Panel>
                <Panel title="Top operations by time spent" bodyClassName="p-1">
                  <OperationsTable rows={[...ops].sort((a, b) => b.calls * b.p50_ms - a.calls * a.p50_ms).slice(0, 8)} onOpen={(name) => toTraces({ operation: name })} onStar={star} compactView />
                </Panel>
              </div>
            </>
          ))}

        {tab === 'versions' && <VersionsTab service={service} range={range} />}
        {tab === 'logs' && <LogsTab service={service} range={range} />}
        {tab === 'exceptions' && <ExceptionsTab service={service} range={range} />}

        {tab === 'operations' && (
          <Panel
            title="Operations"
            actions={<Segmented label="Show" value={onlyKey} onChange={setOnlyKey} options={[{ value: 'all', label: 'All' }, { value: 'key', label: `Key ${keyOps.length}` }]} />}
            bodyClassName="p-1"
          >
            {detail.isLoading ? <Loading /> : <OperationsTable rows={onlyKey === 'key' ? keyOps : ops} onOpen={(name) => toTraces({ operation: name })} onStar={star} />}
          </Panel>
        )}

        {tab === 'runtime' && (
          // Figures the service reports itself over OTLP metrics, under the OpenTelemetry semantic convention names.
          <div className="grid gap-3 xl:grid-cols-2">
            <Panel title="Request duration p95, by route" bodyClassName="p-3">
              <MetricChart range={range} query={{ metric: 'http.server.request.duration', agg: 'p95', service: [service], group_by: ['http.route'] }} empty="Reported by HTTP server instrumentation as http.server.request.duration." />
            </Panel>
            <Panel title="Requests per second, by status" bodyClassName="p-3">
              <MetricChart range={range} query={{ metric: 'http.server.request.duration', agg: 'rate', service: [service], group_by: ['http.response.status_code'] }} empty="Reported by HTTP server instrumentation as http.server.request.duration." />
            </Panel>
            <Panel title="CPU" bodyClassName="p-3">
              <MetricChart range={range} query={{ metric: 'process.cpu.utilization', agg: 'avg', service: [service] }} empty="Reported by runtime instrumentation as process.cpu.utilization." />
            </Panel>
            <Panel title="Memory" bodyClassName="p-3">
              <MetricChart range={range} query={{ metric: 'process.memory.usage', agg: 'avg', service: [service] }} empty="Reported by runtime instrumentation as process.memory.usage." />
            </Panel>
          </div>
        )}

        {tab === 'dependencies' && (
          <div className="grid gap-3">
            <ErrorBox error={deps.error} />
            <ConnectionPools service={service} range={range} />
            <Panel title={<span className="inline-flex items-center gap-2"><Globe className="size-3.5 text-faint" />External calls</span>} bodyClassName="p-1">
              {deps.isLoading ? (
                <Loading rows={4} />
              ) : (
                <DataTable
                  rows={deps.data?.external ?? []}
                  rowKey={(r) => r.target}
                  initialSort={{ key: 'calls', desc: true }}
                  empty={<Empty icon={<Globe className="size-5" />} title="No outgoing HTTP or RPC calls">Client spans to other hosts appear here, including third-party APIs that send no spans of their own.</Empty>}
                  columns={[
                    { key: 'target', header: 'Endpoint', cell: (r) => <span className="num">{r.target}</span>, sort: (r) => r.target },
                    { key: 'calls', header: 'Calls', align: 'right', cell: (r) => compact(r.calls), sort: (r) => r.calls },
                    { key: 'err', header: 'Error rate', align: 'right', cell: (r) => <span className={errorTone(r.error_rate)}>{percent(r.error_rate)}</span>, sort: (r) => r.error_rate },
                    { key: 'p50', header: 'p50', align: 'right', cell: (r) => duration(r.p50_ms), sort: (r) => r.p50_ms },
                    { key: 'p95', header: 'p95', align: 'right', cell: (r) => duration(r.p95_ms), sort: (r) => r.p95_ms },
                    { key: 'p99', header: 'p99', align: 'right', cell: (r) => duration(r.p99_ms), sort: (r) => r.p99_ms },
                  ]}
                />
              )}
            </Panel>
            <Panel title={<span className="inline-flex items-center gap-2"><Database className="size-3.5 text-faint" />Database calls</span>} bodyClassName="p-1">
              {deps.isLoading ? (
                <Loading rows={4} />
              ) : (
                <DataTable
                  rows={deps.data?.databases ?? []}
                  rowKey={(r) => `${r.system}|${r.operation}|${r.collection}`}
                  initialSort={{ key: 'calls', desc: true }}
                  empty={<Empty icon={<Database className="size-5" />} title="No database calls">Spans with db.system appear here, grouped by operation and table.</Empty>}
                  columns={[
                    { key: 'system', header: 'Database', cell: (r) => <ServiceName name={r.system} />, sort: (r) => r.system },
                    { key: 'op', header: 'Operation', cell: (r) => <span className="num">{r.operation}</span>, sort: (r) => r.operation },
                    { key: 'table', header: 'Table', cell: (r) => <span className="num text-muted-foreground">{r.collection || '–'}</span>, sort: (r) => r.collection },
                    { key: 'calls', header: 'Calls', align: 'right', cell: (r) => compact(r.calls), sort: (r) => r.calls },
                    { key: 'err', header: 'Error rate', align: 'right', cell: (r) => <span className={errorTone(r.error_rate)}>{percent(r.error_rate)}</span>, sort: (r) => r.error_rate },
                    { key: 'p50', header: 'p50', align: 'right', cell: (r) => duration(r.p50_ms), sort: (r) => r.p50_ms },
                    { key: 'p95', header: 'p95', align: 'right', cell: (r) => duration(r.p95_ms), sort: (r) => r.p95_ms },
                    { key: 'p99', header: 'p99', align: 'right', cell: (r) => duration(r.p99_ms), sort: (r) => r.p99_ms },
                  ]}
                />
              )}
            </Panel>
          </div>
        )}
      </div>
    </>
  )
}

/** The Apdex threshold, T: requests within it satisfy, within four times it are tolerated. Editable in place. */
function ApdexThreshold({ value, editable, onSave }: { value: number; editable: boolean; onSave: (ms: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  const commit = () => {
    const ms = Math.round(Number(draft))
    if (Number.isFinite(ms) && ms >= 1 && ms <= 60_000 && ms !== value) onSave(ms)
    else setDraft(String(value))
  }
  if (!editable) return <span className="num text-[11.5px] text-muted-foreground" title="Within T satisfies, within 4T is tolerated">T = {duration(value)}</span>
  return (
    <label className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground" title="Within T satisfies, within 4T is tolerated, slower or failed frustrates">
      T
      <input
        type="number"
        min={1}
        max={60000}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        aria-label="Apdex threshold in milliseconds"
        className="num h-6 w-16 rounded-md border bg-background px-1.5 text-right text-[12px] text-foreground"
      />
      ms
    </label>
  )
}

function OperationsTable({ rows, onOpen, onStar, compactView }: { rows: ServiceDetail['operations']; onOpen: (name: string) => void; onStar?: (name: string) => void; compactView?: boolean }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.name}
      onRowClick={(r) => onOpen(r.name)}
      initialSort={compactView ? undefined : { key: 'calls', desc: true }}
      columns={[
        {
          key: 'name',
          header: 'Operation',
          cell: (r) => (
            <span className="flex min-w-0 items-center gap-1.5">
              {onStar ? (
                <button
                  type="button"
                  aria-pressed={r.key}
                  aria-label={r.key ? `Unmark ${r.name} as a key operation` : `Mark ${r.name} as a key operation`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onStar(r.name)
                  }}
                  className={cn('grid size-5 shrink-0 place-items-center rounded-[3px] hover:bg-secondary', r.key ? 'text-warn' : 'text-faint hover:text-foreground')}
                >
                  {r.key ? <StarFilled className="size-3.5" /> : <Star className="size-3.5" />}
                </button>
              ) : (
                r.key && <StarFilled className="size-3.5 shrink-0 text-warn" aria-label="Key operation" />
              )}
              {/* Table cells grow to fit; a cap keeps a long URL from pushing the numbers out of sight. */}
              <span className="num max-w-[min(60ch,38vw)] truncate" title={r.name}>{r.name}</span>
              {r.protocol && r.protocol !== 'http' && r.protocol_label && <ProtocolBadge protocol={r.protocol} label={r.protocol_label} />}
            </span>
          ),
          sort: (r) => r.name,
        },
        ...(compactView ? [] : [{ key: 'kind', header: 'Kind', cell: (r: ServiceDetail['operations'][number]) => <span className="text-muted-foreground">{r.kind}</span>, sort: (r: ServiceDetail['operations'][number]) => r.kind }]),
        { key: 'calls', header: 'Calls', align: 'right', cell: (r) => compact(r.calls), sort: (r) => r.calls },
        { key: 'err', header: 'Errors', align: 'right', cell: (r) => <span className={cn(errorTone(r.error_rate))}>{percent(r.error_rate)}</span>, sort: (r) => r.error_rate },
        { key: 'p50', header: 'p50', align: 'right', cell: (r) => duration(r.p50_ms), sort: (r) => r.p50_ms },
        ...(compactView ? [] : [{ key: 'p95', header: 'p95', align: 'right' as const, cell: (r: ServiceDetail['operations'][number]) => duration(r.p95_ms), sort: (r: ServiceDetail['operations'][number]) => r.p95_ms }]),
        { key: 'p99', header: 'p99', align: 'right', cell: (r) => duration(r.p99_ms), sort: (r) => r.p99_ms },
        { key: 'apdex', header: 'Apdex', align: 'right', cell: (r) => <span className={apdexOf(r.apdex).tone} title={apdexOf(r.apdex).rating}>{apdexOf(r.apdex).text}</span>, sort: (r) => r.apdex ?? -1 },
      ]}
    />
  )
}

/** Shown only when the service reports database pool metrics. */
function ConnectionPools({ service, range }: { service: string; range: { from: number; to: number } }) {
  const probe = useMetric({ metric: 'db.client.connection.count', service: [service] }, range)
  if (probe.series.length === 0) return null
  return (
    <div className="grid gap-3 xl:grid-cols-3">
      <Panel title="Pool connections, used and idle" bodyClassName="p-3">
        <MetricChart range={range} height={160} query={{ metric: 'db.client.connection.count', agg: 'sum', service: [service], group_by: ['db.client.connection.pool.name', 'db.client.connection.state'] }} empty="Database clients report pools as db.client.connection.count." />
      </Panel>
      <Panel title="Pool limit" bodyClassName="p-3">
        <MetricChart range={range} height={160} query={{ metric: 'db.client.connection.max', agg: 'max', service: [service], group_by: ['db.client.connection.pool.name'] }} empty="Reported as db.client.connection.max." />
      </Panel>
      <Panel title="Waiting for a connection" bodyClassName="p-3">
        <MetricChart range={range} height={160} query={{ metric: 'db.client.connection.pending_requests', agg: 'max', service: [service], group_by: ['db.client.connection.pool.name'] }} empty="Reported as db.client.connection.pending_requests." />
      </Panel>
    </div>
  )
}
