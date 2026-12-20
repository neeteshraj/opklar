// Dashboards: saved grids of panels, each one a metric query and how to show it.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fail, problems } from './errors.ts'

const key = z.string().min(1).max(256)
export const panelQuerySchema = z.object({
  source: z.literal('metrics'),
  metric: key,
  agg: z.string().max(20).optional(),
  group_by: z.array(key).max(4).optional(),
  where: z.array(z.string().max(1024).regex(/^[^:]+:/, 'must look like key:value')).max(10).optional(),
})
const panelSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  title: z.string().max(200),
  view: z.enum(['line', 'stat', 'table']),
  // Of a 12-column grid.
  width: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]),
  // Room for traces and logs queries later: each source has its own shape.
  query: panelQuerySchema,
})
export const dashboardSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
  panels: z.array(panelSchema).max(60),
})
/** A time as ClickHouse reads it in JSONEachRow. A bare number would be taken as seconds, not milliseconds. */
export const chTime = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, -1)
type Row = { id: string; title: string; description: string; panels: string; updated_at: string }

export function registerDashboards(api: FastifyInstance, clickhouse: ClickHouseClient) {
  const rows = async <T>(query: string, query_params: Record<string, unknown>) =>
    (await clickhouse.query({ query, query_params, format: 'JSONEachRow' })).json<T>()
  const body = (input: unknown) => {
    const result = dashboardSchema.safeParse(input)
    if (!result.success) throw fail(400, problems(result.error))
    return result.data
  }
  // ponytail: last write wins; add a version check if several people edit one dashboard at once.
  const save = async (project: string, id: string, d: z.infer<typeof dashboardSchema>, deleted = false) => {
    const updated_at = Date.now()
    await clickhouse.insert({
      table: 'dashboards',
      values: [{ project_id: project, id, title: d.title, description: d.description, panels: JSON.stringify(d.panels), updated_at: chTime(updated_at), deleted }],
      format: 'JSONEachRow',
    })
    return { id, ...d, updated_at: new Date(updated_at).toISOString() }
  }
  const find = async (project: string, id: string) => {
    const [row] = await rows<Row>(
      `SELECT id, title, description, panels, formatDateTime(updated_at, '%FT%T.%fZ', 'UTC') AS updated_at
       FROM dashboards FINAL WHERE project_id = {project:String} AND id = {id:String} AND NOT deleted`,
      { project, id },
    )
    if (!row) throw fail(404, 'no such dashboard')
    return { ...row, panels: JSON.parse(row.panels) as z.infer<typeof panelSchema>[] }
  }

  api.get('/v1/dashboards', async (req) => {
    const list = await rows<Row>(
      `SELECT id, title, description, panels, formatDateTime(updated_at, '%FT%T.%fZ', 'UTC') AS updated_at
       FROM dashboards FINAL WHERE project_id = {project:String} AND NOT deleted ORDER BY title LIMIT 1000`,
      { project: req.project },
    )
    return { dashboards: list.map(({ panels, ...d }) => ({ ...d, panels: (JSON.parse(panels) as unknown[]).length })) }
  })
  api.get<{ Params: { id: string } }>('/v1/dashboards/:id', (req) => find(req.project, req.params.id))
  api.post('/v1/dashboards', async (req, reply) => {
    reply.code(201)
    return save(req.project, crypto.randomUUID(), body(req.body))
  })
  api.put<{ Params: { id: string } }>('/v1/dashboards/:id', async (req) => {
    const d = body(req.body)
    await find(req.project, req.params.id)
    return save(req.project, req.params.id, d)
  })
  api.delete<{ Params: { id: string } }>('/v1/dashboards/:id', async (req, reply) => {
    const d = await find(req.project, req.params.id)
    await save(req.project, d.id, d, true)
    return reply.code(204).send()
  })
}
