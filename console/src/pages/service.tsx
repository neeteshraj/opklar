import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { Star, StarFilled, Waypoints } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, errorTone, Lamp, Loading, Once, Panel, Segmented, Stat, StatStrip, State, type Tone } from '@/components/kit'
import { MetricChart, useDeployMarkers, useMetric } from '@/components/metric-chart'
import { ProtocolBadge } from '@/components/protocol-badge'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, type Dependencies, type ServiceDetail, useApi } from '@/lib/api'
import { apdexOf, compact, duration, percent, rate } from '@/lib/format'
import { LIGHT, zoneOf } from '@/lib/health'
import { useCan } from '@/lib/session'
import { iso, stepsOf } from '@/lib/time'
import { cn } from '@/lib/utils'
import { ExceptionsTab, LogsTab, VersionsTab } from './service-tabs'

type Operation = ServiceDetail['operations'][number]

export function ServicePage() {
  const { service } = useParams({ from: '/services/$service' })
  const search = useSearch({ from: '/services/$service' })
  const navigate = useNavigate({ from: '/services/$service' })
  const range = useTimeRange('1h', '7d')
  const window = { from: iso(range.from), to: iso(range.to) }
  const deploys = useDeployMarkers(range, [service])
  const tab = search.tab ?? 'overview'
  const path = `/v1/services/${encodeURIComponent(service)}`
  const detail = useApi<ServiceDetail>(path, window, { refetchInterval: 30_000 })

  // The API returns only buckets that had spans. An idle minute is zero requests and zero errors, and a
  // gap in latency, not a straight line drawn across it.
  const step = detail.data?.interval_seconds ?? 60
  const byTime = new Map((detail.data?.series ?? []).map((p) => [Date.parse(p.time) / 1000, p]))
  const times = stepsOf(range, step)
  const series = times.map((t) => byTime.get(t) ?? { time: '', apdex: null, rate_per_second: 0, error_rate: 0, p50_ms: null, p95_ms: null, p99_ms: null })
  const ops = detail.data?.operations ?? []
  // The figures up top use the same requests as the charts (what callers see), not every span recorded.
  const calls = series.reduce((n, p) => n + p.rate_per_second * step, 0)
  const errors = series.reduce((n, p) => n + p.error_rate * p.rate_per_second * step, 0)
  const canConfigure = useCan('services:configure')
  const queryClient = useQueryClient()
  const keyOps = ops.filter((o) => o.key)
  const [onlyKey, setOnlyKey] = useState<'all' | 'key'>('all')
  // Saves the threshold and key operations together, as the API stores them.
  const saveSettings = async (change: { apdex_ms?: number; key_operations?: string[] }) => {
    if (!detail.data) return
    try {
      await api(`${path}/settings`, {}, { method: 'PUT', body: { apdex_ms: detail.data.apdex_threshold_ms, key_operations: detail.data.key_operations, ...change } })
      await queryClient.invalidateQueries({ queryKey: [path] })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save')
    }
  }
  const toggleKey = (name: string) => {
    const current = detail.data?.key_operations ?? []
    saveSettings({ key_operations: current.includes(name) ? current.filter((n) => n !== name) : [...current, name] })
  }
  const table = {
    onOpen: (name: string) => navigate({ to: '/traces', search: { range: search.range, from: search.from, to: search.to, service: [service], operation: name } }),
    onStar: canConfigure ? toggleKey : undefined,
  }
  const target = detail.data?.apdex_threshold_ms ?? 0
  const apdex = apdexOf(detail.data?.apdex)
  const state = detail.data && standingOf(calls, calls ? errors / calls : 0, detail.data.p95_ms, target)

  return (
    <>
      <PageBar title={service} state={state && <State tone={state.tone}>{state.words}</State>}>
        <Button asChild variant="outline" size="sm">
          <Link to="/traces" search={{ range: search.range, from: search.from, to: search.to, service: [service] }}><Waypoints /> Traces</Link>
        </Button>
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="page gap-9">
        <ErrorBox error={detail.error} />
        <Tabs value={tab} onValueChange={(v) => navigate({ search: (s) => ({ ...s, tab: v as typeof tab }), replace: true })}>
          <TabsList aria-label="Parts of this service">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="operations">Operations</TabsTrigger>
            <TabsTrigger value="runtime">Runtime</TabsTrigger>
            <TabsTrigger value="dependencies">Dependencies</TabsTrigger>
            <TabsTrigger value="versions">Versions</TabsTrigger>
            <TabsTrigger value="logs">Logs</TabsTrigger>
            <TabsTrigger value="exceptions">Exceptions</TabsTrigger>
          </TabsList>
        </Tabs>

        {tab === 'overview' && (
          <div className="@container grid grid-cols-[minmax(0,1fr)] gap-11">
            <StatStrip loading={detail.isLoading}>
              <Stat label="Requests" value={rate(calls / ((range.to - range.from) / 1000))} hint={`${compact(calls)} in all`} />
              <Stat label="Errors" value={percent(calls ? errors / calls : 0)} tone={calls && errors / calls >= 0.05 ? 'error' : undefined} hint={`${compact(errors)} failed`} />
              <Stat label="p50" value={duration(detail.data?.p50_ms)} hint="half were faster" />
              <Stat label="p95" value={duration(detail.data?.p95_ms)} tone={target && (detail.data?.p95_ms ?? 0) >= 4 * target ? 'error' : undefined} hint="1 in 20 was slower" />
              <Stat label="p99" value={duration(detail.data?.p99_ms)} hint="1 in 100 was slower" />
              <Stat label="Apdex" value={<span className={apdex.tone}>{apdex.text}</span>} hint={apdex.rating} />
            </StatStrip>
            {detail.isLoading ? (
              <Loading />
            ) : (
              <>
                <Panel title="How long it takes" actions={detail.data && <ApdexTarget key={target} value={target} editable={canConfigure} onSave={(apdex_ms) => saveSettings({ apdex_ms })} />}>
                  <TimeSeries
                    times={times}
                    range={range}
                    markers={deploys}
                    height={240}
                    format={(v) => duration(v)}
                    // Only where the target is near: a fast service would be a flat line far below it.
                    limit={target && Math.max(...series.map((p) => p.p95_ms ?? 0)) > target / 2 ? { value: target, label: `target ${duration(target)}` } : undefined}
                    series={[
                      { label: 'p50', color: 'var(--bar)', values: series.map((p) => p.p50_ms) },
                      { label: 'p95', color: 'var(--s1)', values: series.map((p) => p.p95_ms) },
                      { label: 'p99', color: 'var(--spark)', values: series.map((p) => p.p99_ms) },
                    ]}
                  />
                </Panel>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-x-9 gap-y-11 @3xl:grid-cols-3">
                  <Panel title="Requests"><TimeSeries times={times} range={range} markers={deploys} height={150} format={(v) => rate(v)} series={[{ label: 'requests', color: 'var(--s1)', values: series.map((p) => p.rate_per_second) }]} /></Panel>
                  <Panel title="Errors"><TimeSeries times={times} range={range} markers={deploys} height={150} format={(v) => percent(v)} series={[{ label: 'errors', color: errors ? 'var(--red)' : 'var(--s1)', values: series.map((p) => p.error_rate) }]} /></Panel>
                  <Panel title="Apdex"><TimeSeries times={times} range={range} markers={deploys} height={150} format={(v) => v.toFixed(2)} series={[{ label: 'apdex', color: 'var(--s1)', values: series.map((p) => p.apdex) }]} /></Panel>
                </div>
                {(keyOps.length > 0 || ops.length > 8) && (
                  <Panel title="Key operations">
                    {keyOps.length ? (
                      <OperationsTable rows={keyOps} {...table} />
                    ) : (
                      <Empty slim title="None yet">{canConfigure ? 'Mark the operations that matter most with the star before their name, and they stay in view here.' : 'The operations somebody marks with a star stay in view here.'}</Empty>
                    )}
                  </Panel>
                )}
                <Panel title="Where the time goes">
                  <OperationsTable rows={[...ops].sort((a, b) => b.calls * b.p50_ms - a.calls * a.p50_ms).slice(0, 8)} {...table} />
                </Panel>
              </>
            )}
          </div>
        )}

        {tab === 'operations' && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            {keyOps.length > 0 && <Segmented label="Show" value={onlyKey} onChange={setOnlyKey} options={[{ value: 'all', label: `All ${ops.length}` }, { value: 'key', label: `Key ${keyOps.length}` }]} />}
            <Once of={[detail]} rows={9}><OperationsTable full rows={onlyKey === 'key' && keyOps.length ? keyOps : ops} {...table} /></Once>
          </div>
        )}
        {tab === 'runtime' && <RuntimeTab service={service} range={range} />}
        {tab === 'dependencies' && <DependenciesTab service={service} range={range} />}
        {tab === 'versions' && <VersionsTab service={service} range={range} />}
        {tab === 'logs' && <LogsTab service={service} range={range} />}
        {tab === 'exceptions' && <ExceptionsTab service={service} range={range} />}
      </div>
    </>
  )
}

/** How the service does, in a few words for the title: what fails first, then what is slow. */
function standingOf(calls: number, errorRate: number, p95: number, target: number): { tone: Tone; words: string } {
  if (!calls) return { tone: 'grey', words: 'No requests in this range' }
  const tone = LIGHT[zoneOf('service', { errorRate, p95 }, target).zone]
  return { tone, words: errorRate >= 0.01 ? `${percent(errorRate)} of requests fail` : tone === 'green' ? 'Working' : `p95 is ${duration(p95)}, the target ${duration(target)}` }
}

/** The Apdex target: requests within it satisfy, within four times it are tolerated. Edited in place. */
function ApdexTarget({ value, editable, onSave }: { value: number; editable: boolean; onSave: (ms: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  const commit = () => {
    const ms = Math.round(Number(draft))
    if (Number.isFinite(ms) && ms >= 1 && ms <= 60_000 && ms !== value) onSave(ms)
    else setDraft(String(value))
  }
  const title = 'What Apdex counts against: within the target satisfies, within four times it is tolerated, slower or failed frustrates'
  if (!editable) return <span className="num text-sm text-muted-foreground" title={title}>Target {duration(value)}</span>
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground" title={title}>
      Target
      <Input type="number" min={1} max={60000} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} aria-label="Apdex target in milliseconds" className="num h-8 w-20 [appearance:textfield] text-right text-sm text-foreground" />
      ms
    </label>
  )
}

function OperationsTable({ rows, onOpen, onStar, full = false }: { rows: Operation[]; onOpen: (name: string) => void; onStar?: (name: string) => void; full?: boolean }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.name}
      onRowClick={(r) => onOpen(r.name)}
      initialSort={full ? { key: 'calls', desc: true } : undefined}
      empty={<Empty icon={<Waypoints />} title="No operations in this range" />}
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
                  className={cn('-ml-1.5 grid size-7 shrink-0 place-items-center rounded-full hover:bg-fill', r.key ? 'text-foreground' : 'text-faint hover:text-foreground')}
                >
                  {r.key ? <StarFilled /> : <Star />}
                </button>
              ) : (
                r.key && <StarFilled className="mr-1 shrink-0" aria-label="Key operation" />
              )}
              {/* Table cells grow to fit; a cap keeps a long URL from pushing the numbers out of sight. */}
              <span className="max-w-[min(60ch,38vw)] truncate" title={r.name}>{r.name}</span>
              {r.protocol && r.protocol !== 'http' && r.protocol_label && <ProtocolBadge protocol={r.protocol} label={r.protocol_label} />}
            </span>
          ),
          sort: (r) => r.name,
        },
        ...(full ? [{ key: 'kind', header: 'Kind', cell: (r: Operation) => r.kind, sort: (r: Operation) => r.kind }] : []),
        ...called<Operation>(),
        { key: 'apdex', header: 'Apdex', align: 'right', cell: (r) => <span className={apdexOf(r.apdex).tone} title={apdexOf(r.apdex).rating}>{apdexOf(r.apdex).text}</span>, sort: (r) => r.apdex ?? -1 },
      ]}
    />
  )
}

type Called = { calls: number; error_rate: number; p50_ms: number; p95_ms: number; p99_ms: number }
/** How often something was called, how often it failed and how long it took: the same columns wherever calls are listed. */
const called = <T extends Called>(): Column<T>[] => [
  { key: 'calls', header: 'Calls', align: 'right', cell: (r) => compact(r.calls), sort: (r) => r.calls },
  { key: 'err', header: 'Errors', align: 'right', cell: (r) => <span className={errorTone(r.error_rate)}>{percent(r.error_rate)}</span>, sort: (r) => r.error_rate },
  { key: 'p50', header: 'p50', align: 'right', cell: (r) => duration(r.p50_ms), sort: (r) => r.p50_ms },
  { key: 'p95', header: 'p95', align: 'right', cell: (r) => duration(r.p95_ms), sort: (r) => r.p95_ms },
  { key: 'p99', header: 'p99', align: 'right', cell: (r) => duration(r.p99_ms), sort: (r) => r.p99_ms },
]

/** Two charts beside each other where there is room for them. */
const Pair = ({ children }: { children: ReactNode }) => <div className="@container"><div className="grid grid-cols-[minmax(0,1fr)] gap-11 @3xl:grid-cols-2">{children}</div></div>

/** Figures the service reports itself over OTLP metrics, under the OpenTelemetry semantic convention names. */
function RuntimeTab({ service, range }: { service: string; range: { from: number; to: number } }) {
  const chart = (title: string, query: Record<string, unknown>, empty: string) => (
    <Panel title={title}><MetricChart range={range} query={{ service: [service], ...query } as never} empty={empty} /></Panel>
  )
  return (
    <Pair>
      {chart('How long requests take, by route', { metric: 'http.server.request.duration', agg: 'p95', group_by: ['http.route'] }, 'HTTP servers report it as http.server.request.duration.')}
      {chart('Requests, by status', { metric: 'http.server.request.duration', agg: 'rate', group_by: ['http.response.status_code'] }, 'HTTP servers report it as http.server.request.duration.')}
      {chart('CPU', { metric: 'process.cpu.utilization', agg: 'avg' }, 'Runtimes report it as process.cpu.utilization.')}
      {chart('Memory', { metric: 'process.memory.usage', agg: 'avg' }, 'Runtimes report it as process.memory.usage.')}
    </Pair>
  )
}

/** What the service calls: other hosts and databases, and how they answer it. */
function DependenciesTab({ service, range }: { service: string; range: { from: number; to: number } }) {
  const deps = useApi<Dependencies>(`/v1/services/${encodeURIComponent(service)}/dependencies`, { from: iso(range.from), to: iso(range.to) })
  const light = (kind: 'external' | 'database', r: Called) => <Lamp tone={LIGHT[zoneOf(kind, { errorRate: r.error_rate, p95: r.p95_ms }).zone]} />
  return (
    <>
      <Panel title="Databases">
        <Once of={[deps]}>
          <DataTable
            rows={deps.data?.databases ?? []}
            rowKey={(r) => `${r.system}|${r.operation}|${r.collection}`}
            initialSort={{ key: 'calls', desc: true }}
            empty={<Empty slim title="No database calls">Calls to a database appear here, by what they do and on which table.</Empty>}
            columns={[
              { key: 'op', header: 'Call', cell: (r) => <span className="flex items-center gap-3">{light('database', r)}<span className="max-w-[40ch] truncate">{r.operation} {r.collection}</span></span>, sort: (r) => `${r.operation} ${r.collection}` },
              { key: 'system', header: 'Database', cell: (r) => r.system, sort: (r) => r.system },
              ...called<Dependencies['databases'][number]>(),
            ]}
          />
        </Once>
      </Panel>
      <Panel title="Other hosts">
        <Once of={[deps]}>
          <DataTable
            rows={deps.data?.external ?? []}
            rowKey={(r) => r.target}
            initialSort={{ key: 'calls', desc: true }}
            empty={<Empty slim title="No calls to other hosts">Requests to other addresses appear here, also to those that send no traces of their own.</Empty>}
            columns={[{ key: 'target', header: 'Address', cell: (r) => <span className="flex items-center gap-3">{light('external', r)}<span className="max-w-[52ch] truncate" title={r.target}>{r.target}</span></span>, sort: (r) => r.target }, ...called<Dependencies['external'][number]>()]}
          />
        </Once>
      </Panel>
      <ConnectionPools service={service} range={range} />
    </>
  )
}

/** Shown only when the service reports database pool metrics. */
function ConnectionPools({ service, range }: { service: string; range: { from: number; to: number } }) {
  const probe = useMetric({ metric: 'db.client.connection.count', service: [service] }, range)
  if (probe.series.length === 0) return null
  const pool = 'db.client.connection.pool.name'
  return (
    <Pair>
      <Panel title="Connections, used and idle">
        <MetricChart range={range} query={{ metric: 'db.client.connection.count', agg: 'sum', service: [service], group_by: [pool, 'db.client.connection.state'] }} empty="Database clients report it as db.client.connection.count." />
      </Panel>
      <Panel title="Waiting for a connection">
        <MetricChart range={range} query={{ metric: 'db.client.connection.pending_requests', agg: 'max', service: [service], group_by: [pool] }} empty="Database clients report it as db.client.connection.pending_requests." />
      </Panel>
      <Panel title="The most a pool may have">
        <MetricChart range={range} query={{ metric: 'db.client.connection.max', agg: 'max', service: [service], group_by: [pool] }} empty="Database clients report it as db.client.connection.max." />
      </Panel>
    </Pair>
  )
}
