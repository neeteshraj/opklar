import { BaseService } from '../../lib/core.ts'
import { fail, type Window } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { log } from '../../../shared/runtime.ts'
import { type Item, PeopleRepository } from './repository.ts'

/** At most this many of each kind of item on one timeline. */
const PER_KIND = 300

@Service(PeopleRepository)
export class PeopleService extends BaseService<PeopleRepository> {
  async list(project: string, w: Window, q: string) {
    return (await this.repo.list(project, w, q)).map((p) => ({ ...p, events: Number(p.events), replays: Number(p.replays), devices: Number(p.devices) }))
  }

  /**
   * One person across everything: product events, the requests and logs their services recorded for them
   * (enduser.id or user.id), the exceptions they hit, and from their replays the rage and dead clicks and page
   * errors, newest first. An anonymous id linked to a user
   * opens that user, with all their devices.
   */
  async timeline(project: string, id: string, w: Window) {
    const { user, ids } = await this.repo.ids(project, id)
    const kinds = await this.repo.timeline(project, ids, w, PER_KIND)
    const items = kinds
      .flat()
      .map((i: Item) => ({ ...i, status: Number(i.status), duration_ms: Math.round(Number(i.duration_ms) * 100) / 100, failed: !!Number(i.failed) }))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    if (!items.length && user === id && ids.length === 1 && !(await this.repo.recorded(project, ids, w))) throw fail(404, 'nothing recorded for this person in the window')
    const [events, requests, logs, exceptions, clicks, page_errors] = kinds.map((k) => k.length)
    return {
      id: user,
      devices: ids.filter((x) => x !== user),
      first_seen: items.at(-1)?.at ?? null,
      last_seen: items[0]?.at ?? null,
      counts: { events, requests, logs, exceptions, clicks, page_errors },
      // A kind at its limit: older items of it exist and were left out.
      truncated: kinds.some((k) => k.length >= PER_KIND),
      items,
    }
  }

  /** Who an incident touched, what they were doing, and what failed for them. */
  async impact(project: string, w: Window, services: string[], fingerprint: string | null) {
    const [[total], people, failing, doing] = await this.repo.impact(project, w, services, fingerprint, 50)
    const n = (v: unknown) => Number(v) || 0
    return {
      people: n(total?.people),
      failures: n(total?.failures),
      affected: people.map((p) => ({ person: p.person, failures: n(p.failures), first_at: p.first_at, last_at: p.last_at, ops: p.ops, doing: p.doing || null })),
      failing: failing.map((f) => ({ what: f.what, people: n(f.people), failures: n(f.failures) })),
      doing: doing.map((d) => ({ event_name: d.event_name, people: n(d.people) })),
    }
  }

  /**
   * Erases everything recorded about a person, under every id linked to them: product events and identity
   * links, the requests and logs their services tagged with them, and the exceptions they hit. Answers with
   * what was removed. Data the apps send about them afterwards is stored again.
   */
  async erase(project: string, id: string) {
    const { user, ids } = await this.repo.ids(project, id, 10_000)
    const held = await this.repo.held(project, ids)
    const tables = Object.keys(held).filter((t) => held[t]! > 0)
    if (!tables.length) throw fail(404, 'nothing is stored for this person')
    await this.repo.erase(project, ids, tables)
    log.info({ project, ids: ids.length, rows: held }, 'person erased')
    return { id: user, ids: ids.length, removed: held }
  }
}
