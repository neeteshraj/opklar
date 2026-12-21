// Oriel session replay, for your own web pages: records what the page shows (rrweb) and the requests it makes,
// and sends both to your Oriel server. Built to /console/oriel-replay.js; add it with one tag:
//
//   <script src="https://oriel.example.com/console/oriel-replay.js"
//           data-key="<ingest key>" data-endpoint="https://ingest.oriel.example.com" defer></script>
//
// Private by default: every form field is masked, and nothing marked class="oriel-block" is recorded.
//   data-mask-text="true"   mask all text on the page as well (for pages that show health or other personal data)
//   data-propagate="..."    space-separated origins whose requests get a traceparent header (default: this page's
//                           origin), so the backend's trace continues the one recorded here
//   window.oriel.replay.identify(userId)  ties the session to a person; .stop() ends recording
import { record } from 'rrweb'

type Request = { at: number; method: string; url: string; status: number; duration_ms: number; trace_id?: string }

const script = document.currentScript as HTMLScriptElement | null
const key = script?.dataset.key ?? ''
const endpoint = (script?.dataset.endpoint ?? '').replace(/\/$/, '')
const maskText = script?.dataset.maskText === 'true'
const propagate = new Set((script?.dataset.propagate ?? location.origin).split(/\s+/).filter(Boolean))
const target = `${endpoint}/v1/replay`

/** A session lasts until the tab has been left alone for 30 minutes. */
const IDLE_MS = 30 * 60_000
/** Sent every few seconds, or sooner once this much has gathered. */
const FLUSH_MS = 5000
const FLUSH_CHARS = 1_500_000
const MAX_BYTES = 500 * 1024

const random = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')

function session() {
  const now = Date.now()
  const saved = JSON.parse(sessionStorage.getItem('oriel.replay') ?? 'null') as { id: string; chunk: number; seen: number } | null
  const s = saved && now - saved.seen < IDLE_MS ? saved : { id: `s_${random(10)}`, chunk: 0, seen: now }
  s.seen = now
  sessionStorage.setItem('oriel.replay', JSON.stringify(s))
  return s
}
function nextChunk() {
  const s = session()
  const n = s.chunk++
  sessionStorage.setItem('oriel.replay', JSON.stringify(s))
  return { id: s.id, n }
}
const anonymousId = localStorage.getItem('oriel.anonymous_id') ?? `a_${random(10)}`
localStorage.setItem('oriel.anonymous_id', anonymousId)
// Kept for the tab's session, so pages after the sign-in still name the person.
let userId = sessionStorage.getItem('oriel.replay.user') ?? ''

let events: unknown[] = []
let size = 0
let requests: Request[] = []
let errors: { at: number; message: string }[] = []
let clicks = 0
let started = Date.now()
let stop: (() => void) | undefined

async function gzip(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function send(batch: unknown[], extra: { requests: Request[]; errors: typeof errors; clicks: number }, from: number, to: number, leaving: boolean) {
  const { id, n } = nextChunk()
  const body = await gzip(JSON.stringify({ session_id: id, chunk: n, started_at: from, ended_at: to, url: location.href, user_id: userId, anonymous_id: anonymousId, events: batch, ...extra }))
  // Too big for one chunk: halve it (the extras go with the first half).
  if (body.length > MAX_BYTES && batch.length > 1) {
    const half = Math.ceil(batch.length / 2)
    await send(batch.slice(0, half), extra, from, to, leaving)
    await send(batch.slice(half), { requests: [], errors: [], clicks: 0 }, from, to, leaving)
    return
  }
  if (body.length > MAX_BYTES) return
  await originalFetch(target, { method: 'POST', headers: { 'content-type': 'application/x-oriel-replay', 'x-api-key': key }, body, keepalive: leaving && body.length < 60_000 }).catch(() => {})
}

async function flush(leaving = false) {
  if (!events.length) return
  const batch = events
  const extra = { requests, errors, clicks }
  const from = started
  events = []
  size = 0
  requests = []
  errors = []
  clicks = 0
  started = Date.now()
  await send(batch, extra, from, Date.now(), leaving)
}

// ---------- requests: noted, and carrying a trace the backend continues ----------

const originalFetch = window.fetch.bind(window)
/**
 * The trace a request belongs to. One already set (by the OpenTelemetry web SDK, when it is loaded after this
 * script and so wraps it) is the one recorded; otherwise this script starts one, for origins it may.
 */
function traceFor(url: string, get: (name: string) => string | null | undefined, set: (name: string, value: string) => void) {
  let origin = ''
  try {
    origin = new URL(url, location.href).origin
  } catch {
    return undefined
  }
  if (url.startsWith(target)) return undefined
  const existing = get('traceparent')
  if (existing) return /^[0-9a-f]{2}-([0-9a-f]{32})-/.exec(existing)?.[1]
  // Only where the backend is known to accept it: a new header on another origin would need its CORS approval.
  if (!propagate.has(origin)) return undefined
  const trace = random(16)
  set('traceparent', `00-${trace}-${random(8)}-01`)
  return trace
}

window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.startsWith(target)) return originalFetch(input, init)
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const trace = traceFor(url, (h) => headers.get(h), (h, v) => headers.set(h, v))
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const at = Date.now()
  try {
    const res = await originalFetch(input instanceof Request ? new Request(input, { headers }) : input, { ...init, headers })
    requests.push({ at, method, url, status: res.status, duration_ms: Date.now() - at, trace_id: trace })
    return res
  } catch (err) {
    requests.push({ at, method, url, status: 0, duration_ms: Date.now() - at, trace_id: trace })
    throw err
  }
}

const open = XMLHttpRequest.prototype.open
const sendXhr = XMLHttpRequest.prototype.send
const setHeader = XMLHttpRequest.prototype.setRequestHeader
type Noted = XMLHttpRequest & { __oriel?: { method: string; url: string; headers: Map<string, string> } }
XMLHttpRequest.prototype.open = function (this: Noted, method: string, url: string | URL, ...rest: unknown[]) {
  this.__oriel = { method: method.toUpperCase(), url: String(url), headers: new Map() }
  return (open as (...a: unknown[]) => void).call(this, method, url, ...rest)
}
XMLHttpRequest.prototype.setRequestHeader = function (this: Noted, name: string, value: string) {
  this.__oriel?.headers.set(name.toLowerCase(), value)
  return setHeader.call(this, name, value)
}
XMLHttpRequest.prototype.send = function (this: Noted, body?: Document | XMLHttpRequestBodyInit | null) {
  const n = this.__oriel
  if (n) {
    const trace = traceFor(n.url, (h) => n.headers.get(h), (h, v) => setHeader.call(this, h, v))
    const at = Date.now()
    this.addEventListener('loadend', () => requests.push({ at, method: n.method, url: n.url, status: this.status, duration_ms: Date.now() - at, trace_id: trace }))
  }
  return sendXhr.call(this, body)
}

// ---------- the page ----------

addEventListener('error', (e) => errors.push({ at: Date.now(), message: String(e.message || e.error).slice(0, 2000) }))
addEventListener('unhandledrejection', (e) => errors.push({ at: Date.now(), message: String(e.reason instanceof Error ? `${e.reason.name}: ${e.reason.message}` : e.reason).slice(0, 2000) }))
addEventListener('click', () => clicks++, { capture: true })
addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void flush(true)
})

function start() {
  if (!key || !endpoint) {
    console.warn('oriel-replay: set data-key and data-endpoint on the script tag')
    return
  }
  stop = record({
    emit(event) {
      events.push(event)
      size += JSON.stringify(event).length
      if (size > FLUSH_CHARS) void flush()
    },
    maskAllInputs: true,
    blockClass: 'oriel-block',
    maskTextClass: 'oriel-mask',
    ...(maskText ? { maskTextSelector: '*' } : {}),
    sampling: { mousemove: 50, scroll: 150, input: 'last' },
    inlineImages: false,
    recordCanvas: false,
    collectFonts: false,
  })
  setInterval(() => void flush(), FLUSH_MS)
}

;(window as unknown as { oriel?: object }).oriel = {
  ...((window as unknown as { oriel?: object }).oriel ?? {}),
  replay: {
    identify(id: string) {
      userId = String(id).slice(0, 200)
      sessionStorage.setItem('oriel.replay.user', userId)
    },
    stop() {
      stop?.()
      void flush(true)
    },
    get sessionId() {
      return session().id
    },
  },
}
start()
