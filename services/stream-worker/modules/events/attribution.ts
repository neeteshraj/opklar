import type { Redis } from 'ioredis'
import type { StoredEvent } from '../../../shared/event.ts'

const TTL_SECONDS = 90 * 86_400

/** First sighting of a person in an experiment. `subject` is the id they are counted under, forever. */
type Assignment = { variant: string; subject: string; ts: number }
export type Attribution = { experiment_id: string; variant: string; subject: string }

/**
 * Works out which experiments each event counts towards.
 *
 * - The first variant a person is seen in wins.
 * - Later events, in any session, are credited to every experiment they had already entered.
 * - An event with both anonymous_id and user_id (usually `$identify`) links the two, so pre-login
 *   exposures are credited with post-login conversions and the person is counted once.
 *
 * Replaying a batch gives the same answer, which at-least-once delivery relies on.
 */
// ponytail: read-modify-write without a lock. Two partitions meeting the same person for the first
// time in the same instant can disagree for that one batch; HSETNX settles it afterwards.
export async function attribute(redis: Pick<Redis, 'pipeline'>, events: StoredEvent[]): Promise<Attribution[][]> {
  const read = async (cmd: 'get' | 'hgetall', keys: string[]) => {
    const pipe = redis.pipeline()
    for (const key of keys) pipe[cmd](key)
    const replies = (await pipe.exec()) ?? []
    return new Map(
      keys.map((key, i) => {
        const [err, value] = replies[i] ?? [new Error('redis pipeline aborted'), null]
        if (err) throw err
        return [key, value]
      }),
    )
  }
  // JSON-encoded so ids containing ":" cannot collide.
  const aliasKey = (e: StoredEvent) => `alias:${JSON.stringify([e.project_id, e.anonymous_id])}`
  const stateKey = (e: StoredEvent, person: string) => `exp:${JSON.stringify([e.project_id, person])}`

  const aliases = (await read('get', [...new Set(events.filter((e) => e.anonymous_id).map(aliasKey))])) as Map<string, string | null>
  const people = new Set<string>()
  for (const e of events) {
    const ids = [e.user_id, e.anonymous_id, e.anonymous_id && aliases.get(aliasKey(e))]
    for (const person of ids) if (person) people.add(stateKey(e, person))
  }
  const state = new Map<string, Map<string, Assignment>>()
  for (const [key, hash] of (await read('hgetall', [...people])) as Map<string, Record<string, string>>) {
    state.set(key, new Map(Object.entries(hash).map(([exp, json]) => [exp, JSON.parse(json)])))
  }

  const write = redis.pipeline()
  const assign = (key: string, experiment: string, a: Assignment) => {
    const known = state.get(key) ?? new Map<string, Assignment>()
    state.set(key, known)
    if (known.has(experiment)) return
    known.set(experiment, a)
    write.hsetnx(key, experiment, JSON.stringify(a))
    write.expire(key, TTL_SECONDS)
  }

  const result = events.map((e) => {
    if (e.user_id && e.anonymous_id && aliases.get(aliasKey(e)) !== e.user_id) {
      aliases.set(aliasKey(e), e.user_id)
      write.set(aliasKey(e), e.user_id, 'EX', TTL_SECONDS)
      for (const [exp, a] of state.get(stateKey(e, e.anonymous_id)) ?? []) assign(stateKey(e, e.user_id), exp, a)
    }
    const person = e.user_id ?? aliases.get(aliasKey(e)) ?? e.anonymous_id
    if (!person) return [] // a service, job or device event: nobody to attribute
    const key = stateKey(e, person)
    const ts = Date.parse(e.timestamp)
    if (e.experiment_id && e.variant) assign(key, e.experiment_id, { variant: e.variant, subject: person, ts })

    const all = [...(state.get(key) ?? [])].map(([experiment_id, a]) => ({ experiment_id, ...a }))
    // An exposure counts for its own experiment only; anything else for all those entered before it.
    const counted =
      e.event_name === '$exposure'
        ? all.filter((a) => a.experiment_id === e.experiment_id)
        : all.filter((a) => a.ts <= ts || a.experiment_id === e.experiment_id)
    return counted.map(({ experiment_id, variant, subject }) => ({ experiment_id, variant, subject }))
  })

  if (write.length > 0) {
    for (const [err] of (await write.exec()) ?? [[new Error('redis pipeline aborted')]]) if (err) throw err
  }
  return result
}
