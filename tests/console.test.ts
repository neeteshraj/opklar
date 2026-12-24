// Drives the console in headless Chrome over the DevTools protocol (no extra dependencies) and fails on any
// page error or CSP violation. Runs against a live stack: make up && make e2e. Skipped if no Chrome is installed.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { INGEST_URL, QUERY_URL } from './env.ts'

const BASE = `${QUERY_URL}/console`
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
    events.push({ event_name: `signup_${run}`, anonymous_id: anon, timestamp: at(0), properties: { plan: p % 2 ? 'pro' : 'free' } })
    events.push({ event_name: `view_${run}`, anonymous_id: anon, timestamp: at(1000), properties: { path: p % 3 ? '/a' : '/b', ms: 100 + p } })
    if (p % 4 === 0) events.push({ event_name: `buy_${run}`, anonymous_id: anon, timestamp: at(2000), properties: { amount: 10 } })
  }
  const res = await fetch(`${INGEST_URL}/v1/events/batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': keys.ingest },
    body: JSON.stringify({ batch_id: crypto.randomUUID(), sent_at: new Date().toISOString(), events: events.map((e) => ({ event_id: crypto.randomUUID(), ...e })) }),
  })
  assert.equal(res.status, 202)
  // Wait until the worker has stored them.
  for (let i = 0; i < 100; i++) {
    const r = await fetch(`${QUERY_URL}/v1/events/stats?event_name=buy_${run}`, { headers: { 'x-api-key': keys.query } })
    if (((await r.json()) as any).rows?.[0]?.value === 10) return
    await sleep(200)
  }
  throw new Error('seed events were not stored')
}

/** A short recorded visit: one page, a click, a console line and a failed request. Returns its session id. */
async function sendReplay(run: string, traceId: string) {
  const id = `s_${run}`.replace(/[^a-zA-Z0-9_-]/g, '')
  const map = { version: 3, sources: ['src/checkout.ts'], sourcesContent: ['export function pay(cart) {\n  const card = cart.card\n  return charge(card.token)\n}\n'], names: ['pay'], mappings: 'AAAAA,aAEE' }
  const put = await fetch(`${QUERY_URL}/v1/sourcemaps/r_${run}/app.js.map`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-api-key': keys.query }, body: JSON.stringify(map) })
  assert.ok(put.ok, `the source map was refused: ${put.status}`)
  const at = Date.now() - 60_000
  const text = (n: number, textContent: string) => ({ type: 3, id: n, textContent })
  const element = (n: number, tagName: string, childNodes: object[]) => ({ type: 2, id: n, tagName, attributes: {}, childNodes })
  const page = { type: 0, id: 1, childNodes: [element(2, 'html', [element(3, 'head', []), element(4, 'body', [element(5, 'h1', [text(6, 'Checkout')]), element(7, 'input', [])])])] }
  const note = (dt: number, tag: string, payload: object) => ({ type: 5, timestamp: at + dt, data: { tag, payload } })
  const body = {
    session_id: id, chunk: 0, started_at: at, ended_at: at + 5000, url: 'https://shop.test/checkout', user_id: `maya_${run}`, anonymous_id: `console_${run}_0`, clicks: 1, frustrations: [{ at: at + 1500, kind: 'rage', target: 'button#pay', text: 'Pay', url: 'https://shop.test/checkout' }],
    service: `web_${run}`, release: `r_${run}`,
    errors: [{ at: at + 3000, message: 'Uncaught TypeError: payment failed', type: 'TypeError', page: 'https://shop.test/checkout', stack: '    at a (https://shop.test/assets/app.js:1:14)\n    at b (https://shop.test/assets/app.js:1:1)' }],
    requests: [{ at: at + 2000, method: 'POST', url: 'https://shop.test/api/pay', status: 502, duration_ms: 120, trace_id: traceId }],
    events: [
      { type: 4, timestamp: at, data: { href: 'https://shop.test/checkout', width: 800, height: 600 } },
      { type: 2, timestamp: at + 1, data: { node: page, initialOffset: { top: 0, left: 0 } } },
      note(2, 'opklar.privacy', { masking: 'strict', text: 'all', mask: '', block: '', console: 'errors' }),
      // The visitor goes into the field.
      { type: 3, timestamp: at + 1000, data: { source: 2, type: 5, id: 7 } },
      note(1500, 'opklar.click', { target: 'button#pay', text: '' }),
      note(2500, 'opklar.console', { level: 'warn', message: 'retrying' }),
      note(5000, 'opklar.page', { href: 'https://shop.test/cart' }),
    ],
  }
  const res = await fetch(`${INGEST_URL}/v1/replay`, { method: 'POST', headers: { 'content-type': 'application/x-opklar-replay', 'x-api-key': keys.ingest }, body: gzipSync(JSON.stringify(body)) })
  assert.ok(res.ok, `the recording was refused: ${res.status}`)
  for (let i = 0; i < 50; i++) {
    if ((await fetch(`${QUERY_URL}/v1/replays/${id}`, { headers: { 'x-api-key': keys.query } })).ok) return id
    await sleep(200)
  }
  throw new Error('the recording was not stored')
}

/** A two-span trace across two services, sent as OTLP/JSON. Returns its id. */
async function sendTrace(run: string) {
  const traceId = crypto.randomUUID().replaceAll('-', '')
  const ns = (ms: number) => String(BigInt(Date.now() - 60_000 + ms) * 1_000_000n)
  const span = (service: string, spanId: string, parent: string, name: string, start: number, end: number, error = false) => ({
    resource: { attributes: [{ key: 'service.name', value: { stringValue: service } }] },
    scopeSpans: [{ spans: [{ traceId, spanId, parentSpanId: parent, name, kind: 2, startTimeUnixNano: ns(start), endTimeUnixNano: ns(end), status: { code: error ? 2 : 1 },
      events: error ? [{ timeUnixNano: ns(end - 5), name: 'exception', attributes: [{ key: 'exception.type', value: { stringValue: 'ItemsUnavailable' } }, { key: 'exception.message', value: { stringValue: `items lookup failed ${run}` } }, { key: 'exception.stacktrace', value: { stringValue: `ItemsUnavailable: items lookup failed\n    at lookup (/srv/app/src/items.ts:12:3)` } }] }] : [] }] }],
  })
  const res = await fetch(`${INGEST_URL}/v1/traces`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': keys.ingest },
    body: JSON.stringify({ resourceSpans: [span(`web_${run}`, 'a1a1a1a1a1a1a1a1', '', 'GET /', 0, 120), span(`api_${run}`, 'b2b2b2b2b2b2b2b2', 'a1a1a1a1a1a1a1a1', 'GET /items', 10, 90, true)] }),
  })
  assert.equal(res.status, 200)
  // And one log line written inside the failing span.
  const logRes = await fetch(`${INGEST_URL}/v1/logs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': keys.ingest },
    body: JSON.stringify({ resourceLogs: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: `api_${run}` } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: ns(50), severityNumber: 17, body: { stringValue: `items lookup failed ${run}` }, traceId, spanId: 'b2b2b2b2b2b2b2b2' }] }] }] }),
  })
  assert.equal(logRes.status, 200)
  // And the service's memory, as a gauge.
  const metricRes = await fetch(`${INGEST_URL}/v1/metrics`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': keys.ingest },
    body: JSON.stringify({ resourceMetrics: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: `api_${run}` } }] }, scopeMetrics: [{ metrics: [{ name: 'process.memory.usage', unit: 'By', gauge: { dataPoints: [0, 30_000].map((ms) => ({ timeUnixNano: ns(ms), asInt: String(200 * 2 ** 20 + ms) })) } }] }] }] }),
  })
  assert.equal(metricRes.status, 200)
  for (let i = 0; i < 100; i++) {
    const r = await fetch(`${QUERY_URL}/v1/traces/${traceId}`, { headers: { 'x-api-key': keys.query } })
    if (r.ok && ((await r.json()) as any).spans?.length === 2) return traceId
    await sleep(200)
  }
  throw new Error('trace was not stored')
}

// The account's own keys, read from the welcome screen after signing up in the browser.
const keys = { ingest: '', query: '' }

test('console pages render without errors', { skip: !CHROME && 'no Chrome found (set CHROME)' }, async () => {
  const run = crypto.randomUUID().slice(0, 8)
  const profile = mkdtempSync(join(tmpdir(), 'opklar-console-'))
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
      // The wrong-password sign-in and the signed-out check return 401 on purpose; any other error is a failure.
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !m.params.entry.text.includes('401')) errors.push(m.params.entry.text.slice(0, 300))
    })
    const send = (method: string, params = {}) =>
      new Promise<any>((resolve, reject) => {
        const i = ++id
        pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
        ws.send(JSON.stringify({ id: i, method, params, sessionId }))
      })
    const evaluate = async (expression: string) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
    const until = async (expression: string, what: string, ms = 10_000) => {
      for (let i = 0; i < ms / 125; i++) {
        if (await evaluate(expression)) return
        await sleep(125)
      }
      const shown = await evaluate(`document.body.innerText.replace(/\\s+/g, ' ').slice(0, 400)`).catch(() => '')
      throw new Error(`timed out waiting for ${what}; the page shows: ${shown}`)
    }
    // React owns the input's value: set it the way a keystroke would.
    const type = (selector: string, text: string) =>
      evaluate(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
    for (const domain of ['Page', 'Runtime', 'Log']) await send(`${domain}.enable`)
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

    // A real account: sign up in the console, and use the keys it shows once.
    const email = `console-${run}@example.com`
    const password = 'console test passphrase'
    await send('Page.navigate', { url: `${BASE}/` })
    await until(`!!document.querySelector('#email')`, 'the sign-in form')
    // Clicked again until the form shows: a click while the page finishes loading can land on a screen about to be replaced.
    await until(`!!document.querySelector('#name') || ([...document.querySelectorAll('button')].find((b) => b.textContent.includes('Create an account'))?.click(), false)`, 'the sign-up form')
    await type('#name', 'Console Test')
    await type('#email', email)
    await type('#password', password)
    await evaluate(`document.querySelector('form').requestSubmit()`)
    // The welcome guide: past the first step it shows the ingest key, once.
    const press = (text: string) => evaluate(`[...document.querySelectorAll('button')].find((b) => !b.disabled && b.textContent.includes(${JSON.stringify(text)}))?.click()`)
    await until(`location.pathname.endsWith('/welcome') && [...document.querySelectorAll('button')].some((b) => !b.disabled && b.textContent.includes('Continue'))`, 'the welcome guide')
    await press('Continue')
    await until(`document.querySelectorAll('[data-secret]').length === 1`, 'the new ingest key, shown once')
    keys.ingest = await evaluate(`document.querySelector('[data-secret]').textContent`)
    assert.match(keys.ingest, /^opklar_ingest_/)
    // The replay guide has the files for each framework, with this project's own key in them.
    await press('Session replay')
    await until(`document.querySelectorAll('[aria-label=Framework] [role=radio]').length >= 10`, 'the frameworks')
    await press('Angular')
    await until(`[...document.querySelectorAll('pre')].some((p) => p.textContent.includes('provideAppInitializer')) && document.body.textContent.includes("key: '${keys.ingest}'")`, 'the Angular files')
    if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/frameworks.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    await press('Skip setup')
    await until(`!!document.querySelector('nav[aria-label=Main]')`, 'the console after the guide')
    keys.query = await evaluate(`(async () => {
      const { projects } = await (await fetch('/v1/auth/me')).json()
      const res = await fetch('/v1/projects/' + projects[0].id + '/keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Console test', scope: 'query' }) })
      return (await res.json()).key
    })()`)
    assert.match(keys.query, /^opklar_query_/)
    // Signed out and back in, with a wrong password first.
    await evaluate(`fetch('/v1/auth/signout', { method: 'POST', headers: { origin: location.origin } })`)
    await send('Page.navigate', { url: `${BASE}/` })
    await until(`!!document.querySelector('#email')`, 'the sign-in form again')
    await type('#email', email)
    await type('#password', 'not the password at all')
    await evaluate(`document.querySelector('form').requestSubmit()`)
    await until(`!!document.querySelector('#auth-error')`, 'the rejected sign-in')
    await type('#password', password)
    await evaluate(`document.querySelector('form').requestSubmit()`)
    await until(`!!document.querySelector('nav[aria-label=Main]') && document.body.textContent.includes("Console Test's project")`, 'the signed-in shell')
    // Real data for this account: sent with its own ingest key.
    await seed(run)
    const traceId = await sendTrace(run)
    const replayId = await sendReplay(run, traceId)

    // TanStack Router writes arrays in the URL as JSON.
    const list = (...items: string[]) => encodeURIComponent(JSON.stringify(items))
    const panel = (id: string, view: string, width: number) => ({ id, title: `${view} ${run}`, view, width, query: { source: 'metrics', metric: 'process.memory.usage', where: [`service:api_${run}`] } })
    const dashRes = await fetch(`${QUERY_URL}/v1/dashboards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': keys.query },
      body: JSON.stringify({
        title: `Console ${run}`,
        panels: [
          panel('a', 'line', 6),
          panel('b', 'stat', 3),
          panel('c', 'table', 3),
          { id: 'd', title: `p95 ${run}`, view: 'line', width: 6, query: { source: 'traces', measure: 'p95', service: [`api_${run}`, `web_${run}`], group_by: 'service' } },
          { id: 'e', title: `errors ${run}`, view: 'stat', width: 6, query: { source: 'logs', measure: 'count', level: ['error'], service: [`api_${run}`] } },
        ],
      }),
    })
    const dashboardId = ((await dashRes.json()) as any).id
    const alertRes = await fetch(`${QUERY_URL}/v1/alerts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': keys.query },
      body: JSON.stringify({ name: `Memory ${run}`, query: { source: 'metrics', metric: 'process.memory.usage', agg: 'max', where: [`service:api_${run}`] }, condition: { type: 'threshold', reduce: 'max', window_minutes: 5, op: 'above', threshold: 1 } }),
    })
    const alertId = ((await alertRes.json()) as any).id
    const rageRes = await fetch(`${QUERY_URL}/v1/alerts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': keys.query },
      body: JSON.stringify({ name: `Rage ${run}`, query: { source: 'replays', kind: 'rage', group_by: 'element' }, condition: { type: 'threshold', reduce: 'sum', window_minutes: 15, op: 'above', threshold: 0 } }),
    })
    const rageId = ((await rageRes.json()) as any).id
    const groupOf = async (service: string) => {
      for (let i = 0; i < 50; i++) {
        const res = await fetch(`${QUERY_URL}/v1/exceptions?service=${service}`, { headers: { 'x-api-key': keys.query } })
        const found = ((await res.json()) as any).groups?.[0]?.fingerprint
        if (found) return found as string
        await sleep(200)
      }
      throw new Error(`the exception in ${service} was not grouped`)
    }
    const [fingerprint, thrownInPage] = await Promise.all([groupOf(`api_${run}`), groupOf(`web_${run}`)])
    const pages: [string, string][] = [
      ['/overview', 'table tbody tr'],
      ['/settings?section=keys', 'table tbody tr'], // the account's keys
      ['/services', 'table tbody tr'],
      [`/services/api_${run}?tab=versions`, 'table tbody tr'],
      [`/services/api_${run}?tab=logs`, '.uplot'],
      [`/services/api_${run}?tab=exceptions`, 'table tbody tr'],
      [`/logs?view=patterns&range=1h&service=${list(`api_${run}`)}`, '[aria-label="Log patterns"] tbody tr'],
      [`/services/api_${run}`, '.uplot'],
      [`/services/api_${run}?tab=dependencies`, 'section'],
      [`/traces?service=${list(`api_${run}`)}&status=error`, `a[href*="${traceId}"]`],
      [`/traces/${traceId}`, 'a[href*="/exceptions?"]'],
      [`/services/api_${run}?tab=runtime`, '.uplot'],
      [`/metrics?metric=process.memory.usage&where=${list(`service:api_${run}`)}&group_by=${list('service')}`, '.uplot'],
      ['/dashboards', 'section[aria-label=Dashboards] a'],
      [`/dashboards/${dashboardId}`, 'section .uplot'],
      [`/dashboards/${dashboardId}?service=api_${run}`, 'section .uplot'],
      ['/dashboards', 'section[aria-label=Templates] button'],
      [`/exceptions?service=${list(`api_${run}`)}`, 'table tbody tr'],
      [`/exceptions/${fingerprint}`, 'pre'],
      [`/exceptions/${fingerprint}`, 'a[href*="/alerts?create"]'],
      ['/alerts', 'table tbody tr'],
      ['/slos', 'h1'],
      ['/usage', 'table tbody tr'],
      [`/alerts/${alertId}`, '.uplot'],
      ['/alerts?create=true&metric=process.memory.usage', '[role=dialog] input'],
      [`/alerts?create=true&query=${encodeURIComponent(JSON.stringify({ source: 'exceptions', measure: 'count', service: [`api_${run}`] }))}`, '[role=dialog] input'],
      [`/logs?trace_id=${traceId}`, '[role=listitem]'],
      [`/logs?q=${encodeURIComponent(`lookup failed ${run}`)}&range=1h`, '[role=listitem]'],
      ['/service-map', '.react-flow__node'],
      [`/events?event=view_${run}&range=1h`, '.uplot'],
      [`/events?event=view_${run}&measure=avg&property=ms&group=path&range=1h`, 'table tbody tr'],
      [`/funnels?steps=${list(`view_${run}`, `buy_${run}`)}&window=1h&range=24h`, 'ol[aria-label="Funnel steps"]'],
      [`/retention?start=view_${run}&unit=day`, 'table tbody tr'],
      [`/live?event=view_${run}`, 'button[aria-expanded]'],
      ['/replays', 'table tbody tr'],
      [`/replays/${replayId}?at=${encodeURIComponent(new Date(Date.now() - 57_000).toISOString())}`, '.replayer-wrapper iframe'],
      ['/replays?view=frustration', 'table a[href*="/alerts?create"]'],
      ['/replays?view=releases', 'table a[href*="/exceptions?"]'],
      ['/replays?view=releases', 'table a[href*="/alerts?create"]'],
      [`/alerts?create=true&query=${encodeURIComponent(JSON.stringify({ source: 'replays', measure: 'clicks', kind: 'rage', element: 'button#pay', page: '/checkout' }))}`, '[role=dialog] input[aria-label="Element"]'],
      [`/alerts?create=true&query=${encodeURIComponent(JSON.stringify({ source: 'replays', measure: 'error_free', service: [`web_${run}`], group_by: 'release', min_visits: 20 }))}`, '[role=dialog] input[aria-label="Release"]'],
      [`/alerts/${rageId}`, `a[href*="/replays/${replayId}?at="]`], // the replay to watch, once it fires
      [`/exceptions/${fingerprint}?range=1h`, `a[href*="/replays/${replayId}?at="]`],
      [`/exceptions/${thrownInPage}?range=1h`, `table a[href*="/replays/${replayId}?at="]`],
      [`/people/maya_${run}`, `a[href*="/replays/${replayId}?at="]`],
      ['/dead-letters', 'h1'],
    ]
    for (const [path, selector] of pages) {
      await send('Page.navigate', { url: `${BASE}${path}` })
      await until(`!!document.querySelector(${JSON.stringify(selector)})`, path)
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role=alert]')].map((e) => e.textContent)`), [], path)
      // SHOTS=dir saves a screenshot of each page, for looking at the console without a browser.
      if (process.env.SHOTS) {
        await sleep(400)
        const { data } = await send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(`${process.env.SHOTS}/${path.replace(/[^a-z0-9]+/gi, '_').slice(0, 60)}.png`, Buffer.from(data, 'base64'))
      }
    }

    // A schedule's calendar link, made by clicking, opens its feed without a session.
    await evaluate(`(async () => {
      const { projects, user } = await (await fetch('/v1/auth/me')).json()
      await fetch('/v1/oncall/schedules', { method: 'POST', headers: { 'content-type': 'application/json', 'x-opklar-project': projects[0].id }, body: JSON.stringify({ name: 'Primary', members: [user.email, 'bo@example.com'], rotation: 'weekly', start: '2026-12-07' }) })
    })()`)
    await send('Page.navigate', { url: `${BASE}/oncall` })
    await until(`!!document.querySelector('[aria-label="Calendar link"]')`, 'the schedule')
    await evaluate(`document.querySelector('[aria-label="Calendar link"]').click()`)
    await until(`!!document.querySelector('[role=dialog]')`, 'the calendar dialog')
    await press('Make a link')
    await until(`document.querySelectorAll('[role=dialog] input[readonly]').length === 2`, 'the two links')
    if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/calendar.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    const link = new URL(await evaluate(`document.querySelector('[role=dialog] input[readonly]').value`))
    assert.match(await (await fetch(`${QUERY_URL}${link.pathname}`)).text(), /^BEGIN:VCALENDAR/)

    // The recording says what it hides, and lists what happened in it.
    await send('Page.navigate', { url: `${BASE}/replays/${replayId}` })
    await until(`document.body.textContent.includes('Strict masking') && document.body.textContent.includes('/api/pay')`, 'the replay, its masking and its requests')

    // The keyboard stays with the viewer when the visitor's own focus moves: space still pauses after it did.
    const space = async () => {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: type === 'keyDown' ? ' ' : undefined })
    }
    await space()
    await until(`!!document.querySelector('[aria-label="Pause"]') && document.querySelector('[aria-label="Position in the recording"]').value > 1500`, 'the replay, playing past the moment the field was focused')
    await space()
    await until(`!!document.querySelector('[aria-label="Play"]')`, 'the replay, paused with the space bar', 1500)

    // The incident of the rage click rule, which has fired by now, shows the replay it is about.
    const { incidents } = (await (await fetch(`${QUERY_URL}/v1/incidents`, { headers: { 'x-api-key': keys.query } })).json()) as any
    await send('Page.navigate', { url: `${BASE}/incidents/${encodeURIComponent(incidents.find((i: any) => i.rule_id === rageId).id)}` })
    await until(`!!document.querySelector('a[href*="/replays/${replayId}?at="]')`, "the incident's replay")
    if (process.env.SHOTS) {
      await evaluate(`document.querySelector('a[href*="/replays/${replayId}?at="]').scrollIntoView({ block: 'center' })`)
      await sleep(400)
      writeFileSync(`${process.env.SHOTS}/incident.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    }

    // Numbers on screen match the data: 40 viewed, 10 bought; the trace has two spans, one failed.
    await send('Page.navigate', { url: `${BASE}/funnels?steps=${list(`view_${run}`, `buy_${run}`)}&window=1h&range=24h` })
    await until(`document.querySelector('ol[aria-label="Funnel steps"]')?.textContent.includes('25%')`, 'the funnel numbers')
    await send('Page.navigate', { url: `${BASE}/traces/${traceId}` })
    await until(`document.querySelectorAll('[role=treeitem]').length === 2`, 'both spans in the waterfall')
    await evaluate(`document.querySelectorAll('[role=treeitem]')[1].click()`)
    await until(`document.querySelector('aside[aria-label="Span details"]')?.textContent.includes('GET /items')`, 'the span details')

    // Cmd+K finds a service and opens it.
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))`)
    await until(`!!document.querySelector('[cmdk-input]')`, 'the command palette')
    await send('Input.insertText', { text: `api_${run}` })
    await until(`!!document.querySelector('[cmdk-item][data-value*="api_${run}"]')`, 'the service in the palette')
    await evaluate(`document.querySelector('[cmdk-item][data-value*="api_${run}"]').click()`)
    await until(`location.pathname.endsWith('/services/api_${run}')`, 'the service page from the palette')

    // The rule starts firing on the evaluator's next pass, and the nav counts it.
    await send('Page.navigate', { url: `${BASE}/alerts/${alertId}` })
    await until(`!!document.querySelector('nav [aria-label$="firing"]') && document.body.textContent.includes('Breaching now')`, 'the firing rule', 45_000) // one 10s evaluation, then the nav's 30s refresh

    // A dashboard shows all three views, and a panel added in the editor is saved.
    await send('Page.navigate', { url: `${BASE}/dashboards/${dashboardId}` })
    await until(`document.querySelectorAll('section[style*="--w"]').length === 5 && document.querySelectorAll('section[style*="--w"] .uplot').length >= 2 && /200\\sMB/.test(document.body.textContent)`, 'the dashboard panels')
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add panel').click()`)
    await until(`!!document.querySelector('[role=dialog] .uplot, [role=dialog] table')`, 'the panel editor preview')
    await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Add panel').click()`)
    await until(`document.querySelectorAll('section[style*="--w"]').length === 6`, 'the new panel')
    for (let i = 0; i < 50; i++) {
      const saved = (await (await fetch(`${QUERY_URL}/v1/dashboards/${dashboardId}`, { headers: { 'x-api-key': keys.query } })).json()) as any
      if (saved.panels.length === 6) break
      assert.ok(i < 49, 'the new panel was not saved')
      await sleep(100)
    }

    // The button in the weekly report's preview opens a tab of its own: in the frame the console would refuse to show.
    await send('Page.navigate', { url: `${BASE}/settings?section=report` })
    await until(`!!document.querySelector('iframe[title="The report"]')?.contentDocument?.querySelector('a')`, "the weekly report's preview")
    const button = await evaluate(`(() => {
      const letter = document.querySelector('iframe[title="The report"]'), link = [...letter.contentDocument.querySelectorAll('a')].at(-1)
      link.scrollIntoView({ block: 'center' })
      const [frame, at] = [letter, link].map((e) => e.getBoundingClientRect())
      return { x: frame.x + at.x + at.width / 2, y: frame.y + at.y + at.height / 2 }
    })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...button, button: 'left', clickCount: 1 })
    for (let i = 0, tab: any; !tab; i++) {
      assert.ok(i < 80, "the report's button opened no tab")
      await sleep(125)
      tab = ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as any[]).find((t) => t.type === 'page' && t.url.includes('/console/incidents'))
      if (tab) await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`)
    }
    await send('Page.bringToFront')

    assert.deepEqual(errors, [])
    // The overview calls nothing clear on an answer it did not get: it says what failed.
    await send('Network.enable')
    await send('Network.setBlockedURLs', { urls: ['*/v1/alerts*'] })
    await send('Page.navigate', { url: `${BASE}/overview` })
    await until(`!!document.querySelector('[role=alert]')`, 'the failed alerts, said on the overview', 20_000)
    ws.close()
  } finally {
    chrome.kill()
    await sleep(200)
    rmSync(profile, { recursive: true, force: true })
  }
})
