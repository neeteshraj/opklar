// Session replay: a browser's recording, sent in chunks. Each chunk is gzipped JSON from the page; it is kept
// as sent (base64), with what is needed to find it: the session, the person, the page, counts, and the trace
// ids of the requests made during it.
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'

/** The most a chunk may weigh, compressed: Kafka's default message size, with room for the rest of the row. */
export const MAX_CHUNK_BYTES = 512 * 1024
/** And unpacked, against a small upload that expands enormously. */
const MAX_UNPACKED = 16 * 1024 * 1024
/** Page errors kept beside the payload, and how much of each: the row must still fit in a Kafka message. */
export const MAX_ERRORS = 50
const MAX_ERROR = 300

const id = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)
const traceId = z.string().regex(/^[0-9a-f]{32}$/)
/** What the page sends, once unpacked. Events are rrweb's; Opklar only counts them. */
export const chunkSchema = z.object({
  session_id: id,
  chunk: z.number().int().min(0).max(100_000),
  started_at: z.number().int(),
  ended_at: z.number().int(),
  url: z.string().max(2048).default(''),
  user_id: z.string().max(200).default(''),
  anonymous_id: z.string().max(200).default(''),
  events: z.array(z.unknown()).max(200_000),
  requests: z
    .array(z.object({ at: z.number(), method: z.string().max(10), url: z.string().max(2048), status: z.number().int().min(0).max(999), duration_ms: z.number().min(0), trace_id: traceId.optional() }))
    .max(5000)
    .default([]),
  errors: z
    .array(z.object({ at: z.number(), message: z.string().max(2000), type: z.string().max(200).default(''), stack: z.string().max(8000).default(''), page: z.string().max(2048).default('') }))
    .max(1000)
    .default([]),
  /** What the page's errors are listed under, and the version of the app: the one its source maps are uploaded under. */
  service: z.string().max(200).default(''),
  release: z.string().max(128).default(''),
  clicks: z.number().int().min(0).max(100_000).default(0),
  /** Rage clicks (quick repeated clicks in one spot) and dead clicks (nothing happened), and on what. */
  frustrations: z
    .array(z.object({ at: z.number(), kind: z.enum(['rage', 'dead']), target: z.string().max(300), text: z.string().max(80).default(''), url: z.string().max(2048).default('') }))
    .max(500)
    .default([]),
})

export const replaySchema = z.object({
  project_id: z.string().min(1),
  session_id: id,
  chunk: z.number().int(),
  started_at: z.string(),
  ended_at: z.string(),
  url: z.string(),
  user_id: z.string(),
  anonymous_id: z.string(),
  user_agent: z.string(),
  clicks: z.number().int(),
  errors: z.number().int(),
  requests: z.number().int(),
  traces: z.array(traceId),
  rage_clicks: z.number().int().default(0),
  dead_clicks: z.number().int().default(0),
  frust_kind: z.array(z.string()).default([]),
  frust_target: z.array(z.string()).default([]),
  frust_text: z.array(z.string()).default([]),
  frust_url: z.array(z.string()).default([]),
  frust_at: z.array(z.string()).default([]),
  error_message: z.array(z.string()).default([]),
  error_at: z.array(z.string()).default([]),
  service: z.string().default(''),
  release: z.string().default(''),
  bytes: z.number().int(),
  payload: z.string(),
})
export type ReplayRow = z.infer<typeof replaySchema>

const iso = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, -1)

/** What a stored chunk's payload says was thrown in the page. */
const thrownSchema = chunkSchema.pick({ errors: true, service: true, release: true })
export const thrownIn = (row: ReplayRow) => thrownSchema.parse(JSON.parse(gunzipSync(Buffer.from(row.payload, 'base64'), { maxOutputLength: MAX_UNPACKED }).toString('utf8')))

/** A chunk as uploaded (gzipped JSON) to the row stored, or a reason it is refused. */
export function toReplayRow(project: string, gz: Buffer, userAgent: string): ReplayRow {
  if (gz.length > MAX_CHUNK_BYTES) throw new Error(`a chunk is at most ${MAX_CHUNK_BYTES} bytes compressed`)
  let json: unknown
  try {
    json = JSON.parse(gunzipSync(gz, { maxOutputLength: MAX_UNPACKED }).toString('utf8'))
  } catch {
    throw new Error('the body must be gzipped JSON, at most 16 MB unpacked')
  }
  const c = chunkSchema.parse(json)
  const now = Date.now()
  // A page's clock may be off; a chunk is placed no later than now, and its end not before its start.
  const started = Math.min(c.started_at, now)
  const ended = Math.min(Math.max(c.ended_at, started), now)
  return {
    project_id: project,
    session_id: c.session_id,
    chunk: c.chunk,
    started_at: iso(started),
    ended_at: iso(ended),
    url: c.url,
    user_id: c.user_id,
    anonymous_id: c.anonymous_id,
    user_agent: userAgent.slice(0, 300),
    clicks: c.clicks,
    errors: c.errors.length,
    requests: c.requests.length,
    traces: [...new Set(c.requests.map((r) => r.trace_id).filter((t): t is string => !!t))].slice(0, 1000),
    rage_clicks: c.frustrations.filter((f) => f.kind === 'rage').length,
    dead_clicks: c.frustrations.filter((f) => f.kind === 'dead').length,
    frust_kind: c.frustrations.map((f) => f.kind),
    frust_target: c.frustrations.map((f) => f.target),
    frust_text: c.frustrations.map((f) => f.text),
    frust_url: c.frustrations.map((f) => f.url),
    frust_at: c.frustrations.map((f) => iso(Math.min(f.at, now))),
    error_message: c.errors.slice(0, MAX_ERRORS).map((e) => e.message.slice(0, MAX_ERROR)),
    error_at: c.errors.slice(0, MAX_ERRORS).map((e) => iso(Math.min(e.at, now))),
    service: c.service || (URL.canParse(c.url) ? new URL(c.url).host : ''),
    release: c.release,
    bytes: gz.length,
    payload: gz.toString('base64'),
  }
}
