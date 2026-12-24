import { BaseService } from '../../lib/core.ts'
import { fail, type Step } from '../../lib/http.ts'
import { stepsOf } from '../../lib/series.ts'
import { createHash, randomBytes } from 'node:crypto'
import type { ProbeResult } from '../../lib/probe.ts'
import { runCheck } from '../../lib/api-check.ts'
import type { BrowserTimings } from '../../lib/browser-check.ts'
import type { UptimeQuery } from '../dashboards/schema.ts'
import { Recording, VIEWPORT } from '../../lib/recorder.ts'
import { randomUUID } from 'node:crypto'
import { secretNames, SecretService } from '../secrets/service.ts'
import { Token } from '../../../shared/di.ts'

/** BROWSER_URL: a Chrome DevTools endpoint for browser checks; null when there is none. */
export const BROWSER_URL = new Token<string | null>('the browser that browser checks use')
import { log } from '../../../shared/runtime.ts'
import { Service } from '../../../shared/di.ts'
import { Notifier } from '../alerts/notifier.ts'
import type { Rule } from '../alerts/schema.ts'
import { AlertRepository } from '../alerts/repository.ts'
import { escalations, matchingRoutes, type Route, type ScheduleSpec, targets } from '../alerts/oncall.ts'
import { UptimeRepository } from './repository.ts'
import { exportChecks, type ImportPlan, planImport } from './transfer.ts'
import type { Check, CheckSpec, CheckState, ProbeLocation } from './schema.ts'
import { advance, type Change, SERVER, toAnnounce, unseen } from './state.ts'
import { StatusRepository } from '../status/repository.ts'
import { inMaintenance } from '../status/notices.ts'

/** How often the runner looks for checks that are due; checks run on their own interval within that. */
const TICK_SECONDS = 15
/** Probes in flight at once, so a hundred checks do not open a hundred connections together. */
const PARALLEL = 20
const BARS = 48
/** The checks probed from more than one place: their availability follows their quorum. */
export const multiOf = (checks: Pick<Check, 'id' | 'locations'>[]) => checks.filter((c) => (c.locations ?? [SERVER]).length > 1).map((c) => c.id)
export type ReportedResult = { check_id: string; at: string; ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at: string | null; timings?: Partial<BrowserTimings> | null; screenshot?: string | null }

const isHeartbeat = (c: Pick<Check, 'url'>) => c.url.startsWith('heartbeat:')

/** A check as the notifier and on-call routes see an alert rule. Its certificate, and that nobody checks it any more, are incidents of their own. */
function asRule(check: Check, about: 'cert' | 'silent' | null = null, days: number | null = null) {
  return {
    id: about ? `${check.id}-${about}` : check.id,
    project: check.project,
    name: about === 'cert' ? `${check.name}: TLS certificate` : check.name,
    severity: about ? 'warning' : check.severity,
    channels: check.channels,
    // A route's services match a check's tags: it has no service of its own.
    query: { service: check.tags ?? [] },
    path: `/uptime/${check.id}`,
    words: about === 'cert' ? { firing: `expires in ${days} days`, resolved: 'renewed' } : about ? { firing: 'is no longer checked', resolved: 'is checked again' } : { firing: 'is down', resolved: 'is back up' },
  } as unknown as Rule & { severity: 'critical' | 'warning' | 'info' }
}

/** The on-call routes a check's notification takes: by its severity, and by its tags against routes' services. */
export function uptimeRoutes(routes: Route[], check: Check, rule = asRule(check)) {
  return matchingRoutes(routes, rule, { breaches: [] })
}

/**
 * Why a heartbeat counts as missed now, or null: silent past its interval and grace, counted from the later of
 * its last ping and its last miss, so a silent job fails once per interval. Never pinged: waiting, not missed.
 */
export function heartbeatMissed(c: Pick<Check, 'interval_seconds' | 'grace_seconds'>, lastPing: number, lastMiss: number, now: number) {
  if (!lastPing || now - Math.max(lastPing, lastMiss) < (c.interval_seconds + (c.grace_seconds ?? 0)) * 1000) return null
  return `no ping since ${new Date(lastPing).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** The agent version a probe agent sent (x-probe-version: opklar-probe/5, or oriel-probe/5 from before the rename), 1 when it sent none. */
const agentVersion = (version: string) => Number(/(?:opklar|oriel)-probe\/(\d+)/.exec(version)?.[1]) || 1

/**
 * Whether an agent can run a check: agents before version 2 would probe a step check's URL alone, and before 3
 * would send {{secret.name}} as it is. Browser checks need version 4 and a browser beside the agent, which it
 * says with "+browser" in its version. TCP and DNS checks need version 5. An agent is not sent the checks it cannot run.
 */
export function agentCanRun(c: Pick<Check, 'steps' | 'browser'> & { url?: string }, version = '') {
  const v = agentVersion(version)
  // A heartbeat is called on this server, never probed.
  if (c.url?.startsWith('heartbeat:')) return false
  // TCP and DNS checks: version 5. An older agent would request tcp:// as a web address.
  if (c.url && !/^https?:/.test(c.url)) return v >= 5
  if (c.browser) return v >= 4 && /\+browser\b/.test(version)
  return !c.steps?.length || v >= 3 || (v >= 2 && !secretNames(JSON.stringify(c.steps)).length)
}
/** Latin letters that Unicode does not take apart into a plain letter and an accent. */
const PLAIN: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' }

/** A location's id, from its name: São Paulo is sao-paulo. */
export function locationId(name: string) {
  const full = name.normalize('NFKD').toLowerCase()
  const plain = full.replace(/\p{M}/gu, '').replace(/[ßæœøłđðþı]/g, (c) => PLAIN[c]!)
  const id = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  // Letters of another script are not in the id, so a hash of the name stands for them: 東京 and 大阪 are two places.
  return id && !/[^\P{L}a-z]/u.test(plain) ? id : `${id || 'location'}-${createHash('sha256').update(full).digest('hex').slice(0, 8)}`
}

/** What a message calls a check beside its name: its address. A job has none but its name. */
const addressOf = (c: Check) => (isHeartbeat(c) ? c.name : c.url)
/** A time as messages say it: "2026-12-24 05:50 UTC". */
const utc = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`
const or = new Intl.ListFormat('en-GB', { type: 'disjunction' })

/** Milliseconds to a tenth, or null where there were none (Float32 averages carry noise past that). */
const ms = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10)

@Service(UptimeRepository, Notifier, StatusRepository, SecretService, BROWSER_URL, AlertRepository)
export class UptimeService extends BaseService<UptimeRepository> {
  private readonly notifier: Notifier
  private readonly status: StatusRepository
  private readonly secrets: SecretService
  private readonly browserUrl: string | undefined
  private readonly alerts: AlertRepository
  /** Since when agents can report here: silence before that was this server's. */
  private readonly listening = Date.now()

  constructor(repo: UptimeRepository, notifier: Notifier, status: StatusRepository, secrets: SecretService, browserUrl: string | null, alerts: AlertRepository) {
    super(repo)
    this.alerts = alerts
    this.notifier = notifier
    this.status = status
    this.secrets = secrets
    this.browserUrl = browserUrl ?? undefined
  }

  /** The secrets a check's steps use ({{secret.name}}), opened: only those, for its project. */
  private secretsFor(project: string, spec: { steps?: unknown[]; browser?: { actions?: unknown[] } | null }) {
    const used = secretNames(JSON.stringify([spec.steps ?? [], spec.browser?.actions ?? []]))
    return used.length ? this.secrets.values(project, used) : Promise.resolve({})
  }

  // ---------- running ----------

  /** Each replica ticks; a lock lets one of them run the due checks per tick. Returns a stop function. */
  startRunner() {
    const timer = setInterval(async () => {
      try {
        if (await this.repo.lock(TICK_SECONDS - 1)) await this.runDue(Date.now())
      } catch (err) {
        log.warn({ err: (err as Error).message }, 'uptime checks failed to run')
      }
    }, TICK_SECONDS * 1000)
    timer.unref()
    return () => clearInterval(timer)
  }

  async runDue(now: number) {
    // This server probes the checks that list it; agents elsewhere probe theirs and report.
    const enabled = (await this.repo.all()).filter((c) => c.enabled)
    const all = enabled.filter((c) => (c.locations ?? [SERVER]).includes(SERVER))
    await this.unseen(enabled.filter((c) => !all.includes(c)), now)
    await this.missedBeats(all.filter(isHeartbeat), now)
    const checks = all.filter((c) => !isHeartbeat(c))
    const last = await this.repo.lastRuns(checks)
    // Due when its interval has passed, give or take a tick: a 60s check runs every 60s, not every 75s.
    const due = checks.filter((c, i) => now - last[i]! >= c.interval_seconds * 1000 - (TICK_SECONDS * 1000) / 2)
    if (!due.length) return
    await this.repo.markRun(due, now)
    for (let i = 0; i < due.length; i += PARALLEL) await this.runAll(due.slice(i, i + PARALLEL))
  }

  /** Checks that only agents run, once none of those has reported for a while: told once, and not in planned maintenance. */
  private async unseen(checks: Check[], now: number) {
    const states = await this.repo.states(checks)
    for (const [i, check] of checks.entries()) {
      if (!unseen(states[i]!, check.interval_seconds, this.listening, now)) continue
      if (inMaintenance(await this.status.notices(check.project).catch(() => []), check.id, now)) continue
      const state = { ...states[i]!, silent: true }
      await this.repo.setState(check, state)
      await this.announce(check, 'silent', state, null)
    }
  }

  /**
   * Heartbeats whose job has not called within its interval and grace: a failure, once per interval while it
   * stays silent. A heartbeat never called is waiting for its first ping, not failing.
   */
  private async missedBeats(checks: Check[], now: number) {
    if (!checks.length) return
    const [beats, last] = await Promise.all([this.repo.beats(checks), this.repo.lastRuns(checks)])
    const items: { check: Check; result: ProbeResult; at: number; location: string }[] = []
    checks.forEach((check, i) => {
      const error = heartbeatMissed(check, beats[i]!.at, last[i]!, now)
      if (error) items.push({ check, at: now, location: SERVER, result: { ok: false, status: 0, duration_ms: 0, error, cert_expires_at: null } })
    })
    if (!items.length) return
    await this.repo.markRun(items.map((x) => x.check), now)
    await this.settle(items)
  }

  /**
   * A heartbeat's job calling: "start" notes when a run began, "ok" and "fail" end it. Unknown tokens are
   * refused; a disabled check is answered but not recorded, and so is a ping within a second of the last one
   * (a job in a tight loop, or anyone with the address, cannot flood the results).
   */
  async beat(token: string, kind: 'start' | 'ok' | 'fail', message = '') {
    if (!/^[\w-]{10,64}$/.test(token)) throw fail(404, 'no such heartbeat')
    const found = await this.repo.heartbeatOf(token)
    const check = found && (await this.repo.get(found.project, found.id))
    if (!check || !isHeartbeat(check)) throw fail(404, 'no such heartbeat')
    if (!check.enabled) return
    const now = Date.now()
    if (kind === 'start') return void (await this.repo.setBeat(check, { started: now }))
    // Only the ends of runs: a start followed within a second by its end is one quick run, not a flood.
    if (!(await this.repo.beatAllowed(check, 1000))) return
    const { started } = (await this.repo.beats([check]))[0]!
    // A run's length, when it said it started within its interval and grace.
    const duration = started && now - started <= (check.interval_seconds + (check.grace_seconds ?? 0)) * 1000 ? now - started : 0
    await this.repo.setBeat(check, { at: now, started: 0 })
    await this.repo.markRun([check], now)
    await this.settle([{ check, at: now, location: SERVER, result: { ok: kind === 'ok', status: 0, duration_ms: Math.min(duration, 86_400_000), error: kind === 'ok' ? '' : message.trim().slice(0, 500) || 'the job reported a failure', cert_expires_at: null } }])
  }

  /** Probes checks from this server, then settles the results like any location's. */
  private async runAll(checks: Check[]) {
    const at = Date.now()
    const results = await Promise.all(checks.map(async (c) => runCheck(c, await this.secretsFor(c.project, c), this.browserUrl)))
    // A browser check's failure keeps its screenshot, for the check's page.
    await Promise.all(results.map((r, i) => (r.screenshot ? this.repo.setShot(checks[i]!, new Date(at).toISOString(), r.screenshot) : null)))
    await this.settle(checks.map((check, i) => ({ check, result: results[i]!, at, location: SERVER })))
    return results
  }

  /**
   * Records results, moves each check's state with its location's result and sends what changed.
   * ponytail: a state is read and written without a lock, so a server probe and an agent report for the same
   * check in the same instant can lose one location's update until its next probe; a per-check lock if it matters.
   */
  private async settle(items: { check: Check; result: ProbeResult; at: number; location: string }[]) {
    if (!items.length) return
    // Planned maintenance, per project: its checks' outages wait until the window ends, and its probes stay out of availability.
    const projects = [...new Set(items.map((x) => x.check.project))]
    const notices = new Map(await Promise.all(projects.map(async (p) => [p, await this.status.notices(p).catch(() => [])] as const)))
    const planned = (x: { check: Check; at: number }) => inMaintenance(notices.get(x.check.project) ?? [], x.check.id, x.at)
    await this.repo.record(items.map((x) => ({ ...x, maintenance: planned(x) })))
    // One check's results in order, so a batch from an agent moves its state step by step.
    const byCheck = new Map<string, typeof items>()
    for (const x of items) byCheck.set(`${x.check.project}:${x.check.id}`, [...(byCheck.get(`${x.check.project}:${x.check.id}`) ?? []), x])
    await Promise.all(
      [...byCheck.values()].map(async (list) => {
        const check = list[0]!.check
        let [state] = await this.repo.states([check])
        for (const { result, at, location } of list.sort((a, b) => a.at - b.at)) {
          const moved = advance(state ?? null, location, result, check, at)
          // A new outage, or the end of one: nobody is on it yet, and nobody has been escalated to.
          if (moved.changes.includes('down') || moved.changes.includes('up')) for (const k of ['acked_at', 'acked_by', 'escalated'] as const) delete moved.state[k]
          const out = toAnnounce(moved.state, moved.changes, inMaintenance(notices.get(check.project) ?? [], check.id, at))
          state = out.state
          for (const change of out.send) await this.announce(check, change, out.state, result.cert_expires_at)
          // Down, unacknowledged, past a route's wait: the next person on call is told, once per outage.
          if (state.status === 'down' && !state.held && !state.acked_at && !state.escalated) {
            const { routes, schedules } = await this.oncall(check.project)
            const escalate = escalations(uptimeRoutes(routes, check), schedules, { state: 'firing', since: state.since, acked_at: state.acked_at, escalated: state.escalated } as never, at)
            if (escalate.length) {
              state.escalated = true
              await this.notifier.send(asRule(check), { state: 'firing', value: null, breaches: [], message: `${addressOf(check)} has been down since ${utc(state.since)}: ${state.last_error}`, since: state.since, evaluated_at: new Date().toISOString() }, false, escalate, 'Escalated')
            }
          }
        }
        if (state) await this.repo.setState(check, state)
        // Probed from several places: the check's own outcome after each step, for its availability.
        if (state && (check.locations ?? [SERVER]).length > 1)
          await this.repo.record(list.map(({ at }) => ({ check, at, location: '*', maintenance: planned({ check, at }), result: { ok: state!.status !== 'down', status: 0, duration_ms: 0, error: '', cert_expires_at: null } })))
      }),
    )
  }

  // ---------- probe agents ----------

  /** The project and location a probe token is for, noting that the agent was heard from. */
  async probeLocation(token: string | undefined, version: string) {
    if (!token || token.length > 100) return null
    const found = await this.repo.probeToken(createHash('sha256').update(token).digest('hex'))
    if (!found) return null
    const loc = (await this.repo.locations(found.project)).find((l) => l.id === found.location)
    if (!loc) return null
    // To the minute is enough to say whether an agent is alive, without a write per request.
    if (!loc.last_seen || Date.now() - Date.parse(loc.last_seen) > 60_000 || loc.version !== version) await this.repo.saveLocation(found.project, { ...loc, last_seen: new Date().toISOString(), version: version.slice(0, 40) })
    return found
  }

  /** What an agent at a location should probe: only what a probe needs, never channels or names. */
  async agentChecks(project: string, location: string, version = '') {
    const checks = (await this.repo.list(project)).filter((c) => c.enabled && (c.locations ?? [SERVER]).includes(location) && agentCanRun(c, version))
    return Promise.all(
      checks.map(async (c) => ({
        id: c.id,
        url: c.url,
        method: c.method,
        interval_seconds: c.interval_seconds,
        timeout_ms: c.timeout_ms,
        expect_status: c.expect_status,
        body_contains: c.body_contains,
        follow_redirects: c.follow_redirects,
        steps: c.steps ?? [],
        ...(c.browser ? { browser: c.browser } : {}),
        ...(c.dns ? { dns: c.dns } : {}),
        ...(agentVersion(version) >= 3 ? { secrets: await this.secretsFor(project, c) } : {}),
      })),
    )
  }

  /** An agent's results: kept only for checks of its project that list its location. */
  async report(project: string, location: string, results: ReportedResult[]) {
    const checks = new Map((await this.repo.list(project)).filter((c) => (c.locations ?? [SERVER]).includes(location)).map((c) => [c.id, c]))
    const now = Date.now()
    const items = results
      .filter((r) => checks.has(r.check_id))
      // Not from the future, and not older than ten minutes: an agent's clock or a replayed batch cannot rewrite history.
      .map((r) => ({ r, at: Math.min(now, Date.parse(r.at)) }))
      .filter(({ at }) => now - at < 10 * 60_000)
      .map(({ r, at }) => ({ check: checks.get(r.check_id)!, at, location, screenshot: r.screenshot, result: { ok: r.ok, status: r.status, duration_ms: r.duration_ms, error: r.error.slice(0, 500), cert_expires_at: r.cert_expires_at, ...(r.timings ? { timings: r.timings } : {}) } }))
    // A browser check's failure keeps its screenshot, as one from this server would: the latest wins.
    const shots = items.filter((x) => x.screenshot && x.check.browser).sort((a, b) => a.at - b.at)
    for (const x of shots) await this.repo.setShot(x.check, new Date(x.at).toISOString(), x.screenshot!, location)
    await this.settle(items)
    return { accepted: items.length, ignored: results.length - items.length }
  }

  locations(project: string) {
    return this.repo.locations(project)
  }

  /** A new location, and its token: shown this once, kept only as a hash. */
  async addLocation(project: string, name: string) {
    const existing = await this.repo.locations(project)
    if (existing.length >= 20) throw fail(400, 'at most 20 probe locations per project')
    const id = locationId(name)
    // By name as well: ids given before accents were read (s-o-paulo) stay as they are.
    if (id === SERVER || existing.some((l) => l.id === id || l.name === name)) throw fail(409, `a location called ${id} already exists`)
    const token = `opklar_probe_${randomBytes(24).toString('base64url')}`
    const loc: ProbeLocation = { id, name, created_at: new Date().toISOString() }
    await this.repo.saveLocation(project, loc, createHash('sha256').update(token).digest('hex'))
    return { ...loc, token }
  }

  /** Takes a place off the checks that use it, too. One that is checked from nowhere else has to get another place first. */
  async removeLocation(project: string, id: string) {
    if (!(await this.repo.locations(project)).some((l) => l.id === id)) throw fail(404, 'no such probe location')
    const used = (await this.repo.list(project)).filter((c) => c.locations?.includes(id))
    const only = used.filter((c) => c.locations.length === 1).map((c) => c.name)
    if (only.length) throw fail(409, `${only.length === 1 ? `${only[0]} is` : `${only.length} checks are`} checked from there only. Choose another place for ${only.length === 1 ? 'it' : `${only.slice(0, 5).join(', ')}${only.length > 5 ? ' and the others' : ''}`} first`)
    for (const { id: check, project: _, ...spec } of used) await this.repo.save(project, check, { ...spec, locations: spec.locations.filter((l) => l !== id) })
    await this.repo.removeLocation(project, id)
  }

  private async announce(check: Check, change: Change, state: CheckState, certExpires: string | null) {
    if (!change) return
    const about = change === 'cert' || change === 'cert_ok' ? 'cert' : change === 'silent' || change === 'seen' ? 'silent' : null
    const places = change === 'silent' ? (await this.repo.locations(check.project)).filter((l) => check.locations.includes(l.id)).map((l) => l.name) : []
    const days = certExpires ? Math.max(0, Math.floor((Date.parse(certExpires) - Date.now()) / 86_400_000)) : null
    const rule = asRule(check, about, days)
    const message =
      change === 'down' ? (isHeartbeat(check) ? `${check.name}: ${state.last_error}` : `${check.url} failed ${check.failures} ${check.failures === 1 ? 'check' : 'checks in a row'}: ${state.last_error}`) :
      change === 'up' ? (isHeartbeat(check) ? `${check.name} has called again.` : `${check.url} answers again.`) :
      change === 'silent' ? `No result from ${or.format(places) || 'anywhere'} since ${utc(state.last_at ?? state.since)}. ${places.length > 1 ? 'Do their probe agents' : 'Does its probe agent'} still run?` :
      change === 'seen' ? `${check.url} is checked again.` :
      change === 'cert' ? `The TLS certificate of ${new URL(check.url).host} expires on ${certExpires?.slice(0, 10)}.` :
      `The TLS certificate of ${new URL(check.url).host} now expires on ${certExpires?.slice(0, 10)}.`
    // An outage is an incident, whoever is told: its start and end go in the history.
    if (change === 'down' || change === 'up') await this.repo.recordOutage(check, change === 'down' ? 'firing' : 'ok', message).catch((err) => log.warn({ err: (err as Error).message }, 'outage not recorded'))
    // The check's own channels, each on-call route it matches, and whoever is on call there.
    const { routes, schedules } = await this.oncall(check.project)
    const channels = targets(rule, uptimeRoutes(routes, check, rule), schedules)
    if (!channels.length) return
    const firing = change === 'down' || change === 'cert' || change === 'silent'
    await this.notifier.send(rule, { state: firing ? 'firing' : 'ok', value: null, breaches: [], message, since: (change === 'silent' && state.last_at) || state.since, evaluated_at: new Date().toISOString() }, false, channels)
  }

  /** A project's on-call routes and schedules. ponytail: read on each outage change, not cached; cache if it shows. */
  private async oncall(project: string) {
    const [routes, schedules] = await Promise.all([this.alerts.oncall(project, 'route'), this.alerts.oncall(project, 'schedule')])
    return { routes, schedules: new Map<string, ScheduleSpec>(schedules.map((s) => [s.id, s])) }
  }

  /** "I'm on it": the down check's escalation stops until it is up, or down again. */
  async ack(project: string, id: string, who: string) {
    const check = await this.find(project, id)
    const [state] = await this.repo.states([check])
    if (state?.status !== 'down') throw fail(409, 'only a check that is down can be acknowledged')
    const next: CheckState = { ...state, acked_at: new Date().toISOString(), acked_by: who }
    await this.repo.setState(check, next)
    return next
  }

  // ---------- reading ----------

  async list(project: string) {
    const checks = await this.repo.list(project)
    const ids = checks.map((c) => c.id)
    const multi = multiOf(checks)
    const [states, summary, bars] = await Promise.all([this.repo.states(checks), ids.length ? this.repo.summary(project, ids, multi) : [], ids.length ? this.repo.bars(project, ids, 24, BARS, multi) : []])
    return checks
      .map((c, i) => this.view(c, states[i] ?? null, summary.find((s) => s.check_id === c.id), bars.filter((b) => b.check_id === c.id)))
      .sort((a, b) => Number(b.state.status === 'down') - Number(a.state.status === 'down') || a.name.localeCompare(b.name))
  }

  async get(project: string, id: string) {
    const check = await this.find(project, id)
    const [[state], [summary], bars, recent, places] = await Promise.all([this.repo.states([check]), this.repo.summary(project, [id], multiOf([check])), this.repo.bars(project, [id], 24 * 7, 7 * 48, multiOf([check])), this.repo.recent(project, id, 200), this.repo.byLocation(project, id)])
    return {
      ...this.view(check, state ?? null, summary, bars),
      // A heartbeat's ping token and last ping: the controller keeps the token from people who cannot edit checks.
      ...(isHeartbeat(check) ? { heartbeat: { token: await this.repo.heartbeatToken(check), last_ping: ((await this.repo.beats([check]))[0]!.at || null) } } : {}),
      recent: recent.map((r) => ({ ...r, ok: !!r.ok, status: Number(r.status), duration_ms: Number(r.duration_ms) })),
      by_location: places.map((p) => ({ location: p.location, at: p.at, ok: !!p.ok, status: Number(p.status), duration_ms: ms(p.duration_ms), error: p.error, avg_ms: ms(p.avg_ms), n: Number(p.n), failed: Number(p.failed), fails: state?.locations?.[p.location]?.fails ?? 0 })),
    }
  }

  private view(check: Check, state: CheckState | null, s: Awaited<ReturnType<UptimeRepository['summary']>>[number] | undefined, bars: Awaited<ReturnType<UptimeRepository['bars']>>) {
    const pct = (ok?: number, n?: number) => (n ? Number(ok) / Number(n) : null)
    return {
      ...check,
      state: state ?? { status: 'unknown' as const, since: '', fails: 0 },
      uptime: { day: pct(s?.day_ok, s?.day_n), week: pct(s?.week_ok, s?.week_n), month: pct(s?.month_ok, s?.month_n) },
      response: { avg_ms: ms(s?.avg_ms), p95_ms: ms(s?.p95_ms) },
      cert_expires_at: s?.cert && !s.cert.startsWith('1970') ? s.cert : null,
      bars: bars.map((b) => ({ t: Number(b.t) * 1000, n: Number(b.n), failed: Number(b.failed), avg_ms: ms(b.avg_ms) })),
    }
  }

  private async find(project: string, id: string) {
    const check = await this.repo.get(project, id)
    if (!check) throw fail(404, 'no such uptime check')
    return check
  }

  // ---------- changing ----------

  /** A new check; `id` only when one comes back from the history under the id it had. */
  async create(project: string, spec: CheckSpec, id: string = crypto.randomUUID()) {
    if ((await this.repo.list(project)).length >= 200) throw fail(400, 'at most 200 uptime checks per project')
    await this.repo.save(project, id, spec)
    if (spec.url.startsWith('heartbeat:')) await this.repo.heartbeatToken({ project, id })
    return { id, project, ...spec }
  }

  async update(project: string, id: string, spec: CheckSpec) {
    await this.find(project, id)
    await this.repo.save(project, id, spec)
    if (spec.url.startsWith('heartbeat:')) await this.repo.heartbeatToken({ project, id })
    return { id, project, ...spec }
  }

  /** Every check's settings as JSON, for review or another project. */
  async exportAll(project: string) {
    return exportChecks(await this.repo.list(project))
  }

  /** What an import of checks would do, or what is wrong with it; nothing is saved. */
  async planImport(project: string, raw: unknown, key = 'checks') {
    const [existing, locations, secrets] = await Promise.all([this.repo.list(project), this.repo.locations(project), this.secrets.list(project).catch(() => [])])
    return planImport(raw, existing, locations.map((l) => l.id), secrets.map((s) => s.name), 200, key)
  }

  /** Creates and updates checks from an export, all or none; says which secrets the project still lacks. */
  async importAll(project: string, raw: unknown) {
    const plan = await this.planImport(project, raw)
    if ('errors' in plan) throw fail(400, plan.errors.join('; '))
    return this.applyImport(project, plan)
  }

  /** Saves a planned import of checks. */
  async applyImport(project: string, plan: Exclude<ImportPlan, { errors: string[] }>) {
    for (const spec of plan.creates) {
      const id = crypto.randomUUID()
      await this.repo.save(project, id, spec)
      if (spec.url.startsWith('heartbeat:')) await this.repo.heartbeatToken({ project, id })
    }
    for (const { id, spec } of plan.updates) {
      await this.repo.save(project, id, spec)
      if (spec.url.startsWith('heartbeat:')) await this.repo.heartbeatToken({ project, id })
    }
    return { created: plan.creates.length, updated: plan.updates.length, missing_secrets: plan.missingSecrets }
  }

  /** Pauses or resumes every check with a tag; returns how many changed. */
  async setEnabled(project: string, tag: string, enabled: boolean) {
    const checks = (await this.repo.list(project)).filter((c) => (c.tags ?? []).includes(tag) && c.enabled !== enabled)
    await Promise.all(checks.map(({ id, project: _, ...spec }) => this.repo.save(project, id, { ...spec, enabled })))
    return { changed: checks.length }
  }

  async remove(project: string, id: string) {
    const check = await this.find(project, id)
    await this.repo.save(project, id, { ...check }, true)
    await this.repo.forget(project, id)
  }

  /** Runs a check now, as the runner would, and answers with the result. */
  async runNow(project: string, id: string) {
    const check = await this.find(project, id)
    if (isHeartbeat(check)) throw fail(400, 'a heartbeat is not probed: it waits for its job to call')
    await this.repo.markRun([check], Date.now())
    const [result] = await this.runAll([check])
    return result!
  }

  /** Tries a check that is not saved yet: nothing is recorded or sent. */
  async tryOut(project: string, spec: CheckSpec) {
    if (spec.url.startsWith('heartbeat:')) throw fail(400, 'a heartbeat is not probed: it waits for its job to call')
    return runCheck(spec, await this.secretsFor(project, spec), this.browserUrl)
  }

  /**
   * Uptime results as a series, for dashboard panels and alert rules: the same shape every source answers in.
   * Checks chosen by id, or by a tag, or every check; labelled by name when grouped by check or by place.
   */
  async series(project: string, q: UptimeQuery, w: { from: number; to: number }, step?: Step) {
    const { step: s, origin } = stepsOf(w, step)
    const checks = await this.repo.list(project)
    const chosen = q.check?.length || q.tag ? checks.filter((c) => (!q.check?.length || q.check.includes(c.id)) && (!q.tag || (c.tags ?? []).includes(q.tag))) : null
    const rows = chosen && !chosen.length ? [] : await this.repo.series(project, chosen?.map((c) => c.id) ?? null, q, w, s, origin)
    const places = q.group_by === 'location' ? [{ id: SERVER, name: 'This server' }, ...(await this.repo.locations(project))] : checks
    const names = new Map(places.map((c) => [c.id, c.name]))
    const series = new Map<string, { labels: Record<string, string>; points: [number, number | null][]; total: number }>()
    for (const r of rows) {
      const name = names.get(r.label) ?? (q.group_by === 'check' ? 'a deleted check' : r.label)
      const one = series.get(r.label) ?? { labels: q.group_by ? { [q.group_by]: name } : {}, points: [], total: 0 }
      one.points.push([Number(r.bucket), r.v == null || !Number.isFinite(Number(r.v)) ? null : Math.round(Number(r.v) * 1000) / 1000])
      one.total += Number(r.n)
      series.set(r.label, one)
    }
    const sorted = [...series.values()].sort((a, b) => b.total - a.total)
    return {
      source: 'uptime',
      unit: q.measure === 'failed_share' ? '1' : q.measure === 'cls' ? '' : 'ms',
      agg: q.measure === 'failed_share' ? 'share' : q.stat,
      interval_seconds: s,
      truncated: sorted.length > 20,
      series: sorted.slice(0, 20).map(({ labels, points }) => ({ labels, points })),
    }
  }

  /** A browser check's web vitals over a period, p75 per bucket (about 100 buckets). */
  async vitals(project: string, id: string, w: { from: number; to: number }) {
    await this.find(project, id)
    const step = Math.max(300, Math.ceil((w.to - w.from) / 1000 / 100 / 300) * 300)
    const rows = await this.repo.vitals(project, id, w.from, w.to, step)
    const n = (v: number | null) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 1000) / 1000)
    return { step, points: rows.map((r) => ({ t: Number(r.t), ttfb_ms: n(r.ttfb), lcp_ms: n(r.lcp), cls: n(r.cls), load_ms: n(r.load), runs: Number(r.n) })) }
  }

  /** Every browser check's web vitals over the last week, p75: beside what real visits measure. */
  async browserVitals(project: string) {
    const checks = (await this.repo.list(project)).filter((c) => c.browser)
    const to = Date.now()
    const rows = await this.repo.vitalsByCheck(project, checks.map((c) => c.id), to - 7 * 86_400_000, to)
    const by = new Map(rows.map((r) => [r.check_id, r]))
    const n = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 1000) / 1000)
    return checks.map((c) => {
      const r = by.get(c.id)
      return { id: c.id, name: c.name, url: c.url, ttfb_ms: n(r?.ttfb), lcp_ms: n(r?.lcp), cls: n(r?.cls), load_ms: n(r?.load), runs: Number(r?.n ?? 0) }
    })
  }

  /** The latest failure's screenshot of a browser check. */
  async screenshot(project: string, id: string) {
    await this.find(project, id)
    const shot = await this.repo.shot(project, id)
    if (!shot) throw fail(404, 'no screenshot: it has not failed in the last week')
    return shot
  }

  get browser() {
    return !!this.browserUrl
  }

  // ---------- recording a browser journey ----------

  /** Recordings in progress, on this replica: whose, for which project, and when last used. */
  private readonly recordings = new Map<string, { recording: Recording; project: string; user: string }>()
  private sweeper: ReturnType<typeof setInterval> | undefined

  /** Starts a recording: the page opens in the browser, and its frames stream to whoever started it. */
  async startRecording(project: string, user: string, url: string) {
    if (!this.browserUrl) throw fail(400, 'recording needs a browser: set BROWSER_URL to a Chrome DevTools endpoint')
    if (!/^https?:\/\//.test(url)) throw fail(400, 'url: an http(s) address')
    // A few at a time: each is a browser tab.
    if (this.recordings.size >= 3) throw fail(429, 'three recordings are already open on this server: finish one first')
    const recording = await Recording.start(this.browserUrl, url).catch((e: Error) => {
      throw fail(502, `could not open the page in the browser: ${e.message}`)
    })
    const id = randomUUID()
    this.recordings.set(id, { recording, project, user })
    // Ten idle minutes and a recording closes on its own.
    this.sweeper ??= setInterval(() => {
      for (const [k, r] of this.recordings) {
        if (Date.now() - r.recording.lastUsed > 10 * 60_000) {
          this.recordings.delete(k)
          void r.recording.close()
        }
      }
    }, 60_000)
    this.sweeper.unref()
    return { id, ...VIEWPORT }
  }

  private recordingOf(project: string, user: string, id: string) {
    const r = this.recordings.get(id)
    if (!r || r.project !== project || r.user !== user) throw fail(404, 'no such recording: it may have closed after ten idle minutes')
    return r.recording
  }

  frame(project: string, user: string, id: string) {
    const r = this.recordingOf(project, user, id)
    r.lastUsed = Date.now()
    return { frame: r.frame, url: r.url }
  }

  async input(project: string, user: string, id: string, i: RecordingInput) {
    const r = this.recordingOf(project, user, id)
    if (i.type === 'click') await r.click(i.x, i.y)
    else if (i.type === 'text') await r.type(i.text)
    else if (i.type === 'key') await r.key(i.key)
    else if (i.type === 'scroll') await r.scroll(i.dy)
    else if (i.type === 'expect') r.expect(i.text)
    else await r.goto(i.url)
    return { actions: r.actions, url: r.url }
  }

  /** Ends a recording: the tab closes, and the journey comes back. */
  async stopRecording(project: string, user: string, id: string) {
    const r = this.recordingOf(project, user, id)
    this.recordings.delete(id)
    await r.close()
    return { actions: r.actions }
  }
}

export type RecordingInput =
  | { type: 'click'; x: number; y: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: 'Enter' | 'Tab' | 'Escape' | 'Backspace' }
  | { type: 'scroll'; dy: number }
  | { type: 'expect'; text: string }
  | { type: 'goto'; url: string }
