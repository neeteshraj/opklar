// What there is to see about a matter, each on a small grey tile that opens where it comes from: one request that shows
// it, the call it makes too often, the deployment before it, the exception behind it. Measured, never concluded.
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { ArrowRight, Bug, Database, GitBranch, Globe, type Icon, MonitorPlay, ScrollText, Server, Target, Waypoints } from '@/components/icons'
import { Lamp, Meter } from '@/components/kit'
import { type ExceptionDetail, type ExceptionGroup, type LogPage, type SpanSearch, type Trace, useApi } from '@/lib/api'
import { chartOf, type Deployment, type Matter } from '@/lib/attention'
import { ago, compact, duration, percent, roughly, when } from '@/lib/format'
import { queryFormat } from '@/lib/query'
import { iso } from '@/lib/time'
import { lasting, repeats, timeByPlace, wayTo } from '@/lib/trace-analysis'
import { cn } from '@/lib/utils'

type Tile = { icon: Icon; title: string; note?: ReactNode; to: string; params?: Record<string, string>; search?: Record<string, unknown>; body: ReactNode }

function EvidenceTile({ icon: Glyph, title, note, to, params, search, body }: Tile) {
  return (
    <Link to={to} params={params as never} search={search as never} className="group grid min-h-[13.25rem] grid-rows-[auto_1fr_auto] gap-3 rounded-xl bg-panel p-4 transition-colors hover:bg-fill">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Glyph />
        {title}
        <ArrowRight className="ml-auto -translate-x-1 text-muted-foreground opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100" />
      </h3>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-center gap-2.5">{body}</div>
      {note && <p className="text-sm text-pretty text-muted-foreground">{note}</p>}
    </Link>
  )
}

/** A name and how much of it, with a bar: from where to where, in parts of the whole. `striped`: many calls, one after the other. */
function Bar({ name, value, from = 0, to, bad = false, striped = false }: { name: string; value: string; from?: number; to: number; bad?: boolean; striped?: boolean }) {
  const color = bad ? 'var(--red)' : 'var(--bar)'
  return (
    <div className="grid gap-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate font-semibold">{name}</span>
        <span className={cn('num shrink-0', bad ? 'font-semibold text-error' : 'text-muted-foreground')}>{value}</span>
      </div>
      <div className="relative h-[9px]">
        <span className="absolute inset-y-0 min-w-[5px] rounded-[3px]" style={{ left: `${from * 100}%`, width: `${Math.max(0, to - from) * 100}%`, background: striped ? `repeating-linear-gradient(90deg, ${color} 0 2.5px, transparent 2.5px 4px)` : color }} />
      </div>
    </div>
  )
}

/** One request on its way to where it was held up, or to where it failed. */
function traceTile(trace: Trace, failing: boolean): Tile[] {
  const places = timeByPlace(trace.spans)
  // Where it failed: at the last of the failed calls that none of its own calls explain.
  const children = new Set(trace.spans.filter((s) => s.status_code === 2).map((s) => s.parent_span_id))
  const failed = failing ? trace.spans.filter((s) => s.status_code === 2 && !children.has(s.span_id)).at(-1) : undefined
  const there = failed ? places.find((p) => p.spans.includes(failed)) : places[0]
  if (!there) return []
  const way = wayTo(trace.spans, places, there)
  const shown = way.length > 4 ? [...way.slice(0, 1), ...way.slice(-3)] : way
  const total = trace.duration_ms || 1
  const run = [...repeats(trace.spans, 10).values()].sort((a, b) => lasting(b) - lasting(a))[0]
  const said = failed && (failed.status_message || failed.events.find((e) => e.name === 'exception')?.attributes['exception.message'])
  const tiles: Tile[] = [
    {
      icon: Waypoints,
      title: 'Trace',
      to: '/traces/$traceId',
      params: { traceId: trace.trace_id },
      search: { span: (failed ?? there.spans.reduce((a, b) => (b.duration_ms > a.duration_ms ? b : a))).span_id },
      note: failed ? `It fails at ${there.name}${said ? `: ${said}` : ''}${said && /[.!?]$/.test(said) ? '' : '.'}` : `${duration(there.ms)} of the ${duration(trace.duration_ms)} is spent ${there.waits ? `waiting for ${there.name}` : `in ${there.name} itself`}.`,
      body: shown.map((p) => {
        const from = Math.min(...p.spans.map((s) => s.offset_ms))
        const to = Math.max(...p.spans.map((s) => s.offset_ms + s.duration_ms))
        return <Bar key={p.name} name={p.name} value={duration(p.ms)} from={from / total} to={Math.min(1, to / total)} bad={p.name === there.name} striped={p.spans.length > 9} />
      }),
    },
  ]
  if (run) {
    const a = run[0]!.attributes
    const statement = a['db.query.text'] ?? a['db.statement']
    tiles.push({
      icon: statement ? Database : Waypoints,
      title: statement ? 'Queries' : 'Calls',
      to: '/traces/$traceId',
      params: { traceId: trace.trace_id },
      search: { span: run[0]!.span_id },
      note: `The same ${statement ? 'query' : 'call'} again and again in one request, ${duration(lasting(run))} in all.`,
      body: (
        <>
          <p className="num text-3xl leading-none font-semibold tracking-[-0.03em]">
            {compact(run.length)} <span className="text-base font-normal tracking-normal text-muted-foreground">times</span>
          </p>
          <code className="line-clamp-2 font-mono text-xs break-words text-muted-foreground">{statement ?? run[0]!.name}</code>
        </>
      ),
    })
  }
  return tiles
}

function deploymentTile(d: Deployment, m: Matter, before: string | undefined): Tile {
  const share = (s: Deployment['before']) => (s ? s.errors / Math.max(1, s.calls) : null)
  const failing = d.verdict?.errors === 'worse' || (chartOf(m).query as { measure?: string }).measure === 'error_rate'
  const [was, is] = failing ? [share(d.before), share(d.after)] : [d.before?.p95_ms ?? null, d.after?.p95_ms ?? null]
  const print = failing ? percent : duration
  const most = Math.max(was ?? 0, is ?? 0) || 1
  const gap = m.since ? Date.parse(m.since) - Date.parse(d.at) : 0
  const verdict = d.verdict?.verdict
  return {
    icon: GitBranch,
    title: 'Deployment',
    to: '/deployments',
    note: `${d.service} ${d.version} was deployed ${m.deployment && !m.alert && !m.check ? ago(d.at) : Math.abs(gap) < 60_000 ? 'in the same minute' : `${roughly(Math.abs(gap))} ${gap > 0 ? 'before' : 'after'} it began`}.${verdict === 'watching' ? ' Still being compared.' : ''}`,
    body: (
      <>
        <Bar name={before ?? 'before'} value={was === null ? 'no requests' : print(was)} to={(was ?? 0) / most} />
        <Bar name={d.version} value={is === null ? 'no requests yet' : print(is)} to={(is ?? 0) / most} bad={verdict === 'worse'} />
      </>
    ),
  }
}

const errorTile = (g: ExceptionGroup): Tile => {
  const most = Math.max(1, ...g.trend)
  return {
    icon: Bug,
    title: g.status === 'regressed' ? 'Exception, back again' : 'Exception',
    to: '/exceptions/$fingerprint',
    params: { fingerprint: g.fingerprint },
    note: `${compact(g.events)} ${g.events === 1 ? 'time' : 'times'}${g.users ? `, for ${compact(g.users)} ${g.users === 1 ? 'person' : 'people'}` : ''}. First seen ${ago(g.first_seen)}.`,
    body: (
      <>
        <div className="grid gap-0.5">
          <span className="truncate font-semibold">{g.type}</span>
          <span className="line-clamp-2 text-sm text-muted-foreground">{g.message}</span>
        </div>
        <div className="flex h-9 items-end gap-0.5" aria-hidden>
          {g.trend.map((n, i) => <span key={i} className={cn('flex-1 rounded-[2px]', n ? 'min-h-1 bg-red' : 'h-0.5 bg-bar')} style={n ? { height: `${(n / most) * 100}%` } : undefined} />)}
        </div>
      </>
    ),
  }
}

const budgetTile = (o: NonNullable<Matter['slo']>): Tile => {
  const left = o.remaining ?? 0
  const what = o.kind === 'latency' ? `of requests within ${duration(o.threshold_ms)}` : o.kind === 'uptime' ? 'of checks answered' : 'of requests without an error'
  return {
    icon: Target,
    title: 'Error budget',
    to: '/slos/$id',
    params: { id: o.id },
    note: `Promised: ${percent(o.objective)} ${what}, over ${o.window_days} days.`,
    body: (
      <>
        <p className="num text-3xl leading-none font-semibold tracking-[-0.03em]">
          {percent(Math.max(0, left))} <span className="text-base font-normal tracking-normal text-muted-foreground">left</span>
        </p>
        <Meter value={Math.max(0.02, left)} tone={left <= 0 || o.status === 'burning fast' ? 'red' : 'amber'} />
      </>
    ),
  }
}

/** Up to three tiles for a matter, the most telling first; each is there only when there is something to show. */
export function Evidence({ matter: m, window }: { matter: Matter; window: { from: number; to: number } }) {
  const { query, example } = chartOf(m)
  const span = { from: iso(window.from), to: iso(window.to) }
  const failing = query.source === 'exceptions' || (query.source === 'traces' && !/^p\d/.test(query.measure))
  const still = { staleTime: 5 * 60_000 }

  // One request of it, and the exception behind it.
  const found = useApi<SpanSearch>(example ? '/v1/traces' : null, { ...span, ...example, limit: 1 }, still)
  const groups = useApi<{ groups: ExceptionGroup[] }>(failing && !m.error && m.service ? '/v1/exceptions' : null, { ...span, service: m.service, origin: 'true' }, still)
  const thrown = useApi<ExceptionDetail>(m.error && !example ? `/v1/exceptions/${m.error.fingerprint}` : null, {}, still)
  const traceId = found.data?.spans[0]?.trace_id || thrown.data?.trace_id
  const trace = useApi<Trace>(traceId ? `/v1/traces/${traceId}` : null, {}, { staleTime: Number.POSITIVE_INFINITY })
  // What the version before was called.
  const earlier = useApi<{ deployments: Deployment[] }>(m.deployment ? '/v1/deployments' : null, { service: m.service, from: iso(window.to - 30 * 86_400_000), to: iso(window.to) }, still)
  // A rule on a metric names what broke it; what that wrote last says more.
  const labels = Object.entries(m.alert?.state?.breaches[0]?.labels ?? {}).filter(([k]) => k.includes('.'))
  const lines = query.source === 'logs' ? { service: query.service, level: query.level, q: query.q, where: query.where } : query.source === 'metrics' && (m.service || labels.length) ? { service: m.service, where: labels.map(([k, v]) => `${k}:${v}`), level: ['error', 'fatal'] } : null
  const logs = useApi<LogPage>(lines ? '/v1/logs' : null, { ...span, ...lines, limit: 3 }, still)
  const places = useApi<{ locations: { id: string; name: string }[] }>(m.check ? '/v1/uptime/locations' : null, {}, still)

  // In the order of what tells most; `null` keeps the place of what is still on its way.
  const tiles: (Tile | null)[] = []
  const { alert, check, slo, deployment } = m
  const error = m.error ?? [...(groups.data?.groups ?? [])].sort((a, b) => b.events - a.events)[0]
  if (failing && error) tiles.push(errorTile(error))
  else if (groups.isLoading) tiles.push(null)
  if (trace.data) tiles.push(...traceTile(trace.data, failing))
  else if (found.isLoading || thrown.isLoading || trace.isLoading) tiles.push(null)
  if (check?.state.locations)
    tiles.push({
      icon: Globe,
      title: 'Asked from',
      to: '/uptime/$id',
      params: { id: check.id },
      note: `Down since ${when(check.state.since)}.`,
      body: Object.entries(check.state.locations).slice(0, 4).map(([id, at]) => (
        <div key={id} className="grid grid-cols-[9px_minmax(0,1fr)] items-baseline gap-x-2.5 text-sm">
          <Lamp tone={at.fails ? 'red' : 'green'} className="self-center" />
          <span className="truncate font-semibold">{id === 'server' ? 'This server' : (places.data?.locations.find((l) => l.id === id)?.name ?? id)}</span>
          <span className="col-start-2 truncate text-muted-foreground">{at.fails ? at.last_error || 'no answer' : 'answers'}</span>
        </div>
      )),
    })
  const breaches = alert?.state?.breaches.filter((b) => Object.keys(b.labels).length) ?? []
  // One that broke is the line above; several are worth telling apart.
  if (alert && query.source === 'metrics' && breaches.length > 1) {
    const print = queryFormat(alert.query)
    const most = Math.max(...breaches.map((b) => Math.abs(b.value))) || 1
    tiles.push({
      icon: Server,
      title: 'Where',
      to: '/alerts/$id',
      params: { id: alert.id },
      note: breaches.length > 3 ? `And ${breaches.length - 3} more.` : undefined,
      body: breaches.slice(0, 3).map((b) => <Bar key={JSON.stringify(b.labels)} name={Object.values(b.labels).join(', ')} value={print(b.value)} to={Math.abs(b.value) / most} bad />),
    })
  }
  if (logs.isLoading) tiles.push(null)
  else if (logs.data?.logs.length)
    tiles.push({
      icon: ScrollText,
      title: 'Logs',
      to: '/logs',
      search: { ...lines, service: lines?.service ? [lines.service].flat() : undefined },
      note: query.source === 'logs' ? 'The latest of these lines.' : 'The latest errors it wrote.',
      body: logs.data.logs.map((l) => (
        <div key={l.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-2.5 text-xs">
          <span className="num text-muted-foreground">{when(l.timestamp)}</span>
          <code className="line-clamp-2 font-mono break-words">{l.body}</code>
        </div>
      )),
    })
  if (deployment) tiles.push(deploymentTile(deployment, m, before(earlier.data?.deployments, deployment)))
  const replay = alert?.state?.breaches.find((b) => b.replay)?.replay
  if (replay) tiles.push({ icon: MonitorPlay, title: 'Replay', to: '/replays/$id', params: { id: replay.session_id }, search: { at: replay.at }, note: 'Opens just before it happened.', body: <p className="text-lg font-semibold text-balance">See the visit it happened to</p> })
  if (slo) tiles.push(budgetTile(slo))

  const shown = tiles.slice(0, 3)
  if (!shown.length) return null
  return (
    <div className="grid gap-2.5 @2xl:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
      {shown.map((t, i) => (t ? <EvidenceTile key={t.title} {...t} /> : <div key={i} className="placeholder min-h-[13.25rem] rounded-xl" />))}
    </div>
  )
}

/** The version a deployment took over from, where it was deployed while anyone watched. */
const before = (all: Deployment[] | undefined, d: Deployment) =>
  all?.filter((o) => o.service === d.service && Date.parse(o.at) < Date.parse(d.at)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]?.version
