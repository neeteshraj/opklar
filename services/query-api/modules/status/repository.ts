import type { Redis } from 'ioredis'
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB, REDIS } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import { AVAILABILITY } from '../uptime/repository.ts'
import type { Notice, Page, PageSpec } from './schema.ts'

export type Subscriber = { email: string; token: string; confirmed: boolean; created_at: string }

@Repository(DB, REDIS)
export class StatusRepository extends BaseRepository {
  private readonly redis: Redis

  constructor(db: Db, redis: Redis) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
    this.redis = redis
  }

  // ---------- subscribers: a hash per page (email -> subscriber), and each token pointing at its subscriber ----------
  // ponytail: tokens are kept as they are sent, since every email links to unsubscribe with one; they open only
  // that subscriber's confirm and unsubscribe.

  async subscribers(pageId: string): Promise<Subscriber[]> {
    return Object.values(await this.redis.hgetall(`status:subs:${pageId}`)).map((v) => JSON.parse(v) as Subscriber)
  }
  async subscriber(pageId: string, email: string): Promise<Subscriber | null> {
    const v = await this.redis.hget(`status:subs:${pageId}`, email)
    return v ? (JSON.parse(v) as Subscriber) : null
  }
  async saveSubscriber(pageId: string, s: Subscriber) {
    await this.redis.multi().hset(`status:subs:${pageId}`, s.email, JSON.stringify(s)).set(`status:subtoken:${s.token}`, `${pageId}\n${s.email}`).exec()
  }
  async bySubscriberToken(token: string): Promise<{ pageId: string; email: string } | null> {
    const v = await this.redis.get(`status:subtoken:${token}`)
    if (!v) return null
    const [pageId, email] = v.split('\n') as [string, string]
    return { pageId, email }
  }
  async removeSubscriber(pageId: string, s: Subscriber) {
    await this.redis.multi().hdel(`status:subs:${pageId}`, s.email).del(`status:subtoken:${s.token}`).exec()
  }
  /** A counter that expires: how often something happened in the last `seconds`. */
  async hit(key: string, seconds: number) {
    const [[, n]] = (await this.redis.multi().incr(`limit:${key}`).expire(`limit:${key}`, seconds, 'NX').exec()) as [[unknown, number]]
    return n
  }
  /** Every page with a domain of its own, in any project: host name to slug. */
  async domains(): Promise<Map<string, string>> {
    const pages = StatusRepository.parse(await this.rows(`SELECT project_id, id, spec FROM status_pages FINAL WHERE NOT deleted AND JSONExtractString(spec, 'domain') != '' LIMIT 10000`))
    return new Map(pages.map((p) => [p.domain, p.slug]))
  }
  /** The page by id, in any project (for links in a subscriber's emails). */
  async byId(id: string) {
    return StatusRepository.parse(await this.rows(`SELECT project_id, id, spec FROM status_pages FINAL WHERE id = {id:String} AND NOT deleted LIMIT 1`, { id }))[0] ?? null
  }

  private static parse(rows: { project_id: string; id: string; spec: string }[]): Page[] {
    return rows.map((r) => ({ ...(JSON.parse(r.spec) as PageSpec), id: r.id, project: r.project_id }))
  }

  async list(project: string) {
    return StatusRepository.parse(await this.rows(`SELECT project_id, id, spec FROM status_pages FINAL WHERE project_id = {project:String} AND NOT deleted LIMIT 100`, { project }))
  }
  /** The page at an address, in any project: slugs are unique across the server. */
  async bySlug(slug: string) {
    return StatusRepository.parse(await this.rows(`SELECT project_id, id, spec FROM status_pages FINAL WHERE slug = {slug:String} AND NOT deleted LIMIT 1`, { slug }))[0] ?? null
  }
  async save(project: string, id: string, spec: PageSpec, deleted = false) {
    await this.recordChange('status_page', project, id, spec.title, (await this.list(project)).find((p) => p.id === id), spec, deleted)
    return this.insert('status_pages', [{ project_id: project, id, slug: spec.slug, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }

  /** A page's notices, or (no page) every notice of the project, newest first. */
  async notices(project: string, page?: string): Promise<Notice[]> {
    const rows = await this.rows<{ spec: string }>(
      `SELECT spec FROM status_notices FINAL WHERE project_id = {project:String} AND ({page:String} = '' OR page_id = {page:String}) AND NOT deleted ORDER BY updated_at DESC LIMIT 500`,
      { project, page: page ?? '' },
    )
    return rows.map((r) => JSON.parse(r.spec) as Notice)
  }
  saveNotice(project: string, n: Notice, deleted = false) {
    return this.insert('status_notices', [{ project_id: project, page_id: n.page_id, id: n.id, spec: JSON.stringify(n), updated_at: chTime(Date.now()), deleted }])
  }

  /** Probes and failures per check per day, for the last `days` days. */
  daily(project: string, ids: string[], days: number, multi: string[]) {
    return this.rows<{ check_id: string; day: string; n: number; failed: number }>(
      `SELECT check_id, toString(toDate(at)) AS day, count() AS n, countIf(NOT ok) AS failed
       FROM uptime_results
       WHERE project_id = {project:String} AND check_id IN {ids:Array(String)} AND at >= toStartOfDay(now()) - toIntervalDay({days:UInt32}) AND ${AVAILABILITY}
       GROUP BY check_id, day`,
      { project, ids, days: days - 1, multi },
    )
  }
}
