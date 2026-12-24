// Against a real Chrome when one is installed (CHROME, or the usual macOS path); skipped where there is none.
import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { browserCheck, type BrowserSpec } from './browser-check.ts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const skip = !existsSync(CHROME) && 'no Chrome here'
let chrome: ChildProcess | undefined
let browserUrl = ''
let site = ''

const pages: Record<string, [number, string]> = {
  '/': [200, '<title>Shop</title><body><h1>Shop</h1><script>setTimeout(() => { const b = document.createElement("button"); b.id = "buy"; b.textContent = "Buy now"; document.body.append(b) }, 300)</script>'],
  '/broken': [500, '<h1>Something went wrong</h1>'],
  '/noisy': [200, '<body>Hello<script>console.error("boom"); fetch("/missing.json")</script><img src="http://127.0.0.1:1/x.png"></body>'],
  // Content pushed down after it is shown: a layout shift.
  '/shifty': [200, '<body style="margin:0"><p style="font-size:40px">Prices</p><p style="font-size:40px">Basket</p><script>setTimeout(() => { const d = document.createElement("div"); d.style.height = "300px"; document.body.prepend(d) }, 300)</script></body>'],
  '/slow': [200, '<body>Slow<img src="/slow.png"></body>'],
  // A sign-in form, handled in the page as a framework would: a click or Enter submits; the right password leads on.
  '/login': [200, '<body><input id="user"><input id="pass" type="password"><button id="go">Sign in</button><p id="msg"></p><script>const go = () => { if (document.getElementById("pass").value === "hunter2!") location.href = "/home?u=" + encodeURIComponent(document.getElementById("user").value); else document.getElementById("msg").textContent = "Wrong password" }; document.getElementById("go").addEventListener("click", go); document.getElementById("pass").addEventListener("keydown", (e) => { if (e.key === "Enter") go() })</script></body>'],
}
const server = createServer((req, res) => {
  if (req.url === '/slow.png') return setTimeout(() => res.writeHead(200, { 'content-type': 'image/png' }).end(), 1200)
  if (req.url?.startsWith('/home?u=')) return res.writeHead(200, { 'content-type': 'text/html' }).end(`<h1>Welcome, ${decodeURIComponent(req.url.slice(8)).replace(/[<&]/g, '')}</h1>`)
  const [status, html] = pages[req.url ?? ''] ?? [404, 'not found']
  res.writeHead(status, { 'content-type': 'text/html' }).end(html)
})

const profile = skip ? '' : mkdtempSync(join(tmpdir(), 'opklar-bc-'))
before(async () => {
  if (skip) return
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const port = 9600 + Math.floor(Math.random() * 300)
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

const spec = (path: string, over: Partial<BrowserSpec> = {}): BrowserSpec => ({ url: `${site}${path}`, timeout_ms: 8000, expect_status: '2xx', wait_for: '', text_contains: '', max_load_ms: 0, ...over })

test('a page that loads, with what must appear: passes, with its timings', { skip }, async () => {
  const r = await browserCheck(browserUrl, spec('/', { wait_for: '#buy', text_contains: 'Buy now' }))
  assert.equal(r.error, '')
  assert.deepEqual([r.ok, r.status, r.screenshot], [true, 200, null])
  assert.ok(r.timings!.load_ms! >= 0 && r.timings!.ttfb_ms !== null)
  assert.equal(r.timings!.console_errors, 0)
})

test('failures: status, a missing element or text, a slow load; each with a screenshot', { skip }, async () => {
  const broken = await browserCheck(browserUrl, spec('/broken'))
  assert.deepEqual([broken.ok, broken.error], [false, 'status 500, expected 2xx'])
  assert.ok(broken.screenshot!.length > 1000)
  const missing = await browserCheck(browserUrl, spec('/', { wait_for: '#checkout', timeout_ms: 2000 }))
  assert.equal(missing.error, '#checkout did not appear in 2000 ms')
  const text = await browserCheck(browserUrl, spec('/', { text_contains: 'Sold out' }))
  assert.equal(text.error, 'the page does not show “Sold out”')
  const slow = await browserCheck(browserUrl, spec('/slow', { max_load_ms: 500 }))
  assert.match(slow.error, /^the page took \d+ ms to load, over 500 ms$/)
})

test('console errors and failed requests are counted; no browser, or a wrong one, says so', { skip }, async () => {
  const noisy = await browserCheck(browserUrl, spec('/noisy'))
  assert.equal(noisy.ok, true)
  assert.ok(noisy.timings!.console_errors >= 1, `console errors: ${noisy.timings!.console_errors}`)
  assert.ok(noisy.timings!.failed_requests >= 1, `failed requests: ${noisy.timings!.failed_requests}`)
  assert.match((await browserCheck(undefined, spec('/'))).error, /set BROWSER_URL/)
  assert.equal((await browserCheck(`http://127.0.0.1:1`, spec('/'))).ok, false)
})

test('a journey: typing (a secret too), a click, a key, and what the next page shows', { skip }, async () => {
  const secret = { 'secret.pw': 'hunter2!' }
  const signIn = (password: string, submit: 'click' | 'press') =>
    browserCheck(
      browserUrl,
      spec('/login', {
        actions: [
          { action: 'type', selector: '#user', value: 'ann' },
          { action: 'type', selector: '#pass', value: password },
          submit === 'click' ? { action: 'click', selector: '#go' } : { action: 'press', value: 'Enter' },
          { action: 'expect_text', value: 'Welcome, ann' },
        ],
        timeout_ms: 5000,
      }),
      secret,
    )
  const ok = await signIn('{{secret.pw}}', 'click')
  assert.equal(ok.error, '')
  assert.deepEqual(ok.actions!.map((a) => [a.action, a.ok]), [['type', true], ['type', true], ['click', true], ['expect_text', true]])
  assert.equal((await signIn('{{secret.pw}}', 'press')).ok, true)
  // The wrong password: the journey stops where the page did not show what it should, with a screenshot.
  const wrong = await signIn('nope', 'click')
  assert.equal(wrong.error, 'action 4 (expect_text Welcome, ann): the page does not show “Welcome, ann”')
  assert.ok(wrong.screenshot)
  // A secret typed and then shown by the page is masked in the report.
  const shown = await browserCheck(browserUrl, spec('/', { actions: [{ action: 'expect_text', value: 'shop {{secret.pw}}' }], timeout_ms: 1500 }), secret)
  // The action is shown as written ({{secret.pw}}); the value it stood for is masked.
  assert.equal(shown.error, 'action 1 (expect_text shop {{secret.pw}}): the page does not show “shop ••••••”')
  const gone = await browserCheck(browserUrl, spec('/', { actions: [{ action: 'goto', value: `${site}/broken` }, { action: 'click', selector: '#nowhere' }], timeout_ms: 2500 }))
  assert.equal(gone.error, 'action 2 (click #nowhere): #nowhere did not appear')
})

test('layout shift is measured: content pushed down counts, a steady page does not', { skip }, async () => {
  const shifty = await browserCheck(browserUrl, spec('/shifty', { actions: [{ action: 'wait_ms', value: '600' }] }))
  assert.equal(shifty.ok, true)
  assert.ok((shifty.timings!.cls ?? 0) > 0.05, `cls ${shifty.timings!.cls}`)
  const steady = await browserCheck(browserUrl, spec('/', { wait_for: '#buy' }))
  assert.ok((steady.timings!.cls ?? 0) < 0.05, `cls ${steady.timings!.cls}`)
})

test('a page cannot reach the cloud metadata address, as the page or as anything it loads', { skip }, async () => {
  const r = await browserCheck(browserUrl, { ...spec('/'), url: 'http://169.254.169.254/latest/meta-data/' })
  assert.equal(r.ok, false)
  assert.match(r.error, /not allowed: 169\.254\.169\.254 is a link-local address/)
})
