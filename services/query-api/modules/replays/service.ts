import { BaseService } from '../../lib/core.ts'
import { fail, type Window } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { PeopleRepository } from '../people/repository.ts'
import { ReplayRepository } from './repository.ts'

/** The most one session sends to the console: past it, the newest chunks are left out. */
const MAX_SESSION_BYTES = 60 * 1024 * 1024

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

  async frustration(project: string, w: Window) {
    return (await this.repo.frustration(project, w)).map((r) => ({ ...r, n: Number(r.n), sessions: Number(r.sessions) }))
  }

  async byTrace(project: string, trace: string) {
    const [hit] = await this.repo.byTrace(project, trace)
    return hit ?? null
  }
}
