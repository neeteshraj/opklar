// Drives the console in headless Chrome over the DevTools protocol (no extra dependencies) and fails on any
// page error or CSP violation. Runs against a live stack: make up && make e2e. Skipped if no Chrome is installed.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = 'http://localhost:8081/console'
const CHROME = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))

async function seed(run: string) {
  const now = Date.now()
  const events = []
  for (let p = 0; p < 40; p++) {
    const anon = `console_${run}_${p}`
    const at = (dt: number) => new Date(now - 600_000 + dt).toISOString()
    events.push({ event_name: '$exposure', anonymous_id: anon, experiment_id: `exp_console_${run}`, variant: p % 2 ? 'b' : 'a', timestamp: at(0) })
    events.push({ event_name: `view_${run}`, anonymous_id: anon, timestamp: at(1000), properties: { path: p % 3 ? '/a' : '/b', ms: 100 + p } })
    if (p % 4 === 0) events.push({ event_name: `buy_${run}`, anonymous_id: anon, timestamp: at(2000), properties: { amount: 10 } })
  }
  const res = await fetch('http://localhost:8080/v1/events/batch', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'dev-ingest-key' },
    body: JSON.stringify({ batch_id: crypto.randomUUID(), sent_at: new Date().toISOString(), events: events.map((e) => ({ event_id: crypto.randomUUID(), ...e })) }),
  })
  assert.equal(res.status, 202)
  // Wait until the worker has stored them.
  for (let i = 0; i < 100; i++) {
    const r = await fetch(`http://localhost:8081/v1/events/stats?event_name=buy_${run}`, { headers: { 'x-api-key': 'dev-query-key' } })
    if (((await r.json()) as any).rows?.[0]?.value === 10) return
    await sleep(200)
  }
  throw new Error('seed events were not stored')
}

test('console pages render without errors', { skip: !CHROME && 'no Chrome found (set CHROME)' }, async () => {
  const run = crypto.randomUUID().slice(0, 8)
  await seed(run)
  const profile = mkdtempSync(join(tmpdir(), 'splitstream-console-'))
  const port = 9300 + Math.floor(Math.random() * 600)
  const chrome = spawn(CHROME!, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-sandbox', 'about:blank'], { stdio: 'ignore' })
  try {
    let version: { webSocketDebuggerUrl: string } | undefined
    for (let i = 0; i < 100 && !version; i++) {
      await sleep(100)
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as any, () => undefined)
    }
    const ws = new WebSocket(version!.webSocketDebuggerUrl)
    await new Promise((resolve) => ws.addEventListener('open', resolve))
    const errors: string[] = []
    const pending = new Map<number, (m: any) => void>()
    let id = 0
    let sessionId: string | undefined
    ws.addEventListener('message', ({ data }) => {
      const m = JSON.parse(String(data))
      pending.get(m.id)?.(m)
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? 'exception')
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(JSON.stringify(m.params.args).slice(0, 300))
      // The wrong-key sign-in is expected to return 401; everything else logged as an error is a failure.
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !m.params.entry.text.includes('401')) errors.push(m.params.entry.text.slice(0, 300))
    })
    const send = (method: string, params = {}) =>
      new Promise<any>((resolve, reject) => {
        const i = ++id
        pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
        ws.send(JSON.stringify({ id: i, method, params, sessionId }))
      })
    const evaluate = async (expression: string) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
    const until = async (expression: string, what: string) => {
      for (let i = 0; i < 80; i++) {
        if (await evaluate(expression)) return
        await sleep(125)
      }
      throw new Error(`timed out waiting for ${what}`)
    }
    // React owns the input's value: set it the way a keystroke would.
    const type = (selector: string, text: string) =>
      evaluate(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
    for (const domain of ['Page', 'Runtime', 'Log']) await send(`${domain}.enable`)
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

    await send('Page.navigate', { url: `${BASE}/` })
    await until(`!!document.querySelector('#key')`, 'the sign-in form')
    await type('#key', 'wrong-key')
    await evaluate(`document.querySelector('form').requestSubmit()`)
    await until(`!!document.querySelector('#key-error')`, 'the rejected-key message')
    await type('#key', 'dev-query-key')
    await evaluate(`document.querySelector('form').requestSubmit()`)
    await until(`document.querySelector('[data-slot=sidebar-header]')?.textContent.includes('demo')`, 'the signed-in shell')

    const pages: [string, string][] = [
      ['/?range=24h', '.recharts-surface'],
      [`/events/?event=view_${run}&range=1h`, '.recharts-surface'],
      [`/events/?event=view_${run}&measure=avg&property=ms&group=path&range=1h`, '.recharts-surface'],
      [`/funnels/?steps=view_${run}&steps=buy_${run}&window=1h&span=7d`, 'ol[aria-label="Funnel steps"]'],
      [`/retention/?start=view_${run}&unit=day&periods=7`, 'table'],
      ['/experiments/', `a[href*="exp_console_${run}"]`],
      [`/experiments/view/?id=exp_console_${run}&metric=buy_${run}`, 'table tbody tr'],
      [`/experiments/view/?id=exp_console_${run}&metric=buy_${run}&split=a:90,b:10`, '[role=alert]'],
      [`/live/?event=view_${run}`, 'li button[aria-expanded]'],
      ['/dead-letters/', 'h1'],
    ]
    for (const [path, selector] of pages) {
      await send('Page.navigate', { url: `${BASE}${path}` })
      await until(`!!document.querySelector(${JSON.stringify(selector)})`, path)
      // The only alert allowed is the sample ratio warning the split asks for.
      const alerts = await evaluate(`[...document.querySelectorAll('[role=alert]')].map((e) => e.textContent)`)
      if (path.includes('split=')) assert.match(alerts.join(), /Sample ratio mismatch/)
      else assert.deepEqual(alerts, [], path)
    }

    // Funnel numbers on screen match the data: 40 viewed, 10 bought.
    await send('Page.navigate', { url: `${BASE}/funnels/?steps=view_${run}&steps=buy_${run}&window=1h&span=7d` })
    await until(`document.querySelector('ol[aria-label="Funnel steps"]')?.textContent.includes('25%')`, 'the funnel numbers')

    // Hovering a chart shows its tooltip.
    await send('Page.navigate', { url: `${BASE}/events/?event=view_${run}&range=1h` })
    await until(`!!document.querySelector('.recharts-surface')`, 'the chart')
    await sleep(800)
    const box = await evaluate(`(() => { const s = document.querySelector('.recharts-surface'); s.scrollIntoView({ block: 'center' }); const r = s.getBoundingClientRect(); return { x: r.right - 60, y: r.top + r.height / 2 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x - 5, y: box.y })
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
    await until(`getComputedStyle(document.querySelector('.recharts-tooltip-wrapper') ?? document.body).visibility === 'visible' && !!document.querySelector('.recharts-tooltip-wrapper')`, 'the tooltip')

    assert.deepEqual(errors, [])
    ws.close()
  } finally {
    chrome.kill()
    await sleep(200)
    rmSync(profile, { recursive: true, force: true })
  }
})
