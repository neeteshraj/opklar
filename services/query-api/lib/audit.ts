// The audit trail: who did what, to what, from where, and whether it was allowed. Every change through the API is
// recorded, sign-ins and refusals included; reads of data too when the server asks for them (HIPAA expects access
// to health data to be logged). Bodies are never stored, only the names of the fields a change set, so passwords,
// keys and patient data stay out of it. Entries are batched into ClickHouse; nothing in Opklar can edit or delete them.
import type { ClickHouseClient } from '@clickhouse/client'
import { log } from '../../shared/runtime.ts'
import { security } from './security.ts'

export type AuditEntry = {
  project_id: string
  at: string
  actor_kind: 'user' | 'api_key' | 'anonymous'
  actor_id: string
  actor_email: string
  action: string
  target: string
  fields: string[]
  status: number
  outcome: 'ok' | 'denied' | 'failed'
  ip: string
  user_agent: string
}

/** Collects entries and writes them in batches: at most every two seconds, or at 500. */
export class Auditor {
  private buffer: AuditEntry[] = []
  private readonly timer: ReturnType<typeof setInterval>
  private readonly db: ClickHouseClient

  constructor(db: ClickHouseClient) {
    this.db = db
    this.timer = setInterval(() => void this.flush(), 2000)
    this.timer.unref()
  }

  record(entry: AuditEntry) {
    this.buffer.push(entry)
    if (this.buffer.length >= 500) void this.flush()
  }

  async flush() {
    if (!this.buffer.length) return
    const batch = this.buffer
    this.buffer = []
    try {
      await this.db.insert({ table: 'audit_log', values: batch, format: 'JSONEachRow' })
    } catch (err) {
      // Put them back for the next attempt rather than lose them; a long outage is bounded by memory, and logged.
      this.buffer = batch.concat(this.buffer).slice(-50_000)
      log.warn({ err: (err as Error).message, pending: this.buffer.length }, 'audit entries not yet written')
    }
  }

  async close() {
    clearInterval(this.timer)
    await this.flush()
  }
}

/** Requests that are part of using the console, not touching data: never recorded as reads. */
const QUIET = /^\/v1\/(auth\/(me|config|avatars)|server\/(retention|security)|oncall$)|^\/healthz/

/** Whether a finished request belongs in the trail; reads only when the server records them. `asked`: a read, though not a GET. */
export function audited(method: string, url: string, asked = false) {
  if (!url.startsWith('/v1/')) return false
  // Probe agents report every few seconds: machine traffic, not people acting.
  if (url.startsWith('/v1/probe/') || url.startsWith('/v1/heartbeat/')) return false
  // Calendars fetch their feed every hour, and its address holds its secret.
  if (url.startsWith('/v1/calendar/')) return false
  // A recording's frames and keystrokes, many a second: its start and end are recorded, and the check it makes.
  if (url === '/v1/uptime/recordings/:id/frame' || url === '/v1/uptime/recordings/:id/input') return false
  if (method === 'OPTIONS' || method === 'HEAD') return false
  if (method !== 'GET' && !asked) return true
  // Signing in through the identity provider ends on a GET, and is a sign-in like any other.
  if (url === '/v1/auth/sso/callback') return true
  return security().audit_reads && !QUIET.test(url)
}
