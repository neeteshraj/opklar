import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { type ReactNode, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { usePeople } from '@/components/alert-lookups'
import { capital } from '@/components/alert-words'
import { Avatar } from '@/components/avatar'
import { TimeSeries } from '@/components/chart'
import { Evidence } from '@/components/evidence'
import { Plug, Server, Waypoints } from '@/components/icons'
import { ChartSkeleton, DataTable, Delta, Empty, ErrorBox, Lamp, More, Once, Panel, Sparkline, State, type Tone } from '@/components/kit'
import { useDeployMarkers, useMetric } from '@/components/metric-chart'
import { ServicesTable, worstFirst } from '@/components/services-table'
import { SetupChecklist } from '@/components/setup-checklist'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { type AlertRule, api, type ExceptionGroup, type LogPage, type ServiceSummary, useApi } from '@/lib/api'
import { chartOf, type Deployment, type Incident, type Matter, mattersOf, type Slo, type UptimeCheck, wordsOf } from '@/lib/attention'
import { ago, compact, duration, percent, rate, roughly, until, when } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Operation = { service: string; name: string; calls: number; errors: number; error_rate: number; rate_per_second: number; p50_ms: number; p95_ms: number; p99_ms: number }
type Range = { from: number; to: number }
type Schedule = { id: string; name: string; now: { current: string | null; until: string } | null }

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** The first page: is everything all right, and if not, what is there to see about it. */
export function OverviewPage() {
  const { matter: chosen, ...keep } = useSearch({ from: '/overview' })
  const range = useTimeRange()
  const window = { from: iso(range.from), to: iso(range.to) }
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', window, { refetchInterval: 30_000 })
  const logs = useApi<LogPage>('/v1/logs', { ...window, limit: 1 })
  const empty = services.data?.services.length === 0 && logs.data?.logs.length === 0
  const watch = useWatch(range)
  const { matters } = watch
  const state: { tone: Tone; words: string } | null = matters.length
    ? { tone: matters.some((m) => m.tone === 'red') ? 'red' : 'amber', words: `${matters.length} ${matters.length === 1 ? 'needs' : 'need'} a look` }
    : watch.failed
      ? { tone: 'grey', words: 'Not everything could be checked' }
      : !watch.ready
        ? null
        : watch.watched
          ? { tone: 'green', words: 'Everything is working' }
          : { tone: 'grey', words: 'Nothing is watched yet' }

  return (
    <>
      <PageBar title="Overview" state={!empty && state && <State tone={state.tone}>{state.words}</State>}>
        <TimeRangePicker />
      </PageBar>
      <div className="page">
        {empty ? (
          <>
            <Onboarding />
            <SetupChecklist />
          </>
        ) : (
          <>
            <Matters watch={watch} chosen={chosen} range={range} />
            <SetupChecklist />
            <Figures range={range} />
            <Panel title="Services" actions={<More to="/services" search={keep}>All services</More>}>
              <Once of={[services]}>
                <ServicesTable services={worstFirst(services.data?.services ?? []).slice(0, 8)} range={range} empty={<Empty icon={<Server />} title="No requests in this range">Services appear once they send traces.</Empty>} />
              </Once>
            </Panel>
            <Operations range={range} />
            <RecentErrors range={range} />
          </>
        )}
      </div>
    </>
  )
}

type Answer<T = unknown> = { data?: T; error: unknown }
/** Everything that is watched, put together: what needs someone now, and what was solved in the last day. */
function useWatch(range: Range) {
  // What is wrong is wrong now, whatever range the page shows.
  const day = { from: iso(range.to - DAY), to: iso(range.to) }
  const often = { refetchInterval: 30_000 }
  const alerts = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, often)
  const uptime = useApi<{ checks: UptimeCheck[] }>('/v1/uptime', {}, often)
  const slos = useApi<{ slos: Slo[] }>('/v1/slos', {}, { refetchInterval: 60_000 })
  const deployments = useApi<{ deployments: Deployment[] }>('/v1/deployments', day, { refetchInterval: 60_000 })
  const exceptions = useApi<{ groups: ExceptionGroup[] }>('/v1/exceptions', { ...day, origin: 'true' }, { refetchInterval: 60_000 })
  const incidents = useApi<{ incidents: Incident[] }>('/v1/incidents', day, { refetchInterval: 60_000 })
  const all: Answer[] = [alerts, uptime, slos, deployments, exceptions]
  const matters = useMemo(
    () => mattersOf({ rules: alerts.data?.rules ?? [], checks: uptime.data?.checks ?? [], slos: slos.data?.slos ?? [], deployments: deployments.data?.deployments ?? [], groups: exceptions.data?.groups ?? [] }),
    [alerts.data, uptime.data, slos.data, deployments.data, exceptions.data],
  )
  return {
    matters,
    solved: (incidents.data?.incidents ?? []).filter((i) => i.ended),
    ready: all.every((a) => a.data),
    // A failed refresh leaves the last answer in place: that is no longer "clear".
    failed: all.find((a) => a.error)?.error,
    // Without a rule, a check or an SLO, silence means nothing.
    watched: !!((alerts.data?.rules.some((r) => r.enabled) ?? false) || uptime.data?.checks.length || slos.data?.slos.length),
  }
}
type Watch = ReturnType<typeof useWatch>

const ROW = 'grid w-56 shrink-0 grid-cols-[9px_minmax(0,1fr)_auto] items-baseline gap-x-2.5 gap-y-0.5 rounded-lg px-3 py-2.5 text-left transition-colors @4xl:w-full'
function Row({ tone, name, at, brief }: { tone: Tone; name: string; at?: string; brief: string }) {
  return (
    <>
      <Lamp tone={tone} className="mt-[5.5px] self-start" />
      <span className="font-semibold tracking-[-0.01em] text-pretty @max-4xl:truncate @4xl:line-clamp-2" title={name}>{name}</span>
      <span className="num text-xs text-muted-foreground">{at && when(at)}</span>
      <span className="col-span-2 col-start-2 truncate text-sm text-muted-foreground" title={brief}>{brief}</span>
    </>
  )
}

/** What needs a look on the left, newest first after the worst, and the evidence for the chosen one beside it. */
function Matters({ watch, chosen, range }: { watch: Watch; chosen?: string; range: Range }) {
  const { matters, solved, ready, failed } = watch
  const navigate = useNavigate({ from: '/overview' })
  const schedules = (useApi<{ schedules: Schedule[] }>('/v1/oncall', {}, { refetchInterval: 5 * 60_000 }).data?.schedules ?? []).filter((s) => s.now?.current)
  const [all, setAll] = useState(false)
  const matter = matters.find((m) => m.id === chosen) ?? matters[0]
  const shown = all ? matters : matters.slice(0, 8)
  const done = solved.slice(0, Math.max(0, 8 - shown.length))
  const loading = !ready && !failed && !matter
  const onCall = schedules.length > 0 && <OnCall schedules={schedules} />
  return (
    <section aria-label="What needs a look" className="@container grid grid-cols-[minmax(0,1fr)] gap-4">
      {!!failed && <ErrorBox error={failed} />}
      {!loading && !shown.length && !done.length ? (
        <Calm range={range} watched={failed ? undefined : watch.watched}>{onCall}</Calm>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 @4xl:grid-cols-[17rem_minmax(0,1fr)] @4xl:gap-8">
          <div className="flex min-w-0 flex-col rounded-xl bg-panel p-2">
            <div className="scrollbar-thin flex gap-0.5 overflow-x-auto @4xl:flex-col @4xl:overflow-visible">
              {loading && [0, 1, 2].map((i) => <span key={i} className="placeholder mb-1.5 h-14 w-56 shrink-0 rounded-lg @4xl:w-full" />)}
              {shown.map((m) => {
                const w = wordsOf(m)
                return (
                  <button key={m.id} type="button" aria-pressed={m === matter} onClick={() => navigate({ search: (s) => ({ ...s, matter: m.id }), replace: true })} className={cn(ROW, m === matter ? 'bg-raised shadow-chosen' : 'hover:bg-foreground/5')}>
                    <Row tone={m.tone} name={w.name} at={m.since ?? m.error?.last_seen} brief={w.brief} />
                  </button>
                )
              })}
              {matters.length > shown.length && <Button variant="ghost" size="sm" className="self-center text-muted-foreground hover:bg-foreground/5" onClick={() => setAll(true)}>{matters.length - shown.length} more</Button>}
              {done.map((i) => (
                <Link key={i.id} to="/incidents/$id" params={{ id: i.id }} className={cn(ROW, 'hover:bg-foreground/5')}>
                  <Row tone="green" name={i.rule?.name ?? 'A rule that is gone'} at={i.started} brief={`Solved in ${roughly(Date.parse(i.ended!) - Date.parse(i.started))}`} />
                </Link>
              ))}
            </div>
            {onCall && <div className="mt-2 border-t border-foreground/10 pt-1.5 @4xl:mt-auto">{onCall}</div>}
          </div>
          {matter ? <MatterView key={matter.id} matter={matter} range={range} /> : loading ? <ChartSkeleton height={260} /> : <Calm range={range} watched={failed ? undefined : watch.watched} />}
        </div>
      )}
    </section>
  )
}

/** Who has the phone now, and for how long. */
function OnCall({ schedules }: { schedules: Schedule[] }) {
  const person = usePeople()
  return (
    <>
      {schedules.slice(0, 2).map(({ id, name, now }) => {
        const who = person(now!.current!)
        return (
          <Link key={id} to="/oncall" className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-foreground/5">
            <Avatar user={who} className="size-8 text-sm" />
            <span className="grid min-w-0 text-sm text-muted-foreground">
              <span className="truncate" title={name}><span className="font-semibold text-foreground">{who.first}</span>{schedules.length > 1 ? `, ${name}` : ' is on call'}</span>
              <span className="truncate">{schedules.length > 1 && 'on call '}until {until(now!.until)}</span>
            </span>
          </Link>
        )
      })}
    </>
  )
}

/** How long it has gone on, and the page to open for it. */
function standOf({ alert, check, slo, deployment, error, since }: Matter): { words: string; open: string; to: string; params?: Record<string, string> } {
  const long = since ? roughly(Date.now() - Date.parse(since)) : ''
  if (alert) return { words: `Firing for ${long}`, open: 'Open the alert', to: '/alerts/$id', params: { id: alert.id } }
  if (check) return { words: `Down for ${long}`, open: 'Open the check', to: '/uptime/$id', params: { id: check.id } }
  if (deployment && deployment.verdict?.verdict === 'worse') return { words: `Deployed ${ago(deployment.at)}`, open: 'Open deployments', to: '/deployments' }
  if (slo) return { words: { breached: 'Its promise is broken', 'burning fast': 'Its error budget goes fast', 'at risk': 'At risk' }[slo.status] ?? slo.status, open: 'Open the SLO', to: '/slos/$id', params: { id: slo.id } }
  return { words: error!.status === 'regressed' ? `Back, last seen ${ago(error!.last_seen)}` : `First seen ${ago(error!.first_seen)}`, open: 'Open the exception', to: '/exceptions/$fingerprint', params: { fingerprint: error!.fingerprint } }
}

/** One matter: what is measured in a sentence, its line with the limit and the deployments, and what there is to see. */
function MatterView({ matter, range }: { matter: Matter; range: Range }) {
  const { sentence } = wordsOf(matter)
  const chart = chartOf(matter)
  // The range of the page, and further back when it began before that: the line shows how it was until then. It stands
  // still while one reads, so that the example below stays the same one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each matter and length of the range.
  const window = useMemo(() => {
    const began = matter.since ? Date.parse(matter.since) : range.to
    return { from: Math.max(range.to - 7 * DAY, Math.min(range.from, Math.floor((began - 0.75 * (range.to - began)) / 60_000) * 60_000)), to: range.to }
  }, [range.to - range.from])
  const moving = { from: window.from, to: range.to }
  const m = useMetric(chart.query, moving)
  // A rule that watches many draws the ones that broke it, not the thirty that did not.
  const broke = (matter.alert?.state?.breaches ?? []).map((b) => JSON.stringify(Object.entries(b.labels).sort())).filter((b) => b !== '[]')
  const series = broke.length ? m.series.filter((s) => broke.includes(JSON.stringify(Object.entries(s.labels).sort()))).slice(0, 4) : m.series
  const one = series.length === 1
  const markers = useDeployMarkers(moving, matter.service ? [matter.service] : undefined, !!matter.service)
  const { words, open, to, params } = standOf(matter)
  const canAck = useCan('alerts:write')
  const queryClient = useQueryClient()
  const { alert, check } = matter
  const person = usePeople()
  const state = alert?.state ?? check?.state
  const who = state?.acked_at && capital(person(state.acked_by ?? '').first)
  const ack = () =>
    api(alert ? `/v1/alerts/${alert.id}/ack` : `/v1/uptime/${check!.id}/ack`, {}, { method: 'PUT' }).then(
      () => (toast.success('You are on it: nobody else is called'), queryClient.invalidateQueries({ queryKey: [alert ? '/v1/alerts' : '/v1/uptime'] })),
      (e: Error) => toast.error(e.message),
    )
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5 @4xl:pt-1">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 basis-80 gap-1.5">
          <h2 className="max-w-[34ch] text-2xl font-semibold tracking-[-0.025em] text-balance">{sentence}</h2>
          <State tone={matter.tone} className="text-muted-foreground">{words}{who && `, ${who} is on it`}</State>
        </div>
        <div className="flex gap-2">
          {(alert || check) && !who && canAck && <Button variant="outline" size="sm" onClick={ack}>I'm on it</Button>}
          <Button asChild size="sm"><Link to={to} params={params as never}>{open}</Link></Button>
        </div>
      </header>
      {m.result.isLoading ? (
        <ChartSkeleton height={220} />
      ) : series.length ? (
        <TimeSeries times={m.times} series={series} label={one ? `${chart.label}${broke.length ? `, ${series[0]!.label}` : ''}` : undefined} quiet={chart.query.source === 'traces'} height={220} bars={chart.bars} format={(v) => m.format(v)} limit={chart.limit} markers={markers} />
      ) : (
        <ErrorBox error={m.result.error} />
      )}
      <Evidence matter={matter} window={window} />
    </div>
  )
}

/** Nothing needs a look: what goes through the system, with the deployments on it. */
function Calm({ range, watched, children }: { range: Range; watched?: boolean; children?: ReactNode }) {
  const m = useMetric({ source: 'traces', measure: 'rate' }, range)
  const markers = useDeployMarkers(range)
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5 @4xl:pt-1">
      <header className="flex flex-wrap items-start justify-between gap-x-10 gap-y-3">
        {watched !== undefined && (
          <div className="grid gap-1.5">
            <h2 className="text-2xl font-semibold tracking-[-0.025em]">{watched ? 'Everything is working' : 'Nothing is watched yet'}</h2>
            {watched ? (
              <p className="max-w-[60ch] text-muted-foreground">No alert is firing, every check answers, every SLO is on track, no deployment made things worse and no exception is new.</p>
            ) : (
              <p className="max-w-[60ch] text-muted-foreground">Data arrives, and nobody would hear if something broke. <Link to="/alerts" search={{ create: true }} className="font-medium text-primary">Add an alert</Link>, or <Link to="/uptime" className="font-medium text-primary">have your address checked</Link>.</p>
            )}
          </div>
        )}
        {children && <div className="-mx-3 -my-1 flex flex-wrap">{children}</div>}
      </header>
      {m.result.isLoading ? <ChartSkeleton height={260} /> : <TimeSeries times={m.times} series={m.series} label="Requests to all services" height={260} format={(v) => m.format(v)} markers={markers} />}
    </div>
  )
}

const sum = (series: { sum: number }[]) => series.reduce((n, s) => n + s.sum, 0)

/** Five figures for the whole project, each with its trend and the change from the period before. */
function Figures({ range }: { range: Range }) {
  const length = range.to - range.from
  const previous = { from: range.from - length, to: range.from }
  const calls = useMetric({ source: 'traces', measure: 'rate' }, range)
  const callsBefore = useMetric({ source: 'traces', measure: 'rate' }, previous)
  const errors = useMetric({ source: 'traces', measure: 'errors' }, range)
  const errorsBefore = useMetric({ source: 'traces', measure: 'errors' }, previous)
  const errorRate = useMetric({ source: 'traces', measure: 'error_rate' }, range)
  const p95 = useMetric({ source: 'traces', measure: 'p95', step: 'whole' }, range)
  const p95Before = useMetric({ source: 'traces', measure: 'p95', step: 'whole' }, previous)
  const p95Trend = useMetric({ source: 'traces', measure: 'p95' }, range)
  const exceptions = useMetric({ source: 'exceptions', measure: 'count' }, range)
  const exceptionsBefore = useMetric({ source: 'exceptions', measure: 'count' }, previous)
  const errorLogs = useMetric({ source: 'logs', measure: 'count', level: ['error', 'fatal'] }, range)
  const errorLogsBefore = useMetric({ source: 'logs', measure: 'count', level: ['error', 'fatal'] }, previous)

  type M = ReturnType<typeof useMetric>
  // Rates come back per bucket second: times the bucket, they are counts.
  const total = (m: M) => sum(m.series) * (m.result.data?.interval_seconds ?? 60)
  const reqs = total(calls)
  const reqsBefore = total(callsBefore)
  const errRate = reqs ? total(errors) / reqs : null
  const errRateBefore = reqsBefore ? total(errorsBefore) / reqsBefore : null
  const latest = (m: M) => m.result.data?.series[0]?.points.findLast(([, v]) => v !== null)?.[1] ?? null
  const figure = { range, values: (m: M) => m.series[0]?.values ?? [] }

  return (
    <section aria-label="The whole project" className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-x-9 gap-y-8">
      <Figure label="Requests" value={rate(reqs / (length / 1000))} trend={figure.values(calls)} loading={calls.result.isLoading} to="/services" delta={<Delta now={reqs} before={reqsBefore} />} />
      <Figure label="Errors" value={errRate === null ? '–' : percent(errRate)} bad={errRate !== null && errRate >= 0.05} trend={figure.values(errorRate)} loading={errors.result.isLoading || calls.result.isLoading} to="/traces" search={{ status: 'error' }} delta={<Delta now={errRate} before={errRateBefore} better="down" />} />
      <Figure label="p95 latency" value={duration(latest(p95))} trend={figure.values(p95Trend)} loading={p95.result.isLoading} to="/traces" delta={<Delta now={latest(p95)} before={latest(p95Before)} better="down" words={['slower', 'faster']} />} />
      <Figure label="Exceptions" value={compact(sum(exceptions.series))} trend={figure.values(exceptions)} loading={exceptions.result.isLoading} to="/exceptions" delta={<Delta now={sum(exceptions.series)} before={sum(exceptionsBefore.series)} better="down" />} />
      <Figure label="Error logs" value={compact(sum(errorLogs.series))} trend={figure.values(errorLogs)} loading={errorLogs.result.isLoading} to="/logs" search={{ level: ['error', 'fatal'] }} delta={<Delta now={sum(errorLogs.series)} before={sum(errorLogsBefore.series)} better="down" />} />
    </section>
  )
}

function Figure({ label, value, bad = false, delta, trend, loading, to, search }: { label: string; value: string; bad?: boolean; delta: ReactNode; trend: (number | null)[]; loading: boolean; to: string; search?: Record<string, unknown> }) {
  return (
    <Link to={to} search={search as never} className="group -m-3 grid grid-rows-[auto_auto_1fr_auto] rounded-xl p-3 transition-colors hover:bg-row-hover">
      <span className="text-sm text-muted-foreground">{label}</span>
      {loading ? <span className="placeholder my-1.5 h-6 w-20 rounded-md" /> : <span className={cn('num mt-0.5 text-2xl font-semibold tracking-[-0.03em]', bad && 'text-error')}>{value}</span>}
      <span className="pt-2.5"><Sparkline values={trend} color={bad ? 'var(--red)' : undefined} height={34} area /></span>
      <span className="min-h-[1.125rem] pt-2 text-sm">{!loading && delta}</span>
    </Link>
  )
}

function Operations({ range }: { range: Range }) {
  const navigate = useNavigate()
  const ops = useApi<{ operations: Operation[] }>('/v1/operations', { from: iso(range.from), to: iso(range.to) })
  const all = ops.data?.operations ?? []
  // Rarely-called operations have noisy percentiles: rank only those with real traffic.
  const busy = all.filter((o) => o.calls >= Math.max(5, (all[0]?.calls ?? 0) * 0.001))
  const slowest = [...busy].sort((a, b) => b.p95_ms - a.p95_ms).slice(0, 6)
  const failing = busy.filter((o) => o.errors > 0).sort((a, b) => b.errors - a.errors).slice(0, 6)
  const table = (rows: Operation[], by: 'p95' | 'errors') => (
    <DataTable
      rows={rows}
      rowKey={(o) => `${o.service} ${o.name}`}
      onRowClick={(o) => navigate({ to: '/traces', search: { service: [o.service], operation: o.name, ...(by === 'errors' && { status: 'error' }) } as never })}
      empty={<Empty icon={<Waypoints />} title={by === 'errors' ? 'No failing operations' : 'No operations'}>{by === 'errors' ? 'Every request in this range succeeded.' : 'Nothing received requests in this range.'}</Empty>}
      columns={[
        { key: 'op', header: 'Operation', cell: (o) => <span className="block max-w-[34ch] truncate" title={`${o.service} ${o.name}`}>{o.name} <span className="font-normal text-muted-foreground">{o.service}</span></span> },
        { key: 'calls', header: 'Requests', align: 'right', cell: (o) => compact(o.calls) },
        ...(by === 'p95'
          ? [{ key: 'p95', header: 'p95', align: 'right' as const, cell: (o: Operation) => <span className="font-medium text-foreground">{duration(o.p95_ms)}</span> }]
          : [
              { key: 'rate', header: 'Share', align: 'right' as const, cell: (o: Operation) => percent(o.error_rate) },
              { key: 'errors', header: 'Errors', align: 'right' as const, cell: (o: Operation) => <span className="font-semibold text-error">{compact(o.errors)}</span> },
            ]),
      ]}
    />
  )
  return (
    <div className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-11 @4xl:grid-cols-2">
        <Panel title="Slowest operations"><Once of={[ops]}>{table(slowest, 'p95')}</Once></Panel>
        <Panel title="Most errors"><Once of={[ops]}>{table(failing, 'errors')}</Once></Panel>
      </div>
    </div>
  )
}

function RecentErrors({ range }: { range: Range }) {
  const logs = useApi<LogPage>('/v1/logs', { from: iso(range.from), to: iso(range.to), level: ['error', 'fatal'], limit: 8 }, { refetchInterval: 30_000 })
  const lines = logs.data?.logs ?? []
  const navigate = useNavigate()
  return (
    <Panel title="Latest errors" actions={<More to="/logs" search={{ level: ['error', 'fatal'] }}>All error logs</More>}>
      <Once of={[logs]}>
        <DataTable
          rows={lines}
          rowKey={(l) => l.id + l.ns}
          onRowClick={(l) => (l.trace_id ? navigate({ to: '/traces/$traceId', params: { traceId: l.trace_id }, search: { span: l.span_id || undefined } }) : navigate({ to: '/logs', search: { level: ['error', 'fatal'], service: [l.service] } }))}
          empty={<Empty title="No error logs in this range" />}
          columns={[
            // Bodies are often one long JSON string: one line of it, the rest on hover.
            { key: 'body', header: 'Line', width: '100%', cell: (l) => <code className="block w-0 min-w-full truncate font-mono text-sm font-normal" title={l.body}>{l.body}</code> },
            { key: 'service', header: 'Service', cell: (l) => l.service },
            { key: 'at', header: 'When', align: 'right', cell: (l) => ago(l.timestamp) },
          ]}
        />
      </Once>
    </Panel>
  )
}

/** A project with no data yet: how to send some. */
function Onboarding() {
  return (
    <Empty icon={<Plug />} title="Connect your first service">
      <p>Point any OpenTelemetry SDK at Opklar with this project's ingest key. Traces, logs, metrics and exceptions arrive within seconds, from every language.</p>
      <Button asChild className="mt-6">
        <Link to="/welcome">Open the setup guide</Link>
      </Button>
    </Empty>
  )
}
