// The APIs and other systems the project's services call: every target from client and producer spans,
// with its rate, errors and latency, who calls it, and for one target its endpoints and failures.
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, Database, Globe, MemoryStick, Server } from '@/components/icons'
import { TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, errorTone, Loading, Panel, Segmented, ServiceName, Sparkline, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { useApi } from '@/lib/api'
import { clock, compact, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Stats = { calls: number; errors: number; error_rate: number; p50_ms: number; p95_ms: number; p99_ms: number }
type Host = Stats & { target: string; internal: boolean; callers: string[]; per_minute: number; trend: number[] }
type HostDetail = {
  target: string
  step: number
  endpoints: (Stats & { method: string; path: string })[]
  callers: (Stats & { service: string })[]
  status_codes: { code: number; calls: number }[]
  series: { time: number; calls: number; errors: number; p95_ms: number }[]
  failures: { time: string; trace_id: string; service: string; name: string; duration_ms: number; code: number; message: string }[]
}

const perMinute = (v: number) => (v >= 100 ? `${compact(Math.round(v))}/min` : `${v.toFixed(v >= 10 ? 0 : 1)}/min`)

export function ExternalApisPage() {
  const range = useTimeRange('1h', '7d')
  const search = useSearch({ from: '/external' })
  const navigate = useNavigate({ from: '/external' })
  const show = search.show ?? 'external'
  const { data, error, isLoading } = useApi<{ hosts: Host[] }>('/v1/external', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const all = data?.hosts ?? []
  const rows = all.filter((h) => show === 'all' || (show === 'external') === !h.internal)
  const calls = rows.reduce((n, h) => n + h.calls, 0)
  const errors = rows.reduce((n, h) => n + h.errors, 0)
  const slowest = rows.reduce<Host | null>((m, h) => (!m || h.p95_ms > m.p95_ms ? h : m), null)
  return (
    <>
      <PageBar title="External APIs">
        <Segmented
          label="Which calls"
          value={show}
          onChange={(v) => navigate({ search: (s) => ({ ...s, show: v === 'external' ? undefined : v }), replace: true })}
          options={[
            { value: 'external', label: 'External' },
            { value: 'internal', label: 'Between services' },
            { value: 'all', label: 'All' },
          ]}
        />
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        <StatStrip loading={isLoading}>
          <Stat label={show === 'internal' ? 'Services called' : 'APIs called'} value={rows.length} />
          <Stat label="Calls" value={compact(calls)} hint={`${perMinute(rows.reduce((n, h) => n + h.per_minute, 0))}`} />
          <Stat label="Failed" value={percent(calls ? errors / calls : 0)} tone={errors / Math.max(1, calls) >= 0.05 ? 'error' : errors ? 'warn' : undefined} hint={`${compact(errors)} calls`} />
          <Stat label="Slowest p95" value={slowest ? duration(slowest.p95_ms) : '–'} hint={slowest?.target} />
        </StatStrip>
        <Panel bodyClassName="p-1">
          {isLoading ? (
            <Loading />
          ) : (
            <DataTable
              rows={rows}
              rowKey={(h) => h.target}
              initialSort={{ key: 'calls', desc: true }}
              onRowClick={(h) => navigate({ to: '/external/$target', params: { target: h.target }, search: { range: search.range, from: search.from, to: search.to } })}
              empty={
                <Empty icon={<Globe className="size-5" />} title={show === 'external' ? 'No external calls' : 'No calls'}>
                  Calls show here from client spans: HTTP clients set server.address or url.full, and instrumented services set peer.service. Every OpenTelemetry HTTP client instrumentation does it.
                </Empty>
              }
              columns={[
                {
                  key: 'target',
                  header: 'Target',
                  cell: (h) => (
                    <span className="flex items-center gap-2">
                      {h.internal ? <Server className="size-3.5 text-faint" /> : <Globe className="size-3.5 text-faint" />}
                      <span className="num font-medium">{h.target}</span>
                      {h.internal && <span className="rounded-[3px] bg-secondary px-1 text-[10.5px] text-muted-foreground">service</span>}
                    </span>
                  ),
                  sort: (h) => h.target,
                },
                { key: 'callers', header: 'Called by', cell: (h) => <span className="flex flex-wrap gap-x-3 gap-y-0.5">{h.callers.slice(0, 3).map((c) => <ServiceName key={c} name={c} />)}{h.callers.length > 3 && <span className="text-faint">+{h.callers.length - 3}</span>}</span> },
                { key: 'trend', header: 'Calls', cell: (h) => <Sparkline values={h.trend} height={20} className="w-28" /> },
                { key: 'calls', header: 'Rate', align: 'right', cell: (h) => <span className="num">{perMinute(h.per_minute)}</span>, sort: (h) => h.calls },
                { key: 'errors', header: 'Failed', align: 'right', cell: (h) => <span className={cn('num', errorTone(h.error_rate))}>{percent(h.error_rate)}</span>, sort: (h) => h.error_rate },
                { key: 'p50', header: 'p50', align: 'right', cell: (h) => <span className="num">{duration(h.p50_ms)}</span>, sort: (h) => h.p50_ms },
                { key: 'p95', header: 'p95', align: 'right', cell: (h) => <span className="num">{duration(h.p95_ms)}</span>, sort: (h) => h.p95_ms },
                { key: 'p99', header: 'p99', align: 'right', cell: (h) => <span className="num">{duration(h.p99_ms)}</span>, sort: (h) => h.p99_ms },
              ]}
            />
          )}
        </Panel>
      </div>
    </>
  )
}

export function ExternalApiPage() {
  const { target } = useParams({ from: '/external/$target' })
  const search = useSearch({ from: '/external/$target' })
  const range = useTimeRange('1h', '7d')
  const { data: d, error } = useApi<HostDetail>(`/v1/external/${encodeURIComponent(target)}`, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const calls = d?.endpoints.reduce((n, e) => n + e.calls, 0) ?? 0
  const errors = d?.endpoints.reduce((n, e) => n + e.errors, 0) ?? 0
  const minutes = (range.to - range.from) / 60_000
  // Every bucket on the axis: a quiet minute is zero calls, not a line drawn across it.
  const times: number[] = []
  if (d) for (let t = Math.floor(range.from / 1000 / d.step) * d.step; t < range.to / 1000; t += d.step) times.push(t)
  const at = new Map((d?.series ?? []).map((p) => [p.time, p]))
  const codeTotal = d?.status_codes.reduce((n, c) => n + c.calls, 0) ?? 0
  return (
    <>
      <PageBar
        back={
          <Link to="/external" search={{ range: search.range, from: search.from, to: search.to }} aria-label="All external APIs" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            <Globe className="size-3.5 text-faint" />
            <span className="num">{target}</span>
          </span>
        }
      >
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        {!d ? (
          !error && <Loading />
        ) : (
          <>
            <StatStrip>
              <Stat label="Calls" value={compact(calls)} hint={perMinute(calls / minutes)} />
              <Stat label="Failed" value={percent(calls ? errors / calls : 0)} tone={errors / Math.max(1, calls) >= 0.05 ? 'error' : errors ? 'warn' : undefined} hint={`${compact(errors)} calls`} />
              <Stat label="Endpoints" value={d.endpoints.length} />
              <Stat label="Called by" value={d.callers.length} hint={d.callers.map((c) => c.service).join(', ')} />
            </StatStrip>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title="Calls and failures" bodyClassName="p-3">
                <TimeSeries
                  times={times}
                  height={180}
                  format={(v) => compact(v)}
                  series={[
                    { label: 'calls', color: 'var(--s1)', values: times.map((t) => at.get(t)?.calls ?? 0) },
                    { label: 'failed', color: 'var(--error)', values: times.map((t) => at.get(t)?.errors ?? 0) },
                  ]}
                />
              </Panel>
              <Panel title="p95 latency" bodyClassName="p-3">
                <TimeSeries times={times} height={180} area format={(v) => duration(v)} series={[{ label: 'p95', color: 'var(--s3)', values: times.map((t) => at.get(t)?.p95_ms ?? null) as number[] }]} />
              </Panel>
            </div>
            <Panel title="Endpoints" bodyClassName="p-1">
              <DataTable
                rows={d.endpoints}
                rowKey={(e) => `${e.method} ${e.path}`}
                initialSort={{ key: 'calls', desc: true }}
                columns={[
                  { key: 'endpoint', header: 'Endpoint', cell: (e) => <span className="num">{e.method && <span className="mr-2 text-muted-foreground">{e.method}</span>}{e.path}</span>, sort: (e) => e.path },
                  { key: 'calls', header: 'Calls', align: 'right', cell: (e) => <span className="num">{compact(e.calls)}</span>, sort: (e) => e.calls },
                  { key: 'errors', header: 'Failed', align: 'right', cell: (e) => <span className={cn('num', errorTone(e.error_rate))}>{percent(e.error_rate)}</span>, sort: (e) => e.error_rate },
                  { key: 'p50', header: 'p50', align: 'right', cell: (e) => <span className="num">{duration(e.p50_ms)}</span>, sort: (e) => e.p50_ms },
                  { key: 'p95', header: 'p95', align: 'right', cell: (e) => <span className="num">{duration(e.p95_ms)}</span>, sort: (e) => e.p95_ms },
                  { key: 'p99', header: 'p99', align: 'right', cell: (e) => <span className="num">{duration(e.p99_ms)}</span>, sort: (e) => e.p99_ms },
                ]}
              />
            </Panel>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title="Called by" bodyClassName="p-1">
                <DataTable
                  rows={d.callers}
                  rowKey={(c) => c.service}
                  initialSort={{ key: 'calls', desc: true }}
                  columns={[
                    { key: 'service', header: 'Service', cell: (c) => <Link to="/services/$service" params={{ service: c.service }} search={{ tab: 'dependencies' }} className="hover:underline"><ServiceName name={c.service} /></Link>, sort: (c) => c.service },
                    { key: 'calls', header: 'Calls', align: 'right', cell: (c) => <span className="num">{compact(c.calls)}</span>, sort: (c) => c.calls },
                    { key: 'errors', header: 'Failed', align: 'right', cell: (c) => <span className={cn('num', errorTone(c.error_rate))}>{percent(c.error_rate)}</span>, sort: (c) => c.error_rate },
                    { key: 'p95', header: 'p95', align: 'right', cell: (c) => <span className="num">{duration(c.p95_ms)}</span>, sort: (c) => c.p95_ms },
                  ]}
                />
              </Panel>
              <Panel title="Status codes" bodyClassName="grid gap-2 p-4">
                {d.status_codes.length === 0 && <span className="text-[12.5px] text-faint">No HTTP status codes recorded.</span>}
                {d.status_codes.map((c) => (
                  <div key={c.code} className="grid grid-cols-[64px_1fr_72px] items-center gap-3 text-[12.5px]">
                    <span className={cn('num', c.code >= 500 ? 'text-error' : c.code >= 400 ? 'text-warn' : c.code ? 'text-ok' : 'text-faint')}>{c.code || 'none'}</span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-secondary">
                      <span className="block h-full rounded-full" style={{ width: `${(c.calls / Math.max(1, codeTotal)) * 100}%`, background: c.code >= 500 ? 'var(--error)' : c.code >= 400 ? 'var(--warn)' : 'var(--ok)' }} />
                    </span>
                    <span className="num text-right text-muted-foreground">{compact(c.calls)}</span>
                  </div>
                ))}
              </Panel>
            </div>
            <Panel title="Recent failures" bodyClassName="p-1">
              <DataTable
                rows={d.failures}
                rowKey={(f) => `${f.trace_id}${f.time}`}
                empty={<Empty icon={<Globe className="size-5" />} title="No failed calls">Nothing failed in this window.</Empty>}
                columns={[
                  { key: 'time', header: 'Time', cell: (f) => <span className="num text-muted-foreground">{clock(f.time)}</span> },
                  { key: 'service', header: 'From', cell: (f) => <ServiceName name={f.service} /> },
                  { key: 'name', header: 'Call', cell: (f) => <span className="num">{f.name}</span> },
                  { key: 'error', header: 'Error', cell: (f) => <span className="text-error">{f.code ? `${f.code} ` : ''}{f.message}</span> },
                  { key: 'duration', header: 'Took', align: 'right', cell: (f) => <span className="num">{duration(f.duration_ms)}</span> },
                  { key: 'trace', header: 'Trace', align: 'right', cell: (f) => <Link to="/traces/$traceId" params={{ traceId: f.trace_id }} search={{}} className="num text-primary hover:underline">{f.trace_id.slice(0, 12)}</Link> },
                ]}
              />
            </Panel>
          </>
        )}
      </div>
    </>
  )
}

type DatastoreDetail = {
  target: string
  system: string
  step: number
  operations: (Stats & { operation: string; collection: string })[]
  callers: (Stats & { service: string })[]
  series: { time: number; calls: number; errors: number; p95_ms: number }[]
  statements: (Stats & { statement: string; trace_id: string })[]
  failures: HostDetail['failures']
}

/** A database or cache, from the client spans calling it: operations, callers, slow statements, failures. */
export function DatastorePage() {
  const { target } = useParams({ from: '/datastores/$target' })
  const range = useTimeRange('1h', '7d')
  const { data: d, error } = useApi<DatastoreDetail>(`/v1/external/datastores/${encodeURIComponent(target)}`, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const calls = d?.operations.reduce((n, o) => n + o.calls, 0) ?? 0
  const errors = d?.operations.reduce((n, o) => n + o.errors, 0) ?? 0
  const minutes = (range.to - range.from) / 60_000
  const times: number[] = []
  if (d) for (let t = Math.floor(range.from / 1000 / d.step) * d.step; t < range.to / 1000; t += d.step) times.push(t)
  const at = new Map((d?.series ?? []).map((p) => [p.time, p]))
  const cache = /^(redis|memcached|valkey|dragonfly)$/i.test(d?.system ?? '')
  const Icon = cache ? MemoryStick : Database
  return (
    <>
      <PageBar
        back={
          <Link to="/service-map" search={{}} aria-label="Service map" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            <Icon className="size-3.5 text-faint" />
            <span className="num">{target}</span>
            {d?.system && <span className="rounded-[3px] bg-secondary px-1.5 text-[11px] text-muted-foreground">{d.system}</span>}
          </span>
        }
      >
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        {!d ? (
          !error && <Loading />
        ) : (
          <>
            <StatStrip>
              <Stat label={cache ? 'Commands' : 'Queries'} value={compact(calls)} hint={perMinute(calls / minutes)} />
              <Stat label="Failed" value={percent(calls ? errors / calls : 0)} tone={errors / Math.max(1, calls) >= 0.05 ? 'error' : errors ? 'warn' : undefined} hint={`${compact(errors)} calls`} />
              <Stat label="Slowest p95" value={d.operations.length ? duration(Math.max(...d.operations.map((o) => o.p95_ms))) : '–'} />
              <Stat label="Called by" value={d.callers.length} hint={d.callers.map((c) => c.service).join(', ')} />
            </StatStrip>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title="Calls and failures" bodyClassName="p-3">
                <TimeSeries times={times} height={180} format={(v) => compact(v)} series={[{ label: 'calls', color: 'var(--s1)', values: times.map((t) => at.get(t)?.calls ?? 0) }, { label: 'failed', color: 'var(--error)', values: times.map((t) => at.get(t)?.errors ?? 0) }]} />
              </Panel>
              <Panel title="p95 latency" bodyClassName="p-3">
                <TimeSeries times={times} height={180} area format={(v) => duration(v)} series={[{ label: 'p95', color: 'var(--s3)', values: times.map((t) => at.get(t)?.p95_ms ?? null) as number[] }]} />
              </Panel>
            </div>
            <Panel title={cache ? 'Commands' : 'Operations by table'} bodyClassName="p-1">
              <DataTable
                rows={d.operations}
                rowKey={(o) => `${o.operation} ${o.collection}`}
                initialSort={{ key: 'calls', desc: true }}
                columns={[
                  { key: 'operation', header: 'Operation', cell: (o) => <span className="num">{o.operation}</span>, sort: (o) => o.operation },
                  ...(cache ? [] : [{ key: 'collection', header: 'Table', cell: (o: DatastoreDetail['operations'][number]) => <span className="num text-muted-foreground">{o.collection || '–'}</span>, sort: (o: DatastoreDetail['operations'][number]) => o.collection }]),
                  { key: 'calls', header: 'Calls', align: 'right', cell: (o) => <span className="num">{compact(o.calls)}</span>, sort: (o) => o.calls },
                  { key: 'errors', header: 'Failed', align: 'right', cell: (o) => <span className={cn('num', errorTone(o.error_rate))}>{percent(o.error_rate)}</span>, sort: (o) => o.error_rate },
                  { key: 'p50', header: 'p50', align: 'right', cell: (o) => <span className="num">{duration(o.p50_ms)}</span>, sort: (o) => o.p50_ms },
                  { key: 'p95', header: 'p95', align: 'right', cell: (o) => <span className="num">{duration(o.p95_ms)}</span>, sort: (o) => o.p95_ms },
                  { key: 'p99', header: 'p99', align: 'right', cell: (o) => <span className="num">{duration(o.p99_ms)}</span>, sort: (o) => o.p99_ms },
                ]}
              />
            </Panel>
            <Panel title="Slowest statements" bodyClassName="p-1">
              <DataTable
                rows={d.statements}
                rowKey={(s) => s.statement}
                initialSort={{ key: 'p95', desc: true }}
                columns={[
                  { key: 'statement', header: 'Statement', cell: (s) => <span className="num block max-w-[640px] truncate" title={s.statement}>{s.statement}</span> },
                  { key: 'calls', header: 'Calls', align: 'right', cell: (s) => <span className="num">{compact(s.calls)}</span>, sort: (s) => s.calls },
                  { key: 'p95', header: 'p95', align: 'right', cell: (s) => <span className="num">{duration(s.p95_ms)}</span>, sort: (s) => s.p95_ms },
                  { key: 'p99', header: 'p99', align: 'right', cell: (s) => <span className="num">{duration(s.p99_ms)}</span>, sort: (s) => s.p99_ms },
                  { key: 'trace', header: 'Slowest', align: 'right', cell: (s) => <Link to="/traces/$traceId" params={{ traceId: s.trace_id }} search={{}} className="num text-primary hover:underline">{s.trace_id.slice(0, 12)}</Link> },
                ]}
              />
            </Panel>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title="Called by" bodyClassName="p-1">
                <DataTable
                  rows={d.callers}
                  rowKey={(c) => c.service}
                  initialSort={{ key: 'calls', desc: true }}
                  columns={[
                    { key: 'service', header: 'Service', cell: (c) => <Link to="/services/$service" params={{ service: c.service }} search={{ tab: 'dependencies' }} className="hover:underline"><ServiceName name={c.service} /></Link>, sort: (c) => c.service },
                    { key: 'calls', header: 'Calls', align: 'right', cell: (c) => <span className="num">{compact(c.calls)}</span>, sort: (c) => c.calls },
                    { key: 'errors', header: 'Failed', align: 'right', cell: (c) => <span className={cn('num', errorTone(c.error_rate))}>{percent(c.error_rate)}</span>, sort: (c) => c.error_rate },
                    { key: 'p95', header: 'p95', align: 'right', cell: (c) => <span className="num">{duration(c.p95_ms)}</span>, sort: (c) => c.p95_ms },
                  ]}
                />
              </Panel>
              <Panel title="Recent failures" bodyClassName="p-1">
                <DataTable
                  rows={d.failures}
                  rowKey={(f) => `${f.trace_id}${f.time}`}
                  empty={<Empty icon={<Icon className="size-5" />} title="No failed calls">Nothing failed in this window.</Empty>}
                  columns={[
                    { key: 'time', header: 'Time', cell: (f) => <span className="num text-muted-foreground">{clock(f.time)}</span> },
                    { key: 'service', header: 'From', cell: (f) => <ServiceName name={f.service} /> },
                    { key: 'error', header: 'Error', cell: (f) => <span className="text-error">{f.message || f.name}</span> },
                    { key: 'trace', header: 'Trace', align: 'right', cell: (f) => <Link to="/traces/$traceId" params={{ traceId: f.trace_id }} search={{}} className="num text-primary hover:underline">{f.trace_id.slice(0, 12)}</Link> },
                  ]}
                />
              </Panel>
            </div>
          </>
        )}
      </div>
    </>
  )
}
