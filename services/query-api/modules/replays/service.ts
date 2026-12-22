import { BaseService } from '../../lib/core.ts'
import { fail, type Window } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { isShare, type ReplaysQuery } from '../dashboards/schema.ts'
import { PeopleRepository } from '../people/repository.ts'
import { type Cause, why } from './cause.ts'
import { type ReleaseRow, ReplayRepository } from './repository.ts'

/** The most one session sends to the console: past it, the newest chunks are left out. */
const MAX_SESSION_BYTES = 60 * 1024 * 1024
const STEPS = [60, 300, 900, 3600, 3 * 3600, 6 * 3600, 86_400]
const MAX_SERIES = 20
/** Below this many visits, one unlucky one moves the share too far to compare releases by it. */
const ENOUGH_SESSIONS = 20
const KIND: Record<string, string> = { rage: 'Rage clicks', dead: 'Dead clicks' }
/** What a visit is called when the page's script tag names no app, or no release. */
const UNNAMED: Record<string, string> = { service: 'unknown app', release: 'no release named' }
/** A series' label as people see it. */
const shown = (q: ReplaysQuery, label: string) => (q.group_by === 'kind' ? (KIND[label] ?? label) : label || (UNNAMED[q.group_by ?? ''] ?? ''))

@Service(ReplayRepository, PeopleRepository)
export class ReplayService extends BaseService<ReplayRepository> {
  private readonly people: PeopleRepository

  constructor(repo: ReplayRepository, people: PeopleRepository) {
    super(repo)
    this.people = people
  }

  async sessions(project: string, w: Window, o: { person: string; errors: boolean; frustrated: boolean }) {
    // A person's sessions under every id linked to them, as on their timeline.
    const people = o.person ? (await this.people.ids(project, o.person)).ids : []
    const rows = await this.repo.sessions(project, w, { people, errors: o.errors, frustrated: o.frustrated, limit: 300 })
    const n = (v: unknown) => Number(v) || 0
    return rows.map((r) => ({ ...r, chunks: n(r.chunks), clicks: n(r.clicks), errors: n(r.errors), requests: n(r.requests), rage_clicks: n(r.rage_clicks), dead_clicks: n(r.dead_clicks), bytes: n(r.bytes), duration_ms: Math.max(0, Date.parse(r.ended_at) - Date.parse(r.started_at)) }))
  }

  /** A session's recording: its chunks as stored, which the console unpacks and plays. */
  async session(project: string, id: string) {
    const rows = await this.repo.chunks(project, id)
    if (!rows.length) throw fail(404, 'no such session, or it is older than 30 days')
    let total = 0
    const chunks = []
    for (const r of rows) {
      total += Number(r.bytes)
      if (total > MAX_SESSION_BYTES) break
      chunks.push({ chunk: Number(r.chunk), started_at: r.started_at, payload: r.payload })
    }
    // Named by the latest sign-in, as in the list.
    const user = rows.findLast((r) => r.user_id)?.user_id ?? ''
    return { session_id: id, user_id: user, anonymous_id: rows[0]!.anonymous_id, user_agent: rows[0]!.user_agent, started_at: rows[0]!.started_at, ended_at: rows.at(-1)!.ended_at, chunks, truncated: chunks.length < rows.length }
  }

  /**
   * How each release fares: the share of its visits, and of its people, that met no error in the page. `change` is
   * against the release of the same app before it, once both have enough visits to say.
   */
  async releases(project: string, w: Window) {
    const rows = await this.repo.releases(project, w)
    const free = (r: ReleaseRow) => 1 - r.failed_sessions / r.sessions
    return rows.map((r, i) => {
      const before = rows.slice(i + 1).find((o) => o.service === r.service)
      const enough = before && Math.min(r.sessions, before.sessions) >= ENOUGH_SESSIONS
      return { ...r, free_sessions: free(r), free_people: 1 - r.hit_people / r.people, change: enough ? free(r) - free(before) : null }
    })
  }

  async frustration(project: string, w: Window) {
    return (await this.repo.frustration(project, w)).map((r) => ({ ...r, n: Number(r.n), sessions: Number(r.sessions) }))
  }

  /** A panel or alert rule's series, in the shape every source answers with. `whole`: a share's steps are counted back from the window's end. */
  async series(project: string, q: ReplaysQuery, w: Window, step?: number, whole = false) {
    const s = step ?? STEPS.find((x) => (w.to - w.from) / 1000 / x <= 150) ?? 86_400
    const origin = whole ? w.to - Math.ceil((w.to - w.from) / 1000 / s) * s * 1000 : 0
    const rows: { bucket: number; label: string; n: number; share?: number }[] = isShare(q) ? await this.repo.shares(project, q, w, s, origin) : await this.repo.series(project, q, w, s)
    const series = new Map<string, { labels: Record<string, string>; points: [number, number | null][]; total: number }>()
    for (const r of rows) {
      const one = series.get(r.label) ?? { labels: q.group_by ? { [q.group_by]: shown(q, r.label) } : {}, points: [], total: 0 }
      one.points.push([Number(r.bucket), Number(r.share ?? r.n)])
      one.total += Number(r.n)
      series.set(r.label, one)
    }
    const sorted = [...series.values()].sort((a, b) => b.total - a.total)
    return {
      source: 'replays',
      unit: isShare(q) ? '1' : q.measure === 'sessions' ? '{session}' : '{click}',
      agg: isShare(q) ? 'share' : 'count',
      interval_seconds: s,
      truncated: sorted.length > MAX_SERIES,
      series: sorted.slice(0, MAX_SERIES).map(({ labels, points }) => ({ labels, points })),
    }
  }

  /** The latest click (or error) behind each series, by its label ('' when there is one series): which replay to watch, and when. */
  async latest(project: string, q: ReplaysQuery, w: Window) {
    return new Map((await this.repo.latest(project, q, w)).map((r) => [shown(q, r.label), { session_id: r.session_id, at: r.at }]))
  }

  /** Replays of the people something happened to, why these ones, and what `n` counts. */
  async touched(project: string, cause: Cause, w: Window) {
    const [touched, threw] = await Promise.all([this.repo.touched(project, cause, w), cause.kind === 'exceptions' ? this.repo.threw(project, cause, w) : []])
    // A session in both is shown at the error itself, not at the part that made the request.
    const seen = new Set(threw.map((r) => r.session_id))
    const sessions = [...threw, ...touched.filter((r) => !seen.has(r.session_id))].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 20).map((r) => ({ ...r, n: Number(r.n) }))
    return { sessions, why: why(cause, threw.length > 0), counted: cause.kind === 'replays' && !isShare(cause.q) ? ('clicks' as const) : cause.kind === 'replays' || threw.length ? ('times' as const) : ('requests' as const) }
  }

  async byTrace(project: string, trace: string) {
    const [hit] = await this.repo.byTrace(project, trace)
    return hit ?? null
  }
}
