// Words and times for the settings: the audit trail in plain English, devices, and the hours of a week on one's own
// clock. No React here: tested on its own.
import { formatTime } from './display.ts'

// Things one makes, changes and deletes the same way: POST to the address, PUT or PATCH and DELETE with an id behind it.
const THINGS: Record<string, string> = {
  '/v1/alerts': 'an alert rule',
  '/v1/alerts/windows': 'a maintenance window',
  '/v1/dashboards': 'a dashboard',
  '/v1/oncall/routes': 'an on-call route',
  '/v1/oncall/schedules': 'an on-call schedule',
  '/v1/pipelines': 'a log pipeline',
  '/v1/projects': 'a project',
  '/v1/projects/:project/keys': 'an API key',
  '/v1/projects/:project/roles': 'a role',
  '/v1/scim/v2/Groups': 'a group',
  '/v1/scim/v2/Users': 'an account',
  '/v1/secrets': 'a secret',
  '/v1/slos': 'an SLO',
  '/v1/status-pages': 'a status page',
  '/v1/status-pages/:id/notices': 'a notice',
  '/v1/uptime': 'an uptime check',
  '/v1/uptime/locations': 'a location for uptime checks',
  '/v1/uptime/recordings': 'a recording of a journey',
  '/v1/views': 'a saved view',
}
const DEEDS: Record<string, string> = {
  'PUT /v1/alerts/:id/ack': 'acknowledge an alert',
  'PUT /v1/alerts/:id/silence': 'silence an alert',
  'DELETE /v1/alerts/:id/silence': 'end the silence of an alert',
  'POST /v1/alerts/:id/test': 'send a test alert',
  'POST /v1/alerts/backtest': 'test an alert rule on past data',
  'POST /v1/alerts/import': 'import alert rules',
  'POST /v1/alerts/preview': 'preview an alert rule',
  'POST /v1/auth/invites/accept': 'accept an invitation',
  'POST /v1/auth/me/2fa/setup': 'begin to set up two-factor sign-in',
  'POST /v1/auth/me/2fa/enable': 'turn two-factor sign-in on',
  'POST /v1/auth/me/2fa/disable': 'turn two-factor sign-in off',
  'POST /v1/auth/me/2fa/recovery': 'make new recovery codes',
  'PUT /v1/auth/me/avatar': 'change their picture',
  'DELETE /v1/auth/me/avatar': 'remove their picture',
  'PUT /v1/auth/me/preferences': 'change their preferences',
  'PUT /v1/auth/me/profile': 'change their profile',
  'DELETE /v1/auth/me/sessions': 'sign out everywhere else',
  'DELETE /v1/auth/me/sessions/:id': 'sign out another browser',
  'PUT /v1/auth/password': 'change their password',
  'POST /v1/auth/password/forgot': 'ask to reset their password',
  'POST /v1/auth/password/reset': 'reset their password',
  'POST /v1/auth/signin': 'sign in',
  'POST /v1/auth/signin/code': 'sign in with a code',
  'POST /v1/auth/signout': 'sign out',
  'POST /v1/auth/signup': 'make an account',
  'GET /v1/auth/sso/callback': 'sign in with single sign-on',
  'POST /v1/auth/sso/saml': 'sign in with single sign-on',
  'POST /v1/auth/verify': 'confirm their email address',
  'POST /v1/auth/verify/resend': 'ask for the confirmation email again',
  'POST /v1/configuration/import': 'import a setup',
  // Asked what it would change: recorded only where the reads are, or when it was refused.
  'POST /v1/configuration/import?dry_run=true': 'preview the import of a setup',
  'POST /v1/deployments': 'record a deployment',
  'PUT /v1/exceptions/:fingerprint/status': 'change the status of an exception',
  'POST /v1/history/restore': 'restore an earlier version',
  'POST /v1/incidents/:id/notes': 'write a note on an incident',
  'PUT /v1/incidents/:id/review': 'write the review of an incident',
  'PUT /v1/incidents/:id/review/actions/:index': 'change an action item',
  'POST /v1/oncall/schedules/:id/calendar': 'make a calendar link',
  'DELETE /v1/oncall/schedules/:id/calendar': 'revoke a calendar link',
  'DELETE /v1/people/:id': 'erase a person',
  'POST /v1/pipelines/preview': 'preview a log pipeline',
  'PUT /v1/projects/:project': 'rename the project',
  'POST /v1/projects/:project/invites': 'invite someone',
  'DELETE /v1/projects/:project/invites/:invite': 'revoke an invitation',
  'DELETE /v1/projects/:project/keys/:key': 'revoke an API key',
  'PUT /v1/projects/:project/members/:member': 'change the role of a member',
  'DELETE /v1/projects/:project/members/:member': 'remove a member',
  'PUT /v1/reports/weekly': 'change the weekly report',
  'POST /v1/reports/weekly/send': 'send the weekly report',
  'PUT /v1/secrets/:name': 'save a secret',
  'PUT /v1/server/provisioning/mappings': 'change what groups may do',
  'PUT /v1/server/retention': 'change how long data is kept',
  'PUT /v1/server/security': 'change the security settings',
  'PUT /v1/services/:service/settings': 'change the settings of a service',
  'DELETE /v1/sourcemaps/:release': 'delete source maps',
  'PUT /v1/sourcemaps/:release/:file': 'upload a source map',
  'POST /v1/sourcemaps/resolve': 'translate a stack trace',
  'POST /v1/status-pages/:id/notices/:notice/updates': 'update a notice',
  'PUT /v1/uptime/:id/ack': 'acknowledge an uptime check',
  'POST /v1/uptime/:id/run': 'run an uptime check',
  'POST /v1/uptime/enabled': 'switch uptime checks on or off',
  'POST /v1/uptime/import': 'import uptime checks',
  'POST /v1/uptime/try': 'test an uptime check',
}
const PAST: Record<string, string> = { begin: 'began', make: 'made', read: 'read', reset: 'reset', run: 'ran', send: 'sent', write: 'wrote' }

/** What an entry of the trail set out to do, "make an API key" for "POST /v1/projects/:project/keys". What has no words of its own is told by its address. */
function deed(action: string) {
  const [method = '', path = ''] = action.split(' ')
  if (DEEDS[action]) return DEEDS[action]
  const thing = THINGS[method === 'POST' ? path : path.replace(/\/:\w+$/, '')]
  const verb = { GET: 'read', POST: 'make', PUT: 'change', PATCH: 'change', DELETE: 'delete' }[method] ?? method.toLowerCase()
  return `${verb} ${thing && method !== 'GET' ? thing : path.split('/').filter((p) => p && p !== 'v1' && !p.startsWith(':')).join(' ').replaceAll('-', ' ')}`
}

/** An entry of the audit trail in words: "Made an API key", or "Tried to make an API key" when it was refused or failed. */
export function told(action: string, done = true) {
  const words = deed(action)
  if (!done) return `Tried to ${words}`
  const [verb = '', ...rest] = words.split(' ')
  const past = PAST[verb] ?? (verb.endsWith('e') ? `${verb}d` : `${verb}ed`)
  return [past[0]!.toUpperCase() + past.slice(1), ...rest].join(' ')
}

/** Whether something in an address says more to a person than a random id: a service, a file or a release does. */
export const readable = (v: string) => !/^(r_)?[0-9a-f]{8}([0-9a-f]{4}|-[0-9a-f-]{27}.*|[0-9a-f]{8,})?$/i.test(v)

/** A browser, in words, from its user agent: "Chrome on macOS". */
export function device(ua: string) {
  if (!ua) return 'A browser'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|node|python/i.test(ua) ? 'A script' : 'A browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}

const HOUR = 3_600_000
/** The days of the week in the person's language, Monday first. */
export const DAYS = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1 + i)))

/** The next time a weekday (0 is Sunday) and hour come round, both UTC, the way the server keeps them. */
export function nextAt(weekday: number, hour: number, now = Date.now()) {
  const d = new Date(now)
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7), hour)
  return t > now ? t : t + 168 * HOUR
}

export type Slot = { weekday: number; hour: number; day: string; time: string }
/** The 168 hours of a week as the server counts them, each with the day and time it is on the person's clock. */
export const week = (now = Date.now()): Slot[] =>
  Array.from({ length: 168 }, (_, i) => {
    const [weekday, hour] = [Math.floor(i / 24), i % 24]
    const t = nextAt(weekday, hour, now)
    return { weekday, hour, day: formatTime(t, { weekday: 'long' }), time: formatTime(t, { hour: '2-digit', minute: '2-digit' }) }
  })

/** The hours of one day of that week, from midnight on the person's clock. */
export function hoursOf(slots: Slot[], day: string) {
  const first = slots.findIndex((s, i) => s.day === day && slots.at(i - 1)!.day !== day)
  return Array.from({ length: 24 }, (_, k) => slots[(first + k) % 168]!)
}
