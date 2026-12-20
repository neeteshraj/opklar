// Drives the console in headless Chrome over the DevTools protocol (no extra dependencies) and fails on any
// page error. Runs against a live stack: make up && make e2e. Skipped if no Chrome is installed.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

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
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(JSON.stringify(m.params.args))
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !m.params.entry.text.includes('401')) errors.push(m.params.entry.text)
    })
    const send = (method: string, params = {}) =>
      new Promise<any>((resolve, reject) => {
        const i = ++id
        pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
        ws.send(JSON.stringify({ id: i, method, params, sessionId }))
      })
    const evaluate = async (expression: string) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
    const until = async (expression: string, what: string) => {
      for (let i = 0; i < 50; i++) {
        if (await evaluate(expression)) return
        await sleep(100)
      }
      throw new Error(`timed out waiting for ${what}`)
    }

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
    for (const domain of ['Page', 'Runtime', 'Log']) await send(`${domain}.enable`)
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: 'http://localhost:8081/console/' })
    await until(`!!document.querySelector('input[name=key]')`, 'the sign-in form')
    assert.equal(await evaluate(`getComputedStyle(document.getElementById('nav')).display`), 'none')

    const signIn = (key: string) =>
      evaluate(`(() => { document.querySelector('input[name=key]').value = ${JSON.stringify(key)}; document.querySelector('form').requestSubmit() })()`)
    await signIn('wrong-key')
    await until(`!document.querySelector('.signin .notice').hidden`, 'the rejected-key message')
    await signIn('dev-query-key')
    await until(`document.getElementById('project').textContent === 'demo'`, 'sign-in')

    const pages: [string, string][] = [
      [`#/events?event=view_${run}&range=1h`, '.big-number'],
      [`#/events?event=view_${run}&measure=avg&property=ms&group=path&range=1h`, '.legend'],
      [`#/events?event=buy_${run}&measure=sum&property=amount&range=1h&where=amount:10`, '.big-number'],
      [`#/live?event=view_${run}`, 'tbody tr td.when'],
      ['#/experiments', `a[href="#/experiments/exp_console_${run}"]`],
      [`#/experiments/exp_console_${run}?metric=buy_${run}`, '.badge'],
      [`#/experiments/exp_console_${run}?metric=buy_${run}&split=a:90,b:10`, '.notice.warn'],
      ['#/dead-letters', 'h1'],
    ]
    for (const [hash, selector] of pages) {
      await evaluate(`location.hash = ${JSON.stringify(hash)}`)
      await until(`!!document.querySelector(${JSON.stringify(selector)}) || !!document.querySelector('.notice.error')`, hash)
      assert.equal(await evaluate(`document.querySelector('.notice.error')?.textContent ?? ''`), '', hash)
    }

    // Hovering the chart shows a tooltip with one row per series.
    await evaluate(`location.hash = ${JSON.stringify(`#/events?event=view_${run}&group=path&range=1h`)}`)
    await until(`!!document.querySelector('.legend')`, 'the grouped chart')
    const box = await evaluate(`(() => { const svg = document.querySelector('.chart svg'); svg.scrollIntoView({ block: 'center' }); const r = svg.getBoundingClientRect(); return { x: r.right - 40, y: r.top + r.height / 2 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
    await until(`!document.querySelector('.tooltip').hidden`, 'the tooltip')
    assert.ok((await evaluate(`document.querySelectorAll('.tooltip .row').length`)) >= 1)

    assert.deepEqual(errors, [])
    ws.close()
  } finally {
    chrome.kill()
    await sleep(200)
    rmSync(profile, { recursive: true, force: true })
  }
})
