// Saved dashboards. Each save inserts the whole dashboard; the latest wins, and a delete is a tombstone.
import { chTime } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { DashboardSpec, Panel, Variable } from './schema.ts'

type Row = { id: string; title: string; description: string; panels: string; variables: string; updated_at: string }
const SELECT = `SELECT id, title, description, panels, variables, formatDateTime(updated_at, '%FT%T.%fZ', 'UTC') AS updated_at FROM dashboards FINAL`

@Repository(DB)
export class DashboardRepository extends BaseRepository {
  async list(project: string) {
    const rows = await this.rows<Row>(`${SELECT} WHERE project_id = {project:String} AND NOT deleted ORDER BY title LIMIT 1000`, { project })
    return rows.map(({ panels, variables: _, ...d }) => ({ ...d, panels: (JSON.parse(panels) as unknown[]).length }))
  }

  async find(project: string, id: string) {
    const [row] = await this.rows<Row>(`${SELECT} WHERE project_id = {project:String} AND id = {id:String} AND NOT deleted`, { project, id })
    return row ? { ...row, panels: JSON.parse(row.panels) as Panel[], variables: JSON.parse(row.variables || '[]') as Variable[] } : undefined
  }

  // ponytail: last write wins; add a version check if several people edit one dashboard at once.
  async save(project: string, id: string, d: DashboardSpec, deleted = false) {
    const was = await this.find(project, id)
    const shape = (x: DashboardSpec) => ({ title: x.title, description: x.description, panels: x.panels, variables: x.variables ?? [] })
    await this.recordChange('dashboard', project, id, d.title, was ? shape(was) : null, shape(d), deleted)
    const now = Date.now()
    await this.insert('dashboards', [
      { project_id: project, id, title: d.title, description: d.description, panels: JSON.stringify(d.panels), variables: JSON.stringify(d.variables ?? []), updated_at: chTime(now), deleted },
    ])
    return { id, ...d, updated_at: new Date(now).toISOString() }
  }
}
