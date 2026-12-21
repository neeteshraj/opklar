// How a check's state moves with each probe: down after enough failures in a row, up again on the first pass,
// and a warning once while its certificate is close to expiry.
import type { ProbeResult } from '../../lib/probe.ts'
import type { CheckSpec, CheckState } from './schema.ts'

export type Change = 'down' | 'up' | 'cert' | 'cert_ok' | null

export function advance(prev: CheckState | null, r: ProbeResult, spec: Pick<CheckSpec, 'failures' | 'cert_warn_days'>, now: number): { state: CheckState; changes: Change[] } {
  const at = new Date(now).toISOString()
  const s: CheckState = prev ? { ...prev } : { status: 'unknown', since: at, fails: 0 }
  const changes: Change[] = []
  s.last_at = at
  if (r.ok) {
    s.fails = 0
    s.last_error = undefined
    if (s.status !== 'up') {
      if (s.status === 'down') changes.push('up')
      s.status = 'up'
      s.since = at
    }
  } else {
    s.fails += 1
    s.last_error = r.error
    if (s.status !== 'down' && s.fails >= spec.failures) {
      s.status = 'down'
      s.since = at
      changes.push('down')
    }
  }
  if (r.cert_expires_at && spec.cert_warn_days > 0) {
    const days = (Date.parse(r.cert_expires_at) - now) / 86_400_000
    if (days <= spec.cert_warn_days && !s.cert_warned) {
      s.cert_warned = true
      changes.push('cert')
    } else if (days > spec.cert_warn_days && s.cert_warned) {
      s.cert_warned = false
      changes.push('cert_ok')
    }
  }
  return { state: s, changes }
}
