// A probe agent: runs a project's uptime checks from wherever it is started, and reports to Opklar.
//   OPKLAR_URL          the address of Opklar's console and API, e.g. https://opklar.example.com
//   OPKLAR_PROBE_TOKEN  the token shown when the place was added (Uptime, Where it is checked from)
//   BROWSER_URL         optional: a headless Chrome's DevTools address (http://chrome:9222), to run browser checks
// It needs to reach Opklar and the addresses it checks, nothing else: no database, no queue.
import { log } from '../shared/logger.ts'
import { setting } from '../shared/names.ts'
import type { ProbeSpec } from '../query-api/lib/probe.ts'
import { type BrowserOptions, runCheck, type Step } from '../query-api/lib/api-check.ts'
import type { BrowserTimings } from '../query-api/lib/browser-check.ts'
import type { DnsOptions } from '../query-api/lib/net-check.ts'

// 2: runs multi-step API checks; 3: with the secrets they use; 4: browser checks, when "+browser" says there is a
// browser to run them in; 5: TCP ports and DNS names. Opklar sends each only to agents that say so.
const browserUrl = process.env.BROWSER_URL || undefined
const VERSION = `opklar-probe/5${browserUrl ? ' +browser' : ''}`
const base = (setting('OPKLAR_URL') ?? '').replace(/\/$/, '')
const token = setting('OPKLAR_PROBE_TOKEN') ?? ''
if (!base || !token) {
  console.error('set OPKLAR_URL and OPKLAR_PROBE_TOKEN')
  process.exit(1)
}

type Check = ProbeSpec & { id: string; interval_seconds: number; steps?: Step[]; browser?: BrowserOptions; dns?: DnsOptions; secrets?: Record<string, string> }
type Result = { check_id: string; at: string; ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at: string | null; timings?: BrowserTimings | null; screenshot?: string | null }

const headers = { 'x-probe-token': token, 'x-probe-version': VERSION, 'content-type': 'application/json' }
let checks: Check[] = []
let location = ''
const next = new Map<string, number>()
const pending: Result[] = []
let inFlight = 0

/** The checks this location runs, fetched again every minute so changes apply without a restart. */
async function refresh() {
  try {
    const res = await fetch(`${base}/v1/probe/checks`, { headers, signal: AbortSignal.timeout(15_000) })
    if (res.status === 401) throw new Error('the probe token was not accepted: was the location removed?')
    if (!res.ok) throw new Error(`Opklar answered ${res.status}`)
    const body = (await res.json()) as { location: string; checks: Check[] }
    if (location !== body.location || checks.length !== body.checks.length) log.info({ location: body.location, checks: body.checks.length }, 'checks to run')
    location = body.location
    checks = body.checks
    // Spread first runs over the interval, so a hundred checks do not start in the same second.
    for (const c of checks) if (!next.has(c.id)) next.set(c.id, Date.now() + Math.random() * Math.min(c.interval_seconds, 30) * 1000)
    for (const id of next.keys()) if (!checks.some((c) => c.id === id)) next.delete(id)
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'could not fetch checks; keeping the last list')
  }
}

/** Runs what is due, at most 20 at once. */
function tick() {
  const now = Date.now()
  for (const c of checks) {
    if (inFlight >= 20) break
    if ((next.get(c.id) ?? 0) > now) continue
    next.set(c.id, now + c.interval_seconds * 1000)
    inFlight++
    const at = new Date().toISOString()
    void runCheck(c, c.secrets, browserUrl)
      .then((r) => pending.push({ check_id: c.id, at, ok: r.ok, status: r.status, duration_ms: r.duration_ms, error: r.error, cert_expires_at: r.cert_expires_at, timings: r.timings, screenshot: r.screenshot }))
      .finally(() => inFlight--)
  }
}

/** Sends what has been probed; kept for the next try if Opklar cannot be reached, up to a limit. */
async function flush() {
  if (!pending.length) return
  // Up to 1000 results, and screenshots up to about 8 MB, so a batch stays under what Opklar accepts.
  let size = 0
  let n = 0
  while (n < Math.min(pending.length, 1000) && (n === 0 || size + (pending[n]!.screenshot?.length ?? 0) < 8_000_000)) size += pending[n++]!.screenshot?.length ?? 0
  const batch = pending.splice(0, n)
  try {
    const res = await fetch(`${base}/v1/probe/results`, { method: 'POST', headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`Opklar answered ${res.status}`)
  } catch (err) {
    // ponytail: screenshots are dropped from what waits, so an outage cannot fill memory with them.
    pending.unshift(...batch.map((r) => ({ ...r, screenshot: null })))
    pending.splice(5000)
    log.warn({ err: (err as Error).message, pending: pending.length }, 'could not report results; will retry')
  }
}

log.info({ opklar: base, version: VERSION, browser: !!browserUrl }, 'probe agent starting')
await refresh()
const timers = [setInterval(refresh, 60_000), setInterval(tick, 1000), setInterval(() => void flush(), 5000)]
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, async () => {
    for (const t of timers) clearInterval(t)
    await flush()
    process.exit(0)
  })
