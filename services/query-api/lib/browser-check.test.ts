// Against a real Chrome when one is installed (CHROME, or the usual macOS path); skipped where there is none.
import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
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
  '/slow': [200, '<body>Slow<img src="/slow.png"></body>'],
}
const server = createServer((req, res) => {
  if (req.url === '/slow.png') return setTimeout(() => res.writeHead(200, { 'content-type': 'image/png' }).end(), 1200)
  const [status, html] = pages[req.url ?? ''] ?? [404, 'not found']
  res.writeHead(status, { 'content-type': 'text/html' }).end(html)
})

before(async () => {
  if (skip) return
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const port = 9600 + Math.floor(Math.random() * 300)
  chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'oriel-bc-'))}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
  browserUrl = `http://127.0.0.1:${port}`
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${browserUrl}/json/version`).then((r) => r.ok, () => false)) break
    await new Promise((r) => setTimeout(r, 200))
  }
})
after(() => {
  chrome?.kill()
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
