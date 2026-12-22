import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { statusAccepted } from './probe.ts'

// A browser check: a real Chrome (reached over its DevTools protocol at BROWSER_URL) loads the page, waits for
// what must be there, and reports how long it took, what broke, and a screenshot when it fails. No browser is
// bundled with Oriel: run one beside it (a headless Chrome container) and point BROWSER_URL at it.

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
}
export type BrowserTimings = { ttfb_ms: number | null; dom_ms: number | null; load_ms: number | null; lcp_ms: number | null; console_errors: number; failed_requests: number }
export type BrowserResult = { ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at: null; timings: BrowserTimings | null; screenshot: string | null }

type Message = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string }; sessionId?: string }

/** A DevTools connection: commands with replies, and events, for one page session. */
class Cdp {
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

/** The browser's DevTools WebSocket, from its HTTP endpoint; the host is the one we reached, not what it says. */
async function connect(browserUrl: string, signal: AbortSignal) {
  const base = new URL(browserUrl)
  // Chrome answers DevTools requests only for an IP address or localhost in Host (against DNS rebinding): a
  // name such as chrome:9222 (a container beside Oriel) is looked up and reached by its address.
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
export async function browserCheck(browserUrl: string | undefined, spec: BrowserSpec): Promise<BrowserResult> {
  const start = performance.now()
  const deadline = Date.now() + spec.timeout_ms
  const result = (ok: boolean, status: number, error: string, timings: BrowserTimings | null = null, screenshot: string | null = null): BrowserResult => ({
    ok,
    status,
    duration_ms: Math.round((performance.now() - start) * 10) / 10,
    error,
    cert_expires_at: null,
    timings,
    screenshot,
  })
  if (!browserUrl) return result(false, 0, 'browser checks need a browser: set BROWSER_URL to a Chrome DevTools endpoint')
  let ws: WebSocket | undefined
  let target = ''
  let cdp: Cdp | undefined
  const counts = { console_errors: 0, failed_requests: 0 }
  let status = 0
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
    const loaded = new Promise<void>((ok) => cdp!.on('Page.loadEventFired', () => ok()))
    await Promise.all([cdp.send('Page.enable'), cdp.send('Network.enable'), cdp.send('Runtime.enable')])
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    // Largest paint, buffered: read after load.
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__lcp=null;try{new PerformanceObserver(l=>{const e=l.getEntries();if(e.length)window.__lcp=e[e.length-1].startTime}).observe({type:"largest-contentful-paint",buffered:true})}catch(e){}' })
    const nav = (await cdp.send('Page.navigate', { url: spec.url })) as { errorText?: string }
    if (nav.errorText) return result(false, 0, `could not load the page: ${nav.errorText}`)
    const remaining = () => deadline - Date.now()
    const timedOut = await Promise.race([loaded.then(() => false), sleep(Math.max(0, remaining())).then(() => true)])
    const timings = async (): Promise<BrowserTimings> => {
      const t = await cdp!.evaluate<{ ttfb: number; dom: number; load: number; lcp: number | null } | null>(
        `(() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { ttfb: n.responseStart, dom: n.domContentLoadedEventEnd, load: n.loadEventEnd || performance.now(), lcp: window.__lcp } : null })()`,
      ).catch(() => null)
      const r = (v: number | null | undefined) => (v == null || !Number.isFinite(v) || v <= 0 ? null : Math.round(v))
      return { ttfb_ms: r(t?.ttfb), dom_ms: r(t?.dom), load_ms: r(t?.load), lcp_ms: r(t?.lcp), ...counts }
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
    return result(true, status, '', t)
  } catch (err) {
    return result(false, status, (err as Error).message, null, cdp?.session ? await shot() : null)
  } finally {
    if (cdp && target) await cdp.send('Target.closeTarget', { targetId: target }, false).catch(() => {})
    ws?.close()
  }
}
