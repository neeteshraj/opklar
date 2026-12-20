// Alert rules: evaluating them against metric queries, tracking their state, and notifying on changes.
import { significant as num, withUnit } from '../../../shared/metric.ts'
import { log } from '../../../shared/runtime.ts'
import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { MetricService } from '../metrics/service.ts'
import { Notifier } from './notifier.ts'
import { AlertRepository } from './repository.ts'
import type { Breach, Reduce, Result, Rule, RuleSpec, State } from './schema.ts'

const MINUTE = 60_000
const labelText = (l: Record<string, string>) => Object.values(l).join(' · ') || 'all'
const reduceOf = (kind: Reduce, v: number[]) =>
  kind === 'last' ? v.at(-1)! : kind === 'max' ? Math.max(...v) : kind === 'min' ? Math.min(...v) : v.reduce((a, b) => a + b, 0) / v.length
const RANK = { firing: 0, nodata: 1, ok: 2 } as const

@Service(AlertRepository, MetricService, Notifier)
export class AlertService extends BaseService<AlertRepository> {
  private readonly metrics: MetricService
  private readonly notifier: Notifier

  constructor(repo: AlertRepository, metrics: MetricService, notifier: Notifier) {
    super(repo)
    this.metrics = metrics
    this.notifier = notifier
  }

  // ---------- evaluation ----------

  /** Runs the rule's query now and decides whether it is firing, and for which series. */
  async evaluate(project: string, r: RuleSpec, now = Date.now()): Promise<Result> {
    const c = r.condition
    const windowFrom = now - c.window_minutes * MINUTE
    const from = c.type === 'anomaly' ? now - c.baseline_hours * 60 * MINUTE : windowFrom
    const step = c.window_minutes >= 5 || c.type === 'anomaly' ? 60 : 10
    const { agg, group_by, where } = r.query
    // ponytail: judges the 30 largest series the query returns; page through series if rules split wider.
    const result = await this.metrics.query(project, r.query.metric, { agg, group_by, where, step }, { from, to: now })
    const breaches: Breach[] = []
    let seen = 0
    for (const s of result.series) {
      const current = s.points.filter(([t, v]) => v !== null && t * 1000 >= windowFrom - step * 1000).map(([, v]) => v!)
      if (!current.length) continue
      seen++
      const value = reduceOf(c.reduce, current)
      if (c.type === 'threshold') {
        if (c.op === 'above' ? value > c.threshold : value < c.threshold) breaches.push({ labels: s.labels, value })
        continue
      }
      // The baseline: every point before the window. Too little history, or a flat line, cannot judge.
      const base = s.points.filter(([t, v]) => v !== null && t * 1000 < windowFrom - step * 1000).map(([, v]) => v!)
      if (base.length < 10) continue
      const mean = base.reduce((a, b) => a + b, 0) / base.length
      const sd = Math.sqrt(base.reduce((a, b) => a + (b - mean) ** 2, 0) / base.length)
      if (sd === 0) continue
      const z = (value - mean) / sd
      if ((c.direction !== 'below' && z > c.sensitivity) || (c.direction !== 'above' && z < -c.sensitivity)) breaches.push({ labels: s.labels, value, expected: mean })
    }
    const what = `${agg ?? result.agg} of ${r.query.metric}`
    // A rate is per second whatever the unit; everything else is in the metric's unit.
    const u = (v: number) => (result.agg === 'rate' ? `${num(v)}/s` : withUnit(v, result.unit))
    const rule =
      c.type === 'threshold'
        ? `${c.op} ${u(c.threshold)} (${c.reduce} over ${c.window_minutes}m)`
        : `${c.direction === 'both' ? 'away from' : c.direction} normal by over ${c.sensitivity}σ (${c.reduce} over ${c.window_minutes}m vs the previous ${c.baseline_hours}h)`
    breaches.sort((a, b) => b.value - a.value)
    const worst = c.type === 'threshold' && c.op === 'below' ? breaches.at(-1) : breaches[0]
    if (!seen) return { state: 'nodata', value: null, breaches, message: `No data for ${what} in the last ${c.window_minutes}m` }
    if (!breaches.length) return { state: 'ok', value: null, breaches, message: `${what} is not ${rule}` }
    const list = breaches.slice(0, 5).map((b) => `${labelText(b.labels)} ${u(b.value)}${b.expected === undefined ? '' : ` (normal ${u(b.expected)})`}`).join(', ')
    return { state: 'firing', value: worst!.value, breaches: breaches.slice(0, 50), message: `${what} ${rule}: ${list}${breaches.length > 5 ? ` and ${breaches.length - 5} more` : ''}` }
  }

  /** One pass over every enabled rule of every project. Only firing, and its end, notify. */
  async evaluateAll() {
    for (const rule of await this.repo.all()) {
      if (!rule.enabled) continue
      const [prev] = await this.repo.states(rule.project, [rule.id])
      const result = await this.evaluate(rule.project, rule).catch((err: Error): Result => ({ state: 'nodata', value: null, breaches: [], message: `Could not evaluate: ${err.message}` }))
      const now = new Date().toISOString()
      const changed = (prev?.state ?? 'ok') !== result.state
      const state: State = { ...result, since: changed || !prev ? now : prev.since, evaluated_at: now }
      await this.repo.setState(rule, state)
      if (!changed) continue
      await this.repo.record(rule, state)
      if (result.state === 'firing' || prev?.state === 'firing') await this.notifier.send(rule, state)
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
    const states = await this.repo.states(project, rules.map((r) => r.id))
    return rules
      .map((r, i) => this.view(r, states[i] ?? null))
      .sort((a, b) => RANK[a.state?.state ?? 'ok'] - RANK[b.state?.state ?? 'ok'] || a.name.localeCompare(b.name))
  }

  async get(project: string, id: string) {
    const rule = await this.find(project, id)
    const [[state], events] = await Promise.all([this.repo.states(project, [id]), this.repo.ruleEvents(project, id)])
    return { ...this.view(rule, state ?? null), events }
  }

  async create(project: string, spec: RuleSpec) {
    this.check(spec)
    const id = crypto.randomUUID()
    await this.repo.save(project, id, spec)
    return { id, ...spec }
  }

  async update(project: string, id: string, spec: RuleSpec) {
    this.check(spec)
    await this.find(project, id)
    await this.repo.save(project, id, spec)
    // A changed rule starts over: its next evaluation compares against "ok".
    await this.repo.clearState(project, id)
    return { id, ...spec }
  }

  async remove(project: string, id: string) {
    const { id: _, project: __, ...spec } = await this.find(project, id)
    await this.repo.save(project, id, spec, true)
    await this.repo.clearState(project, id)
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
  private view({ project: _, ...rule }: Rule, state: State | null) {
    return { ...rule, state: rule.enabled ? state : null }
  }
}
