import { z } from 'zod'

export const TOPICS = {
  raw: 'telemetry.events.raw',
  retry: 'telemetry.events.retry',
  spans: 'telemetry.spans.raw',
  spansRetry: 'telemetry.spans.retry',
  logs: 'telemetry.logs.raw',
  logsRetry: 'telemetry.logs.retry',
  metrics: 'telemetry.metrics.raw',
  metricsRetry: 'telemetry.metrics.retry',
  // Shared by every signal: a dead letter records its source topic.
  dlq: 'telemetry.dlq',
} as const

const DAY = 86_400_000
const id = z.string().min(1).max(128)

const fields = z.strictObject({
  event_id: z.uuid().toLowerCase(),
  event_name: id,
  // Bounded so that a bad client clock cannot spray monthly ClickHouse partitions.
  timestamp: z.iso.datetime({ offset: true }).refine((t) => {
    const age = Date.now() - Date.parse(t)
    return age > -DAY && age < 90 * DAY
  }, 'must be within the last 90 days and at most 1 day ahead'),
  project_id: id.optional(),
  anonymous_id: id.optional(),
  user_id: id.optional(),
  experiment_id: id.optional(),
  variant: id.optional(),
  properties: z.record(z.string(), z.json()).optional(),
})

function crossFieldRules(e: z.infer<typeof fields>, ctx: z.RefinementCtx) {
  const fail = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
  if (!e.experiment_id !== !e.variant) fail('variant', 'experiment_id and variant must be sent together')
  if (e.experiment_id && !e.user_id && !e.anonymous_id) fail('anonymous_id', 'experiments need anonymous_id or user_id')
  if (e.event_name === '$exposure' && !e.experiment_id) fail('experiment_id', 'required for $exposure')
  if (e.event_name === '$identify' && !(e.user_id && e.anonymous_id)) {
    fail('user_id', '$identify requires both anonymous_id and user_id')
  }
}

/** What clients send. */
export const eventSchema = fields.superRefine(crossFieldRules)
/** What travels through Kafka. */
export const storedEventSchema = fields.extend({ project_id: id, received_at: z.iso.datetime() }).superRefine(crossFieldRules)

export type ClientEvent = z.infer<typeof eventSchema>
export type StoredEvent = z.infer<typeof storedEventSchema>

export const issues = (err: z.ZodError) => err.issues.map((i) => `${i.path.join('.') || 'event'}: ${i.message}`)
