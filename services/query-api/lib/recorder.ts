// Recording a browser journey: a person clicks and types on a picture of the page (Opklar's headless Chrome,
// screencast), their input goes to the real page, and each step is written down as a journey action with a
// selector that finds the same element next time.
import type { Action } from './browser-check.ts'
import { Cdp, connect, guardRequests } from './browser-check.ts'

export const VIEWPORT = { width: 1280, height: 800 }
/** What a password field's typing is recorded as. */
export const PASSWORD = '{{secret.password}}'

/**
 * Runs in the page: a CSS selector for an element that finds it alone, preferring what survives redesigns:
 * an id, a test id, a form field's name, an accessible label; else a short structural path.
 */
export const SELECTOR_SCRIPT = `(el) => {
  const esc = (s) => CSS.escape(s)
  const unique = (sel) => { try { return document.querySelectorAll(sel).length === 1 && document.querySelector(sel) === el } catch { return false } }
  const pick = (e) => {
    if (e.id && !/^\\d|[0-9a-f]{8,}|:r\\d/.test(e.id) && unique('#' + esc(e.id))) return '#' + esc(e.id)
    for (const a of ['data-testid', 'data-test', 'data-qa', 'data-cy', 'name', 'aria-label', 'placeholder'])
      if (e.getAttribute(a)) { const s = e.tagName.toLowerCase() + '[' + a + '="' + e.getAttribute(a).replace(/"/g, '\\\\"') + '"]'; if (unique(s)) return s }
    if (e.tagName === 'A' && e.getAttribute('href') && !e.getAttribute('href').startsWith('javascript')) { const s = 'a[href="' + e.getAttribute('href').replace(/"/g, '\\\\"') + '"]'; if (unique(s)) return s }
    if (e.tagName === 'BUTTON' && e.type === 'submit' && unique('button[type="submit"]')) return 'button[type="submit"]'
    return null
  }
  // A click lands on the innermost element (a span in a button): the clickable one is what is meant.
  let target = el.closest('a,button,input,select,textarea,label,[role=button],[role=link],[onclick]') || el
  el = target
  const own = pick(el)
  if (own) return own
  // Else a path from the nearest ancestor that has a selector of its own (or the body), by position.
  const parts = []
  let e = el
  while (e && e !== document.body && parts.length < 6) {
    const anchor = e !== el ? pick(e) : null
    if (anchor) { parts.unshift(anchor); break }
    const same = [...e.parentElement.children].filter((c) => c.tagName === e.tagName)
    parts.unshift(e.tagName.toLowerCase() + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(e) + 1) + ')' : ''))
    e = e.parentElement
    const s = parts.join(' > ')
    if (unique(s)) return s
  }
  const s = parts.join(' > ')
  return unique(s) ? s : (unique('body > ' + s) ? 'body > ' + s : s)
}`

/** Adds what a person did to the journey so far: typing into the same field grows one action, not one per key. */
export function record(actions: Action[], next: Action): Action[] {
  const last = actions.at(-1)
  if (next.action === 'type' && last?.action === 'type' && last.selector === next.selector) return [...actions.slice(0, -1), { ...last, value: (last.value ?? '') + (next.value ?? '') }]
  return [...actions, next]
}

/** Backspace while typing takes the last character back off the action being typed. */
export function backspace(actions: Action[]): Action[] {
  const last = actions.at(-1)
  if (last?.action !== 'type' || !last.value) return actions
  return [...actions.slice(0, -1), { ...last, value: last.value.slice(0, -1) }]
}

const KEYS: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
}

/** One recording: a page in the browser, its latest frame, and the journey written so far. */
export class Recording {
  readonly cdp: Cdp
  private readonly ws: WebSocket
  private readonly target: string
  frame: Buffer | null = null
  actions: Action[] = []
  url = ''
  lastUsed = Date.now()

  private constructor(ws: WebSocket, cdp: Cdp, target: string) {
    this.ws = ws
    this.cdp = cdp
    this.target = target
  }

  static async start(browserUrl: string, url: string) {
    const ws = await connect(browserUrl, AbortSignal.timeout(10_000))
    const cdp = new Cdp(ws)
    const target = String((await cdp.send('Target.createTarget', { url: 'about:blank' }, false)).targetId)
    cdp.session = String((await cdp.send('Target.attachToTarget', { targetId: target, flatten: true }, false)).sessionId)
    const r = new Recording(ws, cdp, target)
    cdp.on('Page.screencastFrame', (p) => {
      r.frame = Buffer.from(String(p.data), 'base64')
      void cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {})
    })
    cdp.on('Page.frameNavigated', (p) => {
      const frame = p.frame as { parentId?: string; url: string }
      if (!frame.parentId) r.url = frame.url
    })
    await cdp.send('Page.enable')
    // The server's browser, shown live: kept off addresses closed to checks, as a check's page is.
    await guardRequests(cdp)
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 1, mobile: false })
    await cdp.send('Page.bringToFront').catch(() => {})
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: VIEWPORT.width, maxHeight: VIEWPORT.height })
    await cdp.send('Page.navigate', { url })
    return r
  }

  /** The selector of what is at a point, or of the focused element. */
  private async selectorAt(where: { x: number; y: number } | 'focused') {
    const el = where === 'focused' ? 'document.activeElement' : `document.elementFromPoint(${where.x}, ${where.y})`
    return this.cdp.evaluate<string | null>(`(() => { const el = ${el}; return el && el !== document.body ? (${SELECTOR_SCRIPT})(el) : null })()`)
  }

  async click(x: number, y: number) {
    this.lastUsed = Date.now()
    const selector = await this.selectorAt({ x, y })
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await this.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
    if (selector) this.actions = record(this.actions, { action: 'click', selector })
  }

  /**
   * Typing. Into a password field it is written down as {{secret.password}}, never as typed: the password goes in
   * Settings, Secrets, and the check never holds it in the clear.
   */
  async type(text: string) {
    this.lastUsed = Date.now()
    const selector = await this.selectorAt('focused')
    const password = await this.cdp.evaluate<boolean>(`document.activeElement?.type === 'password'`).catch(() => false)
    await this.cdp.send('Input.insertText', { text })
    if (!selector) return
    const last = this.actions.at(-1)
    if (password) {
      if (!(last?.action === 'type' && last.selector === selector)) this.actions = [...this.actions, { action: 'type', selector, value: PASSWORD }]
    } else this.actions = record(this.actions, { action: 'type', selector, value: text })
  }

  async key(key: string) {
    this.lastUsed = Date.now()
    const k = KEYS[key]
    if (!k) throw new Error(`unknown key ${key}`)
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: k.code, windowsVirtualKeyCode: k.keyCode, ...(k.text ? { text: k.text } : {}) })
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: k.code, windowsVirtualKeyCode: k.keyCode })
    // Backspace in a password field changes nothing written down: it holds {{secret.password}}.
    const last = this.actions.at(-1)
    this.actions = key === 'Backspace' ? (last?.value === PASSWORD ? this.actions : backspace(this.actions)) : record(this.actions, { action: 'press', value: key })
  }

  async scroll(deltaY: number) {
    this.lastUsed = Date.now()
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: VIEWPORT.width / 2, y: VIEWPORT.height / 2, deltaX: 0, deltaY })
  }

  /** What the person says must be on the page at this point. */
  expect(text: string) {
    this.lastUsed = Date.now()
    this.actions = record(this.actions, { action: 'expect_text', value: text })
  }

  async goto(url: string) {
    this.lastUsed = Date.now()
    await this.cdp.send('Page.navigate', { url })
    this.actions = record(this.actions, { action: 'goto', value: url })
  }

  async close() {
    await this.cdp.send('Target.closeTarget', { targetId: this.target }, false).catch(() => {})
    this.ws.close()
  }
}
