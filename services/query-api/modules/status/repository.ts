import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import { AVAILABILITY } from '../uptime/repository.ts'
import type { Notice, Page, PageSpec } from './schema.ts'

@Repository(DB)
export class StatusRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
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
  save(project: string, id: string, spec: PageSpec, deleted = false) {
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
