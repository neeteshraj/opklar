// Server-wide security settings, set by the server's owner: whether reads of data go in the audit trail, and when
// sessions end on their own (HIPAA's automatic logoff). Each replica keeps a copy, refreshed from Redis every minute.
export type Security = {
  /** Record reads of data in the audit trail, not only changes. */
  audit_reads: boolean
  /** Sign out a browser left unused this long; null never does. */
  idle_minutes: number | null
  /** The longest a sign-in lasts, used or not. */
  session_hours: number
  /** Everyone signs in with a code from an authenticator app as well as their password. */
  require_2fa: boolean
}
export const SECURITY_DEFAULTS: Security = { audit_reads: false, idle_minutes: null, session_hours: 168, require_2fa: false }

let current: Security = SECURITY_DEFAULTS
export const security = () => current
export const setSecurityCache = (s: Security) => {
  current = s
}

/** Whether a session has ended: unused longer than the idle limit, or older than the lifetime. */
export function expired(session: { created_at: string; last_seen?: string }, now = Date.now(), s = current) {
  if (now - Date.parse(session.created_at) > s.session_hours * 3_600_000) return true
  return s.idle_minutes !== null && now - Date.parse(session.last_seen ?? session.created_at) > s.idle_minutes * 60_000
}
