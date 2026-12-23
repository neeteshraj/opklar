import { Link, useSearch } from '@tanstack/react-router'
import { Activity, AlertTriangle, ArrowRight, BellRing, Bug, CheckCircle2, Gauge, Plug, ScrollText, Target, Waypoints } from '@/components/icons'
import type { ReactNode } from 'react'
import { DataTable, Delta, Empty, ErrorBox, Loading, Panel, ServiceName, Sparkline } from '@/components/kit'
import { useMetric } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { SetupChecklist } from '@/components/setup-checklist'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { type AlertRule, type ExceptionGroup, type LogPage, type ServiceSummary, useApi } from '@/lib/api'
import { ago, clock, compact, duration, percent, rate } from '@/lib/format'
import { useCurrentProject } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Operation = { service: string; name: string; calls: number; errors: number; error_rate: number; rate_per_second: number; p50_ms: number; p95_ms: number; p99_ms: number }
type Range = { from: number; to: number }

const sum = (series: { sum: number }[]) => series.reduce((n, s) => n + s.sum, 0)
/** Overall health of a service, from its error rate and how it compares with the slowest. */
const health = (s: { error_rate: number }) => (s.error_rate >= 0.05 ? 'error' : s.error_rate >= 0.01 ? 'warn' : 'ok')

/** The first page: is everything all right, and if not, where to look. */
export function OverviewPage() {
  const search = useSearch({ from: '/overview' })
  const range = useTimeRange()
  const span = range.to - range.from
  const previous = { from: range.from - span, to: range.from }
  const project = useCurrentProject()
  const window = { from: iso(range.from), to: iso(range.to) }
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', window, { refetchInterval: 30_000 })
  const logs = useApi<LogPage>('/v1/logs', { ...window, limit: 1 })
  const empty = services.data?.services.length === 0 && logs.data?.logs.length === 0

  return (
    <>
      <PageBar title={project?.name ?? 'Overview'}>
        <TimeRangePicker />
      </PageBar>
      <div className="grid gap-3 p-4">
        <SetupChecklist />
        {empty ? (
          <Onboarding />
        ) : (
          <>
            <Headlines range={range} previous={previous} />
            <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <ServiceHealth range={range} services={services} keep={search} />
              <Attention range={range} />
            </div>
            <Operations range={range} />
            <RecentErrors range={range} />
          </>
        )}
      </div>
    </>
  )
}

type Answer<T = unknown> = { data?: T; error: unknown }
/** What a panel says once its answers are in. Until then nothing is "clear" or "none": it loads, or says what failed. */
function Once({ of, children }: { of: Answer[]; children: ReactNode }) {
  const failed = of.find((a) => a.error)
  return (
    <>
      {failed && <div className="p-1"><ErrorBox error={failed.error} /></div>}
      {of.every((a) => a.data) ? children : !failed && <Loading rows={5} />}
    </>
  )
}

/** Five figures for the whole project, each with its trend and the change from the period before. */
function Headlines({ range, previous }: { range: Range; previous: Range }) {
  const seconds = (range.to - range.from) / 1000
  const step = (r: Range) => Math.min(86_400, Math.max(60, Math.round((r.to - r.from) / 1000)))
  const calls = useMetric({ source: 'traces', measure: 'rate' }, range)
  const callsBefore = useMetric({ source: 'traces', measure: 'rate' }, previous)
  const errors = useMetric({ source: 'traces', measure: 'errors' }, range)
  const errorsBefore = useMetric({ source: 'traces', measure: 'errors' }, previous)
  const errorRate = useMetric({ source: 'traces', measure: 'error_rate' }, range)
  // One bucket covering the whole range gives the true p95 over it.
  const p95 = useMetric({ source: 'traces', measure: 'p95', step: step(range) }, range)
  const p95Before = useMetric({ source: 'traces', measure: 'p95', step: step(previous) }, previous)
  const p95Trend = useMetric({ source: 'traces', measure: 'p95' }, range)
  const exceptions = useMetric({ source: 'exceptions', measure: 'count' }, range)
  const exceptionsBefore = useMetric({ source: 'exceptions', measure: 'count' }, previous)
  const errorLogs = useMetric({ source: 'logs', measure: 'count', level: ['error', 'fatal'] }, range)
  const errorLogsBefore = useMetric({ source: 'logs', measure: 'count', level: ['error', 'fatal'] }, previous)

  // Rates come back per bucket second: times the bucket, they are counts.
  const total = (m: ReturnType<typeof useMetric>) => sum(m.series) * (m.result.data?.interval_seconds ?? 60)
  const reqs = total(calls)
  const reqsBefore = total(callsBefore)
  const errRate = reqs ? total(errors) / reqs : null
  const errRateBefore = reqsBefore ? total(errorsBefore) / reqsBefore : null
  const latest = (m: ReturnType<typeof useMetric>) => m.result.data?.series[0]?.points.findLast(([, v]) => v !== null)?.[1] ?? null
  const values = (m: ReturnType<typeof useMetric>) => m.series[0]?.values ?? []

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Headline icon={<Activity />} label="Requests" value={rate(reqs / seconds)} detail={`${compact(reqs)} in this range`} delta={<Delta now={reqs} before={reqsBefore} better="up" />} trend={values(calls)} color="var(--s1)" to="/services" />
      <Headline
        icon={<AlertTriangle />}
        label="Error rate"
        value={errRate === null ? '–' : percent(errRate)}
        tone={errRate !== null && errRate >= 0.05 ? 'error' : errRate !== null && errRate >= 0.01 ? 'warn' : undefined}
        detail={`${compact(total(errors))} failed requests`}
        delta={<Delta now={errRate} before={errRateBefore} better="down" />}
        trend={values(errorRate)}
        color="var(--error)"
        to="/traces"
        search={{ status: 'error' }}
      />
      <Headline icon={<Gauge />} label="p95 latency" value={duration(latest(p95))} detail="across all requests" delta={<Delta now={latest(p95)} before={latest(p95Before)} better="down" />} trend={values(p95Trend)} color="var(--s3)" to="/traces" />
      <Headline icon={<Bug />} label="Exceptions" value={compact(sum(exceptions.series))} detail="thrown in this range" delta={<Delta now={sum(exceptions.series)} before={sum(exceptionsBefore.series)} better="down" />} trend={values(exceptions)} color="var(--s6)" to="/exceptions" />
      <Headline icon={<ScrollText />} label="Error logs" value={compact(sum(errorLogs.series))} detail="error and fatal" delta={<Delta now={sum(errorLogs.series)} before={sum(errorLogsBefore.series)} better="down" />} trend={values(errorLogs)} color="var(--warn)" to="/logs" search={{ level: ['error', 'fatal'] }} />
    </div>
  )
}

function Headline({
  icon,
  label,
  value,
  detail,
  delta,
  trend,
  color,
  tone,
  to,
  search,
}: {
  icon: ReactNode
  label: string
  value: ReactNode
  detail: string
  delta: ReactNode
  trend: (number | null)[]
  color: string
  tone?: 'error' | 'warn'
  to: string
  search?: Record<string, unknown>
}) {
  return (
    <Link to={to} search={search as never} className="group grid gap-2 rounded-md border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-row-hover">
      <span className="flex items-center justify-between text-[12px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:text-faint">
          {icon}
          {label}
        </span>
        {delta}
      </span>
      <span className={cn('num text-[24px] leading-none font-medium tracking-tight', tone === 'error' && 'text-error', tone === 'warn' && 'text-warn')}>{value}</span>
      <Sparkline values={trend} color={color} height={30} />
      <span className="text-[11px] text-faint">{detail}</span>
    </Link>
  )
}

function ServiceHealth({ range, services, keep }: { range: Range; services: Answer<{ services: ServiceSummary[] }>; keep: Record<string, unknown> }) {
  const traffic = useMetric({ source: 'traces', measure: 'rate', group_by: 'service' }, range)
  // Services that only call out (a browser app) receive no requests: their trend is all their spans.
  const outgoing = useMetric({ source: 'traces', measure: 'rate', group_by: 'service', kind: 'all' }, range)
  const trend = new Map([...outgoing.series, ...traffic.series].map((s) => [s.labels.service, s.values]))
  return (
    <Panel
      title="Services"
      actions={
        <Link to="/services" search={keep as never} className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground">
          All services <ArrowRight className="size-3" />
        </Link>
      }
      bodyClassName="p-1"
    >
      <Once of={[services]}>
        <DataTable
          rows={services.data?.services ?? []}
          rowKey={(s) => s.service}
          initialSort={{ key: 'health', desc: true }}
          empty={<Empty icon={<Waypoints className="size-5" />} title="No requests in this range">Services appear once they send traces.</Empty>}
          columns={[
            {
              key: 'health',
              header: '',
              cell: (s) => (
                <span
                  className={cn('block size-2 rounded-full', health(s) === 'error' ? 'bg-error' : health(s) === 'warn' ? 'bg-warn' : 'bg-ok')}
                  title={health(s) === 'ok' ? 'healthy' : `${percent(s.error_rate)} of requests fail`}
                />
              ),
              sort: (s) => s.error_rate,
            },
            {
              key: 'service',
              header: 'Service',
              cell: (s) => (
                <Link to="/services/$service" params={{ service: s.service }} search={keep as never} className="hover:underline">
                  <ServiceName name={s.service} />
                </Link>
              ),
              sort: (s) => s.service,
            },
            { key: 'trend', header: 'Traffic', cell: (s) => <Sparkline values={trend.get(s.service) ?? []} height={20} className="w-28" /> },
            { key: 'rate', header: 'Requests', align: 'right', cell: (s) => rate(s.rate_per_second), sort: (s) => s.rate_per_second },
            { key: 'errors', header: 'Errors', align: 'right', cell: (s) => <span className={cn(health(s) === 'error' && 'text-error', health(s) === 'warn' && 'text-warn')}>{percent(s.error_rate)}</span>, sort: (s) => s.error_rate },
            { key: 'p95', header: 'p95', align: 'right', cell: (s) => duration(s.p95_ms), sort: (s) => s.p95_ms },
          ]}
        />
      </Once>
    </Panel>
  )
}

/** What someone on call should look at first: alerts firing, exceptions never seen before, regressions. */
function Attention({ range }: { range: Range }) {
  const alerts = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 30_000 })
  const exceptions = useApi<{ groups: ExceptionGroup[] }>('/v1/exceptions', { from: iso(range.from), to: iso(range.to), origin: 'true' })
  const slos = useApi<{ slos: { id: string; name: string; service: string; check?: { name: string } | null; status: string; remaining: number | null; burn_1h: number | null }[] }>('/v1/slos', {}, { refetchInterval: 60_000 })
  const firing = (alerts.data?.rules ?? []).filter((r) => r.enabled && r.state?.state === 'firing')
  // Worst first: breached, then burning fast, then running low.
  const troubled = (slos.data?.slos ?? []).filter((o) => ['breached', 'burning fast', 'at risk'].includes(o.status)).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0))
  const day = Date.now() - 86_400_000
  const fresh = (exceptions.data?.groups ?? []).filter((g) => Date.parse(g.first_seen) > day || g.status === 'regressed').slice(0, 5)
  // A failed refresh leaves the last answer in place: that is no longer "clear".
  const calm = firing.length === 0 && fresh.length === 0 && troubled.length === 0 && ![alerts, exceptions, slos].some((a) => a.error)
  return (
    <Panel title="Needs attention" bodyClassName="grid content-start gap-1 p-2">
      <Once of={[alerts, exceptions, slos]}>
        {calm && (
          <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
            <CheckCircle2 className="size-6 text-ok" />
            <p className="text-[13px] font-medium">All clear</p>
            <p className="text-[12px] text-muted-foreground">No alerts firing, every SLO on track, no new or returning exceptions.</p>
          </div>
        )}
        {firing.map((r) => (
          <Link key={r.id} to="/alerts/$id" params={{ id: r.id }} className="grid gap-0.5 rounded-[4px] px-2 py-2 hover:bg-row-hover">
            <span className="flex items-center gap-2 text-[12.5px] font-medium">
              <BellRing className="size-3.5 text-error" />
              <span className="truncate">{r.name}</span>
              {r.state && <span className="ml-auto shrink-0 text-[11px] font-normal text-faint">{ago(r.state.since)}</span>}
            </span>
            <span className="line-clamp-2 pl-5.5 text-[11.5px] text-muted-foreground">{r.state?.message}</span>
          </Link>
        ))}
        {troubled.map((o) => (
          <Link key={o.id} to="/slos/$id" params={{ id: o.id }} className="grid gap-0.5 rounded-[4px] px-2 py-2 hover:bg-row-hover">
            <span className="flex items-center gap-2 text-[12.5px] font-medium">
              <Target className={cn('size-3.5', o.status === 'at risk' ? 'text-warn' : 'text-error')} />
              <span className="truncate">{o.name}</span>
              <span className={cn('ml-auto shrink-0 rounded-[3px] px-1 text-[10px] font-medium', o.status === 'at risk' ? 'bg-warn/15 text-warn' : 'bg-error/15 text-error')}>{o.status}</span>
            </span>
            <span className="truncate pl-5.5 text-[11.5px] text-muted-foreground">
              {o.check !== undefined ? (o.check?.name ?? 'deleted check') : o.service} · {o.remaining === null ? '' : o.remaining <= 0 ? 'error budget spent' : `${Math.round(o.remaining * 100)}% of the error budget left`}
              {o.burn_1h !== null && ` · burning ${o.burn_1h.toFixed(1)}× over the last hour`}
            </span>
          </Link>
        ))}
        {fresh.map((g) => (
          <Link key={g.fingerprint} to="/exceptions/$fingerprint" params={{ fingerprint: g.fingerprint }} className="grid gap-0.5 rounded-[4px] px-2 py-2 hover:bg-row-hover">
            <span className="flex items-center gap-2 text-[12.5px] font-medium">
              <Bug className={cn('size-3.5', g.status === 'regressed' ? 'text-error' : 'text-primary')} />
              <span className="truncate">{g.type}</span>
              <span className={cn('ml-auto shrink-0 rounded-[3px] px-1 text-[10px] font-medium', g.status === 'regressed' ? 'bg-error/15 text-error' : 'bg-primary/15 text-primary')}>
                {g.status === 'regressed' ? 'regressed' : 'new'}
              </span>
            </span>
            <span className="truncate pl-5.5 text-[11.5px] text-muted-foreground">
              {g.services[0]} · {compact(g.events)} events · {g.message}
            </span>
          </Link>
        ))}
      </Once>
    </Panel>
  )
}

function Operations({ range }: { range: Range }) {
  const ops = useApi<{ operations: Operation[] }>('/v1/operations', { from: iso(range.from), to: iso(range.to) })
  const all = ops.data?.operations ?? []
  // Rarely-called operations have noisy percentiles: rank only those with real traffic.
  const busy = all.filter((o) => o.calls >= Math.max(5, (all[0]?.calls ?? 0) * 0.001))
  const slowest = [...busy].sort((a, b) => b.p95_ms - a.p95_ms).slice(0, 6)
  const failing = [...busy].filter((o) => o.errors > 0).sort((a, b) => b.errors - a.errors).slice(0, 6)
  const table = (rows: Operation[], highlight: 'p95' | 'errors') => (
    <DataTable
      rows={rows}
      rowKey={(o) => `${o.service} ${o.name}`}
      empty={<Empty title={highlight === 'errors' ? 'No failing operations' : 'No operations'}>{highlight === 'errors' ? 'Every request in this range succeeded.' : 'Nothing received requests in this range.'}</Empty>}
      columns={[
        {
          key: 'op',
          header: 'Operation',
          cell: (o) => (
            <Link to="/traces" search={{ service: [o.service], operation: o.name, ...(highlight === 'errors' && { status: 'error' }) } as never} className="grid min-w-0 hover:underline">
              <span className="num truncate">{o.name}</span>
              <span className="text-[11px] text-faint">{o.service}</span>
            </Link>
          ),
        },
        { key: 'calls', header: 'Requests', align: 'right', cell: (o) => compact(o.calls) },
        highlight === 'p95'
          ? { key: 'p95', header: 'p95', align: 'right', cell: (o) => <span className="font-medium">{duration(o.p95_ms)}</span> }
          : { key: 'errors', header: 'Errors', align: 'right', cell: (o) => <span className="font-medium text-error">{compact(o.errors)}</span> },
        highlight === 'p95'
          ? { key: 'p99', header: 'p99', align: 'right', cell: (o) => duration(o.p99_ms) }
          : { key: 'rate', header: 'Rate', align: 'right', cell: (o) => percent(o.error_rate) },
      ]}
    />
  )
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Slowest operations" bodyClassName="p-1">
        <Once of={[ops]}>{table(slowest, 'p95')}</Once>
      </Panel>
      <Panel title="Most errors" bodyClassName="p-1">
        <Once of={[ops]}>{table(failing, 'errors')}</Once>
      </Panel>
    </div>
  )
}

function RecentErrors({ range }: { range: Range }) {
  const logs = useApi<LogPage>('/v1/logs', { from: iso(range.from), to: iso(range.to), level: ['error', 'fatal'], limit: 8 }, { refetchInterval: 30_000 })
  const lines = logs.data?.logs ?? []
  return (
    <Panel
      title="Latest errors"
      actions={
        <Link to="/logs" search={{ level: ['error', 'fatal'] }} className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground">
          All error logs <ArrowRight className="size-3" />
        </Link>
      }
      bodyClassName="p-1"
    >
      <Once of={[logs]}>
        {lines.length === 0 ? (
          <Empty icon={<ScrollText className="size-5" />} title="No error logs in this range" />
        ) : (
          <ul className="num grid min-w-0 text-[12px]">
            {lines.map((l) => (
              <li key={l.id + l.ns} className="flex min-w-0 items-start gap-3 rounded-[3px] px-2.5 py-1.5 hover:bg-row-hover">
                <span className="min-w-[86px] shrink-0 whitespace-nowrap text-faint">{clock(l.timestamp)}</span>
                <span className="w-32 shrink-0 truncate font-sans text-muted-foreground">{l.service}</span>
                {/* Bodies are often one long JSON string: wrap anywhere, two lines at most, the rest on hover. */}
                <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]" title={l.body}>{l.body}</span>
                {l.trace_id && (
                  <Link to="/traces/$traceId" params={{ traceId: l.trace_id }} search={{ span: l.span_id || undefined }} className="shrink-0 text-faint hover:text-primary" aria-label="Open its trace">
                    <Waypoints className="size-3.5" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </Once>
    </Panel>
  )
}

/** A project with no data yet: how to send some. */
function Onboarding() {
  return (
    <section className="grid place-items-center rounded-md border border-dashed bg-card px-6 py-16 text-center">
      <span className="mb-4 grid size-12 place-items-center rounded-full bg-primary/10 text-primary">
        <Plug className="size-5" />
      </span>
      <h2 className="text-[17px] font-semibold tracking-[-0.01em]">Connect your first service</h2>
      <p className="mt-1.5 max-w-md text-[13px] text-muted-foreground">
        Point any OpenTelemetry SDK at Opklar with this project's ingest key: traces, logs, metrics and exceptions start arriving within seconds. Every language works.
      </p>
      <Button asChild size="sm" className="mt-5 h-8 gap-1.5 rounded-md">
        <Link to="/welcome">
          Open the setup guide <ArrowRight className="size-3.5" />
        </Link>
      </Button>
    </section>
  )
}
