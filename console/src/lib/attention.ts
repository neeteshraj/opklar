// What needs someone, from everything that is watched: alerts that fire, error budgets, uptime checks, deployments that
// made things worse, exceptions that are new or back. What concerns one service is one matter, however many saw it.
import type { AlertCondition, AlertRule, ExceptionGroup, PanelQuery, Params } from './api.ts'
import { compact, duration, percent } from './format.ts'
import { asJudged, queryFormat, queryLabel } from './query.ts'

export type Slo = { id: string; name: string; service: string; kind: 'availability' | 'latency' | 'uptime'; threshold_ms?: number; objective: number; window_days: number; check?: { id: string; name: string } | null; remaining: number | null; burn_1h: number | null; status: string }
type Side = { calls: number; errors: number; p95_ms: number | null }
export type Deployment = { service: string; version: string; at: string; before: Side | null; after: Side | null; verdict: { verdict: string; errors: string; latency: string } | null }
export type UptimeCheck = { id: string; name: string; url: string; enabled: boolean; severity?: string; state: { status: 'up' | 'down' | 'unknown'; since: string; last_error?: string; acked_at?: string; acked_by?: string; locations?: Record<string, { fails: number; last_error?: string }> } }
export type Incident = { id: string; started: string; ended: string | null; rule: { name: string } | null }

export type Matter = {
  id: string
  tone: 'red' | 'amber'
  service?: string
  /** When it began, where that is known. */
  since?: string
  alert?: AlertRule
  check?: UptimeCheck
  slo?: Slo
  deployment?: Deployment
  error?: ExceptionGroup
}

const DAY = 86_400_000
const HOUR = 3_600_000
const share = (s: Side) => s.errors / Math.max(1, s.calls)
/** The one service a rule is about: the one it watches, or the one that broke it most. */
const serviceOf = (r: AlertRule) => {
  const watched = 'service' in r.query ? [r.query.service ?? []].flat() : []
  return watched.length === 1 ? watched[0] : r.state?.breaches[0]?.labels.service
}

export function mattersOf(
  { rules, checks, slos, deployments, groups }: { rules: AlertRule[]; checks: UptimeCheck[]; slos: Slo[]; deployments: Deployment[]; groups: ExceptionGroup[] },
  now = Date.now(),
): Matter[] {
  const out: Matter[] = []
  // The first matter about a service takes in whatever else is known about it; anything about no service stands alone.
  const add = (service: string | undefined, rest: Omit<Matter, 'service'>) => {
    const known = service ? out.find((m) => m.service === service) : undefined
    if (!known) out.push({ service, ...rest })
    else {
      if (rest.tone === 'red') known.tone = 'red'
      for (const k of ['slo', 'deployment', 'error'] as const) if (!known[k] && rest[k]) Object.assign(known, { [k]: rest[k] })
    }
  }
  // Every rule that fires is a matter of its own: someone wrote it.
  for (const r of rules) if (r.enabled && r.state?.state === 'firing') out.push({ id: r.id, tone: r.severity === 'warning' || r.severity === 'info' ? 'amber' : 'red', service: serviceOf(r), since: r.state.since, alert: r, error: groups.find((g) => g.fingerprint === r.state?.breaches[0]?.labels.fingerprint) })
  for (const c of checks) if (c.enabled && c.state.status === 'down') out.push({ id: c.id, tone: c.severity === 'warning' || c.severity === 'info' ? 'amber' : 'red', since: c.state.since, check: c })
  for (const o of slos.filter((o) => ['breached', 'burning fast', 'at risk'].includes(o.status)).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0))) {
    const down = o.check && out.find((m) => m.check?.id === o.check!.id)
    if (down) down.slo ??= o
    else add(o.service || undefined, { id: o.id, tone: o.status === 'at risk' ? 'amber' : 'red', slo: o })
  }
  // What each service runs now: a deployment that was put right by the next one is history.
  const latest = new Map<string, Deployment>()
  for (const d of deployments) if (!(Date.parse(latest.get(d.service)?.at ?? '') >= Date.parse(d.at))) latest.set(d.service, d)
  for (const d of latest.values()) if (d.verdict?.verdict === 'worse') add(d.service, { id: `${d.service} ${d.version}`, tone: d.verdict.errors === 'worse' ? 'red' : 'amber', since: d.at, deployment: d })
  for (const g of [...groups].sort((a, b) => b.events - a.events)) {
    const back = g.status === 'regressed'
    if (back || (g.status === 'unresolved' && Date.parse(g.first_seen) > now - DAY)) add(g.services[0], { id: g.fingerprint, tone: 'amber', since: back ? undefined : g.first_seen, error: g })
  }
  // The deployment just before it began is worth seeing whatever it was judged.
  for (const m of out) {
    const d = m.service ? latest.get(m.service) : undefined
    const gap = d && m.since ? Date.parse(m.since) - Date.parse(d.at) : Number.NaN
    if (d && !m.deployment && gap > -5 * 60_000 && gap < HOUR) m.deployment = d
  }
  return out.sort((a, b) => Number(b.tone === 'red') - Number(a.tone === 'red') || Date.parse(b.since ?? '') - Date.parse(a.since ?? '') || 0)
}

/** A limit as one says it: 1.5 s, not 1.50 s. */
const plainly = (s: string) => s.replace(/\.?0+(?=\u00a0s$)/, '')
/** What the server's message says of the values themselves, after the rule: "images-7c9f4 8", said as "images-7c9f4: 8". */
const values = ({ message = '', breaches }: { message?: string; breaches?: { labels: Record<string, string> }[] } = {}) => {
  const said = message.slice(message.indexOf('): ') + 1).replace(/^: /, '')
  const name = Object.values(breaches?.[0]?.labels ?? {}).join(' · ')
  if (!name) return said.replace(/^all /, '')
  return said.startsWith(`${name} `) ? `${name.replaceAll(' · ', ', ')}: ${said.slice(name.length + 1)}` : said
}

/** A matter by name, in a few words, and in one sentence. All of it is measured; what to make of it is the reader's. */
export function wordsOf(m: Matter): { name: string; brief: string; sentence: string } {
  const { alert, check, slo, deployment: d, error: g, service = '' } = m
  const slower = d?.verdict?.latency === 'worse' && d.before?.p95_ms != null && d.after?.p95_ms != null ? { was: duration(d.before.p95_ms), now: duration(d.after.p95_ms) } : null
  const failing = d?.verdict?.errors === 'worse' && d.before && d.after ? { was: percent(share(d.before)), now: percent(share(d.after)) } : null
  if (alert) {
    const { query: q, condition: c, state } = alert
    const v = state?.value ?? null
    const print = queryFormat(q)
    const known = q.source !== 'metrics' && v !== null
    const before = q.source === 'traces' && (/^p\d/.test(q.measure) ? slower : q.measure === 'error_rate' ? failing : null)
    const brief = before && known
      ? `${print(v)}, was ${before.was}`
      : c.type === 'threshold' && known
        ? `${print(v)}, ${c.op} ${plainly(print(c.threshold))}`
        : c.type === 'anomaly' && known && state?.breaches[0]?.expected !== undefined
          ? `${print(v)}, normally ${print(state.breaches[0].expected)}`
          : values(state ?? undefined)
    const who = (q.source === 'traces' && q.operation) || service
    let sentence = alert.name
    if (q.source === 'traces' && known && who && c.type !== 'deploy') {
      if (/^p\d/.test(q.measure)) sentence = slower ? `${who} got slow with ${d!.version}: ${print(v)}, was ${slower.was}` : `${who} takes ${print(v)}`
      if (q.measure === 'error_rate') sentence = `${print(v)} of requests to ${who} fail${failing ? ` since ${d!.version}, was ${failing.was}` : ''}`
    }
    return { name: alert.name, brief, sentence }
  }
  if (check) return { name: check.name, brief: check.state.last_error || 'does not answer', sentence: `${check.name} is down` }
  if (slower) return { name: `${service} ${d!.version}`, brief: `${slower.now}, was ${slower.was}`, sentence: `${service} got slow with ${d!.version}: ${slower.now}, was ${slower.was}` }
  if (failing) return { name: `${service} ${d!.version}`, brief: `${failing.now} fail, was ${failing.was}`, sentence: `${failing.now} of requests to ${service} fail since ${d!.version}, was ${failing.was}` }
  if (g) {
    const how = g.status === 'regressed' ? 'back' : 'new'
    return { name: g.type, brief: `${how} in ${g.services[0]}, ${compact(g.events)} ${g.events === 1 ? 'time' : 'times'}`, sentence: `${g.type} is ${how} in ${g.services[0]}` }
  }
  const o = slo!
  const what = o.check?.name ?? o.service
  const left = o.remaining ?? 0
  return {
    name: o.name,
    brief: left <= 0 ? 'nothing left of its error budget' : `${percent(left)} of its error budget left`,
    sentence: left <= 0 ? `${what} has used up its error budget` : o.status === 'burning fast' && o.burn_1h ? `${what} uses up its error budget ${compact(Math.round(o.burn_1h * 10) / 10)} times too fast` : `${what} has ${percent(left)} of its error budget left`,
  }
}

/** The line that a rule with a threshold draws across its chart. */
export const limitOf = (q: PanelQuery, c: AlertCondition) =>
  c.type === 'threshold' ? { value: c.threshold, label: `alert ${c.op} ${q.source === 'metrics' ? compact(c.threshold) : plainly(queryFormat(q)(c.threshold))}`, below: c.op === 'below' } : undefined

/** A matter's line, and what to ask for to see one request of it: a slow one, or one that failed. */
export type MatterChart = { query: PanelQuery; label: string; bars?: boolean; limit?: { value: number; label: string; below?: boolean }; example?: Params }
/** The line to look at: what the rule watches with its limit, or what was found to be worse. */
export function chartOf(m: Matter): MatterChart {
  const service = m.service ? [m.service] : undefined
  const example = (q: PanelQuery): Params | undefined => {
    if (q.source !== 'traces' || q.measure === 'rate') return undefined
    const about = { service: q.service, operation: q.operation, where: q.where }
    if (!/^p\d/.test(q.measure)) return { ...about, status: 'error' }
    const c = m.alert?.condition
    // As slow as the rule or the promise minds; else most of what it takes now.
    const slow = c?.type === 'threshold' ? c.threshold : (m.slo?.threshold_ms ?? (m.deployment?.after?.p95_ms ?? 0) * 0.8)
    return { ...about, min_ms: Math.round(slow) || undefined }
  }
  const chart = (query: PanelQuery, more?: Partial<MatterChart>): MatterChart => ({ query, label: queryLabel(query).replace(/^[a-z]+(?= )/, (w) => w[0]!.toUpperCase() + w.slice(1)), example: example(query), ...more })
  if (m.alert) {
    const { query: q, condition: c } = m.alert
    if (c.type === 'deploy') return chart({ source: 'traces', measure: m.deployment?.verdict?.latency === 'worse' ? 'p95' : 'error_rate', service })
    // A rule on every service is drawn for the one it fires for.
    const about: PanelQuery = q.source === 'traces' && q.group_by === 'service' && service ? { ...q, group_by: undefined, service } : q
    return chart(asJudged(about, c), { bars: q.source === 'exceptions', limit: limitOf(q, c) })
  }
  if (m.check) return chart({ source: 'uptime', measure: 'failed_share', check: [m.check.id] }, { label: `Failed checks of ${m.check.name}` })
  const worse = m.deployment?.verdict
  if (worse?.verdict === 'worse') return chart({ source: 'traces', measure: worse.latency === 'worse' ? 'p95' : 'error_rate', service })
  if (m.slo?.kind === 'latency') return chart({ source: 'traces', measure: 'p95', service }, { limit: { value: m.slo.threshold_ms!, label: `promised within ${plainly(duration(m.slo.threshold_ms))}` } })
  if (m.slo?.kind === 'uptime') return chart({ source: 'uptime', measure: 'failed_share', check: m.slo.check ? [m.slo.check.id] : undefined }, { label: `Failed checks${m.slo.check ? ` of ${m.slo.check.name}` : ''}` })
  if (m.slo) return chart({ source: 'traces', measure: 'error_rate', service }, { limit: { value: 1 - m.slo.objective, label: `${percent(1 - m.slo.objective)} may fail` } })
  return chart({ source: 'exceptions', measure: 'count', fingerprint: m.error!.fingerprint }, { label: `${m.error!.type}, how often`, bars: true })
}
