import { z } from 'zod'
import { metricQuerySchema } from '../dashboards/schema.ts'

const reduce = z.enum(['avg', 'max', 'min', 'last'])
export type Reduce = z.infer<typeof reduce>
const window_minutes = z.number().int().min(1).max(1440)
const conditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('threshold'), reduce, window_minutes, op: z.enum(['above', 'below']), threshold: z.number() }),
  // Fires when the window's value is more than `sensitivity` standard deviations from the hours before it.
  z.object({
    type: z.literal('anomaly'),
    reduce,
    window_minutes: window_minutes.max(120),
    direction: z.enum(['above', 'below', 'both']),
    sensitivity: z.number().min(1).max(10),
    baseline_hours: z.number().int().min(1).max(24),
  }),
])
const url = z.url({ protocol: /^https?$/ }).max(2048)
export const channelSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('webhook'), url }),
  z.object({ type: z.literal('slack'), url }),
  z.object({ type: z.literal('email'), to: z.array(z.email().max(254)).min(1).max(20) }),
])
export const ruleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
  enabled: z.boolean().default(true),
  // ponytail: metrics only; trace and log alerts would evaluate /v1/traces/series and /v1/logs/series the same way.
  query: metricQuerySchema,
  condition: conditionSchema,
  channels: z.array(channelSchema).max(10).default([]),
})

export type RuleSpec = z.infer<typeof ruleSchema>
export type Channel = z.infer<typeof channelSchema>
export type Rule = RuleSpec & { id: string; project: string }
export type Breach = { labels: Record<string, string>; value: number; expected?: number }
/** What an evaluation found. */
export type Result = { state: 'firing' | 'ok' | 'nodata'; value: number | null; breaches: Breach[]; message: string }
/** A rule's current state: the last result, since when it has held, and when it was checked. */
export type State = Result & { since: string; evaluated_at: string }
