// A multi-step API check: requests in order, each with assertions on what came back, and values taken from one
// response ({{name}} in later URLs, headers and bodies). The check is up only if every step passes.
import { randomUUID } from 'node:crypto'
import { browserCheck, type BrowserResult } from './browser-check.ts'
import { probe, type ProbeResult, type ProbeSpec, statusAccepted } from './probe.ts'

export type Assertion = {
  /** What is checked: the status, the body's text, a value in the JSON body, a header, or how long it took. */
  source: 'status' | 'body' | 'json' | 'header' | 'duration_ms'
  /** For json: a dotted path such as data.items[0].id; for header: its name. */
  path?: string
  op: 'equals' | 'not_equals' | 'contains' | 'exists' | 'less_than' | 'greater_than' | 'matches'
  value?: string
}
export type Extraction = { name: string; from: 'json' | 'header'; path: string }
export type Step = {
  name: string
  method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url: string
  headers: Record<string, string>
  body: string
  /** Accepted statuses, as for a plain check: "2xx", "200", "200-299", "2xx,301". */
  expect_status: string
  assertions: Assertion[]
  extract: Extraction[]
}
export type StepResult = { name: string; ok: boolean; status: number; duration_ms: number; error: string }
export type ApiCheckResult = { ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at: null; steps: StepResult[] }

const MAX_BODY = 256 * 1024

/** {{name}} from earlier steps; {{$uuid}} and {{$timestamp}} made fresh. Unknown names are left as they are. */
export function fill(template: string, vars: Record<string, string>) {
  return template.replace(/\{\{\s*([$\w.-]+)\s*\}\}/g, (whole, name: string) => {
    if (name === '$uuid') return randomUUID()
    if (name === '$timestamp') return String(Math.floor(Date.now() / 1000))
    return vars[name] ?? whole
  })
}

/** A value at a dotted path, with [n] for array items: data.items[0].id. Undefined when absent. */
export function at(value: unknown, path: string): unknown {
  let v = value
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (v === null || typeof v !== 'object') return undefined
    v = (v as Record<string, unknown>)[part]
  }
  return v
}

const text = (v: unknown) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v))

/** Whether a value meets an assertion; the reason when it does not. */
export function check(actual: unknown, a: Assertion): string | null {
  const shown = a.source === 'json' || a.source === 'header' ? `${a.source} ${a.path}` : a.source.replace('_ms', '')
  const s = text(actual)
  const expected = a.value ?? ''
  switch (a.op) {
    case 'exists':
      return actual === undefined || actual === null ? `${shown} is missing` : null
    case 'equals':
      return s === expected ? null : `${shown} is ${s || 'empty'}, expected ${expected}`
    case 'not_equals':
      return s !== expected ? null : `${shown} is ${expected}`
    case 'contains':
      return s.includes(expected) ? null : `${shown} does not contain “${expected}”`
    case 'matches': {
      let re: RegExp
      try {
        re = new RegExp(expected)
      } catch {
        return `the pattern ${expected} is not valid`
      }
      return re.test(s) ? null : `${shown} does not match ${expected}`
    }
    case 'less_than':
    case 'greater_than': {
      const [x, y] = [Number(s), Number(expected)]
      if (!Number.isFinite(x) || !Number.isFinite(y)) return `${shown} (${s || 'empty'}) is not a number`
      return (a.op === 'less_than' ? x < y : x > y) ? null : `${shown} is ${x}, expected ${a.op === 'less_than' ? 'under' : 'over'} ${y}`
    }
  }
}

/** Runs the steps in order within one deadline. Never throws: a failure is a result with the step and reason. */
export async function runSteps(steps: Step[], timeoutMs: number, followRedirects = true, secrets: Record<string, string> = {}): Promise<ApiCheckResult> {
  const start = performance.now()
  const deadline = Date.now() + timeoutMs
  // Secrets are there from the start, as secret.<name>; their values never appear in what is reported.
  const vars: Record<string, string> = { ...secrets }
  const hidden = Object.values(secrets).filter((v) => v.length >= 4)
  const masked = (text: string) => hidden.reduce((t, v) => t.split(v).join('••••••'), text)
  const results: StepResult[] = []
  const done = (ok: boolean, error: string): ApiCheckResult => ({
    ok,
    status: results.at(-1)?.status ?? 0,
    duration_ms: Math.round((performance.now() - start) * 10) / 10,
    error,
    cert_expires_at: null,
    steps: results,
  })
  for (const [i, step] of steps.entries()) {
    const label = `step ${i + 1} (${step.name})`
    const t0 = performance.now()
    const r: StepResult = { name: step.name, ok: false, status: 0, duration_ms: 0, error: '' }
    results.push(r)
    try {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error(`timed out after ${timeoutMs} ms`)
      const url = new URL(fill(step.url, vars))
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`not an http(s) URL: ${url.protocol}`)
      const headers = Object.fromEntries(Object.entries(step.headers).map(([k, v]) => [k, fill(v, vars)]))
      const res = await fetch(url, {
        method: step.method,
        headers: { 'user-agent': 'oriel-uptime/1', ...headers },
        body: step.method === 'GET' || step.method === 'HEAD' || !step.body ? undefined : fill(step.body, vars),
        redirect: followRedirects ? 'follow' : 'manual',
        signal: AbortSignal.timeout(remaining),
      })
      const raw = step.method === 'HEAD' ? '' : (await res.text()).slice(0, MAX_BODY)
      r.status = res.status
      r.duration_ms = Math.round((performance.now() - t0) * 10) / 10
      let json: unknown
      const parsed = () => {
        if (json === undefined) {
          try {
            json = JSON.parse(raw)
          } catch {
            json = null
          }
        }
        return json
      }
      if (!statusAccepted(res.status, step.expect_status)) throw new Error(`status ${res.status}, expected ${step.expect_status}`)
      for (const a of step.assertions) {
        const actual =
          a.source === 'status' ? res.status :
          a.source === 'body' ? raw :
          a.source === 'duration_ms' ? r.duration_ms :
          a.source === 'header' ? (res.headers.get(a.path ?? '') ?? undefined) :
          at(parsed(), a.path ?? '')
        const reason = check(actual, a)
        if (reason) throw new Error(reason)
      }
      for (const x of step.extract) {
        const v = x.from === 'header' ? res.headers.get(x.path) : at(parsed(), x.path)
        if (v === undefined || v === null) throw new Error(`could not take ${x.name}: no ${x.from} ${x.path}`)
        vars[x.name] = text(v)
      }
      r.ok = true
    } catch (err) {
      const e = err as Error & { cause?: { code?: string; message?: string } }
      r.duration_ms ||= Math.round((performance.now() - t0) * 10) / 10
      // fetch says only "fetch failed": the cause says why.
      r.error =
        e.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` :
        e.cause?.code === 'ENOTFOUND' ? 'no such host' :
        e.cause?.code === 'ECONNREFUSED' ? 'connection refused' :
        e.cause?.code?.includes('CERT') ? `TLS: ${e.cause.message}` :
        e.cause?.message ?? e.message
      r.error = masked(r.error)
      return done(false, `${label}: ${r.error}`)
    }
  }
  return done(true, '')
}

/** A check as uptime runs it: its steps when it has some, else the single request to its URL. */
export type BrowserOptions = { wait_for: string; text_contains: string; max_load_ms: number }
export function runCheck(
  spec: ProbeSpec & { steps?: Step[]; browser?: BrowserOptions | null },
  secrets: Record<string, string> = {},
  browserUrl?: string,
): Promise<ProbeResult & { steps?: StepResult[]; timings?: BrowserResult['timings']; screenshot?: string | null }> {
  if (spec.browser) return browserCheck(browserUrl, { url: spec.url, timeout_ms: spec.timeout_ms, expect_status: spec.expect_status, ...spec.browser })
  return spec.steps?.length ? runSteps(spec.steps, spec.timeout_ms, spec.follow_redirects, secrets) : probe(spec)
}
