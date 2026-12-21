import { BaseService } from '../../lib/core.ts'
import { fail, type Window } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { type Item, PeopleRepository } from './repository.ts'

/** At most this many of each kind of item on one timeline. */
const PER_KIND = 300

@Service(PeopleRepository)
export class PeopleService extends BaseService<PeopleRepository> {
  async list(project: string, w: Window, q: string) {
    return (await this.repo.list(project, w, q)).map((p) => ({ ...p, events: Number(p.events), devices: Number(p.devices) }))
  }

  /**
   * One person across everything: product events, the requests and logs their services recorded for them
   * (enduser.id or user.id), and the exceptions they hit, newest first. An anonymous id linked to a user
   * opens that user, with all their devices.
   */
  async timeline(project: string, id: string, w: Window) {
    const { user, ids } = await this.repo.ids(project, id)
    const kinds = await this.repo.timeline(project, ids, w, PER_KIND)
    const items = kinds
      .flat()
      .map((i: Item) => ({ ...i, status: Number(i.status), duration_ms: Math.round(Number(i.duration_ms) * 100) / 100, failed: !!Number(i.failed) }))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    if (!items.length && user === id && ids.length === 1) throw fail(404, 'nothing recorded for this person in the window')
    const [events, requests, logs, exceptions] = kinds.map((k) => k.length)
    return {
      id: user,
      devices: ids.filter((x) => x !== user),
      first_seen: items.at(-1)?.at ?? null,
      last_seen: items[0]?.at ?? null,
      counts: { events, requests, logs, exceptions },
      // A kind at its limit: older items of it exist and were left out.
      truncated: kinds.some((k) => k.length >= PER_KIND),
      items,
    }
  }
}
