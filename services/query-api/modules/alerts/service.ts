// Alert rules: evaluating them against metric queries, tracking their state, and notifying on changes.
import { significant as num, withUnit } from '../../../shared/metric.ts'
import { log } from '../../../shared/runtime.ts'
import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { LATE_MS, withZeros } from '../../lib/series.ts'
import { ExceptionService } from '../exceptions/service.ts'
import { LogService } from '../logs/service.ts'
import { MetricService } from '../metrics/service.ts'
import { TraceService } from '../traces/service.ts'
import { VitalsService } from '../vitals/service.ts'
import { ReplayService } from '../replays/service.ts'
import { UptimeService } from '../uptime/service.ts'
import { DeploymentService } from '../deployments/service.ts'
import { SETTLE_MS } from '../deployments/verdict.ts'
import { backtest } from './backtest.ts'
import { exported, plan } from '../../lib/transfer.ts'

export const RULES_FORMAT = 'opklar.alert-rules/1'
import { ProfileService } from '../profiles/service.ts'
import { isShare, type PanelQuery } from '../dashboards/schema.ts'
import { Notifier } from './notifier.ts'
import { escalations, matchingRoutes, type Route, type ScheduleSpec, servicesOf, targets } from './oncall.ts'
import { activeWindow, listed, type SilenceWindow, type WindowSpec } from './windows.ts'
import { asOf } from '../../lib/repeat.ts'
import { AlertRepository } from './repository.ts'
import { type Breach, type Reduce, type Result, type Rule, type RuleSpec, ruleSchema, type State } from './schema.ts'

const MINUTE = 60_000
const labelText = (l: Record<string, string>) => Object.values(l).join(' · ') || 'all'
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const reduceOf = (kind: Reduce, v: number[]) =>
  kind === 'last' ? v.at(-1)! : kind === 'max' ? Math.max(...v) : kind === 'min' ? Math.min(...v) : kind === 'sum' ? sum(v) : sum(v) / v.length
/** Measures that add up within a bucket: a bucket still filling reads low, so it is left out. */
const COUNTED = new Set(['rate', 'increase', 'count', 'errors', 'error_rate'])
/**
 * Whether a rule counts rows all together: where there are none, that is 0. Split into groups, one gone quiet would
 * read 0 only until it leaves the window and then be gone, so each is judged on what it has.
 */
const countsRows = (q: PanelQuery) =>
  (q.source === 'logs' || q.source === 'exceptions' || (q.source === 'traces' && (q.measure === 'rate' || q.measure === 'errors')) || (q.source === 'replays' && !isShare(q))) && !q.group_by
const TRACE_WHAT = { rate: 'requests/s', errors: 'errors/s', error_rate: 'error rate', p50: 'p50 latency', p90: 'p90 latency', p95: 'p95 latency', p99: 'p99 latency' }

/** Which exceptions a rule watches, in words: " CardDeclinedError of payment". */
function describeScope(q: PanelQuery) {
  if (q.source !== 'exceptions') return ''
  return `${q.type ? ` ${q.type}` : ''}${q.fingerprint ? ` (group ${q.fingerprint})` : ''}${q.service?.length ? ` of ${q.service.join(', ')}` : ''}${q.origin ? ' where they started' : ''}`
}

/** How a rule's query reads in a notification: "p95 latency of checkout", "error logs of payment". */
function describe(q: PanelQuery, agg: string) {
  const of = (services?: string[]) => (services?.length ? ` of ${services.join(', ')}` : '')
  if (q.source === 'metrics') return `${q.agg ?? agg} of ${q.metric}`
  if (q.source === 'traces') return `${TRACE_WHAT[q.measure]}${of(q.service)}${q.operation ? ` ${q.operation}` : ''}`
  if (q.source === 'exceptions') return `${q.measure === 'rate' ? 'exceptions/s' : 'exceptions'}${describeScope(q)}`
  if (q.source === 'uptime') {
    const what = { duration_ms: 'time taken', failed_share: 'share of failed checks', lcp_ms: 'LCP', ttfb_ms: 'TTFB', load_ms: 'load time', cls: 'CLS' }[q.measure]
    return `${q.measure === 'failed_share' ? what : `${q.stat} ${what}`} of ${q.check?.length ? `${q.check.length} uptime ${q.check.length === 1 ? 'check' : 'checks'}` : q.tag ? `uptime checks tagged ${q.tag}` : 'every uptime check'}`
  }
  if (q.source === 'vitals') return `${q.stat === 'poor_share' ? `share of visits with poor ${q.metric}` : `${q.stat} ${q.metric}`}${q.page ? ` of ${q.page}` : ''}${q.device ? ` on ${q.device}` : ''}${q.host ? ` at ${q.host}` : ''}`
  if (q.source === 'replays') {
    const app = `${of(q.service)}${q.release ? ` ${q.release}` : ''}`
    if (isShare(q)) return `share of ${q.measure === 'error_free' ? 'visits' : 'people'}${app} without an error in the page`
    const clicks = q.kind ? `${q.kind} clicks` : 'rage and dead clicks'
    return `${q.measure === 'sessions' ? `sessions with ${clicks}` : clicks}${q.element ? ` on ${q.element}` : ''}${q.page ? ` at ${q.page}` : ''}${app}`
  }
  if (q.source === 'profiles')
    return !q.function
      ? `${q.type} of ${q.service}`
      : q.measure === 'value'
        ? `${q.type} in ${q.function} of ${q.service}`
        : `share of the ${q.type} of ${q.service} in ${q.function}${q.measure === 'self_share' ? ' itself' : ''}`
  const levels = q.level?.length ? `${q.level.join('/')} ` : ''
  return `${levels}${q.measure === 'rate' ? 'logs/s' : 'logs'}${of(q.service)}${q.q ? ` containing "${q.q}"` : ''}`
}
/** Rates are per second whatever the unit; everything else is in the query's unit. */
const unitOf = (r: { agg: string; unit: string }) => (r.agg === 'rate' ? '/s' : r.unit)
const RANK = { firing: 0, nodata: 1, ok: 2 } as const

@Service(AlertRepository, MetricService, TraceService, LogService, ExceptionService, Notifier, VitalsService, DeploymentService, ProfileService, UptimeService, ReplayService)
export class AlertService extends BaseService<AlertRepository> {
  private readonly metrics: MetricService
  private readonly traces: TraceService
  private readonly logs: LogService
  private readonly exceptions: ExceptionService
  private readonly notifier: Notifier
  private readonly vitals: VitalsService
  private readonly uptime: UptimeService
  private readonly replays: ReplayService
  private readonly deployments: DeploymentService
  private readonly profiles: ProfileService

  constructor(repo: AlertRepository, metrics: MetricService, traces: TraceService, logs: LogService, exceptions: ExceptionService, notifier: Notifier, vitals: VitalsService, deployments: DeploymentService, profiles: ProfileService, uptime: UptimeService, replays: ReplayService) {
    super(repo)
    this.replays = replays
    this.uptime = uptime
    this.metrics = metrics
    this.traces = traces
    this.logs = logs
    this.exceptions = exceptions
    this.notifier = notifier
    this.vitals = vitals
    this.deployments = deployments
    this.profiles = profiles
  }

  /**
   * The rule's query as series over [from, to], with 0 where nothing was counted. Looking back (`past`) further than
   * the project goes they begin with the first there was, if any: the days before it sent anything were no silence.
   */
  private async series(project: string, q: PanelQuery, from: number, to: number, step: number, past = false) {
    const result = await this.ask(project, q, from, to, step)
    if (!countsRows(q)) return result
    const rows = result.series[0]?.points ?? []
    const young = past && rows[0] && !(await this.repo.heard(project, from, '<'))
    // Requests are kept by the minute: the one that `from` lies in is not read, and is no 0.
    const start = young ? rows[0]![0] : q.source === 'traces' ? Math.ceil(from / MINUTE) * 60 : from / 1000
    return { ...result, series: [{ labels: {}, points: withZeros(rows, start, to, result.interval_seconds) }] }
  }

  /** The query's series, whatever its source: each answers in the same shape. */
  private ask(project: string, q: PanelQuery, from: number, to: number, step: number) {
    const window = { from, to }
    if (q.source === 'metrics') return this.metrics.query(project, q.metric, { agg: q.agg, group_by: q.group_by, where: q.where, step }, window)
    // Traces come from the per-minute rollup: a minute is their finest step.
    if (q.source === 'traces') return this.traces.series(project, { ...q, kind: q.kind ?? 'entry', step: Math.max(60, step) }, window, false)
    if (q.source === 'logs') return this.logs.series(project, { ...q, from, to, step }, false)
    if (q.source === 'vitals') return this.vitals.series(project, q, window, Math.max(60, step))
    if (q.source === 'uptime') return this.uptime.series(project, q, window, Math.max(60, step))
    if (q.source === 'replays') return this.replays.series(project, q, window, Math.max(60, step), true)
    if (q.source === 'profiles') return this.profiles.series(project, q, window, Math.max(60, step))
    return this.exceptions.series(project, { ...q, step }, window, false)
  }

  /** New groups, or regressions, in the window: each one a breach, labelled with what failed where. */
  private async exceptionEvents(project: string, r: RuleSpec, now: number): Promise<Result> {
    const c = r.condition
    const q = r.query
    if (q.source !== 'exceptions' || (c.type !== 'new' && c.type !== 'regression')) throw new Error('not an exception event rule')
    const w = { from: now - c.window_minutes * MINUTE, to: now }
    const filters = { service: q.service, type: q.type, fingerprint: q.fingerprint, origin: q.origin }
    const groups =
      c.type === 'new'
        ? (await this.exceptions.newGroups(project, w, filters)).map((g) => ({ fingerprint: g.fingerprint, what: `${g.g_type} in ${g.g_service}`, events: g.events }))
        : (await this.exceptions.regressions(project, w, filters)).map((g) => ({ fingerprint: g.fingerprint, what: `${g.last_type} in ${g.services[0] ?? ''}`, events: g.events }))
    const kind = c.type === 'new' ? 'New exceptions' : 'Resolved exceptions happening again'
    const breaches = groups.map((g) => ({ labels: { group: g.what, fingerprint: g.fingerprint }, value: g.events }))
    if (!groups.length) return { state: 'ok', value: null, breaches, message: `${c.type === 'new' ? 'No new exceptions' : 'No regressions'}${describeScope(q)} in the last ${c.window_minutes}m` }
    const list = groups.slice(0, 5).map((g) => `${g.what} (${g.events})`).join(', ')
    return { state: 'firing', value: groups.length, breaches, message: `${kind}${describeScope(q)} in the last ${c.window_minutes}m: ${list}${groups.length > 5 ? ` and ${groups.length - 5} more` : ''}` }
  }

  /** Deploys judged worse in the window (a deploy is judged SETTLE_MS after it goes out): each one a breach. */
  private async deployEvents(project: string, r: RuleSpec, now: number): Promise<Result> {
    const q = r.query
    if (q.source !== 'traces' || r.condition.type !== 'deploy') throw new Error('not a deploy rule')
    const since = now - r.condition.window_minutes * MINUTE - SETTLE_MS
    // ponytail: lists every deploy in the window and judges each (two rollup reads apiece); store verdicts if rules multiply.
    const all = await this.deployments.list(project, { from: since - 15 * MINUTE, to: now })
    const worse = all.filter((d) => Date.parse(d.at) >= since && d.verdict?.verdict === 'worse' && (!q.service?.length || q.service.includes(d.service)))
    const scope = q.service?.length ? ` of ${q.service.join(', ')}` : ''
    if (!worse.length) return { state: 'ok', value: null, breaches: [], message: `No deploy${scope} made things worse in the last ${r.condition.window_minutes}m` }
    const pct = (w: { calls: number; errors: number }) => `${num((w.errors / Math.max(1, w.calls)) * 100)}%`
    const what = (d: (typeof worse)[number]) =>
      [d.verdict?.errors === 'worse' && `errors ${pct(d.before!)} → ${pct(d.after!)}`, d.verdict?.latency === 'worse' && `p95 ${withUnit(d.before!.p95_ms!, 'ms')} → ${withUnit(d.after!.p95_ms!, 'ms')}`].filter(Boolean).join(', ')
    const breaches = worse.map((d) => ({ labels: { service: d.service, version: d.version }, value: d.after!.calls ? d.after!.errors / d.after!.calls : 0 }))
    const list = worse.slice(0, 5).map((d) => `${d.service} ${d.version} (${what(d)})`).join('; ')
    return { state: 'firing', value: worse.length, breaches, message: `A deploy made things worse: ${list}${worse.length > 5 ? ` and ${worse.length - 5} more` : ''}` }
  }

  // ---------- evaluation ----------

  /** Runs the rule's query now and decides whether it is firing, and for which series. */
  async evaluate(project: string, r: RuleSpec, now = Date.now()): Promise<Result> {
    const c = r.condition
    if (c.type === 'new' || c.type === 'regression') return this.exceptionEvents(project, r, now)
    if (c.type === 'deploy') return this.deployEvents(project, r, now)
    const windowFrom = now - c.window_minutes * MINUTE
    const counts = countsRows(r.query)
    // A count is judged over whole buckets, the last of which may have ended LATE_MS ago: it is read from that much earlier.
    // Requests are kept by the minute: without the one its window begins in, a rule over one minute has none to judge.
    // Not of sessions, which count at their first click in what is read: one that clicked before the window would not count in it.
    const sessions = r.query.source === 'replays' && r.query.measure === 'sessions'
    const from = c.type === 'anomaly' ? now - c.baseline_hours * 60 * MINUTE : counts && !sessions ? windowFrom - LATE_MS - MINUTE : r.query.source === 'traces' ? windowFrom - MINUTE : windowFrom
    // A share is of everyone in the window together: averaged by the minute, a quiet one would count as much as a full one.
    const share = r.query.source === 'replays' && isShare(r.query)
    const step = share ? c.window_minutes * 60 : c.window_minutes >= 5 || c.type === 'anomaly' ? 60 : 10
    // ponytail: judges the 30 largest series the query returns; page through series if rules split wider.
    const result = await this.series(project, r.query, from, now, step, c.type === 'anomaly')
    const bucket = result.interval_seconds * 1000
    const counted = COUNTED.has(result.agg) || result.unit.endsWith('/s')
    // A bucket is judged once it is complete, for counted measures; others can be read as they come.
    const usable = (t: number) => !counted || t * 1000 + bucket <= now
    // The window's first bucket: the one it begins in, or for a share the one it is (its time is in whole seconds). A
    // count's window ends with its last bucket.
    const end = counts && result.series[0]?.points.at(-1)?.[0]
    const since = end ? end * 1000 + bucket - c.window_minutes * MINUTE : windowFrom - (share ? 1000 : bucket)
    const breaches: Breach[] = []
    let seen = 0
    let nothing = counts
    for (const s of result.series) {
      const current = s.points.filter(([t, v]) => v !== null && usable(t) && t * 1000 >= since).map(([, v]) => v!)
      if (!current.length) continue
      seen++
      nothing &&= current.every((v) => v === 0)
      const value = reduceOf(c.reduce, current)
      if (c.type === 'threshold') {
        if (c.op === 'above' ? value > c.threshold : value < c.threshold) breaches.push({ labels: s.labels, value })
        continue
      }
      // The baseline: every point before the window. Too little history, or a flat line, cannot judge.
      const base = s.points.filter(([t, v]) => v !== null && t * 1000 < since).map(([, v]) => v!)
      if (base.length < 10) continue
      // A sum is held against what as many buckets add up to. And a count is never surer than one row a bucket: after
      // hours of nothing, one error is no spike.
      const n = c.reduce === 'sum' ? current.length : 1
      const row = counts ? (result.unit.endsWith('/s') ? 1 / result.interval_seconds : 1) : 0
      const mean = (base.reduce((a, b) => a + b, 0) / base.length) * n
      const sd = Math.max(row, Math.sqrt(base.reduce((a, b) => a + (b - mean / n) ** 2, 0) / base.length)) * Math.sqrt(n)
      if (sd === 0) continue
      const z = (value - mean) / sd
      if ((c.direction !== 'below' && z > c.sensitivity) || (c.direction !== 'above' && z < -c.sensitivity)) breaches.push({ labels: s.labels, value, expected: mean })
    }
    const what = describe(r.query, result.agg)
    const u = (v: number) => withUnit(v, unitOf(result))
    const reduced = share ? '' : `${c.reduce} `
    const rule =
      c.type === 'threshold'
        ? `${c.op} ${u(c.threshold)} (${reduced}over ${c.window_minutes}m)`
        : `${c.direction === 'both' ? 'away from' : c.direction} normal by over ${c.sensitivity}σ (${reduced}over ${c.window_minutes}m vs the previous ${c.baseline_hours}h)`
    breaches.sort((a, b) => b.value - a.value)
    const worst = c.type === 'threshold' && c.op === 'below' ? breaches.at(-1) : breaches[0]
    const least = r.query.source === 'replays' && r.query.min_visits
    if (!seen) return { state: 'nodata', value: null, breaches, message: least ? `Under ${least} in the last ${c.window_minutes}m, too few for the ${what}` : `No data for ${what} in the last ${c.window_minutes}m` }
    // Nothing counted and nothing else heard of the project either: that is silence, not good news.
    if (!breaches.length && nothing && !(await this.repo.heard(project, Math.min(windowFrom, now - 5 * MINUTE)))) return { state: 'nodata', value: null, breaches, message: `No data for ${what} in the last ${c.window_minutes}m, nor anything else from the project` }
    if (!breaches.length) return { state: 'ok', value: null, breaches, message: `${what} is not ${rule}` }
    if (r.query.source === 'replays') {
      // What to watch is a help, not the alert: without it the rule still fires.
      const latest = await this.replays.latest(project, r.query, { from: windowFrom, to: now }).catch((err: Error) => {
        log.warn({ err: err.message }, 'no replay found for an alert')
        return new Map<string, Breach['replay']>()
      })
      for (const b of breaches) b.replay = latest.get(Object.values(b.labels)[0] ?? '')
    }
    const list = breaches.slice(0, 5).map((b) => `${labelText(b.labels)} ${u(b.value)}${b.expected === undefined ? '' : ` (normal ${u(b.expected)})`}`).join(', ')
    return { state: 'firing', value: worst!.value, breaches: breaches.slice(0, 50), message: `${what} ${rule}: ${list}${breaches.length > 5 ? ` and ${breaches.length - 5} more` : ''}` }
  }

  /**
   * How a threshold rule's measure ran over a period, at about the rule's own window: its p1, p50, p90, p99 and
   * maximum, across every series it watches. For suggesting thresholds. Null when there are no values.
   */
  async percentiles(project: string, r: RuleSpec, from: number, to: number) {
    const c = r.condition
    if (c.type !== 'threshold') return null
    // ponytail: buckets at the rule's window (at most ~3000 a series) approximate its reduce; good enough to suggest.
    const step = Math.max(60, c.window_minutes * 60, Math.ceil((to - from) / 1000 / 3000))
    const result = await this.series(project, r.query, from, to, step, true)
    const values = result.series.flatMap((s) => s.points.map(([, v]) => v).filter((v): v is number => v !== null && Number.isFinite(v))).sort((a, b) => a - b)
    if (!values.length) return null
    const at = (q: number) => values[Math.min(values.length - 1, Math.floor(q * values.length))]!
    return { p1: at(0.01), p50: at(0.5), p90: at(0.9), p99: at(0.99), max: values.at(-1)!, unit: unitOf(result) }
  }

  /** What a threshold rule would have done over the last `days`: how often it would have fired, and for how long. */
  async backtest(project: string, r: RuleSpec, days: number) {
    const c = r.condition
    if (c.type !== 'threshold') throw fail(400, 'only threshold rules can be replayed')
    const to = Date.now()
    const from = to - days * 86_400_000
    // At most about 20,000 buckets a series; the window before `from` too, so the first moments are judged whole. A share has one a window, as it is judged.
    const step = r.query.source === 'replays' && isShare(r.query) ? c.window_minutes * 60 : Math.max(60, Math.ceil((to - from) / 1000 / 20_000))
    const result = await this.series(project, r.query, from - c.window_minutes * MINUTE, to, step, true)
    return { days, ...backtest(result.series.map((s) => s.points), c, from, to, result.interval_seconds || step) }
  }

  /** One pass over every enabled rule of every project. Only firing, and its end, notify. */
  async evaluateAll() {
    // Each project's routes and schedules, read once per pass.
    const oncall = new Map<string, Promise<{ routes: Route[]; schedules: Map<string, ScheduleSpec> }>>()
    const oncallOf = (project: string) => {
      if (!oncall.has(project))
        oncall.set(
          project,
          Promise.all([this.repo.oncall(project, 'route'), this.repo.oncall(project, 'schedule')]).then(([routes, schedules]) => ({ routes, schedules: new Map(schedules.map((s) => [s.id, s])) })),
        )
      return oncall.get(project)!
    }
    // Each project's silence windows, read once per pass.
    const windows = new Map<string, Promise<SilenceWindow[]>>()
    const windowsOf = (project: string) => {
      if (!windows.has(project)) windows.set(project, this.repo.windows(project).catch(() => []))
      return windows.get(project)!
    }
    for (const rule of await this.repo.all()) {
      if (!rule.enabled) continue
      const [[prev], [silence]] = await Promise.all([this.repo.states(rule.project, [rule.id]), this.repo.silences(rule.project, [rule.id])])
      const result = await this.evaluate(rule.project, rule).catch((err: Error): Result => ({ state: 'nodata', value: null, breaches: [], message: `Could not evaluate: ${err.message}` }))
      // Silenced by hand, or by a window over the services it is about (as its query names them, or as it breaches).
      const silenced = !!silence || !!activeWindow(await windowsOf(rule.project), servicesOf(rule, result))
      const now = new Date().toISOString()
      const changed = (prev?.state ?? 'ok') !== result.state
      const state: State = { ...result, since: changed || !prev ? now : prev.since, evaluated_at: now }
      // Still the same firing: whoever acknowledged it, and any escalation, carry over.
      if (!changed && prev) Object.assign(state, { acked_at: prev.acked_at, acked_by: prev.acked_by, escalated: prev.escalated })
      // Still firing, but something new joined (another series, another new exception): say so too.
      const known = new Set((prev?.breaches ?? []).map((b) => JSON.stringify(b.labels)))
      const grew = !changed && result.state === 'firing' && result.breaches.some((b) => !known.has(JSON.stringify(b.labels)))
      if (grew || changed) await this.repo.record(rule, state)
      // A firing held back by a silence is sent when the silence ends, if the rule is still firing.
      const held = !!prev?.unsent && result.state === 'firing'
      const due = grew || (changed && (result.state === 'firing' || prev?.state === 'firing')) || (held && !silenced)
      if (silenced) state.unsent = (due || held) && result.state === 'firing'
      const { routes, schedules } = await oncallOf(rule.project).catch(() => ({ routes: [] as Route[], schedules: new Map<string, ScheduleSpec>() }))
      const matched = matchingRoutes(routes, rule, state)
      // Unacknowledged too long: the next person on call is told, once per firing.
      const escalate = silenced ? [] : escalations(matched, schedules, state)
      if (escalate.length) state.escalated = true
      // Saved before anyone is told: whoever opens the rule from the notification sees what it says.
      await this.repo.setState(rule, state)
      if (!silenced && due) await this.notifier.send(rule, state, false, targets(rule, matched, schedules))
      if (escalate.length) await this.notifier.send(rule, state, false, escalate, 'Escalated')
    }
  }

  /** Evaluates every `seconds`. Each replica runs the timer; a lock lets one of them evaluate per interval. Returns a stop function. */
  startEvaluator(seconds: number) {
    const timer = setInterval(async () => {
      try {
        if (await this.repo.lock(seconds - 1)) await this.evaluateAll()
      } catch (err) {
        log.warn({ err: (err as Error).message }, 'alert evaluation failed')
      }
    }, seconds * 1000)
    timer.unref()
    return () => clearInterval(timer)
  }

  // ---------- rules ----------

  get email() {
    return this.notifier.email
  }

  /** Rules with their current state, firing first. */
  async list(project: string) {
    const rules = await this.repo.list(project)
    const ids = rules.map((r) => r.id)
    const [states, silences, windows] = await Promise.all([this.repo.states(project, ids), this.repo.silences(project, ids), this.repo.windows(project)])
    return rules
      .map((r, i) => this.view(r, states[i] ?? null, silences[i] ?? null, windows))
      .sort((a, b) => RANK[a.state?.state ?? 'ok'] - RANK[b.state?.state ?? 'ok'] || a.name.localeCompare(b.name))
  }

  async get(project: string, id: string) {
    const rule = await this.find(project, id)
    const [[state], [silence], events, windows] = await Promise.all([this.repo.states(project, [id]), this.repo.silences(project, [id]), this.repo.ruleEvents(project, id), this.repo.windows(project)])
    return { ...this.view(rule, state ?? null, silence ?? null, windows), events }
  }

  /** A new rule; `id` only when one comes back from the history under the id it had. */
  async create(project: string, spec: RuleSpec, id: string = crypto.randomUUID()) {
    this.check(spec)
    await this.repo.save(project, id, spec)
    return { id, ...spec }
  }

  /** Every rule's settings as JSON, for review or another project. */
  async exportAll(project: string) {
    return exported(RULES_FORMAT, await this.repo.list(project), 'rules')
  }

  /** What an import of rules would do, or what is wrong with it; nothing is saved. */
  async planImport(project: string, raw: unknown, key = 'rules') {
    return plan(raw, key, ruleSchema, await this.repo.list(project), 500, 'alert rules', (spec) => {
      try {
        this.check(spec)
        return null
      } catch (err) {
        return (err as Error).message
      }
    })
  }

  /** Creates and updates rules from an export, all or none: a rule with the same name is updated. */
  async importAll(project: string, raw: unknown) {
    const p = await this.planImport(project, raw)
    if ('errors' in p) throw fail(400, p.errors.join('; '))
    return this.applyImport(project, p)
  }

  /** Saves a planned import; a rule identical to the one there is left as it is. */
  async applyImport(project: string, p: { creates: RuleSpec[]; updates: { id: string; spec: RuleSpec }[] }) {
    for (const spec of p.creates) await this.create(project, spec)
    // An update starts the rule over, as an edit does; an unchanged rule is left as it is, firing or not.
    const current = new Map((await this.repo.list(project)).map((r) => [r.id, r]))
    let updated = 0
    for (const { id, spec } of p.updates) {
      const { id: _, project: __, ...before } = current.get(id)!
      if (JSON.stringify(ruleSchema.parse(before)) === JSON.stringify(spec)) continue
      await this.update(project, id, spec)
      updated++
    }
    return { created: p.creates.length, updated, unchanged: p.updates.length - updated }
  }

  async update(project: string, id: string, spec: RuleSpec) {
    this.check(spec)
    const before = await this.find(project, id)
    await this.repo.save(project, id, spec)
    // A changed rule starts over: its next evaluation compares against "ok". If it was firing, that firing
    // ends here, in its history too, or its incident would never close.
    await this.closeFiring(before, 'The rule was changed; it is evaluated afresh')
    await this.repo.clearState(project, id)
    return { id, ...spec }
  }

  /** Records the end of a firing that a change or deletion cuts short. */
  private async closeFiring(rule: Rule, message: string) {
    const [state] = await this.repo.states(rule.project, [rule.id])
    if (state?.state !== 'firing') return
    const now = new Date().toISOString()
    await this.repo.record(rule, { state: 'ok', value: null, breaches: [], message, since: now, evaluated_at: now })
  }

  async remove(project: string, id: string) {
    const rule = await this.find(project, id)
    const { id: _, project: __, ...spec } = rule
    await this.closeFiring(rule, 'The rule was deleted')
    await this.repo.save(project, id, spec, true)
    await this.repo.clearState(project, id)
    await this.repo.silence(project, id, null)
  }

  events(project: string, limit: number) {
    return this.repo.events(project, limit)
  }

  /** What an unsaved rule would say now, for the editor. */
  preview(project: string, spec: RuleSpec) {
    this.check(spec)
    return this.evaluate(project, spec)
  }

  /** Sends a test notification to every channel of the rule, with what it would say now. */
  async test(project: string, id: string) {
    const rule = await this.find(project, id)
    const result = await this.evaluate(project, rule)
    return { channels: await this.notifier.send(rule, { ...result, since: '', evaluated_at: new Date().toISOString() }, true) }
  }

  private async find(project: string, id: string) {
    const rule = await this.repo.find(project, id)
    if (!rule) throw fail(404, 'no such alert rule')
    return rule
  }

  private check(spec: RuleSpec) {
    if (!this.notifier.email && spec.channels.some((c) => c.type === 'email')) throw fail(400, 'channels: email is not set up on this server (set SMTP_URL)')
  }

  /** A turned-off rule has no state to show. */
  private view(full: Rule, state: State | null, silenced_until: string | null, windows: SilenceWindow[] = []) {
    const { project: _, ...rule } = full
    // A window silencing it now: apart from a silence by hand, which Unmute ends; a window ends on its own.
    const w = activeWindow(windows, servicesOf(full, state ?? { breaches: [] }))
    return { ...rule, state: rule.enabled ? state : null, silenced_until, window: w ? { reason: w.reason, ends_at: w.ends_at } : null }
  }

  // ---------- silence windows ----------

  /** Upcoming and active windows, then those ended in the last week; older ones are removed as they go. */
  async windows(project: string) {
    const all = await this.repo.windows(project)
    const kept = listed(all)
    const keep = new Set(kept.map((w) => w.id))
    await this.repo.removeWindows(project, all.filter((w) => !keep.has(w.id)).map((w) => w.id))
    return kept
  }

  async addWindow(project: string, spec: WindowSpec, by: string) {
    const now = Date.now()
    if (Date.parse(asOf(spec, now).ends_at) <= now) throw fail(400, 'that window has already ended')
    if (Date.parse(spec.starts_at) > now + 90 * 86_400_000) throw fail(400, 'a window starts within 90 days')
    if ((await this.windows(project)).length >= 50) throw fail(400, 'at most 50 silence windows per project')
    const w: SilenceWindow = { ...spec, id: crypto.randomUUID(), created_by: by, created_at: new Date(now).toISOString() }
    await this.repo.saveWindow(project, w)
    return w
  }

  /** Ends a window now (or, not begun, cancels it): kept in the list as ended. */
  async endWindow(project: string, id: string) {
    const found = (await this.repo.windows(project)).find((x) => x.id === id)
    if (!found) throw fail(404, 'no such silence window')
    // A repeating one ends as a series: its occurrence now (or next) is the last, ended now.
    const w = asOf(found, Date.now())
    const now = new Date().toISOString()
    if (w.ends_at > now) await this.repo.saveWindow(project, { ...w, repeat: 'none', until: null, ends_at: now, starts_at: [w.starts_at, now].sort()[0]! })
  }

  /** Someone takes a firing alert: its escalation stops until it resolves and fires again. */
  async ack(project: string, id: string, who: string) {
    const rule = await this.find(project, id)
    const [state] = await this.repo.states(project, [rule.id])
    if (state?.state !== 'firing') throw fail(409, 'only a firing alert can be acknowledged')
    const next: State = { ...state, acked_at: new Date().toISOString(), acked_by: who }
    await this.repo.setState(rule, next)
    return next
  }

  /** Mutes the rule's notifications for `minutes`, or (null) ends a silence early. */
  async silence(project: string, id: string, minutes: number | null) {
    await this.find(project, id)
    const until = minutes === null ? null : new Date(Date.now() + minutes * 60_000)
    await this.repo.silence(project, id, until)
    return { silenced_until: until?.toISOString() ?? null }
  }
}
