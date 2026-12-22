import { z } from 'zod'
import { panelQuerySchema } from '../dashboards/schema.ts'

// sum: a total over the window, such as error logs in the last 5 minutes.
const reduce = z.enum(['avg', 'max', 'min', 'last', 'sum'])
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
  // Exceptions only: a group never seen before appears, or a resolved group happens again.
  z.object({ type: z.literal('new'), window_minutes }),
  z.object({ type: z.literal('regression'), window_minutes }),
  // Traces only: a deploy of the watched services made errors or latency worse, judged half an hour after it.
  z.object({ type: z.literal('deploy'), window_minutes }),
])
const url = z.url({ protocol: /^https?$/ }).max(2048)
const region = z.enum(['us', 'eu']).default('us')
export const channelSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('webhook'), url }),
  z.object({ type: z.literal('slack'), url }),
  z.object({ type: z.literal('email'), to: z.array(z.email().max(254)).min(1).max(20) }),
  // An Events API v2 integration's routing key: firing triggers an incident, resolving resolves it.
  z.object({ type: z.literal('pagerduty'), routing_key: z.string().trim().regex(/^[A-Za-z0-9]{32}$/, 'a PagerDuty routing key is 32 letters and digits'), region }),
  // An API integration's key: firing creates an alert, resolving closes it.
  z.object({ type: z.literal('opsgenie'), api_key: z.string().trim().regex(/^[A-Za-z0-9-]{20,64}$/, 'not an Opsgenie API key'), region }),
  // A Teams workflow ("post to a channel when a webhook request is received") or incoming webhook URL.
  z.object({ type: z.literal('teams'), url }),
  z.object({ type: z.literal('discord'), url }),
  z.object({
    type: z.literal('telegram'),
    bot_token: z.string().trim().regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, 'a bot token looks like 123456789:AA…'),
    chat_id: z.string().trim().regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/, 'a chat id is a number, or @channelname'),
  }),
])
export const ruleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
  enabled: z.boolean().default(true),
  /** How bad: on-call routes pick alerts by it. */
  severity: z.enum(['critical', 'warning', 'info']).default('warning'),
  // A metric, trace or log query: the same ones dashboard panels hold.
  query: panelQuerySchema,
  condition: conditionSchema,
  channels: z.array(channelSchema).max(10).default([]),
}).refine((r) => !['new', 'regression'].includes(r.condition.type) || r.query.source === 'exceptions', {
  path: ['condition', 'type'],
  message: 'new and regression conditions need an exceptions query',
}).refine((r) => r.condition.type !== 'deploy' || r.query.source === 'traces', {
  path: ['condition', 'type'],
  message: 'a deploy condition needs a traces query',
})

export type RuleSpec = z.infer<typeof ruleSchema>
export type Channel = z.infer<typeof channelSchema>
export type Rule = RuleSpec & {
  id: string
  project: string
  /** For notifications from elsewhere (uptime checks): the console page to link to, and what firing and resolving are called. */
  path?: string
  words?: { firing: string; resolved: string }
}
/** replay: for rage and dead clicks, the latest one's session and moment. */
export type Breach = { labels: Record<string, string>; value: number; expected?: number; replay?: { session_id: string; at: string } }
/** What an evaluation found. */
export type Result = { state: 'firing' | 'ok' | 'nodata'; value: number | null; breaches: Breach[]; message: string }
/** A rule's current state: the last result, since when it has held, and when it was checked. */
export type State = Result & {
  since: string
  evaluated_at: string
  unsent?: boolean
  /** Someone took it: escalation stops until it resolves and fires again. */
  acked_at?: string
  acked_by?: string
  /** The next person on call has been told. */
  escalated?: boolean
}
/** Mutes a rule's notifications for a while; it is still evaluated and its history kept. */
export const silenceSchema = z.object({ minutes: z.number().int().min(1).max(30 * 24 * 60) })
