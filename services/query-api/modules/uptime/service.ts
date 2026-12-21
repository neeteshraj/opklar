import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { probe } from '../../lib/probe.ts'
import { log } from '../../../shared/runtime.ts'
import { Service } from '../../../shared/di.ts'
import { Notifier } from '../alerts/notifier.ts'
import type { Rule } from '../alerts/schema.ts'
import { UptimeRepository } from './repository.ts'
import type { Check, CheckSpec, CheckState } from './schema.ts'
import { advance, type Change, toAnnounce } from './state.ts'
import { StatusRepository } from '../status/repository.ts'
import { inMaintenance } from '../status/notices.ts'

/** How often the runner looks for checks that are due; checks run on their own interval within that. */
const TICK_SECONDS = 15
/** Probes in flight at once, so a hundred checks do not open a hundred connections together. */
const PARALLEL = 20
const BARS = 48
/** Milliseconds to a tenth, or null where there were none (Float32 averages carry noise past that). */
const ms = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10)

@Service(UptimeRepository, Notifier, StatusRepository)
export class UptimeService extends BaseService<UptimeRepository> {
  private readonly notifier: Notifier
  private readonly status: StatusRepository

  constructor(repo: UptimeRepository, notifier: Notifier, status: StatusRepository) {
    super(repo)
    this.notifier = notifier
    this.status = status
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
    const checks = (await this.repo.all()).filter((c) => c.enabled)
    const last = await this.repo.lastRuns(checks)
    // Due when its interval has passed, give or take a tick: a 60s check runs every 60s, not every 75s.
    const due = checks.filter((c, i) => now - last[i]! >= c.interval_seconds * 1000 - (TICK_SECONDS * 1000) / 2)
    if (!due.length) return
    await this.repo.markRun(due, now)
    for (let i = 0; i < due.length; i += PARALLEL) await this.runAll(due.slice(i, i + PARALLEL))
  }

  /** Probes checks, records the results, moves their states and sends what changed. */
  private async runAll(checks: Check[]) {
    const at = Date.now()
    const results = await Promise.all(checks.map((c) => probe(c)))
    await this.repo.record(checks.map((check, i) => ({ check, result: results[i]!, at })))
    const states = await this.repo.states(checks)
    // Planned maintenance, per project: its checks' outages wait until the window ends.
    const projects = [...new Set(checks.map((c) => c.project))]
    const notices = new Map(await Promise.all(projects.map(async (p) => [p, await this.status.notices(p).catch(() => [])] as const)))
    await Promise.all(
      checks.map(async (check, i) => {
        const moved = advance(states[i] ?? null, results[i]!, check, at)
        const { state, send } = toAnnounce(moved.state, moved.changes, inMaintenance(notices.get(check.project) ?? [], check.id, at))
        await this.repo.setState(check, state)
        for (const change of send) await this.announce(check, change, state, results[i]!.cert_expires_at)
      }),
    )
    return results
  }

  private async announce(check: Check, change: Change, state: CheckState, certExpires: string | null) {
    if (!change || !check.channels.length) return
    const cert = change === 'cert' || change === 'cert_ok'
    const days = certExpires ? Math.max(0, Math.floor((Date.parse(certExpires) - Date.now()) / 86_400_000)) : null
    const rule = {
      // A certificate warning is its own incident, apart from the check being down.
      id: cert ? `${check.id}-cert` : check.id,
      project: check.project,
      name: cert ? `${check.name}: TLS certificate` : check.name,
      severity: cert ? 'warning' : check.severity,
      channels: check.channels,
      path: `/uptime/${check.id}`,
      words: cert ? { firing: `expires in ${days} days`, resolved: 'renewed' } : { firing: 'is down', resolved: 'is back up' },
    } as unknown as Rule
    const firing = change === 'down' || change === 'cert'
    const message =
      change === 'down' ? `${check.url} failed ${check.failures} ${check.failures === 1 ? 'check' : 'checks in a row'}: ${state.last_error}` :
      change === 'up' ? `${check.url} answers again.` :
      change === 'cert' ? `The TLS certificate of ${new URL(check.url).host} expires on ${certExpires?.slice(0, 10)}.` :
      `The TLS certificate of ${new URL(check.url).host} now expires on ${certExpires?.slice(0, 10)}.`
    await this.notifier.send(rule, { state: firing ? 'firing' : 'ok', value: null, breaches: [], message, since: state.since, evaluated_at: new Date().toISOString() })
  }

  // ---------- reading ----------

  async list(project: string) {
    const checks = await this.repo.list(project)
    const ids = checks.map((c) => c.id)
    const [states, summary, bars] = await Promise.all([this.repo.states(checks), ids.length ? this.repo.summary(project, ids) : [], ids.length ? this.repo.bars(project, ids, 24, BARS) : []])
    return checks
      .map((c, i) => this.view(c, states[i] ?? null, summary.find((s) => s.check_id === c.id), bars.filter((b) => b.check_id === c.id)))
      .sort((a, b) => Number(b.state.status === 'down') - Number(a.state.status === 'down') || a.name.localeCompare(b.name))
  }

  async get(project: string, id: string) {
    const check = await this.find(project, id)
    const [[state], [summary], bars, recent] = await Promise.all([this.repo.states([check]), this.repo.summary(project, [id]), this.repo.bars(project, [id], 24 * 7, 7 * 48), this.repo.recent(project, id, 200)])
    return { ...this.view(check, state ?? null, summary, bars), recent: recent.map((r) => ({ ...r, ok: !!r.ok, status: Number(r.status), duration_ms: Number(r.duration_ms) })) }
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

  async create(project: string, spec: CheckSpec) {
    if ((await this.repo.list(project)).length >= 200) throw fail(400, 'at most 200 uptime checks per project')
    const id = crypto.randomUUID()
    await this.repo.save(project, id, spec)
    return { id, project, ...spec }
  }

  async update(project: string, id: string, spec: CheckSpec) {
    await this.find(project, id)
    await this.repo.save(project, id, spec)
    return { id, project, ...spec }
  }

  async remove(project: string, id: string) {
    const check = await this.find(project, id)
    await this.repo.save(project, id, { ...check }, true)
    await this.repo.forget(project, id)
  }

  /** Runs a check now, as the runner would, and answers with the result. */
  async runNow(project: string, id: string) {
    const check = await this.find(project, id)
    await this.repo.markRun([check], Date.now())
    const [result] = await this.runAll([check])
    return result!
  }

  /** Tries a check that is not saved yet: nothing is recorded or sent. */
  tryOut(spec: CheckSpec) {
    return probe(spec)
  }
}
