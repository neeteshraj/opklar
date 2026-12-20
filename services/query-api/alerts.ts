// Alerts: rules over metric queries, evaluated on a timer, with notifications when they start and stop firing.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { createTransport } from 'nodemailer'
import { z } from 'zod'
import { log } from '../shared/runtime.ts'
import { chTime, panelQuerySchema } from './dashboards.ts'
import { fail, problems } from './errors.ts'
import { createMetricQuery } from './metrics.ts'
import { significant as num, withUnit } from '../shared/metric.ts'

const reduce = z.enum(['avg', 'max', 'min', 'last'])
const window_minutes = z.number().int().min(1).max(1440)
const conditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('threshold'), reduce, window_minutes, op: z.enum(['above', 'below']), threshold: z.number() }),
  // Fires when the window's value is more than `sensitivity` standard deviations from the hours before it.
  z.object({
    type: z.literal('anomaly'),
    reduce,
    window_minutes: window_minutes.max(120),
    direction: z.enum(['above', 'below', 'both']),
    sensitivity: z.number().min(1).max(10),
    baseline_hours: z.number().int().min(1).max(24),
  }),
])
const url = z.url({ protocol: /^https?$/ }).max(2048)
const channelSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('webhook'), url }),
  z.object({ type: z.literal('slack'), url }),
  z.object({ type: z.literal('email'), to: z.array(z.email().max(254)).min(1).max(20) }),
])
export const ruleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
  enabled: z.boolean().default(true),
  query: panelQuerySchema,
  condition: conditionSchema,
  channels: z.array(channelSchema).max(10).default([]),
})
type Rule = z.infer<typeof ruleSchema> & { id: string; project: string }
type Breach = { labels: Record<string, string>; value: number; expected?: number }
type Result = { state: 'firing' | 'ok' | 'nodata'; value: number | null; breaches: Breach[]; message: string }
type State = Result & { since: string; evaluated_at: string }

const MINUTE = 60_000
const labelText = (l: Record<string, string>) => Object.values(l).join(' · ') || 'all'
const reduceOf = (kind: z.infer<typeof reduce>, v: number[]) =>
  kind === 'last' ? v.at(-1)! : kind === 'max' ? Math.max(...v) : kind === 'min' ? Math.min(...v) : v.reduce((a, b) => a + b, 0) / v.length

// Email goes through any SMTP server, e.g. smtp://user:password@smtp.example.com:587 (STARTTLS) or smtps://... :465.
const mailer = process.env.SMTP_URL ? createTransport({ url: process.env.SMTP_URL, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000 }) : null
const MAIL_FROM = process.env.ALERT_EMAIL_FROM || 'Oriel alerts <alerts@oriel.localhost>'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** A plain-text email, and the same as simple HTML that mail clients render without remote content. */
export function emailBody(headline: string, state: Pick<State, 'state' | 'message' | 'breaches' | 'evaluated_at'>, link?: string) {
  const rows = state.breaches.slice(0, 20).map((b) => [Object.entries(b.labels).map(([k, v]) => `${k}=${v}`).join(', ') || 'all', String(b.value)])
  const text = [headline, '', state.message, ...(rows.length ? ['', ...rows.map(([l, v]) => `  ${l}: ${v}`)] : []), '', `Checked at ${state.evaluated_at}`, ...(link ? [link] : [])].join('\n')
  const color = state.state === 'firing' ? '#d03a52' : '#1f9d63'
  const html = `<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#1c1d21;max-width:560px">
<p style="margin:0 0 4px;font-weight:600;color:${color}">${esc(headline)}</p>
<p style="margin:0 0 12px">${esc(state.message)}</p>
${rows.length ? `<table style="border-collapse:collapse;font:13px ui-monospace,Menlo,monospace">${rows.map(([l, v]) => `<tr><td style="padding:2px 16px 2px 0;color:#5b5f6b">${esc(l!)}</td><td style="padding:2px 0">${esc(v!)}</td></tr>`).join('')}</table>` : ''}
<p style="margin:12px 0 0;color:#8a8f99;font-size:12px">Checked at ${esc(state.evaluated_at)}${link ? ` · <a href="${esc(link)}" style="color:#4e74f8">Open in Oriel</a>` : ''}</p>
</div>`
  return { text, html }
}

export function registerAlerts(api: FastifyInstance, clickhouse: ClickHouseClient, redis: Redis) {
  const { rows, query } = createMetricQuery(clickhouse)
  const stateKey = 'alerts:state'
  const stateOf = async (project: string, ids: string[]): Promise<(State | null)[]> =>
    ids.length ? (await redis.hmget(stateKey, ...ids.map((id) => `${project}:${id}`))).map((s) => (s ? JSON.parse(s) : null)) : []

  /** Runs the rule's query now and decides whether it is firing, and for which series. */
  const evaluate = async (project: string, r: z.infer<typeof ruleSchema>, now = Date.now()): Promise<Result> => {
    const c = r.condition
    const windowFrom = now - c.window_minutes * MINUTE
    const from = c.type === 'anomaly' ? now - c.baseline_hours * 60 * MINUTE : windowFrom
    const step = c.window_minutes >= 5 || c.type === 'anomaly' ? 60 : 10
    const { agg, group_by, where } = r.query
    // ponytail: judges the 30 largest series the query returns; page through series if rules split wider.
    const result = await query(project, r.query.metric, { agg, group_by, where, step }, { from, to: now })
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

  // ponytail: webhooks go wherever a query-key holder points them, inside the network too. Redirects are not
  // followed and responses are never shown; put an egress proxy in front if that is not acceptable.
  const notify = async (rule: Rule, state: State, test = false) => {
    const link = process.env.ORIEL_PUBLIC_URL ? `${process.env.ORIEL_PUBLIC_URL}/console/alerts/${rule.id}` : undefined
    const headline = test ? `Test notification for ${rule.name}` : state.state === 'firing' ? `${rule.name} is firing` : `${rule.name} resolved`
    const send = async (ch: z.infer<typeof channelSchema>): Promise<{ ok: boolean; status?: number }> => {
      if (ch.type === 'email') {
        if (!mailer) throw new Error('email is not set up on this server (SMTP_URL)')
        const tag = test ? 'Test' : state.state === 'firing' ? 'Firing' : 'Resolved'
        await mailer.sendMail({ from: MAIL_FROM, to: ch.to, subject: `[${tag}] ${rule.name}`, ...emailBody(headline, state, link) })
        return { ok: true }
      }
      const icon = test ? ':test_tube:' : state.state === 'firing' ? ':red_circle:' : ':large_green_circle:'
      const body =
        ch.type === 'slack'
          ? { text: `${icon} *${headline}*\n${state.message}${link ? `\n<${link}|Open in Oriel>` : ''}` }
          : { rule: { id: rule.id, name: rule.name }, project: rule.project, state: state.state, test, value: state.value, breaches: state.breaches, message: state.message, at: state.evaluated_at, link }
      const res = await fetch(ch.url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'oriel-alerts' }, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(5000) })
      await res.body?.cancel()
      return { ok: res.ok, status: res.status }
    }
    return Promise.all(
      rule.channels.map(async (ch) => {
        try {
          const result = await send(ch)
          if (!result.ok) log.warn({ rule: rule.id, channel: ch.type, status: result.status }, 'alert notification refused')
          return { type: ch.type, ...result }
        } catch (err) {
          log.warn({ rule: rule.id, channel: ch.type, err: (err as Error).message }, 'alert notification failed')
          return { type: ch.type, ok: false, error: (err as Error).message }
        }
      }),
    )
  }

  const record = (rule: Rule, s: State) =>
    clickhouse.insert({
      table: 'alert_events',
      values: [{ project_id: rule.project, rule_id: rule.id, at: chTime(Date.now()), state: s.state, value: s.value, message: s.message }],
      format: 'JSONEachRow',
    })

  /** One pass over every enabled rule of every project. Only firing and its end notify. */
  const evaluateAll = async () => {
    const all = await rows<{ project_id: string; id: string; spec: string }>(`SELECT project_id, id, spec FROM alert_rules FINAL WHERE NOT deleted`, {})
    for (const row of all) {
      const rule: Rule = { ...JSON.parse(row.spec), id: row.id, project: row.project_id }
      if (!rule.enabled) continue
      const [prev] = await stateOf(rule.project, [rule.id])
      const result = await evaluate(rule.project, rule).catch((err: Error): Result => ({ state: 'nodata', value: null, breaches: [], message: `Could not evaluate: ${err.message}` }))
      const now = new Date().toISOString()
      const changed = (prev?.state ?? 'ok') !== result.state
      const state: State = { ...result, since: changed || !prev ? now : prev.since, evaluated_at: now }
      await redis.hset(stateKey, `${rule.project}:${rule.id}`, JSON.stringify(state))
      if (!changed) continue
      await record(rule, state)
      if (result.state === 'firing' || prev?.state === 'firing') await notify(rule, state)
    }
  }

  // Each replica runs the timer; a Redis lock lets one of them evaluate per interval.
  const every = Number(process.env.ALERT_EVAL_SECONDS ?? 60)
  const timer = setInterval(async () => {
    try {
      if ((await redis.set('alerts:lock', String(process.pid), 'EX', Math.max(1, every - 1), 'NX')) !== 'OK') return
      await evaluateAll()
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'alert evaluation failed')
    }
  }, every * 1000)
  timer.unref()
  api.addHook('onClose', async () => clearInterval(timer))

  // ---------- API ----------
  const parse = (input: unknown) => {
    const result = ruleSchema.safeParse(input)
    if (!result.success) throw fail(400, problems(result.error))
    if (!mailer && result.data.channels.some((c) => c.type === 'email')) throw fail(400, 'channels: email is not set up on this server (set SMTP_URL)')
    return result.data
  }
  const find = async (project: string, id: string): Promise<Rule> => {
    const [row] = await rows<{ spec: string }>(`SELECT spec FROM alert_rules FINAL WHERE project_id = {project:String} AND id = {id:String} AND NOT deleted`, { project, id })
    if (!row) throw fail(404, 'no such alert rule')
    return { ...JSON.parse(row.spec), id, project }
  }
  const save = async (project: string, id: string, spec: z.infer<typeof ruleSchema>, deleted = false) => {
    await clickhouse.insert({ table: 'alert_rules', values: [{ project_id: project, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }], format: 'JSONEachRow' })
    // A changed rule starts over: its next evaluation compares against "ok".
    await redis.hdel(stateKey, `${project}:${id}`)
    return { id, ...spec }
  }
  const view = ({ project: _, ...rule }: Rule, state: State | null) => ({ ...rule, state: rule.enabled ? (state ?? null) : null })

  api.get('/v1/alerts', async (req) => {
    const list = await rows<{ id: string; spec: string }>(`SELECT id, spec FROM alert_rules FINAL WHERE project_id = {project:String} AND NOT deleted LIMIT 1000`, { project: req.project })
    const states = await stateOf(req.project, list.map((r) => r.id))
    const rules = list.map((r, i) => view({ ...JSON.parse(r.spec), id: r.id, project: req.project }, states[i]!))
    const rank = { firing: 0, nodata: 1, ok: 2 } as const
    return { email: !!mailer, rules: rules.sort((a, b) => (rank[a.state?.state ?? 'ok'] - rank[b.state?.state ?? 'ok']) || a.name.localeCompare(b.name)) }
  })
  api.get<{ Querystring: { limit?: string } }>('/v1/alerts/events', async (req) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100))
    return {
      events: await rows(
        `SELECT rule_id, formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, state, value, message FROM alert_events
         WHERE project_id = {project:String} ORDER BY at DESC LIMIT {limit:UInt32}`,
        { project: req.project, limit },
      ),
    }
  })
  api.get<{ Params: { id: string } }>('/v1/alerts/:id', async (req) => {
    const rule = await find(req.project, req.params.id)
    const [[state], events] = await Promise.all([
      stateOf(req.project, [rule.id]),
      rows(
        `SELECT formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, state, value, message FROM alert_events
         WHERE project_id = {project:String} AND rule_id = {id:String} ORDER BY at DESC LIMIT 100`,
        { project: req.project, id: rule.id },
      ),
    ])
    return { ...view(rule, state ?? null), events }
  })
  api.post('/v1/alerts', async (req, reply) => {
    reply.code(201)
    return save(req.project, crypto.randomUUID(), parse(req.body))
  })
  api.put<{ Params: { id: string } }>('/v1/alerts/:id', async (req) => {
    const spec = parse(req.body)
    await find(req.project, req.params.id)
    return save(req.project, req.params.id, spec)
  })
  api.delete<{ Params: { id: string } }>('/v1/alerts/:id', async (req, reply) => {
    const { id, project: _, ...spec } = await find(req.project, req.params.id)
    await save(req.project, id, spec, true)
    return reply.code(204).send()
  })
  // Evaluates a rule that is not saved yet, so the editor can show what it would say now.
  api.post('/v1/alerts/preview', async (req) => evaluate(req.project, parse(req.body)))
  api.post<{ Params: { id: string } }>('/v1/alerts/:id/test', async (req) => {
    const rule = await find(req.project, req.params.id)
    const result = await evaluate(req.project, rule)
    return { channels: await notify(rule, { ...result, since: '', evaluated_at: new Date().toISOString() }, true) }
  })
}
