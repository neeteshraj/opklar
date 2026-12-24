// Opklar session replay, for your own web pages: records what the page shows (rrweb) and the requests it makes,
// and sends both to your Opklar server. Built to /console/opklar-replay.js; add it with one tag:
//
//   <script src="https://opklar.example.com/console/opklar-replay.js"
//           data-key="<ingest key>" data-endpoint="https://ingest.opklar.example.com" defer></script>
//
// Private by default: every form field is masked, and nothing marked class="opklar-block" is recorded.
//   data-masking="..."      how much is hidden, for an environment variable to fill:
//                           "strict"  all text, form fields, images and media, the details in addresses, and error
//                                     messages (for pages that show health or other personal data)
//                           "fields"  form fields only (the default)
//                           "off"     nothing but passwords, card numbers and the like, and what the page marks
//   data-mask-text="true"   the older name for data-masking="strict"
//   data-mask="..."         a CSS selector: text inside what it matches is masked, as with class="opklar-mask"
//   data-block="..."        a CSS selector: what it matches is not recorded, as with class="opklar-block"
//   data-console="..."      console lines to record: "errors" (warnings and errors, the default), "all" or "false".
//                           With strict masking nothing is, unless this says so: a message can hold personal data
//   data-propagate="..."    space-separated origins whose requests get a traceparent header (default: this page's
//                           origin), so the backend's trace continues the one recorded here
//   data-release="..."      the version of your app, the one its source maps are uploaded under
//   data-service="..."      what its errors are listed under on the Exceptions page (default: this page's host)
//   data-vitals="false"     do not send Core Web Vitals (sent by default, as $web_vital events)
//   window.opklar.replay.identify(userId)  ties the session to a person, on every page; '' once they sign out. A
//                           recording is about one person: signing out, or someone else signing in, begins another
//   window.opklar.replay.stop()  ends recording
import { record } from 'rrweb'
import { type Click, DEAD_MS, describe, isRage, looksClickable } from './frustration.ts'
import { expose, identity, takeOver } from './identity.ts'
import { consoleLevelsOf, printable } from './console-lines.ts'
import { framesOf, MAX_PAGE_ERRORS, type PageError, typeOf } from './page-errors.ts'
import { isSecret, MEDIA, maskEvent, maskingOf, plainError, plainUrl, stars } from './privacy.ts'
import { startVitals } from './vitals.ts'

type Request = { at: number; method: string; url: string; status: number; duration_ms: number; trace_id?: string }

const script = document.currentScript as HTMLScriptElement | null
const key = script?.dataset.key ?? ''
const endpoint = (script?.dataset.endpoint ?? '').replace(/\/$/, '')
const masking = maskingOf(script?.dataset.masking, script?.dataset.maskText === 'true')
const strict = masking === 'strict'
/** Addresses and error messages, as they may be recorded. */
const urlOf = (url: string) => (strict ? plainUrl(url, location.href) : url)
const errorOf = (message: string) => (strict ? plainError(message) : message.slice(0, 2000))
const service = (script?.dataset.service || location.host).slice(0, 200)
const release = (script?.dataset.release ?? '').slice(0, 128)
let invalid = ''
/** A selector from the tag, or none when it is not valid CSS (and then nothing is recorded: see start). */
function selectorOf(value: string | undefined, name: string) {
  if (!value) return undefined
  try {
    document.querySelector(value)
    return value
  } catch {
    invalid = name
    return undefined
  }
}
const maskSelector = selectorOf(script?.dataset.mask, 'data-mask')
const blockSelector = selectorOf(script?.dataset.block, 'data-block')
const consoleLevels = consoleLevelsOf(script?.dataset.console, strict)
const propagate = new Set((script?.dataset.propagate ?? location.origin).split(/\s+/).filter(Boolean))
const target = `${endpoint}/v1/replay`
/** What Opklar's own scripts send is not the page's traffic. */
const ours = (url: string) => url.startsWith(target) || url.startsWith(`${endpoint}/v1/events/batch`)

/** A session lasts until the tab has been left alone for 30 minutes. */
const IDLE_MS = 30 * 60_000
/** Sent every few seconds, or sooner once this much has gathered. */
const FLUSH_MS = 5000
const FLUSH_CHARS = 1_500_000
const MAX_BYTES = 500 * 1024

takeOver(sessionStorage, 'opklar.replay')
/** Left alone too long before this page: a new recording. While a page is open, wake() decides. */
const before = JSON.parse(sessionStorage.getItem('opklar.replay') ?? 'null') as { seen: number } | null
if (before && Date.now() - before.seen >= IDLE_MS) sessionStorage.removeItem('opklar.replay')

const random = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')

function session() {
  const now = Date.now()
  const saved = JSON.parse(sessionStorage.getItem('opklar.replay') ?? 'null') as { id: string; chunk: number; seen: number } | null
  const s = saved ?? { id: `s_${random(10)}`, chunk: 0, seen: now }
  s.seen = now
  sessionStorage.setItem('opklar.replay', JSON.stringify(s))
  return s
}
/** The next chunk's number. Sessions this page has moved on from keep counting: their last chunks may still be going out. */
const counts = new Map<string, number>()
function nextChunk(id: string) {
  const s = session()
  const n = Math.max(counts.get(id) ?? 0, s.id === id ? s.chunk : 0)
  counts.set(id, n + 1)
  if (s.id === id) sessionStorage.setItem('opklar.replay', JSON.stringify({ ...s, chunk: n + 1 }))
  return n
}
const who = identity(sessionStorage, localStorage, () => `a_${random(10)}`)
/** Goes up when the recording passes to someone else: what began before then is not theirs. */
let era = 0
type Whose = { session_id: string; user_id: string; anonymous_id: string }

let events: unknown[] = []
let size = 0
let requests: Request[] = []
let errors: PageError[] = []
let clicks = 0
type Frustration = { at: number; kind: 'rage' | 'dead'; target: string; text: string; url: string }
let frustrations: Frustration[] = []
let started = Date.now()
let stop: (() => void) | undefined

async function gzip(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function send(batch: unknown[], extra: { requests: Request[]; errors: typeof errors; clicks: number; frustrations: Frustration[] }, from: number, to: number, leaving: boolean, whose: Whose) {
  const body = await gzip(JSON.stringify({ ...whose, service, release, chunk: nextChunk(whose.session_id), started_at: from, ended_at: to, url: urlOf(location.href), events: batch, ...extra }))
  // Too big for one chunk: halve it (the extras go with the first half).
  if (body.length > MAX_BYTES && batch.length > 1) {
    const half = Math.ceil(batch.length / 2)
    await send(batch.slice(0, half), extra, from, to, leaving, whose)
    await send(batch.slice(half), { requests: [], errors: [], clicks: 0, frustrations: [] }, from, to, leaving, whose)
    return
  }
  if (body.length > MAX_BYTES) return
  // By its former name for now: while an upgrade is under way a page may have this script before the ingestion API is
  // replaced, and one from when Opklar was called Oriel refuses the new name. Servers from then on take both.
  await originalFetch(target, { method: 'POST', headers: { 'content-type': 'application/x-oriel-replay', 'x-api-key': key }, body, keepalive: leaving && body.length < 60_000 }).catch(() => {})
}

/** What has gathered since the last send, taken out of the way of what comes next. */
function take() {
  const taken = { batch: events, extra: { requests, errors, clicks, frustrations }, from: started }
  events = []
  size = 0
  lines = 0
  requests = []
  errors = []
  clicks = 0
  frustrations = []
  started = Date.now()
  return taken
}
async function flush(leaving = false) {
  if (!events.length) return
  const { batch, extra, from } = take()
  // Whose it is, settled now: they may have signed out by the time a large batch's second half goes.
  await send(batch, extra, from, Date.now(), leaving, { session_id: session().id, user_id: who.user, anonymous_id: who.anonymous })
}

// ---------- requests: noted, and carrying a trace the backend continues ----------

const originalFetch = window.fetch.bind(window)
/** Requests started so far, so a click that started one is not dead. */
let requestCount = 0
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
  if (ours(url)) return undefined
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
  if (ours(url)) return originalFetch(input, init)
  requestCount++
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const trace = traceFor(url, (h) => headers.get(h), (h, v) => headers.set(h, v))
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const at = Date.now()
  const began = era
  const done = (status: number) => began === era && requests.push({ at, method, url: urlOf(url), status, duration_ms: Date.now() - at, trace_id: trace })
  try {
    const res = await originalFetch(input instanceof Request ? new Request(input, { headers }) : input, { ...init, headers })
    done(res.status)
    return res
  } catch (err) {
    done(0)
    throw err
  }
}

const open = XMLHttpRequest.prototype.open
const sendXhr = XMLHttpRequest.prototype.send
const setHeader = XMLHttpRequest.prototype.setRequestHeader
type Noted = XMLHttpRequest & { __opklar?: { method: string; url: string; headers: Map<string, string> } }
XMLHttpRequest.prototype.open = function (this: Noted, method: string, url: string | URL, ...rest: unknown[]) {
  this.__opklar = { method: method.toUpperCase(), url: String(url), headers: new Map() }
  return (open as (...a: unknown[]) => void).call(this, method, url, ...rest)
}
XMLHttpRequest.prototype.setRequestHeader = function (this: Noted, name: string, value: string) {
  this.__opklar?.headers.set(name.toLowerCase(), value)
  return setHeader.call(this, name, value)
}
XMLHttpRequest.prototype.send = function (this: Noted, body?: Document | XMLHttpRequestBodyInit | null) {
  const n = this.__opklar
  if (n && !ours(n.url)) {
    requestCount++
    const trace = traceFor(n.url, (h) => n.headers.get(h), (h, v) => setHeader.call(this, h, v))
    const at = Date.now()
    const began = era
    this.addEventListener('loadend', () => began === era && requests.push({ at, method: n.method, url: urlOf(n.url), status: this.status, duration_ms: Date.now() - at, trace_id: trace }))
  }
  return sendXhr.call(this, body)
}

// ---------- the page ----------

/**
 * A note in the recording itself, at its place in time: the player lists them beside the page. rrweb begins once
 * the page has loaded and refuses notes before that, so early ones wait. Never throws: it runs inside the page's
 * own console calls and navigation.
 */
let recording = false
let early: [string, object][] = []
function note(tag: string, payload: object) {
  if (!recording) {
    if (early.length < 200) early.push([tag, payload])
    return
  }
  try {
    record.addCustomEvent(tag, payload)
  } catch {
    // Stopped, or a payload rrweb will not take: the page matters more than the note.
  }
}
/** On rrweb's first picture of the page (it announces itself earlier); a microtask later it takes notes. */
const FULL_SNAPSHOT = 2
function begun() {
  queueMicrotask(() => {
    recording = true
    for (const [tag, payload] of early) note(tag, payload)
    early = []
  })
}
/** Pages of an app that changes its address without loading: rrweb only notes real loads. */
let lastHref = location.href
function moved() {
  if (location.href === lastHref) return
  lastHref = location.href
  note('opklar.page', { href: urlOf(lastHref).slice(0, 2048) })
}
for (const name of ['pushState', 'replaceState'] as const) {
  const original = history[name]
  history[name] = function (this: History, ...args: Parameters<History['pushState']>) {
    original.apply(this, args)
    moved()
  }
}
addEventListener('popstate', moved)

/** At most this many console lines between two sends: a page logging in a loop must not fill the recording. */
const MAX_LINES = 100
let lines = 0
for (const level of consoleLevels) {
  const original = console[level].bind(console)
  console[level] = (...args: unknown[]) => {
    original(...args)
    if (lines++ < MAX_LINES) note('opklar.console', { level, message: printable(args) })
  }
}

function threw(message: string, error: unknown) {
  const stack = framesOf(error, location.href)
  // A browser extension's failure is not the page's.
  if (errors.length >= MAX_PAGE_ERRORS || /^\s*at (?:.+? \()?[\w-]+-extension:/.test(stack)) return
  errors.push({ at: Date.now(), message: errorOf(message), type: typeOf(error), stack, page: plainUrl(location.href, location.href) })
}
addEventListener('error', (e) => threw(String(e.message || e.error), e.error))
addEventListener('unhandledrejection', (e) => threw(String(e.reason instanceof Error ? `${e.reason.name}: ${e.reason.message}` : e.reason), e.reason))
// ---------- frustration: rage clicks and dead clicks ----------

const recentClicks: Click[] = []
/** A rich text editor is a form field too, whatever it is made of. */
const textSelector = [masking === 'fields' && '[contenteditable]:not([contenteditable="false"])', maskSelector].filter(Boolean).join(', ')
/** What the page marks as private: with our classes, or the ones from when Opklar was called Oriel, and by its own selectors. */
const BLOCKED = ['.opklar-block, .oriel-block', blockSelector].filter(Boolean).join(', ')
const MASKED = ['.opklar-mask, .oriel-mask', textSelector].filter(Boolean).join(', ')
const HIDDEN = [BLOCKED, MASKED, 'input, textarea, select'].join(', ')
/** The element's path and, unless text is masked or the element is private, a little of its visible text. */
function identify(el: Element) {
  const chain: { tag: string; id?: string; classes: string[] }[] = []
  for (let e: Element | null = el; e && e !== document.body && chain.length < 4; e = e.parentElement) chain.push({ tag: e.tagName.toLowerCase(), id: e.id || undefined, classes: [...e.classList].filter((c) => /^[a-zA-Z][\w-]{0,30}$/.test(c)) })
  // Private when inside something hidden, or holding it: the text of a card includes its masked line.
  const private_ = strict || !!el.closest(HIDDEN) || !!el.querySelector(HIDDEN)
  const text = private_ ? '' : ((el as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
  return { target: describe(chain), text }
}
/** Something happened after a click: the page changed, scrolled, navigated or made a request. */
let lastChange = 0
new MutationObserver(() => {
  lastChange = Date.now()
}).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
addEventListener('scroll', () => (lastChange = Date.now()), { capture: true, passive: true })
addEventListener('popstate', () => (lastChange = Date.now()))

addEventListener(
  'click',
  (e) => {
    wake()
    clicks++
    const el = e.target instanceof Element ? e.target : null
    if (!el || el.closest(BLOCKED)) return
    const at = Date.now()
    const { target, text } = identify(el)
    note('opklar.click', { target, text })
    recentClicks.push({ at, x: e.clientX, y: e.clientY, target })
    if (recentClicks.length > 10) recentClicks.shift()
    if (isRage(recentClicks)) frustrations.push({ at, kind: 'rage', target, text, url: urlOf(location.href) })
    // Dead only where a click is expected to do something.
    const clickable = el.closest('a, button, select, summary, label, input, [role], [onclick]') ?? el
    const style = getComputedStyle(clickable)
    if (!looksClickable(clickable.tagName.toLowerCase(), { role: clickable.getAttribute('role'), href: clickable.getAttribute('href'), onclick: clickable.hasAttribute('onclick') || typeof (clickable as HTMLElement).onclick === 'function', type: clickable.getAttribute('type'), cursor: style.cursor })) return
    const requestsBefore = requestCount
    const urlBefore = location.href
    const began = era
    setTimeout(() => {
      if (began !== era || lastChange >= at || requestCount !== requestsBefore || location.href !== urlBefore) return
      frustrations.push({ at, kind: 'dead', target, text, url: urlOf(urlBefore) })
    }, DEAD_MS)
  },
  { capture: true },
)
addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void flush(true)
})

const marked = (el: Element) => !!el.closest(MASKED)
/** By tag name, not instanceof: an element in a frame belongs to another window. */
function elementOf(id: number) {
  const node = record.mirror.getNode(id) as Element | null
  return node?.tagName ? node : null
}

/** What was hidden, kept with the recording: the player says so to whoever watches it. */
const notePrivacy = () => note('opklar.privacy', { masking, text: strict ? 'all' : 'marked', mask: maskSelector ?? '', block: blockSelector ?? '', console: consoleLevels.length === 0 ? 'off' : consoleLevels.length === 2 ? 'errors' : 'all' })
let relabelVitals: (() => void) | undefined

/** The person changed: their recording ends here, and another begins with a picture of the page as it is. */
function identifyPerson(id: string) {
  let told = true
  const left = who.identify(id, (t) => {
    told = t
    // Remembered from the page before, and wrong: what this page gathered so far is not theirs, nor surely the
    // next person's. Nobody gets it.
    if (told) void flush()
    else take()
  })
  if (!left) return
  if (!told) relabelVitals?.()
  beginAnother()
}

/** Another recording, opening with a picture of the page as it is: changes alone cannot be played. */
function beginAnother() {
  era++
  recentClicks.length = 0
  lastEvent = Date.now()
  sessionStorage.removeItem('opklar.replay')
  // Before rrweb's first picture there is none to repeat: that one opens the new recording.
  if (!stop || !recording) return
  record.takeFullSnapshot()
  notePrivacy()
}

let lastEvent = Date.now()
/**
 * Something happened on the page. After half an hour of nothing it begins another recording, and what still waits
 * goes with the one before. Decided here, not when sending: a laptop may sleep with events yet to go.
 */
function wake() {
  const now = Date.now()
  const slept = now - lastEvent >= IDLE_MS
  lastEvent = now
  if (!slept) return false
  if (events.length) void flush()
  else take()
  beginAnother()
  return true
}

function start() {
  if (!key || !endpoint) {
    console.warn('opklar-replay: set data-key and data-endpoint on the script tag')
    return
  }
  // Not masking what the page asked to mask would be worse than recording nothing.
  if (invalid) {
    console.warn(`opklar-replay: ${invalid} is not a valid CSS selector, so nothing is recorded`)
    return
  }
  notePrivacy()
  stop = record({
    emit(event) {
      // A change to the page that ends a break is in the new recording's picture already.
      if (wake() && event.type === 3) return
      if (!recording && event.type === FULL_SNAPSHOT) begun()
      maskEvent(event, { masking, base: location.href, element: elementOf, marked })
      events.push(event)
      size += JSON.stringify(event).length
      if (size > FLUSH_CHARS) void flush()
    },
    maskAllInputs: true,
    ...(masking === 'off' ? { maskInputFn: (text: string, el: HTMLElement) => (marked(el) || isSecret(el) ? stars(text) : text) } : {}),
    blockSelector: strict ? `${BLOCKED}, ${MEDIA}` : BLOCKED,
    maskTextSelector: strict ? '*' : MASKED,
    sampling: { mousemove: 50, scroll: 150, input: 'last' },
    inlineImages: false,
    recordCanvas: false,
    collectFonts: false,
  })
  setInterval(() => void flush(), FLUSH_MS)
  if (script?.dataset.vitals !== 'false') relabelVitals = startVitals({ key, endpoint, who })
}

expose({
  replay: {
    identify: identifyPerson,
    stop() {
      stop?.()
      stop = undefined
      void flush(true)
    },
    get sessionId() {
      return session().id
    },
  },
})
start()
