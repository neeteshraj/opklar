// Read endpoints behind the console: what exists, what just arrived, what failed.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fail, problems } from './errors.ts'

const name = z.string().min(1).max(128)
const limit = (max: number, fallback: number) => z.coerce.number().int().min(1).max(max).default(fallback)

export function registerCatalog(api: FastifyInstance, clickhouse: ClickHouseClient) {
  const rows = async <T>(query: string, query_params: Record<string, unknown>) =>
    (
      await clickhouse.query({
        query,
        query_params,
        format: 'JSONEachRow',
        // Output aliases such as "timestamp" are formatted strings; WHERE and ORDER BY must see the columns.
        clickhouse_settings: { max_execution_time: 10, prefer_column_name_to_alias: 1 },
      })
    ).json<T>()
  const parse = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => {
    const result = schema.safeParse(input)
    if (!result.success) throw fail(400, problems(result.error))
    return result.data
  }

  api.get('/v1/whoami', async (req) => ({ project_id: req.project }))

  // Approximate counts (no FINAL): this is a menu, not a report.
  api.get('/v1/events', async (req) => {
    const q = parse(z.strictObject({ days: limit(90, 30) }), req.query)
    return {
      events: await rows(
        `SELECT event_name, toUInt64(count()) AS events, formatDateTime(max(timestamp), '%FT%TZ', 'UTC') AS last_seen
         FROM raw_events WHERE project_id = {project:String} AND timestamp > now() - INTERVAL {days:UInt32} DAY
         GROUP BY event_name ORDER BY events DESC LIMIT 1000`,
        { project: req.project, days: q.days },
      ),
    }
  })

  // Top-level property keys of the event's latest 1000 occurrences, with how often each appears.
  api.get('/v1/events/properties', async (req) => {
    const q = parse(z.strictObject({ event_name: name }), req.query)
    return {
      properties: await rows(
        `SELECT key, toUInt32(count()) AS seen,
                anyHeavy(JSONType(properties, key)) AS type
         FROM (SELECT properties FROM raw_events
               WHERE project_id = {project:String} AND event_name = {event:String} AND timestamp > now() - INTERVAL 30 DAY
               ORDER BY timestamp DESC LIMIT 1000)
         ARRAY JOIN JSONExtractKeys(properties) AS key
         GROUP BY key ORDER BY seen DESC, key LIMIT 200`,
        { project: req.project, event: q.event_name },
      ),
    }
  })

  // Newest first by arrival. Copies from redelivery are collapsed with LIMIT 1 BY.
  api.get('/v1/events/recent', async (req) => {
    const q = parse(z.strictObject({ event_name: name.optional(), limit: limit(500, 100) }), req.query)
    return {
      events: await rows(
        `SELECT event_id, event_name, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS timestamp,
                formatDateTime(ingested_at, '%FT%T.%fZ', 'UTC') AS ingested_at,
                user_id, anonymous_id, experiment_id, variant, properties
         FROM raw_events
         WHERE project_id = {project:String} AND timestamp > now() - INTERVAL 1 DAY
           ${q.event_name ? 'AND event_name = {event:String}' : ''}
         ORDER BY ingested_at DESC LIMIT 1 BY event_id LIMIT {limit:UInt32}`,
        { project: req.project, event: q.event_name, limit: q.limit },
      ),
    }
  })

  api.get('/v1/dead-letters', async (req) => {
    const q = parse(z.strictObject({ limit: limit(500, 100) }), req.query)
    return {
      dead_letters: await rows(
        `SELECT formatDateTime(failed_at, '%FT%T.%fZ', 'UTC') AS failed_at, error_type, error_message, stack_hash, source, payload
         FROM dead_letters WHERE project_id = {project:String} ORDER BY failed_at DESC LIMIT {limit:UInt32}`,
        { project: req.project, limit: q.limit },
      ),
    }
  })
}
