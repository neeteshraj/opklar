// Recording against a real Chrome when one is installed; the bookkeeping on its own everywhere.
import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { browserCheck } from './browser-check.ts'
import { backspace, Recording, record, SELECTOR_SCRIPT } from './recorder.ts'

test('typing into one field is one action; backspace takes back off it', () => {
  let a = record([], { action: 'click', selector: '#user' })
  a = record(a, { action: 'type', selector: '#user', value: 'an' })
  a = record(a, { action: 'type', selector: '#user', value: 'nx' })
  a = backspace(a)
  a = record(a, { action: 'type', selector: '#pass', value: 'p' })
  assert.deepEqual(a, [
    { action: 'click', selector: '#user' },
    { action: 'type', selector: '#user', value: 'ann' },
    { action: 'type', selector: '#pass', value: 'p' },
  ])
  assert.deepEqual(backspace([{ action: 'click', selector: '#x' }]), [{ action: 'click', selector: '#x' }])
})

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const skip = !existsSync(CHROME) && 'no Chrome here'
let chrome: ChildProcess | undefined
let browserUrl = ''
let site = ''
const PAGES: Record<string, string> = {
  '/login':
    '<body><form onsubmit="return false"><input id="user"><input id="pass" type="password"><button id="go">Sign in</button></form><script>const go = () => { if (document.getElementById("pass").value === "hunter2!") location.href = "/home?u=" + encodeURIComponent(document.getElementById("user").value) }; document.getElementById("go").addEventListener("click", go)</script></body>',
  '/kinds':
    '<body><button id="save">Save</button><button data-testid="buy">Buy</button><input name="email"><button aria-label="Close">x</button><a href="/cart"><span>Cart</span></a><div id="a1b2c3d4e5"><button>Generated id</button></div><ul><li>one</li><li><button>Second</button></li></ul></body>',
}
const server = createServer((req, res) => {
  if (req.url?.startsWith('/home?u=')) return res.writeHead(200, { 'content-type': 'text/html' }).end(`<h1>Welcome, ${decodeURIComponent(req.url.slice(8)).replace(/[<&]/g, '')}</h1>`)
  res.writeHead(PAGES[req.url ?? ''] ? 200 : 404, { 'content-type': 'text/html' }).end(PAGES[req.url ?? ''] ?? 'not found')
})
const profile = skip ? '' : mkdtempSync(join(tmpdir(), 'opklar-bc-'))
before(async () => {
  if (skip) return
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const port = 9900 + Math.floor(Math.random() * 80)
  chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
  browserUrl = `http://127.0.0.1:${port}`
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${browserUrl}/json/version`).then((r) => r.ok, () => false)) break
    await new Promise((r) => setTimeout(r, 200))
  }
})
after(async () => {
  if (!chrome) return
  // Chrome writes to its profile until it has gone.
  const gone = new Promise((done) => chrome!.once('exit', done))
  chrome.kill()
  await gone
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  server.close()
})

const waitFor = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 50 && !(await check()); i++) await new Promise((r) => setTimeout(r, 100))
}

test('selectors: ids, test ids, names, labels and links first; a span means its link; generated ids passed over', { skip }, async () => {
  const r = await Recording.start(browserUrl, `${site}/kinds`)
  try {
    await waitFor(() => r.cdp.evaluate<boolean>('!!document.querySelector("ul")').catch(() => false))
    const of = (js: string) => r.cdp.evaluate<string>(`(${SELECTOR_SCRIPT})(${js})`)
    assert.equal(await of('document.querySelector("#save")'), '#save')
    assert.equal(await of('document.querySelector("[data-testid=buy]")'), 'button[data-testid="buy"]')
    assert.equal(await of('document.querySelector("input")'), 'input[name="email"]')
    assert.equal(await of('document.querySelector("[aria-label]")'), 'button[aria-label="Close"]')
    assert.equal(await of('document.querySelector("a span")'), 'a[href="/cart"]')
    const generated = await of('document.querySelector("#a1b2c3d4e5 button")')
    assert.doesNotMatch(generated, /a1b2c3d4e5/)
    const nth = await of('document.querySelectorAll("li")[1].querySelector("button")')
    // Whatever it chose, it finds that one element and no other.
    for (const [sel, js] of [[generated, '#a1b2c3d4e5 button'], [nth, 'li:nth-of-type(2) button']] as const)
      assert.equal(await r.cdp.evaluate<boolean>(`document.querySelectorAll(${JSON.stringify(sel)}).length === 1 && document.querySelector(${JSON.stringify(sel)}) === document.querySelector(${JSON.stringify(js)})`), true, sel)
  } finally {
    await r.close()
  }
})

test('recording a sign-in by clicking and typing, then replaying it as a browser check', { skip }, async () => {
  const r = await Recording.start(browserUrl, `${site}/login`)
  try {
    await waitFor(() => r.cdp.evaluate<boolean>('!!document.querySelector("#go")').catch(() => false))
    const centre = (sel: string) => r.cdp.evaluate<{ x: number; y: number }>(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
    let p = await centre('#user')
    await r.click(p.x, p.y)
    for (const ch of 'annx') await r.type(ch)
    await r.key('Backspace')
    p = await centre('#pass')
    await r.click(p.x, p.y)
    await r.type('hunter2!')
    p = await centre('#go')
    await r.click(p.x, p.y)
    await waitFor(() => r.cdp.evaluate<boolean>('document.body.innerText.includes("Welcome")').catch(() => false))
    r.expect('Welcome, ann')
    assert.deepEqual(r.actions, [
      { action: 'click', selector: '#user' },
      { action: 'type', selector: '#user', value: 'ann' },
      { action: 'click', selector: '#pass' },
      // The password field's typing is written down as the secret it should be, never as typed.
      { action: 'type', selector: '#pass', value: '{{secret.password}}' },
      { action: 'click', selector: '#go' },
      { action: 'expect_text', value: 'Welcome, ann' },
    ])
    assert.ok(r.frame && r.frame.length > 500, 'a frame of the page arrived')
    assert.match(r.url, /\/home\?u=ann$/)
    // The recording, replayed from the start, passes.
    const replay = await browserCheck(browserUrl, { url: `${site}/login`, timeout_ms: 6000, expect_status: '2xx', wait_for: '', text_contains: '', max_load_ms: 0, actions: r.actions }, { 'secret.password': 'hunter2!' })
    assert.equal(replay.error, '')
  } finally {
    await r.close()
  }
})
