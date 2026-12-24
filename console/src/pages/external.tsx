// What the project's services call: other addresses, from client spans, and the databases and caches the service map
// leads to. For each how often, how it answers, who calls it and what failed.
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { Database, Globe } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, errorTone, Lamp, Loading, Meter, Once, Panel, Segmented, Sparkline, Stat, StatStrip, State } from '@/components/kit'
import { useDeployMarkers } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { useApi } from '@/lib/api'
import { ago, clock, compact, duration, percent, rate } from '@/lib/format'
import { listedProtocol } from '@/lib/protocol'
import { iso, stepsOf, type TimeSearch } from '@/lib/time'
import { type Kind, nameOf, standingOf, troubleOf, worstFirst } from './external-words'

type Stats = { calls: number; errors: number; error_rate: number; p50_ms: number; p95_ms: number; p99_ms: number }
type Host = Stats & { target: string; internal: boolean; callers: string[]; per_minute: number; trend: number[] }
type Failure = { time: string; trace_id: string; service: string; name: string; duration_ms: number; code: number; message: string }
/** What is known of anything that is called. */
type Detail = { step: number; callers: (Stats & { service: string })[]; series: { time: number; calls: number; errors: number; p95_ms: number }[]; failures: Failure[] }
type HostDetail = Detail & { endpoints: (Stats & { method: string; path: string })[]; status_codes: { code: number; calls: number }[] }
type DatastoreDetail = Detail & { system: string; operations: (Stats & { operation: string; collection: string })[]; statements: (Stats & { statement: string; trace_id: string })[] }

/** On a narrow page the figures one acts on are enough: calls, failed, p95. */
const FEWER = '@max-3xl:[&_:is(td,th):is(:nth-child(4),:nth-child(6))]:hidden'
const nCalls = (n: number) => `${compact(n)} ${n === 1 ? 'call' : 'calls'}`

/** How calls to something went: the same columns wherever they are listed. `brief` where there is only half a page. */
const answers = <T extends Stats>(kind: Kind, brief = false): Column<T>[] => [
  { key: 'errors', header: 'Failed', align: 'right', cell: (r) => <span className={errorTone(r.error_rate)}>{percent(r.error_rate)}</span>, sort: (r) => r.error_rate },
  ...(brief ? [] : [{ key: 'p50', header: 'p50', align: 'right', cell: (r: T) => duration(r.p50_ms), sort: (r: T) => r.p50_ms } as const]),
  { key: 'p95', header: 'p95', align: 'right', cell: (r) => <span className={troubleOf(kind, { ...r, error_rate: 0 }).tone === 'red' ? 'font-semibold text-error' : undefined}>{duration(r.p95_ms)}</span>, sort: (r) => r.p95_ms },
  ...(brief ? [] : [{ key: 'p99', header: 'p99', align: 'right', cell: (r: T) => duration(r.p99_ms), sort: (r: T) => r.p99_ms } as const]),
]
const counted = <T extends Stats>(): Column<T> => ({ key: 'calls', header: 'Calls', align: 'right', cell: (r) => compact(r.calls), sort: (r) => r.calls })

/** Its light and its name, and quietly behind it what else tells it apart. */
const Named = ({ kind, of, children, more }: { kind: Kind; of: Stats; children: string; more?: string }) => (
  <span className="flex min-w-0 items-center gap-3">
    <Lamp tone={troubleOf(kind, of).tone} says={troubleOf(kind, of).wrong ? 'needs a look' : 'working'} />
    <span className="max-w-[min(60ch,38vw)] truncate font-semibold" title={children}>{children}</span>
    {more && <span className="-ml-1 font-normal text-muted-foreground">{more}</span>}
  </span>
)

export function ExternalApisPage() {
  const range = useTimeRange('1h', '7d')
  const search = useSearch({ from: '/external' })
  const navigate = useNavigate({ from: '/external' })
  const show = search.show ?? 'external'
  const hosts = useApi<{ hosts: Host[] }>('/v1/external', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const rows = worstFirst((hosts.data?.hosts ?? []).filter((h) => show === 'all' || (show === 'external') === !h.internal))
  const stand = standingOf(rows)
  const calls = rows.reduce((n, h) => n + h.calls, 0)
  const failed = rows.reduce((n, h) => n + h.errors, 0)
  const places = `${rows.length} ${show === 'internal' ? 'service' : show === 'external' ? 'address' : 'place'}${rows.length === 1 ? '' : show === 'external' ? 'es' : 's'}`
  return (
    <>
      <PageBar title="External APIs" state={stand && <State tone={stand.tone}>{stand.words}</State>}>
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="page @container gap-6">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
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
          {rows.length > 0 && <p className="num text-sm text-muted-foreground">{nCalls(calls)} to {places}, {failed ? `${percent(failed / calls)} failed` : 'none failed'}</p>}
        </div>
        <Once of={[hosts]} rows={6}>
          {/* On a phone: what is called, how much of it fails and how long it takes. With some more room, by whom and how often. */}
          <div className="@max-3xl:[&_:is(td,th):is(:nth-child(3),:nth-child(6),:nth-child(8))]:hidden @max-xl:[&_:is(td,th):is(:nth-child(2),:nth-child(4))]:hidden">
            <DataTable
              rows={rows}
              rowKey={(h) => h.target}
              onRowClick={(h) => navigate({ to: '/external/$target', params: { target: h.target }, search: { range: search.range, from: search.from, to: search.to } })}
              empty={
                <Empty icon={<Globe />} title={show === 'internal' ? 'No calls between services in this time' : show === 'external' ? 'No calls to the outside in this time' : 'No calls in this time'}>
                  They appear once a service sends traces: every OpenTelemetry HTTP client says in <code className="font-mono text-sm">server.address</code> or <code className="font-mono text-sm">url.full</code> whom it called.
                </Empty>
              }
              columns={[
                { key: 'target', header: { external: 'Address', internal: 'Service', all: 'Called' }[show], cell: (h) => <Named kind="external" of={h} more={show === 'all' && h.internal ? 'service' : undefined}>{nameOf(h.target)}</Named>, sort: (h) => nameOf(h.target) },
                { key: 'callers', header: 'Called by', cell: (h) => <span title={h.callers.join(', ')}>{h.callers.slice(0, 3).join(', ')}{h.callers.length > 3 && ` and ${h.callers.length - 3} more`}</span> },
                { key: 'trend', header: 'Calls', width: '22%', cell: (h) => <Sparkline values={h.trend} height={20} className="w-full max-w-44 min-w-20" /> },
                { key: 'calls', header: 'Rate', align: 'right', cell: (h) => rate(h.per_minute / 60), sort: (h) => h.calls },
                ...answers<Host>('external'),
              ]}
            />
          </div>
        </Once>
      </div>
    </>
  )
}

/** One address: its endpoints, and what it answers. */
export function ExternalApiPage() {
  const { target } = useParams({ from: '/external/$target' })
  const range = useTimeRange('1h', '7d')
  const found = useApi<HostDetail>(`/v1/external/${encodeURIComponent(target)}`, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const d = found.data
  const codes = d?.status_codes ?? []
  const all = codes.reduce((n, c) => n + c.calls, 0)
  return (
    <Called
      name={nameOf(target)}
      kind="external"
      range={range}
      found={found}
      asked={(d?.endpoints ?? []).map((e) => ({ ...e, name: `${e.method} ${e.path}`.trim() }))}
      note={target === 'unknown' && <>These calls do not say where they go: their spans carry neither <code className="font-mono text-sm">server.address</code> nor <code className="font-mono text-sm">url.full</code>.</>}
      beside={
        codes.some((c) => c.code) && (
          <Panel title="What it answers">
            <DataTable
              rows={[...codes].sort((a, b) => b.calls - a.calls)}
              rowKey={(c) => String(c.code)}
              columns={[
                { key: 'code', header: 'HTTP status', cell: (c) => <span className="num font-semibold">{c.code || 'No answer'}</span> },
                { key: 'share', header: 'Share', width: '55%', cell: (c) => <Meter value={c.calls / all} tone={!c.code || c.code >= 500 ? 'red' : c.code >= 400 ? 'amber' : undefined} /> },
                { key: 'calls', header: 'Calls', align: 'right', cell: (c) => compact(c.calls) },
              ]}
            />
          </Panel>
        )
      }
    >
      <Panel title="Endpoints" bodyClassName={FEWER}>
        <DataTable
          rows={d?.endpoints ?? []}
          rowKey={(e) => `${e.method} ${e.path}`}
          initialSort={{ key: 'calls', desc: true }}
          columns={[{ key: 'endpoint', header: 'Endpoint', cell: (e) => <Named kind="external" of={e} more={e.method}>{e.path}</Named>, sort: (e) => e.path }, counted(), ...answers<HostDetail['endpoints'][number]>('external')]}
        />
      </Panel>
    </Called>
  )
}

/** A database or cache, by its name on the service map: its operations and tables, and its slowest statements. */
export function DatastorePage() {
  const { target } = useParams({ from: '/datastores/$target' })
  const range = useTimeRange('1h', '7d')
  const found = useApi<DatastoreDetail>(`/v1/external/datastores/${encodeURIComponent(target)}`, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const d = found.data
  const kind = /^(redis|memcached|valkey|dragonfly)$/i.test(d?.system ?? '') ? 'cache' : 'database'
  return (
    <Called
      name={target}
      kind={kind}
      system={d?.system && listedProtocol('db', d.system)?.label}
      range={range}
      found={found}
      asked={(d?.operations ?? []).map((o) => ({ ...o, name: `${o.operation} ${o.collection ?? ''}`.trim() }))}
    >
      <Panel title={kind === 'cache' ? 'By command' : 'Operations by table'} bodyClassName={FEWER}>
        <DataTable
          rows={d?.operations ?? []}
          rowKey={(o) => `${o.operation} ${o.collection}`}
          initialSort={{ key: 'calls', desc: true }}
          columns={[
            // A cache has no tables, and not every statement names one.
            { key: 'operation', header: kind === 'cache' ? 'Command' : 'Table', cell: (o) => <Named kind={kind} of={o} more={o.collection ? o.operation : undefined}>{o.collection || o.operation}</Named>, sort: (o) => `${o.collection || o.operation} ${o.operation}` },
            counted(),
            ...answers<DatastoreDetail['operations'][number]>(kind),
          ]}
        />
      </Panel>
      <Panel title="Slowest statements" bodyClassName="[&_th:first-child]:w-full @3xl:[&_th:first-child]:w-3/5 @max-3xl:[&_:is(td,th):is(:nth-child(2),:nth-child(4))]:hidden">
        <DataTable
          rows={d?.statements ?? []}
          rowKey={(s) => s.statement}
          initialSort={{ key: 'p95', desc: true }}
          columns={[
            { key: 'statement', header: 'Statement', cell: (s) => <code className="block min-w-48 py-3 font-mono text-sm leading-5 font-normal whitespace-normal [overflow-wrap:anywhere]">{s.statement}</code> },
            counted(),
            { key: 'p95', header: 'p95', align: 'right', cell: (s) => duration(s.p95_ms), sort: (s) => s.p95_ms },
            { key: 'p99', header: 'p99', align: 'right', cell: (s) => duration(s.p99_ms), sort: (s) => s.p99_ms },
            { key: 'trace', header: 'Slowest', align: 'right', cell: (s) => <Link to="/traces/$traceId" params={{ traceId: s.trace_id }} search={{}} className="text-foreground underline decoration-faint underline-offset-3 hover:decoration-current">Trace</Link> },
          ]}
        />
      </Panel>
    </Called>
  )
}

/**
 * The page of one thing that is called, whatever it is. When its calls fail or are slow it opens with that and the
 * picture of it, else with the figures. `asked` is what it is asked for, `children` the parts of its own.
 */
function Called({ name, kind, system, range, found, asked, note, beside, children }: { name: string; kind: Kind; system?: string; range: { from: number; to: number }; found: { data?: Detail; error: unknown }; asked: (Stats & { name: string })[]; note?: ReactNode; beside?: ReactNode; children: ReactNode }) {
  const d = found.data
  const navigate = useNavigate()
  const { range: preset, from, to } = useSearch({ strict: false }) as TimeSearch
  const callers = d?.callers ?? []
  const calls = callers.reduce((n, c) => n + c.calls, 0)
  const errors = callers.reduce((n, c) => n + c.errors, 0)
  // The answer has no p95 of all calls together: that of each caller, weighed by how much it calls, comes close.
  const { tone, wrong } = troubleOf(kind, { calls, error_rate: calls ? errors / calls : 0, p95_ms: calls ? callers.reduce((n, c) => n + c.p95_ms * c.calls, 0) / calls : 0 })
  const slowest = asked.reduce<(typeof asked)[number] | undefined>((m, a) => (!m || a.p95_ms > m.p95_ms ? a : m), undefined)
  const markers = useDeployMarkers(range, callers.map((c) => c.service))
  const words = !calls ? 'Not called' : wrong === 'fails' ? 'Failing' : wrong ? 'Slow' : 'Working'
  const what = kind === 'cache' ? 'Commands' : kind === 'database' ? 'Queries' : 'Calls'
  const it = name === nameOf('unknown') ? 'an unknown address' : name
  // Every bucket on the axis: a quiet minute is zero calls, not a line drawn across it.
  const times = d ? stepsOf(range, d.step) : []
  const at = new Map((d?.series ?? []).map((p) => [p.time, p]))
  const last = d?.failures[0]

  const charts = (
    // Several services call it: the line of one's deployment must not cross the name of another's.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-9 gap-y-11 @3xl:grid-cols-2 [&_[aria-hidden]>span]:z-1">
      {/* The keys stand above these bars, so that both charts begin on one line. */}
      <Panel title={what} bodyClassName="[&>div]:flex [&>div]:flex-col-reverse [&>div]:gap-2">
        <TimeSeries
          times={times}
          range={range}
          bars
          sums
          markers={markers}
          format={compact}
          series={[
            { label: 'Failed', color: 'var(--red)', values: times.map((t) => at.get(t)?.errors ?? 0) },
            { label: 'Answered', color: 'var(--bar)', values: times.map((t) => (at.get(t)?.calls ?? 0) - (at.get(t)?.errors ?? 0)) },
          ]}
        />
      </Panel>
      <Panel title="How long they take, p95">
        <TimeSeries times={times} range={range} markers={markers} format={(v) => duration(v)} series={[{ label: 'p95', color: 'var(--s1)', values: times.map((t) => at.get(t)?.p95_ms ?? null) }]} />
      </Panel>
    </div>
  )
  const figures = (
    <StatStrip>
      <Stat label={what} value={compact(calls)} hint={rate(calls / ((range.to - range.from) / 1000))} />
      <Stat label="Failed" value={percent(calls ? errors / calls : 0)} tone={errors / calls >= 0.05 ? 'error' : errors / calls >= 0.01 ? 'warn' : undefined} hint={errors ? nCalls(errors) : 'none'} />
      <Stat label="Slowest p95" value={duration(slowest?.p95_ms)} tone={slowest && troubleOf(kind, { ...slowest, error_rate: 0 }).tone === 'red' ? 'error' : undefined} hint={slowest?.name} />
      <Stat label="Called by" value={callers.length === 1 ? callers[0]!.service : `${callers.length} services`} hint={callers.length > 1 && callers.map((c) => c.service).join(', ')} />
    </StatStrip>
  )
  return (
    <>
      <PageBar title={<span className="line-clamp-2 [overflow-wrap:anywhere] whitespace-normal">{name}</span>} state={d && <State tone={calls ? tone : 'grey'}>{system ? `${system}, ${words.toLowerCase()}` : words}</State>}>
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="page @container">
        {!!found.error && <ErrorBox error={found.error} />}
        {!d ? (
          !found.error && <Loading rows={8} />
        ) : !calls ? (
          <Empty icon={kind === 'external' ? <Globe /> : <Database />} title={`No calls to ${it} in this time`}>A longer range may show when it was called last.</Empty>
        ) : (
          <>
            {(wrong || note) && (
              <section aria-label="How it does" className="grid grid-cols-[minmax(0,1fr)] gap-6">
                <header className="grid gap-1.5">
                  {wrong && <h2 className="max-w-[44ch] text-2xl font-semibold tracking-[-0.025em] text-balance">{wrong === 'fails' ? `${percent(errors / calls)} of ${what.toLowerCase()} to ${it} fail` : `${what} to ${it} are slow`}</h2>}
                  {wrong && <p className="text-pretty text-muted-foreground">{wrong === 'fails' ? last && `The latest ${ago(last.time)}, from ${last.service}: ${[last.code, last.message].filter(Boolean).join(' ') || 'it did not say why'}.` : `Slowest is ${slowest!.name}: 1 in 20 takes ${duration(slowest!.p95_ms)} or longer.`}</p>}
                  {note && <p className="text-pretty text-muted-foreground">{note}</p>}
                </header>
                {wrong && charts}
              </section>
            )}
            {figures}
            {!wrong && charts}
            {d.failures.length > 0 && <Failures rows={d.failures} />}
            {children}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-x-9 gap-y-11 @3xl:grid-cols-2">
              <Panel title="Who calls it" className={beside ? undefined : '@3xl:col-span-2'} bodyClassName={beside ? undefined : FEWER}>
                <DataTable
                  rows={callers}
                  rowKey={(c) => c.service}
                  initialSort={{ key: 'calls', desc: true }}
                  onRowClick={(c) => navigate({ to: '/services/$service', params: { service: c.service }, search: { range: preset, from, to, tab: 'dependencies' } })}
                  columns={[{ key: 'service', header: 'Service', cell: (c) => <Named kind={kind} of={c}>{c.service}</Named>, sort: (c) => c.service }, counted(), ...answers<Detail['callers'][number]>(kind, !!beside)]}
                />
              </Panel>
              {beside}
            </div>
          </>
        )}
      </div>
    </>
  )
}

/** The newest calls that failed, each with the trace it happened in. */
function Failures({ rows }: { rows: Failure[] }) {
  const navigate = useNavigate()
  const [all, setAll] = useState(false)
  return (
    <Panel title="What failed, newest first">
      <div className="[&_th:first-child]:w-full @3xl:[&_th:first-child]:w-2/5 @max-3xl:[&_:is(td,th):is(:nth-child(2),:nth-child(4))]:hidden @max-xl:[&_:is(td,th):nth-child(3)]:hidden">
        <DataTable
          rows={all ? rows : rows.slice(0, 5)}
          rowKey={(f) => `${f.trace_id}${f.time}`}
          onRowClick={(f) => navigate({ to: '/traces/$traceId', params: { traceId: f.trace_id }, search: {} })}
          columns={[
            { key: 'error', header: 'What came back', cell: (f) => <span className="line-clamp-2 font-semibold whitespace-normal [overflow-wrap:anywhere]" title={f.message}>{[f.code, f.message].filter(Boolean).join(' ') || 'No reason given'}</span> },
            { key: 'name', header: 'Call', cell: (f) => <span className="block max-w-[40ch] truncate" title={f.name}>{f.name}</span> },
            { key: 'service', header: 'From', cell: (f) => f.service },
            { key: 'duration', header: 'Took', align: 'right', cell: (f) => duration(f.duration_ms) },
            { key: 'time', header: 'When', align: 'right', cell: (f) => <span title={clock(f.time)}>{ago(f.time)}</span> },
          ]}
        />
      </div>
      {rows.length > 5 && !all && <Button variant="ghost" size="sm" className="mt-2 -ml-3.5 text-muted-foreground" onClick={() => setAll(true)}>Show {rows.length === 20 ? 'the last 20' : `all ${rows.length}`}</Button>}
    </Panel>
  )
}
