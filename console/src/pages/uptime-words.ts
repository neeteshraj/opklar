// How a check looks to the server, and how it is put into words: what it does, and how it stands.
import type { ActionResult, BrowserAction, Step, StepResult } from '../components/api-steps.tsx'
import type { Tone } from '../components/kit.tsx'
import type { AlertChannel, Severity } from '../lib/api.ts'
import { duration, moment, roughly } from '../lib/format.ts'
import type { Bar } from './uptime-strip.ts'

export type Spec = {
  name: string
  url: string
  method: 'GET' | 'HEAD'
  interval_seconds: number
  timeout_ms: number
  expect_status: string
  body_contains: string
  follow_redirects: boolean
  /** API steps: these requests in order instead of one to the URL. */
  steps?: Step[]
  /** A real browser loads the page. */
  browser?: { wait_for: string; text_contains: string; max_load_ms: number; actions?: BrowserAction[] } | null
  /** How late the call of a heartbeat's job may be. */
  grace_seconds?: number
  /** A DNS check's lookup (dns://name). */
  dns?: { type: DnsType; expect: string; resolver: string } | null
  failures: number
  cert_warn_days: number
  severity: Severity
  channels: AlertChannel[]
  enabled: boolean
  locations: string[]
  quorum: 'any' | 'majority' | 'all'
  /** Labels to filter and pause checks by together. */
  tags?: string[]
}
export type DnsType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS'
export type Check = Spec & {
  id: string
  state: {
    status: 'up' | 'down' | 'unknown'
    since: string
    last_at?: string
    last_error?: string
    acked_at?: string
    acked_by?: string
    escalated?: boolean
    /** It went down in planned maintenance: nobody is told before that ends. */
    held?: boolean
    locations?: Record<string, { fails: number; last_at: string; last_error?: string }>
  }
  uptime: { day: number | null; week: number | null; month: number | null }
  response: { avg_ms: number | null; p95_ms: number | null }
  cert_expires_at: string | null
  bars: Bar[]
}
type Timings = { ttfb_ms: number | null; dom_ms: number | null; load_ms: number | null; lcp_ms: number | null; console_errors: number; failed_requests: number }
export type Probe = { ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at?: string | null; steps?: StepResult[]; timings?: Timings | null; screenshot?: string | null; actions?: ActionResult[] }

/** A check from before there were places names none, and runs on this server. */
export const whole = <T extends Check>(c: T): T => ({ ...c, locations: c.locations ?? ['server'], quorum: c.quorum ?? 'majority' })

export const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50)

// ---------- what a check is ----------

export type Kind = 'web' | 'steps' | 'browser' | 'tcp' | 'dns' | 'beat'
export function kindOf(c: Spec): Kind {
  const scheme = c.url.slice(0, c.url.indexOf(':'))
  if (scheme === 'tcp' || scheme === 'dns') return scheme
  return scheme === 'heartbeat' ? 'beat' : c.browser ? 'browser' : c.steps?.length ? 'steps' : 'web'
}
/** An address as one says it: only the web's needs its scheme. */
export const bare = (url: string) => url.replace(/^(tcp|dns|heartbeat):\/\//, '')

/** A set length of time, without zeros after the point: "30 s", "5 min", "1 h 30 min". */
export const lengthOf = (ms: number) => duration(ms).replace(/\.0+(?=\D)/, '')
/** What follows "every": "30 s", "minute", "6 h", "day". */
export const every = (seconds: number) => ({ 60: 'minute', 3600: 'hour', 86_400: 'day', 604_800: 'week' })[seconds] ?? lengthOf(seconds * 1000)

/** What a check does, as the line under its name. */
export function about(c: Spec) {
  const kind = kindOf(c)
  const often = `every ${every(c.interval_seconds)}`
  if (kind === 'beat') return `A job that calls ${often}`
  const what = kind === 'tcp' ? `Port ${bare(c.url)}` : kind === 'dns' ? `${c.dns?.type ?? 'A'} record of ${bare(c.url)}` : kind === 'steps' ? `${c.steps!.length} ${c.steps!.length === 1 ? 'step' : 'steps'}, ${c.url}` : kind === 'browser' ? `In a browser, ${c.url}` : c.url
  return `${what}, ${often}`
}

// ---------- how it stands ----------

export const certDays = (iso: string | null) => (iso ? Math.floor((Date.parse(iso) - Date.now()) / 86_400_000) : null)
/** The days its certificate has left, once they are as few as it warns of. */
export function expiring(c: Check) {
  const days = certDays(c.cert_expires_at)
  return days !== null && c.cert_warn_days && days <= c.cert_warn_days ? days : null
}
/** How long an answer stands before the next is late, in ms. */
export const reachOf = (c: Spec) => (c.interval_seconds + (kindOf(c) === 'beat' ? (c.grace_seconds ?? 0) : 0) + 60) * 1000
/** Since when a check has been up, in ms. */
export const upSince = (c: Check) => (c.state.status === 'up' ? Date.parse(c.state.since) : undefined)
/** A place that has not answered for three rounds no longer counts for its checks. */
export const silent = (c: Spec, at: string) => Date.now() - Date.parse(at) > c.interval_seconds * 3000 + 60_000

/** Where a run of several steps broke off, the first of them being 1, and what was wrong there. */
export function brokeAt(error = ''): { n: number; error: string } | undefined {
  const [, n, rest] = /^(?:step|action) (\d+) \(.*?\): (.*)$/s.exec(error) ?? []
  return n ? { n: Number(n), error: rest! } : undefined
}

/** Why it failed, the way one says it: without the host that stands beside it, and in the reader's own time. */
export function why(error: string, c: Spec) {
  const host = /^[a-z]+:\/\/(\[[^\]]+\]|[^/:\s]+)/.exec(c.url)?.[1]
  return error
    .replace(/(?:: | by | for )(\S+?)(?::\d+)?$/, (all, named) => (named === host ? '' : all))
    // A step goes by its name, an opened page by its address. For other actions the reason names the element or the text.
    .replace(/^(?:step \d+ \(|action \d+ \(goto )(.*?)\): /s, '$1: ')
    .replace(/^action \d+ \(.*?\): /s, '')
    .replace(/no ping since (\S+) (\S+) UTC/, (_, day, time) => `no call since ${moment(`${day}T${time}:00Z`)}`)
    .replace(/\b(\d+(?:\.\d+)?) ms\b/g, (_, n) => lengthOf(+n))
}

/** How a check stands: its light, a few words, and for one that needs somebody what is wrong with it (`cert`: only its certificate). */
export function standing(c: Check, nameOf: (place: string) => string): { tone: Tone; words: string; wrong?: string; cert?: boolean } {
  const { state } = c
  if (!c.enabled) return { tone: 'grey', words: 'Paused' }
  // It fails from the start: the server calls it down only after as many failures as the check allows.
  if (state.status === 'unknown' && state.last_error) return { tone: 'amber', words: 'Never up yet', wrong: `never up yet: ${why(state.last_error, c)}` }
  if (state.status === 'unknown') return { tone: 'grey', words: kindOf(c) === 'beat' ? 'Waiting for its first call' : 'Not checked yet' }
  if (state.status === 'down') return { tone: 'red', words: `Down for ${roughly(Date.now() - Date.parse(state.since))}`, wrong: why(state.last_error || 'no answer', c) }
  // Its places have gone silent, all of them: it was up when last seen, which says nothing about now.
  if (kindOf(c) !== 'beat' && state.last_at && silent(c, state.last_at)) return { tone: 'amber', words: 'Up when last checked', wrong: `not checked for ${roughly(Date.now() - Date.parse(state.last_at))}` }
  const [place, failing] = Object.entries(state.locations ?? {}).find(([id, l]) => c.locations.includes(id) && l.fails >= c.failures && !silent(c, l.last_at)) ?? []
  if (place) return { tone: 'amber', words: 'Up', wrong: `${nameOf(place)} gets no answer: ${why(failing!.last_error ?? 'no answer', c)}` }
  const days = expiring(c)
  if (days === null) return { tone: 'green', words: 'Up' }
  return { tone: 'amber', words: 'Up', cert: true, wrong: days < 0 ? 'its certificate has ended' : days ? `its certificate ends in ${days} ${days === 1 ? 'day' : 'days'}` : 'its certificate ends today' }
}
