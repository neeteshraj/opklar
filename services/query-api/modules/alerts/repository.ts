// Alert rules and their history in ClickHouse; each rule's current state, and the evaluator's lock, in Redis.
import type { Redis } from 'ioredis'
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB, REDIS } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Route, RouteSpec, Schedule, ScheduleSpec } from './oncall.ts'
import type { Rule, RuleSpec, State } from './schema.ts'
import type { SilenceWindow } from './windows.ts'


const STATE_KEY = 'alerts:state'
const LOCK_KEY = 'alerts:lock'
const EVENT_COLUMNS = `formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, state, value, message`

@Repository(DB, REDIS)
export class AlertRepository extends BaseRepository {
  private readonly redis: Redis

  constructor(db: Db, redis: Redis) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0 })
    this.redis = redis
  }

  // ---------- rules ----------

  /** Every rule of every project, for the evaluator. */
  async all(): Promise<Rule[]> {
    const rows = await this.rows<{ project_id: string; id: string; spec: string }>(`SELECT project_id, id, spec FROM alert_rules FINAL WHERE NOT deleted`)
    return rows.map((r) => ({ ...JSON.parse(r.spec), id: r.id, project: r.project_id }))
  }

  async list(project: string): Promise<Rule[]> {
    const rows = await this.rows<{ id: string; spec: string }>(`SELECT id, spec FROM alert_rules FINAL WHERE project_id = {project:String} AND NOT deleted LIMIT 1000`, { project })
    return rows.map((r) => ({ ...JSON.parse(r.spec), id: r.id, project }))
  }

  async find(project: string, id: string): Promise<Rule | undefined> {
    const [row] = await this.rows<{ spec: string }>(`SELECT spec FROM alert_rules FINAL WHERE project_id = {project:String} AND id = {id:String} AND NOT deleted`, { project, id })
    return row ? { ...JSON.parse(row.spec), id, project } : undefined
  }

  /** Saves the whole rule; the latest save wins, and a delete is a tombstone. */
  async save(project: string, id: string, spec: RuleSpec, deleted = false) {
    const before = await this.find(project, id)
    await this.recordChange('alert_rule', project, id, spec.name, before, spec, deleted)
    await this.insert('alert_rules', [{ project_id: project, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }

  // ---------- on-call: schedules and routes, stored like rules ----------

  async oncall<K extends 'schedule' | 'route'>(project: string, kind: K): Promise<(K extends 'schedule' ? Schedule : Route)[]> {
    const rows = await this.rows<{ id: string; spec: string }>(
      `SELECT id, spec FROM oncall FINAL WHERE project_id = {project:String} AND kind = {kind:String} AND NOT deleted LIMIT 1000`,
      { project, kind },
    )
    return rows.map((r) => ({ ...JSON.parse(r.spec), id: r.id }))
  }

  async saveOncall(project: string, kind: 'schedule' | 'route', id: string, spec: ScheduleSpec | RouteSpec, deleted = false) {
    const before = (await this.oncall(project, kind)).find((x) => x.id === id)
    await this.recordChange(kind, project, id, spec.name, before, spec, deleted)
    await this.insert('oncall', [{ project_id: project, kind, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }

  /** A schedule's calendar feed: kept as a hash of the token in its address, so a copy of the database opens none. */
  async saveCalendar(project: string, schedule: string, hash: string, deleted = false) {
    await this.insert('oncall', [{ project_id: project, kind: 'calendar', id: schedule, spec: JSON.stringify({ hash }), updated_at: chTime(Date.now()), deleted }])
  }

  /** The schedules with a feed, for a project. */
  async calendars(project: string): Promise<Set<string>> {
    const rows = await this.rows<{ id: string }>(`SELECT id FROM oncall FINAL WHERE project_id = {project:String} AND kind = 'calendar' AND NOT deleted LIMIT 1000`, { project })
    return new Set(rows.map((r) => r.id))
  }

  /** Whose feed an address names: the address is all a calendar sends, so the project comes from here. */
  async calendar(schedule: string, hash: string): Promise<string | undefined> {
    const rows = await this.rows<{ project_id: string; spec: string }>(`SELECT project_id, spec FROM oncall FINAL WHERE kind = 'calendar' AND id = {schedule:String} AND NOT deleted`, { schedule })
    return rows.find((r) => JSON.parse(r.spec).hash === hash)?.project_id
  }

  // ---------- signs of life ----------

  /** Whether anything at all has arrived from the project since a time, or before it: spans, logs, metrics, events or a visit's recording. */
  async heard(project: string, at: number, side: '>=' | '<' = '>=') {
    const rows = await this.rows(
      `SELECT 1 FROM (
         SELECT 1 FROM span_sli_1m WHERE project_id = {project:String} AND minute ${side} toStartOfMinute(fromUnixTimestamp64Milli({at:Int64})) LIMIT 1
         UNION ALL SELECT 1 FROM logs WHERE project_id = {project:String} AND timestamp ${side} fromUnixTimestamp64Milli({at:Int64}) LIMIT 1
         UNION ALL SELECT 1 FROM metric_catalog WHERE project_id = {project:String} AND last_seen ${side} fromUnixTimestamp64Milli({at:Int64}) LIMIT 1
         UNION ALL SELECT 1 FROM raw_events WHERE project_id = {project:String} AND timestamp ${side} fromUnixTimestamp64Milli({at:Int64}) LIMIT 1
         UNION ALL SELECT 1 FROM replay_chunks WHERE project_id = {project:String} AND started_at ${side} fromUnixTimestamp64Milli({at:Int64}) LIMIT 1
       ) LIMIT 1`,
      { project, at },
    )
    return rows.length > 0
  }

  // ---------- history ----------

  record(rule: Rule, s: State) {
    return this.insert('alert_events', [{ project_id: rule.project, rule_id: rule.id, at: chTime(Date.now()), state: s.state, value: s.value, message: s.message }])
  }

  events(project: string, limit: number) {
    // Alert rules' own history: uptime outages, kept here for incidents, are on the uptime pages.
    return this.rows(`SELECT rule_id, ${EVENT_COLUMNS} FROM alert_events WHERE project_id = {project:String} AND NOT startsWith(rule_id, 'uptime:') ORDER BY at DESC LIMIT {limit:UInt32}`, { project, limit })
  }

  ruleEvents(project: string, id: string) {
    return this.rows(
      `SELECT ${EVENT_COLUMNS} FROM alert_events WHERE project_id = {project:String} AND rule_id = {id:String} ORDER BY at DESC LIMIT 100`,
      { project, id },
    )
  }

  // ---------- state ----------

  async states(project: string, ids: string[]): Promise<(State | null)[]> {
    if (!ids.length) return []
    const values = await this.redis.hmget(STATE_KEY, ...ids.map((id) => `${project}:${id}`))
    return values.map((s) => (s ? JSON.parse(s) : null))
  }

  async setState(rule: Rule, state: State) {
    await this.redis.hset(STATE_KEY, `${rule.project}:${rule.id}`, JSON.stringify(state))
  }

  async clearState(project: string, id: string) {
    await this.redis.hdel(STATE_KEY, `${project}:${id}`)
  }

  // ---------- silence windows: a hash per project, id to window ----------

  async windows(project: string): Promise<SilenceWindow[]> {
    return Object.values(await this.redis.hgetall(`alerts:windows:${project}`)).map((v) => JSON.parse(v) as SilenceWindow)
  }
  saveWindow(project: string, w: SilenceWindow) {
    return this.redis.hset(`alerts:windows:${project}`, w.id, JSON.stringify(w))
  }
  removeWindows(project: string, ids: string[]) {
    return ids.length ? this.redis.hdel(`alerts:windows:${project}`, ...ids) : 0
  }

  // ---------- silences: a key per rule that expires when the silence ends ----------

  async silences(project: string, ids: string[]): Promise<(string | null)[]> {
    if (!ids.length) return []
    return this.redis.mget(...ids.map((id) => `alerts:silence:${project}:${id}`))
  }

  async silence(project: string, id: string, until: Date | null) {
    const key = `alerts:silence:${project}:${id}`
    if (!until) await this.redis.del(key)
    else await this.redis.set(key, until.toISOString(), 'PX', Math.max(1, until.getTime() - Date.now()))
  }

  /** True for the one replica that may evaluate in this interval. */
  async lock(seconds: number) {
    return (await this.redis.set(LOCK_KEY, String(process.pid), 'EX', Math.max(1, seconds), 'NX')) === 'OK'
  }
}
