import { z } from 'zod'
import { channelSchema } from '../alerts/schema.ts'
import { DNS_TYPES } from '../../lib/net-check.ts'

const statusExpectation = z
  .string()
  .trim()
  .max(100)
  .regex(/^\s*([1-5]xx|\d{3}(-\d{3})?)(\s*,\s*([1-5]xx|\d{3}(-\d{3})?))*\s*$/, 'statuses like 2xx, 200, 200-299 or 2xx,301')
const assertionSchema = z.strictObject({
  source: z.enum(['status', 'body', 'json', 'header', 'duration_ms']),
  path: z.string().trim().max(200).optional(),
  op: z.enum(['equals', 'not_equals', 'contains', 'exists', 'less_than', 'greater_than', 'matches']),
  value: z.string().max(500).optional(),
})
/** One request of a multi-step check: its assertions, and values it takes for later steps ({{name}}). */
const stepSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  // A template: {{name}} may stand for a scheme or host taken earlier, so it is checked when the step runs.
  url: z.string().trim().min(1).max(2048),
  headers: z.record(z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/, 'not a header name'), z.string().max(4000)).refine((h) => Object.keys(h).length <= 20, 'at most 20 headers').default({}),
  body: z.string().max(20_000).default(''),
  expect_status: statusExpectation.default('2xx'),
  assertions: z.array(assertionSchema).max(10).default([]),
  extract: z.array(z.strictObject({ name: z.string().regex(/^[A-Za-z_][\w-]{0,40}$/, 'names are letters, digits, _ and -'), from: z.enum(['json', 'header']), path: z.string().trim().min(1).max(200) })).max(10).default([]),
})
export const checkSchema = z.object({
  name: z.string().trim().min(1).max(200),
  // http(s):// a page or API; tcp://host:port a port that must accept connections; dns://name a name that must resolve;
  // heartbeat://name a job that calls Opklar (its ping address is made for it), not probed at all.
  url: z.url({ protocol: /^(https?|tcp|dns|heartbeat)$/ }).max(2048),
  method: z.enum(['GET', 'HEAD']).default('GET'),
  /** How often: every 30 seconds to every hour; for a heartbeat, how often its job runs, up to every 30 days. */
  interval_seconds: z.number().int().min(30).max(30 * 86_400).default(60),
  /** A heartbeat's leeway: how late a ping may be before the check counts it as missed. */
  grace_seconds: z.number().int().min(0).max(86_400).default(0),
  timeout_ms: z.number().int().min(1000).max(30_000).default(10_000),
  expect_status: statusExpectation.default('2xx'),
  body_contains: z.string().max(200).default(''),
  follow_redirects: z.boolean().default(true),
  /** A multi-step API check: these requests in order, instead of one to the URL (which then only names it). */
  steps: z.array(stepSchema).max(10).default([]),
  /** A browser check: a real browser loads the URL (BROWSER_URL), with what must appear and how fast. */
  browser: z
    .strictObject({
      wait_for: z.string().trim().max(500).default(''),
      text_contains: z.string().max(200).default(''),
      max_load_ms: z.number().int().min(0).max(60_000).default(0),
      /** A journey after the page loads, in order; values may use {{secret.name}}. */
      actions: z
        .array(
          z.strictObject({
            action: z.enum(['goto', 'click', 'type', 'press', 'wait_for', 'expect_text', 'wait_ms']),
            selector: z.string().trim().max(500).optional(),
            value: z.string().max(2000).optional(),
          }),
        )
        .max(20)
        .default([]),
    })
    .nullable()
    .default(null),
  /** A DNS check's lookup: the record type, text one answer must contain (empty: any answer), and a resolver IP. */
  dns: z
    .strictObject({
      type: z.enum(DNS_TYPES).default('A'),
      expect: z.string().trim().max(200).default(''),
      resolver: z.union([z.ipv4(), z.ipv6(), z.literal('')]).default(''),
    })
    .nullable()
    .default(null),
  /** Down after this many failures in a row, so one lost packet pages nobody. */
  failures: z.number().int().min(1).max(10).default(2),
  /** Warn this many days before the TLS certificate expires; 0: never. */
  cert_warn_days: z.number().int().min(0).max(90).default(14),
  /** Where it is probed from: this server ("server") and any probe agents' locations. */
  locations: z.array(z.string().min(1).max(64)).min(1).max(10).default(['server']),
  /** Down when any, most, or all of its active locations are failing. */
  quorum: z.enum(['any', 'majority', 'all']).default('majority'),
  /** Labels to find, filter and pause checks by together: a team, an environment, a customer. */
  tags: z
    .array(z.string().trim().min(1).max(40).regex(/^[\p{L}\p{N} _.:/-]+$/u, 'tags are letters, digits, spaces and _ . : / -'))
    .max(10)
    .default([])
    .transform((t) => [...new Set(t)]),
  severity: z.enum(['critical', 'warning', 'info']).default('critical'),
  channels: z.array(channelSchema).max(10).default([]),
  enabled: z.boolean().default(true),
})
  .refine((c) => !(c.browser && c.steps.length), { path: ['browser'], message: 'a check runs API steps or a browser, not both' })
  .refine((c) => c.url.startsWith('heartbeat:') || c.interval_seconds <= 3600, { path: ['interval_seconds'], message: 'checks run at least every hour; only heartbeats wait longer' })
  .refine((c) => /^https?:/.test(c.url) || (!c.browser && !c.steps.length), { path: ['url'], message: 'API steps and browser checks need an http(s) address' })
  .refine((c) => !c.url.startsWith('tcp:') || /^tcp:\/\/[^/:]+(:\d+)$|^tcp:\/\/\[[^\]]+\]:\d+$/.test(c.url.replace(/\/$/, '')), { path: ['url'], message: 'a TCP check is tcp://host:port' })
  .transform((c) => (c.url.startsWith('dns:') ? { ...c, dns: c.dns ?? { type: 'A' as const, expect: '', resolver: '' } } : { ...c, dns: null }))
  // A heartbeat is called on this server: it has no other place to be heard from.
  .transform((c) => (c.url.startsWith('heartbeat:') ? { ...c, locations: ['server'], quorum: 'any' as const } : c))
export type CheckSpec = z.infer<typeof checkSchema>
export type Check = CheckSpec & { id: string; project: string }
/** Where a check stands between probes, kept in Redis. */
/** held: it went down during planned maintenance, and nobody has been told yet. */
export type LocationState = { fails: number; last_at: string; last_error?: string }
export type CheckState = {
  status: 'up' | 'down' | 'unknown'
  since: string
  fails: number
  last_at?: string
  last_error?: string
  cert_warned?: boolean
  held?: boolean
  /** Up when last seen, but none of its places reports any more; that has been told. */
  silent?: boolean
  /** While down: who said they are on it, and whether the next person on call has been told. */
  acked_at?: string
  acked_by?: string
  escalated?: boolean
  /** Each location's own run of failures, and when it last reported. */
  locations?: Record<string, LocationState>
}
/** A place probe agents run from, with the token they send (kept as a hash). */
export type ProbeLocation = { id: string; name: string; created_at: string; last_seen?: string; version?: string }
