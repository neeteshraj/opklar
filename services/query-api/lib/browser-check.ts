import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { blockedHost } from './egress.ts'
import { statusAccepted } from './probe.ts'
import { fill } from './template.ts'

// A browser check: a real Chrome (reached over its DevTools protocol at BROWSER_URL) loads the page, waits for
// what must be there, and reports how long it took, what broke, and a screenshot when it fails. No browser is
// bundled with Opklar: run one beside it (a headless Chrome container) and point BROWSER_URL at it.

export type BrowserSpec = {
  url: string
  timeout_ms: number
  expect_status: string
  /** A CSS selector that must appear. */
  wait_for: string
  /** Text the page must show. */
  text_contains: string
  /** Fails when the page takes longer than this to load; 0: no limit beyond the timeout. */
  max_load_ms: number
  /** A journey after the page loads: clicks, typing and more, in order. */
  actions?: Action[]
}
/** One thing a person would do on the page. value may hold {{secret.name}} (a password to type, say). */
export type Action = { action: 'goto' | 'click' | 'type' | 'press' | 'wait_for' | 'expect_text' | 'wait_ms'; selector?: string; value?: string }
export type ActionResult = { action: string; target: string; ok: boolean; duration_ms: number; error: string }
/** cls: layout shift, summed as web vitals count it (shifts just after input left out). */
export type BrowserTimings = { ttfb_ms: number | null; dom_ms: number | null; load_ms: number | null; lcp_ms: number | null; cls: number | null; console_errors: number; failed_requests: number }
export type BrowserResult = { ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at: null; timings: BrowserTimings | null; screenshot: string | null; actions?: ActionResult[] }

type Message = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string }; sessionId?: string }

/** A DevTools connection: commands with replies, and events, for one page session. */
export class Cdp {
  private id = 0
  private readonly pending = new Map<number, (m: Message) => void>()
  private readonly handlers = new Map<string, ((p: Record<string, unknown>) => void)[]>()
  readonly ws: WebSocket
  session = ''

  constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', ({ data }) => {
      const m = JSON.parse(String(data)) as Message
      if (m.id !== undefined) {
        this.pending.get(m.id)?.(m)
        this.pending.delete(m.id)
      } else if (m.method && (!m.sessionId || m.sessionId === this.session)) for (const h of this.handlers.get(m.method) ?? []) h(m.params ?? {})
    })
  }

  send(method: string, params: Record<string, unknown> = {}, page = true): Promise<Record<string, unknown>> {
    return new Promise((ok, no) => {
      const i = ++this.id
      this.pending.set(i, (m) => (m.error ? no(new Error(m.error.message)) : ok(m.result ?? {})))
      this.ws.send(JSON.stringify({ id: i, method, params, ...(page && this.session ? { sessionId: this.session } : {}) }))
    })
  }

  on(method: string, h: (p: Record<string, unknown>) => void) {
    this.handlers.set(method, [...(this.handlers.get(method) ?? []), h])
  }

  async evaluate<T>(expression: string): Promise<T> {
    const r = (await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as { result?: { value?: T }; exceptionDetails?: { text: string } }
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r.result?.value as T
  }
}

/**
 * Keeps a page off addresses closed to checks (lib/egress.ts): every request it makes is paused, its host resolved
 * and checked (once per host), then let through or failed. Chrome resolves names itself, so this is the place.
 * Returns why requests were stopped, for the check's error.
 * ponytail: a name that changes its answer between this lookup and Chrome's could slip by; Chrome with
 * --host-resolver-rules mapping 169.254.0.0/16 away closes that too, if it matters.
 */
export async function guardRequests(cdp: Cdp) {
  const stopped: string[] = []
  const verdicts = new Map<string, Promise<string | null>>()
  cdp.on('Fetch.requestPaused', (p) => {
    const requestId = String(p.requestId)
    let host = ''
    try {
      const u = new URL(String((p.request as { url: string }).url))
      host = u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'ws:' || u.protocol === 'wss:' ? u.hostname : ''
    } catch {}
    if (!host) return void cdp.send('Fetch.continueRequest', { requestId }).catch(() => {})
    if (!verdicts.has(host)) verdicts.set(host, blockedHost(host))
    void verdicts.get(host)!.then((why) => {
      if (!why) return cdp.send('Fetch.continueRequest', { requestId })
      if (!stopped.includes(why)) stopped.push(why)
      return cdp.send('Fetch.failRequest', { requestId, errorReason: 'AccessDenied' })
    }).catch(() => {})
  })
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  return stopped
}

/** The browser's DevTools WebSocket, from its HTTP endpoint; the host is the one we reached, not what it says. */
export async function connect(browserUrl: string, signal: AbortSignal) {
  const base = new URL(browserUrl)
  // Chrome answers DevTools requests only for an IP address or localhost in Host (against DNS rebinding): a
  // name such as chrome:9222 (a container beside Opklar) is looked up and reached by its address.
  if (!isIP(base.hostname.replace(/^\[|\]$/g, '')) && base.hostname !== 'localhost') {
    const { address, family } = await lookup(base.hostname)
    base.hostname = family === 6 ? `[${address}]` : address
  }
  const version = (await (await fetch(new URL('/json/version', base), { signal })).json()) as { webSocketDebuggerUrl: string }
  const ws = new URL(version.webSocketDebuggerUrl)
  ws.host = base.host
  ws.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(ws)
  await new Promise<void>((ok, no) => {
    socket.addEventListener('open', () => ok(), { once: true })
    socket.addEventListener('error', () => no(new Error(`could not reach the browser at ${browserUrl}`)), { once: true })
  })
  return socket
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Runs one browser check. Never throws: a failure is a result with the reason, and a screenshot when there is a page. */
export async function browserCheck(browserUrl: string | undefined, spec: BrowserSpec, secrets: Record<string, string> = {}): Promise<BrowserResult> {
  // Secrets fill {{secret.name}}; their values never appear in what is reported.
  const hidden = Object.values(secrets).filter((v) => v.length >= 4)
  const masked = (text: string) => hidden.reduce((t, v) => t.split(v).join('••••••'), text)
  const actions: ActionResult[] = []
  const start = performance.now()
  const deadline = Date.now() + spec.timeout_ms
  const result = (ok: boolean, status: number, error: string, timings: BrowserTimings | null = null, screenshot: string | null = null): BrowserResult => ({
    ok,
    status,
    duration_ms: Math.round((performance.now() - start) * 10) / 10,
    error: masked(error),
    cert_expires_at: null,
    timings,
    screenshot,
    ...(spec.actions?.length ? { actions: actions.map((a) => ({ ...a, error: masked(a.error) })) } : {}),
  })
  if (!browserUrl) return result(false, 0, 'browser checks need a browser: set BROWSER_URL to a Chrome DevTools endpoint')
  let ws: WebSocket | undefined
  let target = ''
  let cdp: Cdp | undefined
  const counts = { console_errors: 0, failed_requests: 0 }
  let status = 0
  const vars = { ...secrets }
  // A tab in the background paints no frames, so its screenshot would wait for ever: brought forward first, and
  // given a few seconds at most, so a screenshot never holds a check up.
  const shot = async () => {
    const take = async () => {
      await cdp!.send('Page.bringToFront').catch(() => {})
      return cdp!.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })
    }
    try {
      const r = await Promise.race([take(), sleep(4000).then(() => ({}) as Record<string, unknown>)])
      return String(r.data ?? '') || null
    } catch {
      return null
    }
  }
  try {
    ws = await connect(browserUrl, AbortSignal.timeout(Math.max(1000, deadline - Date.now())))
    cdp = new Cdp(ws)
    target = String((await cdp.send('Target.createTarget', { url: 'about:blank' }, false)).targetId)
    cdp.session = String((await cdp.send('Target.attachToTarget', { targetId: target, flatten: true }, false)).sessionId)
    let mainRequest = ''
    cdp.on('Network.requestWillBeSent', (p) => {
      if (!mainRequest && p.type === 'Document') mainRequest = String(p.requestId)
    })
    cdp.on('Network.responseReceived', (p) => {
      if (p.requestId === mainRequest) status = Number((p.response as { status: number }).status)
    })
    cdp.on('Network.loadingFailed', (p) => {
      if (!p.canceled) counts.failed_requests++
    })
    cdp.on('Runtime.exceptionThrown', () => counts.console_errors++)
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') counts.console_errors++
    })
    // Each navigation's load, for the first page and for any a journey goes to.
    const waiting: (() => void)[] = []
    cdp.on('Page.loadEventFired', () => {
      for (const w of waiting.splice(0)) w()
    })
    const nextLoad = () => new Promise<void>((ok) => waiting.push(ok))
    const loaded = nextLoad()
    await Promise.all([cdp.send('Page.enable'), cdp.send('Network.enable'), cdp.send('Runtime.enable')])
    const stopped = await guardRequests(cdp)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    // Largest paint, buffered: read after load.
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__lcp=null;window.__cls=0;try{new PerformanceObserver(l=>{const e=l.getEntries();if(e.length)window.__lcp=e[e.length-1].startTime}).observe({type:"largest-contentful-paint",buffered:true});new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)window.__cls+=e.value}).observe({type:"layout-shift",buffered:true})}catch(e){}' })
    const nav = (await cdp.send('Page.navigate', { url: spec.url })) as { errorText?: string }
    if (nav.errorText) return result(false, 0, stopped[0] ?? `could not load the page: ${nav.errorText}`)
    const remaining = () => deadline - Date.now()
    const timedOut = await Promise.race([loaded.then(() => false), sleep(Math.max(0, remaining())).then(() => true)])
    const timings = async (): Promise<BrowserTimings> => {
      const t = await cdp!.evaluate<{ ttfb: number; dom: number; load: number; lcp: number | null; cls: number | null } | null>(
        `(() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { ttfb: n.responseStart, dom: n.domContentLoadedEventEnd, load: n.loadEventEnd || performance.now(), lcp: window.__lcp, cls: typeof window.__cls === 'number' ? window.__cls : null } : null })()`,
      ).catch(() => null)
      const r = (v: number | null | undefined) => (v == null || !Number.isFinite(v) || v <= 0 ? null : Math.round(v))
      return { ttfb_ms: r(t?.ttfb), dom_ms: r(t?.dom), load_ms: r(t?.load), lcp_ms: r(t?.lcp), cls: t?.cls == null || !Number.isFinite(t.cls) ? null : Math.round(t.cls * 1000) / 1000, ...counts }
    }
    // Awaited where it is returned: unawaited, `finally` would close the page while it is still being read.
    const fail = async (why: string) => result(false, status, why, await timings(), await shot())
    if (timedOut) return await fail(`the page did not finish loading in ${spec.timeout_ms} ms`)
    if (status && !statusAccepted(status, spec.expect_status)) return await fail(`status ${status}, expected ${spec.expect_status}`)
    if (spec.wait_for) {
      let found = false
      while (!found && remaining() > 0) {
        found = await cdp.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(spec.wait_for)})`).catch(() => false)
        if (!found) await sleep(200)
      }
      if (!found) return await fail(`${spec.wait_for} did not appear in ${spec.timeout_ms} ms`)
    }
    if (spec.text_contains && !(await cdp.evaluate<boolean>(`(document.body?.innerText ?? '').includes(${JSON.stringify(spec.text_contains)})`))) return await fail(`the page does not show “${spec.text_contains}”`)
    const t = await timings()
    if (spec.max_load_ms && t.load_ms !== null && t.load_ms > spec.max_load_ms) return result(false, status, `the page took ${t.load_ms} ms to load, over ${spec.max_load_ms} ms`, t, await shot())
    for (const [i, a] of (spec.actions ?? []).entries()) {
      const started = performance.now()
      const target = a.action === 'goto' || a.action === 'expect_text' || a.action === 'wait_ms' || a.action === 'press' ? (a.value ?? '') : (a.selector ?? '')
      const r: ActionResult = { action: a.action, target: masked(target), ok: false, duration_ms: 0, error: '' }
      actions.push(r)
      try {
        await act(cdp, a, vars, remaining, nextLoad)
        r.ok = true
      } catch (err) {
        r.error = (err as Error).message
      }
      r.duration_ms = Math.round(performance.now() - started)
      if (!r.ok) return result(false, status, `action ${i + 1} (${a.action}${target ? ` ${masked(target)}` : ''}): ${r.error}`, await timings(), await shot())
    }
    // Read again at the end: layout shift and the largest paint keep growing after load, through the journey.
    return result(true, status, '', await timings())
  } catch (err) {
    return result(false, status, (err as Error).message, null, cdp?.session ? await shot() : null)
  } finally {
    if (cdp && target) await cdp.send('Target.closeTarget', { targetId: target }, false).catch(() => {})
    ws?.close()
  }
}

/** Waits for an element, within the time left; its centre, once it is there and has a size. */
async function element(cdp: Cdp, selector: string, remaining: () => number) {
  const find = `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return r.width && r.height ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null })()`
  for (;;) {
    const at = await cdp.evaluate<{ x: number; y: number } | null>(find).catch(() => null)
    if (at) return at
    if (remaining() <= 0) throw new Error(`${selector} did not appear`)
    await sleep(150)
  }
}

const KEYS: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
}

/** One action, as a person would do it: real mouse and keyboard events, so frameworks see what they expect. */
async function act(cdp: Cdp, a: Action, vars: Record<string, string>, remaining: () => number, nextLoad: () => Promise<void>) {
  const value = fill(a.value ?? '', vars)
  switch (a.action) {
    case 'goto': {
      const load = nextLoad()
      const nav = (await cdp.send('Page.navigate', { url: value })) as { errorText?: string }
      if (nav.errorText) throw new Error(`could not load: ${nav.errorText}`)
      const late = await Promise.race([load.then(() => false), sleep(Math.max(0, remaining())).then(() => true)])
      if (late) throw new Error('the page did not finish loading in time')
      return
    }
    case 'click': {
      const { x, y } = await element(cdp, a.selector ?? '', remaining)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
        await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
      return
    }
    case 'type': {
      await element(cdp, a.selector ?? '', remaining)
      await cdp.evaluate(`document.querySelector(${JSON.stringify(a.selector ?? '')}).focus()`)
      await cdp.send('Input.insertText', { text: value })
      return
    }
    case 'press': {
      const key = KEYS[value]
      if (!key) throw new Error(`unknown key ${value}: Enter, Tab or Escape`)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: value, code: key.code, windowsVirtualKeyCode: key.keyCode, ...(key.text ? { text: key.text } : {}) })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code: key.code, windowsVirtualKeyCode: key.keyCode })
      return
    }
    case 'wait_for':
      await element(cdp, a.selector ?? '', remaining)
      return
    case 'expect_text': {
      for (;;) {
        if (await cdp.evaluate<boolean>(`(document.body?.innerText ?? '').includes(${JSON.stringify(value)})`).catch(() => false)) return
        if (remaining() <= 0) throw new Error(`the page does not show “${value}”`)
        await sleep(150)
      }
    }
    case 'wait_ms':
      await sleep(Math.min(Number(value) || 0, 10_000, Math.max(0, remaining())))
      return
  }
}
