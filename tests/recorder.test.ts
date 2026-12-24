// The replay script on a page of its own, in headless Chrome: whose each recording is, as people sign in and out.
// Needs no server, only the built script (npm run build, in console/). Skipped without Chrome.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'

const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p))
/** What a page marks as private, by our classes and by the ones from when Opklar was called Oriel: none of these words may leave it. */
const PRIVATE = ['opklar', 'oriel'].map((name) => `<div class="${name}-block"><p>secret sealed</p><button id="${name}-sealed">secret button</button></div><p class="${name}-mask">secret line <b>secret child</b> <a id="${name}-masked" href="#">secret link</a></p>`).join('')
type Chunk = { session_id: string; chunk: number; user_id: string; anonymous_id: string; clicks: number; requests: { url: string }[]; events: { type: number; data: any }[]; errors: { message: string; type: string; stack: string; page: string }[]; service: string; release: string }

test('a recording is about one person: signing out, or someone else signing in, begins another', { skip: !CHROME && 'no Chrome found (set CHROME)' }, async () => {
  const chunks: Chunk[] = []
  const vitals: { user_id?: string; anonymous_id: string }[] = []
  const script = readFileSync(new URL('../console/dist/opklar-replay.js', import.meta.url))
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const p of req) parts.push(p as Buffer)
    const body = Buffer.concat(parts)
    if (req.url === '/opklar-replay.js') return res.setHeader('content-type', 'text/javascript').end(script)
    if (req.url?.startsWith('/app.js')) return res.setHeader('content-type', 'text/javascript').end(`function pay() { throw new RangeError('card of ann') }\ndocument.querySelector('#pay').onclick = () => pay()`)
    if (req.url === '/v1/replay') chunks.push(JSON.parse(gunzipSync(body).toString()))
    if (req.url === '/v1/events/batch') vitals.push(...JSON.parse(body.toString()).events)
    if (req.url === '/slow') await sleep(1500)
    if (req.url !== '/') return res.end('{}')
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    res.setHeader('content-type', 'text/html').end(`<!doctype html><title>Shop</title><h1 id="who">nobody</h1><button id="b">Go</button><button id="pay">Pay</button>${PRIVATE}<script src="/app.js?v=1"></script><script src="/opklar-replay.js" data-key="k" data-endpoint="${at}" data-release="1.2"></script>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const profile = mkdtempSync(join(tmpdir(), 'opklar-recorder-'))
  const port = 9950 + Math.floor(Math.random() * 40)
  const chrome = spawn(CHROME!, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-sandbox', 'about:blank'], { stdio: 'ignore' })
  try {
    let targets: { type: string; webSocketDebuggerUrl: string }[] = []
    for (let i = 0; i < 100 && !targets.length; i++) {
      await sleep(100)
      targets = (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json() as any, () => [])).filter((t: any) => t.type === 'page')
    }
    const ws = new WebSocket(targets[0]!.webSocketDebuggerUrl)
    await new Promise((resolve) => ws.addEventListener('open', resolve))
    const pending = new Map<number, (m: any) => void>()
    const thrown: string[] = []
    let id = 0
    ws.addEventListener('message', ({ data }) => {
      const m = JSON.parse(String(data))
      pending.get(m.id)?.(m)
      if (m.method === 'Runtime.exceptionThrown') thrown.push(m.params.exceptionDetails.exception?.description ?? 'exception')
    })
    const send = (method: string, params = {}) => new Promise<any>((resolve) => { pending.set(++id, (m) => resolve(m.result)); ws.send(JSON.stringify({ id, method, params })) })
    const evaluate = async (expression: string) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
    const until = async (ok: () => unknown, what: string) => {
      for (let i = 0; i < 100; i++) {
        if (await ok()) return
        await sleep(100)
      }
      throw new Error(`timed out waiting for ${what}`)
    }
    await send('Runtime.enable')
    const load = async () => {
      await send('Page.navigate', { url })
      await until(() => evaluate(`document.readyState === 'complete' && !!window.opklar?.replay`), 'the page')
      await sleep(150)
    }
    // The page shows who is signed in, then says so to the recorder: as an app does.
    const become = (name: string) => evaluate(`document.querySelector('#who').textContent = ${JSON.stringify(name || 'signed out')}; opklar.replay.identify(${JSON.stringify(name)}); opklar.replay.sessionId`)
    const session = () => evaluate('opklar.replay.sessionId') as Promise<string>

    const of = (s: string) => chunks.filter((c) => c.session_id === s).sort((a, b) => a.chunk - b.chunk)
    const text = (s: string) => JSON.stringify(of(s).map((c) => c.events))

    await load()
    const first = await session()
    await evaluate(`document.querySelector('#b').click()`)
    assert.equal(await evaluate('window.oriel === window.opklar'), true, 'pages that call it by its former name reach it')
    for (const name of ['opklar', 'oriel']) await evaluate(`document.querySelector('#${name}-sealed').click(); document.querySelector('#${name}-masked').click(); document.querySelector('.${name}-mask b').textContent = 'secret change'`)
    assert.equal(await become('ann'), first, 'signing in keeps the session')
    assert.equal(await become('ann'), first, 'the same person again changes nothing')
    await evaluate(`document.querySelector('#pay').dispatchEvent(new Event('click'))`)
    await evaluate(`void fetch('/slow'); document.querySelector('#b').click()`)
    const out = await become('')
    assert.notEqual(out, first)
    assert.equal(await become('bo'), out, 'what led up to signing in stays with it')
    const cy = await become('cy')
    assert.notEqual(cy, out)
    // Another page, which remembers cy, and turns out to be dee's before anything was sent.
    await until(() => chunks.some((c) => c.session_id === cy), "cy's recording")
    await load()
    assert.equal(await session(), cy)
    await evaluate(`document.querySelector('#who').textContent = 'private to dee'`)
    const dee = await become('dee')
    await until(() => chunks.some((c) => c.session_id === dee), "dee's recording")
    // Left alone for over half an hour, then used again: another recording, which must open with a picture too.
    await evaluate(`{ const now = Date.now.bind(Date); Date.now = () => now() + 31 * 60_000 } document.querySelector('#b').click()`)
    const later = await session()
    assert.notEqual(later, dee)
    await evaluate(`document.querySelector('#who').textContent = 'back again'`)
    await until(() => text(later).includes('back again'), 'the recording after the break')
    // Asleep with something still to send, as a closed laptop is: that belongs to the recording before the sleep.
    await evaluate(`document.querySelector('#who').textContent = 'before the sleep'; new Promise((r) => setTimeout(r, 50)).then(() => { const now = Date.now.bind(Date); Date.now = () => now() + 31 * 60_000 })`)
    await until(() => text(later).includes('before the sleep'), 'what waited through the sleep')
    await evaluate(`opklar.replay.stop(); opklar.replay.identify('')`)
    await sleep(300)

    const users = (s: string) => [...new Set(of(s).map((c) => c.user_id))]
    assert.deepEqual(users(first), ['ann'])
    assert.deepEqual(users(out), ['bo'])
    assert.deepEqual([users(cy), users(dee)], [['cy'], ['dee']])
    assert.deepEqual(users(later), ['dee'])
    assert.equal(of(later)[0]!.clicks, 1, 'the click that ended the break')
    for (const s of [first, out, cy, dee, later]) {
      const events = of(s).flatMap((c) => c.events)
      assert.deepEqual(of(s).map((c) => c.chunk), of(s).map((_, i) => i), 'chunks numbered without a gap or a repeat')
      const types = events.map((e) => e.type)
      assert.ok(types.includes(2), 'a full picture of the page')
      assert.ok(!types.includes(3) || types.indexOf(2) < types.indexOf(3), 'before any change to it')
      assert.ok(events.some((e) => e.type === 5 && e.data.tag === 'opklar.privacy'), 'what was hidden')
      assert.equal(new Set(of(s).map((c) => c.anonymous_id)).size, 1)
    }
    assert.equal(new Set([first, out, cy, dee].map((s) => of(s)[0]!.anonymous_id)).size, 4, 'an anonymous id is one person’s')
    assert.ok(!text(cy).includes('private to dee'))
    assert.ok(text(first).includes('nobody') && !JSON.stringify(chunks).includes('secret'), 'what the page marks as private stays in it')
    assert.equal(of(first).reduce((n, c) => n + c.clicks, 0), 7, 'clicks still waiting to be sent go with the person who made them')
    await sleep(1500)
    assert.ok(!chunks.some((c) => c.session_id !== first && c.requests.some((r) => r.url.includes('/slow'))), "ann's request, answered after she left, is not anyone else's")
    // A value is about whoever the page was about when it settled.
    const ids = new Map(chunks.map((c) => [c.anonymous_id, c.user_id]))
    for (const v of vitals) assert.ok(!v.user_id || ids.get(v.anonymous_id) === v.user_id, JSON.stringify(v))
    // What the page threw: its type, its page, and where in the code.
    assert.equal(thrown.length, 1)
    const [error, ...more] = chunks.flatMap((c) => c.errors.map((e) => ({ ...e, session: c.session_id, service: c.service, release: c.release })))
    assert.equal(more.length, 0)
    assert.deepEqual([error!.type, error!.message, error!.page, error!.session, error!.service, error!.release], ['RangeError', 'Uncaught RangeError: card of ann', url, first, new URL(url).host, '1.2'])
    assert.deepEqual(error!.stack.split('\n'), [`    at pay (${url}app.js:1:24)`, `    at document.querySelector.onclick (${url}app.js:2:48)`])
    ws.close()
  } finally {
    chrome.kill()
    server.close()
    await sleep(200)
    rmSync(profile, { recursive: true, force: true })
  }
})
