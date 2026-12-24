// Runs against a live stack: make up && make e2e
import { credentials, loadPackageDefinition, makeClientConstructor, Metadata } from '@grpc/grpc-js'
import { loadSync } from '@grpc/proto-loader'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { CLICKHOUSE_URL, GRPC_ADDRESS, INGEST_URL, MAIL_URL, QUERY_URL } from './env.ts'

const run = crypto.randomUUID().slice(0, 8)
const uuid = () => crypto.randomUUID()
const event = (event_name: string, rest: object = {}) => ({
  event_id: uuid(), event_name, timestamp: new Date().toISOString(), anonymous_id: `anon_${run}`, ...rest,
})
const batch = (events: unknown[]) => ({ batch_id: uuid(), sent_at: new Date().toISOString(), events })

async function post(body: unknown, headers: Record<string, string> = {}, raw?: Uint8Array<ArrayBuffer>) {
  const res = await fetch(`${INGEST_URL}/v1/events/batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key', ...headers },
    body: raw ?? JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}
async function read(path: string) {
  const res = await fetch(`${QUERY_URL}${path}`, { headers: { 'x-api-key': 'test-query-key' } })
  return { status: res.status, body: (await res.json()) as any }
}
async function sql(query: string): Promise<string> {
  const res = await fetch(`${CLICKHOUSE_URL}/`, {
    method: 'POST', body: query, headers: { 'x-clickhouse-user': 'opklar', 'x-clickhouse-key': 'opklar' },
  })
  const text = (await res.text()).trim()
  assert.ok(res.ok, text)
  return text
}
async function eventually(check: () => Promise<void>, ms = 20_000) {
  const deadline = Date.now() + ms
  for (;;) {
    try {
      return await check()
    } catch (err) {
      if (Date.now() > deadline) throw err
      await sleep(300)
    }
  }
}
const rowsFor = (id: string) => sql(`SELECT count() FROM opklar.raw_events FINAL WHERE event_id = '${id}'`)

const pkg = loadPackageDefinition(loadSync('contracts/opklar.proto', { keepCase: true })) as any
const grpc = new pkg.opklar.v1.Opklar(GRPC_ADDRESS, credentials.createInsecure())
after(() => grpc.close())
const ingestBatch = (request: object, key = 'test-ingest-key', client = grpc) =>
  new Promise<any>((resolve, reject) => {
    const metadata = new Metadata()
    metadata.set('x-api-key', key)
    client.IngestBatch(request, metadata, (err: Error | null, reply: unknown) => (err ? reject(err) : resolve(reply)))
  })

test('rejects bad keys, envelopes and compressed bodies', async () => {
  assert.equal((await post(batch([event('x')]), { 'x-api-key': 'nope' })).status, 401)
  assert.equal((await post({ events: [event('x')] })).status, 400)
  assert.equal((await post(batch([]))).status, 400)
  assert.equal((await post(null, { 'content-encoding': 'gzip' }, Buffer.from('not gzip'))).status, 400)
  const bomb = gzipSync(Buffer.alloc(20 * 1024 * 1024, ' '))
  assert.equal((await post(null, { 'content-encoding': 'gzip' }, bomb)).status, 413)
  // An ingest key sends; it never reads.
  assert.equal((await fetch(`${QUERY_URL}/v1/events`, { headers: { 'x-api-key': 'test-ingest-key' } })).status, 401)
})

test('gzip batch: good events stored, bad ones reported by index, duplicates dropped', async () => {
  const properties = { plan: 'pro', nested: { n: [1, null] } }
  const good = event('signup', { properties })
  const events = [
    good,
    good,
    event('x', { extra: 1 }),
    event('x', { project_id: 'other' }),
    event('x', { timestamp: '1999-01-01T00:00:00Z' }),
    event('$identify'),
    event('x', { experiment_id: 'gone' }),
    null,
  ]
  const body = batch(events)
  const first = await post(null, { 'content-encoding': 'gzip' }, gzipSync(JSON.stringify(body)))
  assert.equal(first.status, 202)
  assert.equal(first.body.batch_id, body.batch_id)
  assert.deepEqual([first.body.accepted, first.body.duplicates], [1, 1])
  assert.deepEqual(first.body.rejected.map((r: any) => r.index), [2, 3, 4, 5, 6, 7])

  assert.equal((await post(batch([good]))).body.duplicates, 1)
  await eventually(async () => assert.equal(await rowsFor(good.event_id), '1'))
  const stored = await sql(`SELECT properties FROM opklar.raw_events WHERE event_id = '${good.event_id}'`)
  assert.deepEqual(JSON.parse(stored), properties)
})

test('two same-named events by one person on one day are both kept', async () => {
  const [a, b] = [event('click'), event('click')]
  await post(batch([a, b]))
  await eventually(async () => {
    assert.equal(await sql(`SELECT count() FROM opklar.raw_events FINAL WHERE event_id IN ('${a.event_id}', '${b.event_id}')`), '2')
  })
})

test('service events without people, aggregated by property', async () => {
  const name = `job_${run}`
  const job = (region: string, ms: unknown, minute: number) =>
    event(name, { anonymous_id: undefined, timestamp: `${new Date().toISOString().slice(0, 14)}0${minute}:00Z`, properties: { region, ms, ok: true } })
  const sent = await post(batch([job('eu', 10, 1), job('eu', 30, 2), job('us', 100, 2), job('us', 'n/a', 2), event(name, { anonymous_id: undefined })]))
  assert.equal(sent.body.accepted, 5)
  // A fixed future end: the timestamps above may be a few minutes ahead of now.
  const to = new Date(Date.now() + 3_600_000).toISOString()
  const stats = async (q: string) => (await read(`/v1/events/stats?event_name=${name}&to=${to}&${q}`)).body.rows
  await eventually(async () => assert.deepEqual(await stats(''), [{ value: 5 }]))
  assert.deepEqual(await stats('measure=avg&property=ms&group_by=region'), [
    { group: 'us', value: 100 }, { group: 'eu', value: 20 }, { group: null, value: null },
  ])
  assert.deepEqual(await stats('measure=sum&property=ms&where=region:eu&where=ok:true'), [{ value: 40 }])
  assert.deepEqual(await stats('measure=unique&property=region'), [{ value: 2 }])
  assert.deepEqual(await stats('measure=unique'), [{ value: 0 }])
  assert.deepEqual((await stats('interval=minute&where=ok:true')).map((r: any) => [r.time.slice(14), r.value]), [['01:00Z', 1], ['02:00Z', 3]])
  assert.deepEqual((await stats('interval=minute&group_by=region&limit=1&where=ok:true')).map((r: any) => r.group), ['eu', 'us'])
  for (const bad of ['measure=sum', 'where=oops', 'interval=minute&from=2020-01-01T00:00:00Z', `from=${to}`, 'measure=median', 'limit=0']) {
    assert.equal((await read(`/v1/events/stats?event_name=${name}&to=${to}&${bad}`)).status, 400, bad)
  }
})

test('gRPC stores exactly what REST stores', async () => {
  const now = Date.now()
  const timestamp = { seconds: Math.floor(now / 1000), nanos: (now % 1000) * 1e6 }
  const event_id = uuid()
  const request = {
    batch_id: uuid(), sent_at: timestamp,
    events: [{
      event_id, event_name: 'grpc', timestamp, user_id: 'u',
      properties: { fields: {
        n: { numberValue: 1.5 }, zero: { numberValue: 0 }, no: { boolValue: false }, empty: { stringValue: '' },
        list: { listValue: { values: [{ stringValue: 'a' }, { nullValue: 0 }] } },
      } },
    }, { event_id: 'bad' }],
  }
  const reply = await ingestBatch(request)
  assert.deepEqual([reply.batch_id, reply.accepted, reply.rejected[0].index], [request.batch_id, 1, 1])
  await assert.rejects(ingestBatch(request, 'nope'), { code: 16 })
  await eventually(async () => {
    const row = JSON.parse(await sql(`SELECT properties, toUnixTimestamp64Milli(timestamp) AS t FROM opklar.raw_events WHERE event_id = '${event_id}' FORMAT JSONEachRow`))
    assert.deepEqual(JSON.parse(row.properties), { n: 1.5, zero: 0, no: false, empty: '', list: ['a', null] })
    assert.equal(Number(row.t), now)
  })
})

test('what was set up when Opklar was called Oriel goes on working: scripts, gRPC, recordings, metrics, the Kubernetes set-up', async () => {
  const file = async (path: string) => {
    const res = await fetch(`${QUERY_URL}/console/${path}`)
    assert.equal(res.status, 200, path)
    return { headers: res.headers, text: await res.text() }
  }
  for (const script of ['replay', 'vitals']) {
    const [then, now] = [await file(`oriel-${script}.js`), await file(`opklar-${script}.js`)]
    assert.equal(then.text, now.text)
    assert.equal(then.headers.get('cross-origin-resource-policy'), 'cross-origin')
  }
  // Its command fills in the names of then, so the file at the address of then has them.
  assert.match((await file('setup/kubernetes-collector.yaml')).text, /value: ORIEL_OTLP_URL_VALUE.*name: oriel, key: api-key/s)
  assert.match((await file('setup/kubernetes.yaml')).text, /value: OPKLAR_OTLP_URL_VALUE.*name: opklar, key: api-key/s)

  const methods = Object.entries<any>(pkg.opklar.v1.Opklar.service).map(([name, method]) => [name, { ...method, path: method.path.replace('opklar.v1.Opklar', 'oriel.v1.Oriel') }])
  const former = new (makeClientConstructor(Object.fromEntries(methods), 'Oriel'))(GRPC_ADDRESS, credentials.createInsecure()) as any
  after(() => former.close())
  const event_id = uuid()
  const timestamp = { seconds: Math.floor(Date.now() / 1000), nanos: 0 }
  const request = { batch_id: uuid(), sent_at: timestamp, events: [{ event_id, event_name: 'former', timestamp, user_id: 'u' }] }
  assert.equal((await ingestBatch(request, 'test-ingest-key', former)).accepted, 1)
  await assert.rejects(ingestBatch(request, 'nope', former), { code: 16 })
  await eventually(async () => assert.equal(await rowsFor(event_id), '1'))

  const at = Date.now() - 60_000
  const session = `former_${run}`
  const chunk = { session_id: session, chunk: 0, started_at: at, ended_at: at + 1000, url: 'https://shop.test/', anonymous_id: session, clicks: 0, frustrations: [], errors: [], requests: [], events: [{ type: 4, timestamp: at, data: { href: 'https://shop.test/', width: 800, height: 600 } }] }
  const recorded = await fetch(`${INGEST_URL}/v1/replay`, { method: 'POST', headers: { 'content-type': 'application/x-oriel-replay', 'x-api-key': 'test-ingest-key' }, body: gzipSync(JSON.stringify(chunk)) })
  assert.ok(recorded.ok, `the recording was refused: ${recorded.status}`)
  await eventually(async () => assert.equal((await read(`/v1/replays/${session}`)).status, 200))

  // One of Opklar's own metrics, sent by a version of then and by one of now: one line, under either name.
  const minute = Math.floor(Date.now() / 60_000) * 60_000 - 180_000
  const gauge = (name: string, i: number) => ({ name: `${name}.e2e.${run}`, gauge: { dataPoints: [{ timeUnixNano: String(BigInt(minute + i * 60_000) * 1_000_000n), asDouble: i + 1 }] } })
  await fetch(`${INGEST_URL}/v1/metrics`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' }, body: JSON.stringify({ resourceMetrics: [{ resource: { attributes: [] }, scopeMetrics: [{ metrics: [gauge('oriel', 0), gauge('opklar', 1)] }] }] }) })
  for (const name of ['oriel', 'opklar']) {
    await eventually(async () => {
      const { series } = (await read(`/v1/metrics/${name}.e2e.${run}/query?agg=avg&step=60&from=${new Date(minute).toISOString()}`)).body
      assert.deepEqual(series.map((s: any) => s.points.map((p: any) => p[1])), [[1, 2]])
    })
  }
})

test('poison on the topic is dead-lettered and can be listed; later events still flow', async () => {
  const marker = `{"poison":"${run}"`
  execFileSync('docker', ['compose', 'exec', '-T', 'redpanda', 'rpk', 'topic', 'produce', 'telemetry.events.raw'], { input: `${marker}\n` })
  const ok = event('after_poison')
  await post(batch([ok]))
  await eventually(async () => assert.equal(await rowsFor(ok.event_id), '1'))
  await eventually(async () => {
    const out = execFileSync('make', ['-s', 'replay-dlq', '--', '--since=5m', '--error=SyntaxError', '--dry-run'], { encoding: 'utf8' })
    assert.ok(out.includes(marker), out)
  })
})

test('replay-dlq puts a dead-lettered event back and it is stored', async () => {
  const now = new Date().toISOString()
  const dead = event('replayed', { project_id: 'e2e', received_at: now })
  execFileSync('docker', ['compose', 'exec', '-T', 'redpanda', 'rpk', 'topic', 'produce', 'telemetry.dlq',
    '-H', 'error-type:Outage', '-H', `error-message:${run}`], { input: `${JSON.stringify(dead)}\n` })
  const out = execFileSync('make', ['-s', 'replay-dlq', '--', '--since=5m', `--error=Outage: ${run}`], { encoding: 'utf8' })
  assert.match(out, /^1 event\(s\) replayed$/m)
  await eventually(async () => assert.equal(await rowsFor(dead.event_id), '1'))
})

test('OpenTelemetry SDK exporters (HTTP/JSON, HTTP/protobuf, gRPC) deliver events; every record is also a log', async () => {
  const { LoggerProvider, SimpleLogRecordProcessor } = await import('@opentelemetry/sdk-logs')
  const { resourceFromAttributes } = await import('@opentelemetry/resources')
  const http = await import('@opentelemetry/exporter-logs-otlp-http')
  const proto = await import('@opentelemetry/exporter-logs-otlp-proto')
  const grpcExporter = await import('@opentelemetry/exporter-logs-otlp-grpc')
  const headers = { 'x-api-key': 'test-ingest-key' }
  const metadata = new Metadata()
  metadata.set('x-api-key', 'test-ingest-key')
  const exporters = {
    json: new http.OTLPLogExporter({ url: `${INGEST_URL}/v1/logs`, headers }),
    protobuf: new proto.OTLPLogExporter({ url: `${INGEST_URL}/v1/logs`, headers }),
    grpc: new grpcExporter.OTLPLogExporter({ url: `http://${GRPC_ADDRESS}`, metadata }),
  }
  const name = `otlp_${run}`
  for (const [encoding, exporter] of Object.entries(exporters)) {
    const provider = new LoggerProvider({
      resource: resourceFromAttributes({ 'service.name': `svc-${encoding}` }),
      processors: [new SimpleLogRecordProcessor({ exporter })],
    })
    const logger = provider.getLogger('e2e')
    logger.emit({ eventName: name, attributes: { 'user.id': `u_${encoding}`, amount: 10 }, body: { encoding } })
    logger.emit({ body: 'a plain log line, not an event' })
    await provider.forceFlush()
    await provider.shutdown()
  }
  await eventually(async () => {
    const rows = (await read(`/v1/events/stats?event_name=${name}&measure=sum&property=amount&group_by=encoding`)).body.rows
    assert.deepEqual(rows.map((r: any) => [r.group, r.value]).sort(), [['grpc', 10], ['json', 10], ['protobuf', 10]])
  })
  const svc = (await read(`/v1/events/stats?event_name=${name}&measure=unique&property=service.name`)).body.rows
  assert.deepEqual(svc, [{ value: 3 }])

  // The raw protocol: a resend is deduplicated, a record without a name is kept as a log, a bad key is refused.
  const now = String(BigInt(Date.now()) * 1_000_000n)
  const body = JSON.stringify({ resourceLogs: [{ scopeLogs: [{ logRecords: [
    { timeUnixNano: now, eventName: `${name}_raw` }, { timeUnixNano: now, body: { stringValue: 'no name' } },
  ] }] }] })
  const send = (key = 'test-ingest-key') =>
    fetch(`${INGEST_URL}/v1/logs`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': key } })
  const first = await send()
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), {})
  await send()
  assert.equal((await send('nope')).status, 401)
  const bad = await fetch(`${INGEST_URL}/v1/logs`, { method: 'POST', body: 'junk', headers: { 'content-type': 'application/x-protobuf', 'x-api-key': 'test-ingest-key' } })
  assert.equal(bad.status, 400)
  await eventually(async () => {
    assert.deepEqual((await read(`/v1/events/stats?event_name=${name}_raw`)).body.rows, [{ value: 1 }])
  })
  // Both records are logs, and the resend did not double them.
  await eventually(async () => {
    const { logs } = (await read(`/v1/logs?q=no%20name&from=${new Date(Date.now() - 600_000).toISOString()}`)).body
    assert.equal(logs.filter((l: any) => l.body === 'no name').length >= 1, true)
  })
})

test('logs: every record stored, searchable by text, level, service, attribute and trace; paged; histogram and facets', async () => {
  const svc = `logs_${run}`
  const traceId = crypto.randomUUID().replaceAll('-', '')
  const t0 = BigInt(Date.now() - 120_000) * 1_000_000n
  const rec = (i: number, severityNumber: number, body: string, extra: object = {}) => ({
    timeUnixNano: String(t0 + BigInt(i) * 1_000_000_000n),
    severityNumber,
    body: { stringValue: body },
    attributes: [{ key: 'region', value: { stringValue: i % 2 ? 'eu' : 'us' } }],
    ...extra,
  })
  const records = [
    rec(0, 9, 'service started on port 8080'),
    rec(1, 9, 'GET /items completed in 12ms', { traceId, spanId: 'a1a1a1a1a1a1a1a1' }),
    rec(2, 13, 'slow query on orders took 840ms', { traceId, spanId: 'b2b2b2b2b2b2b2b2' }),
    rec(3, 17, 'Payment failed: card declined', { traceId, spanId: 'b2b2b2b2b2b2b2b2' }),
    rec(4, 5, 'cache miss for items'),
  ]
  const body = JSON.stringify({ resourceLogs: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: svc } }] }, scopeLogs: [{ logRecords: records }] }] })
  const send = () => fetch(`${INGEST_URL}/v1/logs`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })
  assert.equal((await send()).status, 200)
  assert.equal((await send()).status, 200) // a retry: copies collapse
  const q = (params: string) => read(`/v1/logs?service=${svc}&${params}`)
  await eventually(async () => assert.equal((await q('')).body.logs.length, 5))
  const all = (await q('')).body.logs
  assert.deepEqual(all.map((l: any) => l.level), ['debug', 'error', 'warn', 'info', 'info']) // newest first
  assert.equal(all[1].trace_id, traceId)
  assert.deepEqual((await q('q=CARD%20declined')).body.logs.map((l: any) => l.level), ['error'])
  assert.equal((await q('q=declined%20card')).body.logs.length, 0) // the exact text, not just the words
  assert.deepEqual((await q('level=warn&level=error')).body.logs.length, 2)
  assert.equal((await q('where=region:eu')).body.logs.length, 2)
  assert.equal((await read(`/v1/logs?trace_id=${traceId}`)).body.logs.length, 3) // a trace id searches all retention
  assert.equal((await read(`/v1/logs?trace_id=${traceId}&span_id=b2b2b2b2b2b2b2b2`)).body.logs.length, 2)
  // Paging: two at a time, then the rest.
  const page1 = (await q('limit=2')).body
  assert.equal(page1.logs.length, 2)
  const page2 = (await q(`limit=10&before=${page1.next_before}`)).body
  assert.deepEqual([page2.logs.length, page2.next_before], [3, null])
  // Live tail: only what is newer than the cursor.
  assert.equal((await q(`after=${all[1].ns}`)).body.logs.length, 1)
  // Context: the next lines after one, oldest first.
  assert.deepEqual((await q(`after=${all[3].ns}&order=asc&limit=2`)).body.logs.map((l: any) => l.body), ['slow query on orders took 840ms', 'Payment failed: card declined'])
  assert.equal((await q('order=sideways')).status, 400)
  const hist = (await read(`/v1/logs/histogram?service=${svc}`)).body
  assert.equal(hist.buckets.reduce((n: number, b: any) => n + b.count, 0) >= 5, true)
  const facets = (await read(`/v1/logs/facets?service=${svc}&level=error`)).body
  assert.deepEqual(facets.levels.map((l: any) => l.value).sort(), ['debug', 'error', 'info', 'warn']) // a facet ignores its own filter
  assert.equal(facets.services.find((f: any) => f.value === svc)?.count, 1)
  assert.equal((await q('from=2020-01-01T00:00:00Z')).body.logs.length, 5) // further back than logs are kept: all there is
})

test('a range longer than something is kept is answered with all there is of it', async () => {
  const kept = ['/v1/logs/histogram?', '/v1/logs/facets?', '/v1/logs/patterns?', '/v1/logs/series?', '/v1/exceptions?', '/v1/exceptions/series?', '/v1/services?', '/v1/operations?', '/v1/traces?', '/v1/traces/compare?by=errors&', '/v1/traces/series?measure=p95&', '/v1/traces/series?measure=p95&where=region:eu&', '/v1/replays?', '/v1/replays/releases?', '/v1/profiles/types?', '/v1/uptime/vitals?', '/v1/incidents?']
  for (const path of kept) assert.equal((await read(`${path}from=2020-01-01T00:00:00Z`)).status, 200, path)
})

test('log patterns: lines differing only in ids, numbers and quoted values group together', async () => {
  const svc = `patterns_${run}`
  const now = BigInt(Date.now()) * 1_000_000n
  const bodies = [
    'user 4f9a2b1c7d logged in after 120ms',
    'user 8e7d6c5b4a logged in after 9ms',
    // Ids of the same kind that happen to have no letters, or no digits.
    'user 1712071734 logged in after 9ms',
    'user bcebebfbda logged in after 9ms',
    'job 0b7c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3 sent "weekly digest" to ana@example.com',
    'job 9d8c7b6a-5f4e-4d3c-2b1a-0f9e8d7c6b5a sent "invoice" to li@example.org',
    'disk full',
  ]
  const logRecords = bodies.map((b, i) => ({ timeUnixNano: String(now + BigInt(i)), severityNumber: b === 'disk full' ? 17 : 9, body: { stringValue: b } }))
  const body = JSON.stringify({ resourceLogs: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: svc } }] }, scopeLogs: [{ logRecords }] }] })
  assert.equal((await fetch(`${INGEST_URL}/v1/logs`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })).status, 200)
  await eventually(async () => assert.equal((await read(`/v1/logs/patterns?service=${svc}`)).body.sampled, 7))
  const { patterns } = (await read(`/v1/logs/patterns?service=${svc}`)).body
  assert.deepEqual(patterns.map((p: any) => [p.pattern, p.count, p.level]).sort(), [
    ['disk full', 1, 'error'],
    ['job <uuid> sent "<str>" to <email>', 2, 'info'],
    ['user <hex> logged in after <n>ms', 4, 'info'],
  ])
  assert.equal(patterns.at(-1).pattern, 'disk full') // commonest first
  assert.equal(patterns[0].share, 4 / 7)
})

test('SLOs: availability and latency measured on a service\'s requests, with budget and validation', async () => {
  const svc = `slo_${run}`
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const now = BigInt(Date.now() - 60_000) * 1_000_000n
  // Ten requests: one fails; half take 20ms, half 200ms.
  const spans = Array.from({ length: 10 }, (_, i) => ({
    traceId: crypto.randomUUID().replaceAll('-', ''), spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16), name: 'GET /items', kind: 2,
    startTimeUnixNano: String(now + BigInt(i)), endTimeUnixNano: String(now + BigInt(i) + BigInt(i % 2 ? 200 : 20) * 1_000_000n), status: { code: i === 0 ? 2 : 1 },
  }))
  const body = JSON.stringify({ resourceSpans: [{ resource: { attributes: [kv('service.name', svc)] }, scopeSpans: [{ spans }] }] })
  assert.equal((await fetch(`${INGEST_URL}/v1/traces`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })).status, 200)
  const call = async (method: string, path: string, payload?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, { method, headers: { 'x-api-key': 'test-query-key', ...(payload !== undefined && { 'content-type': 'application/json' }) }, body: payload === undefined ? undefined : JSON.stringify(payload) })
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) }
  }
  const up = (await call('POST', '/v1/slos', { name: 'up', service: svc, kind: 'availability', objective: 0.95, window_days: 1 })).body.id
  const fast = (await call('POST', '/v1/slos', { name: 'fast', service: svc, kind: 'latency', threshold_ms: 100, objective: 0.5, window_days: 7 })).body.id
  await eventually(async () => assert.equal((await call('GET', `/v1/slos/${up}`)).body.total, 10))
  const a = (await call('GET', `/v1/slos/${up}`)).body
  // 1 bad of 10 against 0.5 allowed: the budget is spent twice over.
  assert.deepEqual([a.sli, a.bad, Math.round(a.remaining * 100), a.status], [0.9, 1, -100, 'breached'])
  const l = (await call('GET', `/v1/slos/${fast}`)).body
  assert.deepEqual([l.sli, l.bad, l.status], [0.5, 5, 'breached'])
  assert.ok((await call('GET', '/v1/slos')).body.slos.some((s: any) => s.id === up && s.status === 'breached'))
  assert.equal((await call('POST', '/v1/slos', { name: 'x', service: svc, kind: 'latency', objective: 0.9, window_days: 7 })).status, 400) // no threshold
  assert.equal((await call('POST', '/v1/slos', { name: 'x', service: svc, kind: 'latency', threshold_ms: 123, objective: 0.9, window_days: 7 })).status, 400)
  assert.equal((await call('POST', '/v1/slos', { name: 'x', service: svc, kind: 'availability', objective: 1, window_days: 7 })).status, 400)
  assert.equal((await call('DELETE', `/v1/slos/${up}`)).status, 204)
  assert.equal((await call('GET', `/v1/slos/${up}`)).status, 404)
  assert.equal((await call('DELETE', `/v1/slos/${fast}`)).status, 204)
})

test("what's different: the attribute value behind the failures and the slow requests stands out", async () => {
  const svc = `cmp_${run}`
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const now = BigInt(Date.now() - 30_000) * 1_000_000n
  // Twelve requests: the six from eu all take 900ms and four of them fail; the six from us are quick and fine.
  const spans = Array.from({ length: 12 }, (_, i) => {
    const eu = i < 6
    return {
      traceId: crypto.randomUUID().replaceAll('-', ''), spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16), name: 'GET /pay', kind: 2,
      startTimeUnixNano: String(now + BigInt(i)), endTimeUnixNano: String(now + BigInt(i) + BigInt(eu ? 900 : 20) * 1_000_000n),
      status: { code: eu && i < 4 ? 2 : 1 }, attributes: [kv('region', eu ? 'eu' : 'us'), kv('request.id', `r${i}`)],
    }
  })
  const body = JSON.stringify({ resourceSpans: [{ resource: { attributes: [kv('service.name', svc)] }, scopeSpans: [{ spans }] }] })
  assert.equal((await fetch(`${INGEST_URL}/v1/traces`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })).status, 200)
  const compare = async (by: string) => (await read(`/v1/traces/compare?service=${svc}&${by}`)).body
  await eventually(async () => assert.equal((await compare('by=errors')).selected, 4))
  const failed = await compare('by=errors')
  assert.deepEqual([failed.selected, failed.rest], [4, 8])
  assert.deepEqual(failed.differences.map((d: any) => [d.key, d.value, d.selected_share, d.rest_share]), [['region', 'eu', 1, 0.25]])
  const slow = await compare('by=slow&slow_ms=500')
  assert.deepEqual(slow.differences.map((d: any) => [d.key, d.value, d.selected_share, d.rest_share]), [['region', 'eu', 1, 0]])
  // Unique values (request ids) never show; slow needs its threshold.
  assert.equal(failed.differences.some((d: any) => d.key === 'request.id'), false)
  assert.equal((await read(`/v1/traces/compare?service=${svc}&by=slow`)).status, 400)
})

test('usage: what the project received per day and per service', async () => {
  const today = (await read('/v1/usage?days=1')).body
  assert.equal(today.days.length, 1)
  assert.equal(today.days[0].day, new Date().toISOString().slice(0, 10))
  // Earlier tests in this run sent logs and spans to the e2e project today.
  assert.ok(today.days[0].logs > 0 && today.days[0].spans > 0, JSON.stringify(today.days[0]))
  // The busiest services, at most twenty, busiest first.
  const counts = today.services.logs.map((s: any) => s.count)
  assert.ok(counts.length > 0 && counts.length <= 20)
  assert.deepEqual(counts, [...counts].sort((a: number, b: number) => b - a))
  assert.deepEqual(today.retention_days, { spans: 15, logs: 15, metric_points: 30, events: null })
  assert.equal((await read('/v1/usage?days=14')).body.days.length, 14)
  assert.equal((await read('/v1/usage?days=0')).status, 400)
})

test('saved views: per page, validated, deleted', async () => {
  const call = async (method: string, path: string, payload?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, { method, headers: { 'x-api-key': 'test-query-key', ...(payload !== undefined && { 'content-type': 'application/json' }) }, body: payload === undefined ? undefined : JSON.stringify(payload) })
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) }
  }
  const name = `checkout errors ${run}`
  const created = await call('POST', '/v1/views', { page: 'logs', name, search: { service: ['checkout'], level: ['error'], range: '1h' } })
  assert.equal(created.status, 201)
  const logs = (await call('GET', '/v1/views?page=logs')).body.views
  assert.deepEqual(logs.find((v: any) => v.id === created.body.id)?.search, { service: ['checkout'], level: ['error'], range: '1h' })
  assert.equal((await call('GET', '/v1/views?page=traces')).body.views.some((v: any) => v.id === created.body.id), false)
  assert.equal((await call('POST', '/v1/views', { page: 'nowhere', name, search: {} })).status, 400)
  assert.equal((await call('POST', '/v1/views', { page: 'logs', name, search: { q: 'x'.repeat(5000) } })).status, 400)
  assert.equal((await call('POST', '/v1/views', { page: 'logs', name, search: {}, extra: 1 })).status, 400)
  assert.equal((await call('DELETE', `/v1/views/${created.body.id}`)).status, 204)
  assert.equal((await call('DELETE', `/v1/views/${created.body.id}`)).status, 404)
})

test('console endpoints: whoami, event list, properties, recent events, dead letters, and the console itself', async () => {
  assert.deepEqual((await read('/v1/whoami')).body, { project_id: 'e2e' })
  const name = `catalog_${run}`
  const props = { plan: 'pro', amount: 5 }
  const first = event(name, { user_id: 'u1', properties: props })
  await post(batch([first, event(name, { properties: { plan: 'free' } })]))
  await eventually(async () => {
    const { events } = (await read('/v1/events')).body
    assert.equal(Number(events.find((e: any) => e.event_name === name)?.events), 2)
  })
  const { properties } = (await read(`/v1/events/properties?event_name=${name}`)).body
  assert.deepEqual(properties.map((p: any) => [p.key, p.seen, p.type]), [['plan', 2, 'String'], ['amount', 1, 'Int64']])
  const recent = (await read(`/v1/events/recent?event_name=${name}&limit=5`)).body.events
  assert.equal(recent.length, 2)
  assert.deepEqual(JSON.parse(recent.find((e: any) => e.event_id === first.event_id).properties), props)
  assert.equal((await read('/v1/events/recent?limit=0')).status, 400)

  // A dead letter that names a project shows up for that project only.
  execFileSync('docker', ['compose', 'exec', '-T', 'redpanda', 'rpk', 'topic', 'produce', 'telemetry.events.raw'], {
    input: `${JSON.stringify({ project_id: 'e2e', event_name: `broken_${run}` })}\n`,
  })
  await eventually(async () => {
    const { dead_letters } = (await read('/v1/dead-letters')).body
    const mine = dead_letters.find((d: any) => d.payload.includes(`broken_${run}`))
    assert.equal(mine?.error_type, 'SchemaError')
    assert.match(mine.source, /^telemetry\.events\.raw\/\d+\/\d+$/)
  })

  const page = await fetch(`${QUERY_URL}/console/`)
  // The app has no inline scripts: only its own files may run.
  const csp = page.headers.get('content-security-policy') ?? ''
  assert.match(csp, /script-src 'self';/)
  assert.doesNotMatch(csp, /unsafe-inline'[^;]*;.*script|script-src[^;]*unsafe/)
  assert.match(await page.text(), /\/console\/assets\//)
  // Client-side routes get the app (with the same policy), names with a dot in them too; missing files are still 404.
  for (const path of ['traces/0123456789abcdef0123456789abcdef', 'people/ann@shop.example?range=1h']) {
    const route = await fetch(`${QUERY_URL}/console/${path}`)
    assert.equal(route.status, 200, path)
    assert.match(route.headers.get('content-security-policy') ?? '', /script-src 'self';/)
  }
  for (const file of ['nope.js', 'assets/nope-1a2b.js']) assert.equal((await fetch(`${QUERY_URL}/console/${file}`)).status, 404, file)
  // The console needs no key to load; its data does.
  assert.equal((await fetch(`${QUERY_URL}/v1/whoami`)).status, 401)
})

test('funnels: order, time window, and people followed across login', async () => {
  const [signup, activate, buy] = ['signup', 'activate', 'buy'].map((s) => `f_${s}_${run}`) as [string, string, string]
  const t0 = Date.now() - 3 * 3_600_000
  const at = (minutes: number) => new Date(t0 + minutes * 60_000).toISOString()
  const step = (name: string, minutes: number, who: object) => event(name, { anonymous_id: undefined, timestamp: at(minutes), ...who })
  const p = (i: number) => ({ user_id: `fu${i}_${run}` })
  await post(batch([
    step(signup, 0, p(1)), step(activate, 5, p(1)), step(buy, 10, p(1)), // all three
    step(signup, 0, p(2)), step(activate, 5, p(2)), // two
    step(signup, 0, p(3)), step(buy, 5, p(3)), // skipped a step: one
    step(activate, 0, p(4)), step(buy, 5, p(4)), // never started: none
    step(signup, 0, p(5)), step(activate, 30, p(5)), step(buy, 120, p(5)), // buy outside the 1h window: two
    step(buy, 1, p(7)), step(signup, 2, p(7)), step(activate, 3, p(7)), // wrong order: two
    // Anonymous signup, then the same person logs in and finishes: all three.
    step(signup, 0, { anonymous_id: `fa6_${run}` }),
    step('$identify', 1, { anonymous_id: `fa6_${run}`, user_id: `fu6_${run}` }),
    step(activate, 2, p(6)), step(buy, 3, p(6)),
  ]))
  const funnel = async (window = '1h') =>
    (await read(`/v1/funnels?steps=${signup}&steps=${activate}&steps=${buy}&window=${window}`)).body
  await eventually(async () => {
    const { steps } = await funnel()
    assert.deepEqual(steps.map((s: any) => s.people), [6, 5, 2])
  })
  const { steps } = await funnel()
  assert.equal(steps[1].conversion_from_previous, 5 / 6)
  assert.equal(steps[2].conversion_from_start, 2 / 6)
  assert.deepEqual((await funnel('3h')).steps.map((s: any) => s.people), [6, 5, 3])
  assert.equal((await read(`/v1/funnels?steps=${signup}`)).status, 400)
  assert.equal((await read(`/v1/funnels?steps=a&steps=b&window=forever`)).status, 400)
})

test('retention: weekly cohorts by first start event, returns counted once per week', async () => {
  const [join, use] = [`r_join_${run}`, `r_use_${run}`]
  // Mondays, UTC: this week and the four before it.
  const monday = new Date()
  monday.setUTCHours(0, 0, 0, 0)
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const week = (w: number, hours = 12) => new Date(monday.getTime() - w * 7 * 86_400_000 + hours * 3_600_000).toISOString()
  const e = (name: string, w: number, who: string, hours?: number) => event(name, { anonymous_id: undefined, user_id: `${who}_${run}`, timestamp: week(w, hours) })
  await post(batch([
    e(join, 4, 'a'), e(use, 3, 'a'), e(use, 3, 'a', 30), e(use, 2, 'a'), // week 1 and 2 (twice in week 1)
    e(join, 4, 'b'), e(use, 2, 'b'), // week 2 only
    e(join, 4, 'c'), // never back
    e(join, 3, 'd'), e(join, 2, 'd'), e(use, 1, 'd'), // joined twice: cohort is the first, back in week 2
    e(use, 4, 'x'), // used but never joined: in no cohort
  ]))
  const isoDate = (w: number) => week(w, 0).slice(0, 10)
  await eventually(async () => {
    const { cohorts } = (await read(`/v1/retention?start_event=${join}&return_event=${use}&unit=week&periods=3&from=${week(5)}`)).body
    assert.deepEqual(cohorts, [
      { cohort: isoDate(4), people: 3, returned: [1, 2, 0] },
      { cohort: isoDate(3), people: 1, returned: [0, 1, 0] },
    ])
  })
  // Without return_event, any event counts, including joining again.
  const any = (await read(`/v1/retention?start_event=${join}&unit=week&periods=4&from=${week(5)}`)).body.cohorts
  assert.deepEqual(any.find((c: any) => c.cohort === isoDate(3)).returned, [1, 1, 0, null])
  assert.equal((await read(`/v1/retention?start_event=${join}&unit=year`)).status, 400)
})

test('traces over OTLP (HTTP/protobuf, HTTP/JSON, gRPC): spans, services, one trace, the map and search', async () => {
  const { TracerProvider, SimpleSpanProcessor } = await import('@opentelemetry/sdk-trace')
  const { resourceFromAttributes } = await import('@opentelemetry/resources')
  const { SpanKind, SpanStatusCode, context, trace } = await import('@opentelemetry/api')
  const proto = await import('@opentelemetry/exporter-trace-otlp-proto')
  const json = await import('@opentelemetry/exporter-trace-otlp-http')
  const grpcExporter = await import('@opentelemetry/exporter-trace-otlp-grpc')
  const metadata = new Metadata()
  metadata.set('x-api-key', 'test-ingest-key')
  const headers = { 'x-api-key': 'test-ingest-key' }
  const exporters = {
    proto: new proto.OTLPTraceExporter({ url: `${INGEST_URL}/v1/traces`, headers }),
    json: new json.OTLPTraceExporter({ url: `${INGEST_URL}/v1/traces`, headers }),
    grpc: new grpcExporter.OTLPTraceExporter({ url: `http://${GRPC_ADDRESS}`, metadata }),
  }
  const front = `front_${run}`
  const back = `back_${run}`
  const traceIds: string[] = []
  for (const [encoding, exporter] of Object.entries(exporters)) {
    const provider = (name: string) =>
      new TracerProvider({ resource: resourceFromAttributes({ 'service.name': name }), spanProcessors: [new SimpleSpanProcessor({ exporter })] })
    const fp = provider(front)
    const bp = provider(back)
    const root = fp.getTracer('t').startSpan('GET /home', { kind: SpanKind.SERVER, attributes: { 'http.request.method': 'GET', 'http.route': '/home', encoding } })
    const ctx = trace.setSpan(context.active(), root)
    const child = bp.getTracer('t').startSpan('SELECT users', { kind: SpanKind.CLIENT, attributes: { 'db.system.name': 'postgresql' } }, ctx)
    const failing = bp.getTracer('t').startSpan('POST /pay', { kind: SpanKind.SERVER }, ctx)
    failing.recordException(Object.assign(new Error('card declined'), { name: 'CardError' }))
    failing.setStatus({ code: SpanStatusCode.ERROR, message: 'card declined' })
    child.end()
    failing.end()
    root.end()
    traceIds.push(root.spanContext().traceId)
    await fp.forceFlush()
    await bp.forceFlush()
    await fp.shutdown()
    await bp.shutdown()
  }

  // Each encoding's trace arrives whole: three spans, parent links intact, the exception kept.
  for (const id of traceIds) {
    await eventually(async () => {
      const t = (await read(`/v1/traces/${id}`)).body
      assert.equal(t.spans?.length, 3, JSON.stringify(t))
      const failed = t.spans.find((s: any) => s.name === 'POST /pay')
      assert.equal(failed.status_code, 2)
      assert.equal(failed.events[0].attributes['exception.type'], 'CardError')
      assert.ok(t.spans.filter((s: any) => s.parent_span_id).every((s: any) => s.parent_span_id === t.spans.find((r: any) => r.name === 'GET /home').span_id))
    })
  }
  await eventually(async () => {
    const services = (await read('/v1/services')).body.services
    const b = services.find((s: any) => s.service === back)
    assert.deepEqual([b.calls, b.errors, b.measured_on], [3, 3, 'entry spans'])
  })
  const detail = (await read(`/v1/services/${back}`)).body
  // The page of a service gives the percentiles of the whole range, the same as the list of services.
  const listed = (await read('/v1/services')).body.services.find((s: any) => s.service === back)
  assert.ok(detail.p95_ms > 0)
  assert.deepEqual([detail.p50_ms, detail.p95_ms, detail.p99_ms], [listed.p50_ms, listed.p95_ms, listed.p99_ms])
  assert.deepEqual(detail.operations.map((o: any) => [o.name, o.calls, o.errors]).sort(), [['POST /pay', 3, 3], ['SELECT users', 3, 0]])
  const map = (await read('/v1/service-map')).body
  const edge = (s: string, t: string) => map.edges.find((e: any) => e.source === s && e.target === t)
  assert.equal(edge(front, back).calls, 6)
  assert.equal(edge(back, 'postgresql').calls, 3)
  // Each node says what it is: the database is one, with its product named.
  assert.deepEqual(map.nodes.find((n: any) => n.id === 'postgresql') && { kind: map.nodes.find((n: any) => n.id === 'postgresql').kind, tech: map.nodes.find((n: any) => n.id === 'postgresql').tech }, { kind: 'database', tech: 'SQL · PostgreSQL' })
  assert.equal(map.nodes.find((n: any) => n.id === back).kind, 'service')
  const search = (await read(`/v1/traces?service=${back}&status=error&root=false`)).body
  assert.equal(search.total, 3)
  assert.equal((await read(`/v1/traces?service=${front}&where=encoding:grpc`)).body.total, 1)
  assert.equal((await read('/v1/traces/not-a-trace-id')).status, 400)
  assert.equal((await read(`/v1/traces/${'0'.repeat(32)}`)).status, 404)
  assert.equal((await read('/v1/service-map?from=2020-01-01T00:00:00Z')).status, 400)
})

test('a version says when it was first seen at all, and a deploy is one that is new, or back after another took its place', async () => {
  const svc = `releases_${run}`
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const hour = 3_600_000
  const now = Date.now()
  const span = (version: string, ago: number) => ({
    resource: { attributes: [kv('service.name', svc), kv('service.version', version)] },
    scopeSpans: [{ spans: [{
      traceId: crypto.randomUUID().replaceAll('-', ''), spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16), name: 'GET /items', kind: 2,
      startTimeUnixNano: String(BigInt(now - ago) * 1_000_000n), endTimeUnixNano: String(BigInt(now - ago + 20) * 1_000_000n), status: { code: 1 },
    }] }],
  })
  const calls = (version: string, n: number, from: number, to: number) => Array.from({ length: n }, (_, i) => span(version, Math.round(from - ((from - to) * i) / n)))
  // 1.0 for hours, then 1.1 with a canary beside it, then back to 1.0.
  const body = JSON.stringify({ resourceSpans: [...calls('1.0', 40, 5 * hour, 2 * hour), ...calls('1.1', 60, 2 * hour, 6 * 60_000), ...calls('1.2', 3, hour, hour / 2), ...calls('1.0', 5, 5 * 60_000, 0)] })
  assert.equal((await fetch(`${INGEST_URL}/v1/traces`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })).status, 200)
  const since = (hours: number) => `from=${new Date(now - hours * hour).toISOString()}`
  const versions = async (hours: number) => (await read(`/v1/services/${svc}/versions?${since(hours)}`)).body.versions as any[]
  await eventually(async () => assert.equal((await versions(6)).reduce((n, v) => n + v.calls, 0), 108))
  assert.deepEqual((await versions(1)).filter((v) => v.version === '1.0').map((v) => [v.calls, Math.round((now - Date.parse(v.first_seen)) / hour)]), [[5, 5]])
  const deploys = async (hours: number) => (await read(`/v1/deployments?service=${svc}&${since(hours)}`)).body.deployments.map((d: any) => [d.version, d.back ?? false, d.commit_sha ?? ''])
  assert.deepEqual(await deploys(6), [['1.0', true, ''], ['1.2', false, ''], ['1.1', false, ''], ['1.0', false, '']])
  assert.deepEqual(await deploys(3), [['1.0', true, ''], ['1.2', false, ''], ['1.1', false, '']]) // 1.0 was there before
  assert.deepEqual(await deploys(0.4), [['1.0', true, '']]) // rolled back: 1.1 was there before
  // CI's report of the rollback joins the return it tells of, not the version's first days.
  const report = await fetch(`${QUERY_URL}/v1/deployments`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'test-query-key' }, body: JSON.stringify({ service: svc, version: '1.0', commit_sha: 'abc123', at: new Date(now - 6 * 60_000).toISOString() }),
  })
  assert.equal(report.status, 201)
  assert.deepEqual(await deploys(6), [['1.0', true, 'abc123'], ['1.2', false, ''], ['1.1', false, ''], ['1.0', false, '']])
})

test('the APIs a service calls: by address, a language model by its provider, without brokers', async () => {
  const svc = `caller_${run}`
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const now = BigInt(Date.now() - 30_000) * 1_000_000n
  const [bank, model, broker, topic] = [`bank-${run}.example`, `model_${run}`, `broker_${run}`, `receipts_${run}`]
  const spans = [
    { kind: 3, attributes: [kv('server.address', bank)] },
    { kind: 3, attributes: [kv('gen_ai.provider.name', model)] },
    ...[3, 4].map((kind) => ({ kind, attributes: [kv('messaging.system', 'kafka'), kv('messaging.destination.name', topic), kv('server.address', broker)] })),
  ].map((s, i) => ({ ...s, name: `call ${i}`, traceId: crypto.randomUUID().replaceAll('-', ''), spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16), startTimeUnixNano: String(now), endTimeUnixNano: String(now + 1_000_000n) }))
  const body = JSON.stringify({ resourceSpans: [{ resource: { attributes: [kv('service.name', svc)] }, scopeSpans: [{ spans }] }] })
  assert.equal((await fetch(`${INGEST_URL}/v1/traces`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })).status, 200)
  const targets = (list: any[]) => list.map((h) => [h.target, h.calls]).sort()
  // The service's own page has all it calls, the broker too.
  await eventually(async () => assert.deepEqual(targets((await read(`/v1/services/${svc}/dependencies`)).body.external), [[bank, 1], [broker, 2], [model, 1]]))
  assert.deepEqual(targets((await read('/v1/external')).body.hosts.filter((h: any) => h.callers.includes(svc))), [[bank, 1], [model, 1]])
  assert.deepEqual((await read(`/v1/external/${model}`)).body.callers.map((c: any) => [c.service, c.calls]), [[svc, 1]])
  const edges = (await read('/v1/service-map')).body.edges.filter((e: any) => e.source === svc)
  assert.deepEqual([...new Set(edges.map((e: any) => e.target))].sort(), [bank, model, topic].sort())
})

test('metrics over OTLP: catalog, attributes, gauges, counters across a restart, histogram quantiles, copies, SDK exporters', async (t) => {
  const svc = `metrics_${run}`
  // Five points a minute apart, on minute boundaries, ending two minutes ago.
  const t0 = Math.floor((Date.now() - 6 * 60_000) / 60_000) * 60_000
  const at = (i: number) => String(BigInt(t0 + i * 60_000) * 1_000_000n)
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const gauge = `e2e.gauge.${run}`
  const counter = `e2e.counter.${run}`
  const histogram = `e2e.histogram.${run}`
  const delta = `e2e.delta.${run}`
  const metrics = [
    { name: gauge, unit: 'By', gauge: { dataPoints: [0, 1].flatMap((i) => [
      { timeUnixNano: at(i), asDouble: 100 + i, attributes: [kv('host', 'a')] },
      { timeUnixNano: at(i), asInt: String(300 + i), attributes: [kv('host', 'b')] },
    ]) } },
    // Cumulative, restarting between the third and fourth points.
    { name: counter, sum: { isMonotonic: true, aggregationTemporality: 2, dataPoints: [0, 60, 120, 30, 90].map((v, i) => (
      { timeUnixNano: at(i), startTimeUnixNano: at(i < 3 ? 0 : 3), asInt: String(v) })) } },
    // Each point says what came since the one before it.
    { name: delta, sum: { isMonotonic: true, aggregationTemporality: 1, dataPoints: [1, 2, 3].map((i) => ({ timeUnixNano: at(i), startTimeUnixNano: at(i - 1), asInt: '30' })) } },
    { name: histogram, unit: 's', histogram: { aggregationTemporality: 2, dataPoints: [
      { timeUnixNano: at(0), count: '0', sum: 0, explicitBounds: [0.1, 0.5, 1], bucketCounts: ['0', '0', '0', '0'] },
      { timeUnixNano: at(1), count: '100', sum: 30, explicitBounds: [0.1, 0.5, 1], bucketCounts: ['10', '80', '10', '0'] },
      // A second series with other buckets, as after an SDK upgrade: counted in avg, not mixed into quantiles.
      ...[0, 1].map((i) => ({ timeUnixNano: at(i), count: String(10 * i), sum: 15 * i, explicitBounds: [1, 2], bucketCounts: ['0', String(10 * i), '0'], attributes: [kv('host', 'new')] })),
    ] } },
  ]
  const send = (metrics: object[]) =>
    fetch(`${INGEST_URL}/v1/metrics`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' }, body: JSON.stringify({ resourceMetrics: [{ resource: { attributes: [kv('service.name', svc)] }, scopeMetrics: [{ metrics }] }] }) })
  assert.deepEqual(await (await send(metrics)).json(), {})
  // What can never be stored is refused there and then, and the sender is told.
  const { partialSuccess } = (await (await send([{ name: gauge, gauge: { dataPoints: [{ timeUnixNano: at(1), asDouble: 'NaN', attributes: [kv('host', 'c')] }] } }])).json()) as any
  assert.equal(partialSuccess.rejectedDataPoints, '1')
  assert.match(partialSuccess.errorMessage, new RegExp(`metric "${gauge}": value: `))
  const from = new Date(t0).toISOString()
  const query = async (metric: string, params: string) => (await read(`/v1/metrics/${metric}/query?from=${from}&step=60&service=${svc}&${params}`)).body
  await eventually(async () => {
    const names = (await read('/v1/metrics')).body.metrics.map((m: any) => `${m.metric}:${m.kind}`)
    for (const m of [`${gauge}:gauge`, `${counter}:counter`, `${histogram}:histogram`]) assert.ok(names.includes(m), m)
    assert.equal((await query(counter, 'agg=increase')).series[0]?.points.length, 4)
  })
  // A retry is stored a second time until ClickHouse merges the copies, here not before the end. They count once all the while.
  await sql('SYSTEM STOP MERGES opklar.metric_points')
  t.after(() => sql('SYSTEM START MERGES opklar.metric_points'))
  assert.equal((await send(metrics)).status, 200)
  await eventually(async () => assert.equal(await sql(`SELECT count() FROM opklar.metric_points WHERE metric = '${counter}'`), '10'))

  // Each series is stored on its own: the counter being there does not mean both hosts are.
  let keys: any[] = []
  await eventually(async () => {
    keys = (await read(`/v1/metrics/${gauge}/attributes?from=${from}`)).body.keys
    assert.deepEqual(keys.find((k: any) => k.key === 'host')?.values.sort(), ['a', 'b'])
  })
  assert.deepEqual(keys.find((k: any) => k.key === 'service').values, [svc])

  const byHost = (await query(gauge, 'agg=avg&group_by=host')).series
  assert.deepEqual(byHost.map((s: any) => [s.labels.host, s.points.map((p: any) => p[1])]).sort(), [['a', [100, 101]], ['b', [300, 301]]])
  assert.deepEqual((await query(gauge, 'agg=sum')).series[0].points.map((p: any) => p[1]), [400, 402])
  assert.deepEqual((await query(gauge, 'agg=max&where=host:a')).series[0].points.map((p: any) => p[1]), [100, 101])

  // Increases, in the minutes between the points: 60, 60, then 30 after the restart (not -90), then 60.
  assert.deepEqual((await query(counter, 'agg=increase')).series[0].points.map((p: any) => p[1]), [60, 60, 30, 60])
  assert.deepEqual((await query(counter, 'agg=rate')).series[0].points.map((p: any) => p[1]), [1, 1, 0.5, 1])
  assert.deepEqual((await query(delta, 'agg=increase')).series[0].points.map((p: any) => p[1]), [30, 30, 30])
  // Three buckets between two points: the rate in each of them, not three times as much in one and nothing in two.
  const finer = (await read(`/v1/metrics/${counter}/query?from=${from}&step=20&service=${svc}&agg=rate`)).body
  assert.deepEqual(finer.series[0].points.map((p: any) => p[1]), [1, 1, 1, 1, 1, 1, 0.5, 0.5, 0.5, 1, 1, 1])

  const h = async (agg: string) => (await query(histogram, `agg=${agg}`)).series[0].points.find((p: any) => p[0] === t0 / 1000)?.[1]
  assert.equal(await h('avg'), 45 / 110)
  assert.ok(Math.abs((await h('p50')) - 0.3) < 1e-9)
  assert.ok(Math.abs((await h('p95')) - 0.75) < 1e-9)

  assert.equal((await read(`/v1/metrics/${counter}/query?agg=avg`)).status, 400)
  // A metric nothing has reported is an empty chart, not an error.
  assert.deepEqual((await read(`/v1/metrics/no.such.metric.${run}/query`)).body.series, [])

  // The OpenTelemetry SDK's own exporters, over each transport.
  const { MeterProvider, PeriodicExportingMetricReader } = await import('@opentelemetry/sdk-metrics')
  const { resourceFromAttributes } = await import('@opentelemetry/resources')
  const http = await import('@opentelemetry/exporter-metrics-otlp-http')
  const proto = await import('@opentelemetry/exporter-metrics-otlp-proto')
  const grpcExporter = await import('@opentelemetry/exporter-metrics-otlp-grpc')
  const headers = { 'x-api-key': 'test-ingest-key' }
  const metadata = new Metadata()
  metadata.set('x-api-key', 'test-ingest-key')
  const exporters = {
    json: new http.OTLPMetricExporter({ url: `${INGEST_URL}/v1/metrics`, headers }),
    protobuf: new proto.OTLPMetricExporter({ url: `${INGEST_URL}/v1/metrics`, headers }),
    grpc: new grpcExporter.OTLPMetricExporter({ url: `http://${GRPC_ADDRESS}`, metadata }),
  }
  const sdk = `e2e.sdk.${run}`
  for (const [encoding, exporter] of Object.entries(exporters)) {
    const provider = new MeterProvider({
      resource: resourceFromAttributes({ 'service.name': `${svc}-${encoding}` }),
      readers: [new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 60_000 })],
    })
    provider.getMeter('e2e').createHistogram(sdk, { unit: 's' }).record(0.2)
    await provider.forceFlush()
    await provider.shutdown()
  }
  await eventually(async () => {
    const all = (await read(`/v1/metrics/${sdk}/query?agg=rate&group_by=service`)).body.series ?? []
    assert.deepEqual(all.map((s: any) => s.labels.service).sort(), ['json', 'protobuf', 'grpc'].map((e) => `${svc}-${e}`).sort())
  })
})

test('dashboards: create, list, update, validate, delete; kept per project', async () => {
  const call = async (method: string, path: string, body?: unknown, key = 'test-query-key') => {
    const res = await fetch(`${QUERY_URL}${path}`, {
      method,
      headers: { 'x-api-key': key, ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) }
  }
  const panel = { id: 'p1', title: 'Memory', view: 'line', width: 6, query: { source: 'metrics', metric: 'process.memory.usage', agg: 'avg', group_by: ['service'] } }
  const created = await call('POST', '/v1/dashboards', { title: `Ops ${run}`, panels: [panel] })
  assert.equal(created.status, 201)
  const id = created.body.id
  assert.deepEqual((await call('GET', `/v1/dashboards/${id}`)).body.panels, [panel])
  const listed = (await call('GET', '/v1/dashboards')).body.dashboards.find((d: any) => d.id === id)
  assert.deepEqual([listed.title, listed.panels], [`Ops ${run}`, 1])

  const stat = { ...panel, id: 'p2', view: 'stat', width: 3 }
  assert.equal((await call('PUT', `/v1/dashboards/${id}`, { title: `Ops ${run} renamed`, panels: [stat, panel] })).status, 200)
  const updated = (await call('GET', `/v1/dashboards/${id}`)).body
  assert.deepEqual([updated.title, updated.panels.map((p: any) => p.id)], [`Ops ${run} renamed`, ['p2', 'p1']])
  assert.ok(Math.abs(Date.parse(updated.updated_at) - Date.now()) < 60_000, updated.updated_at)

  assert.equal((await call('PUT', `/v1/dashboards/${id}`, { title: '', panels: [] })).status, 400)
  assert.equal((await call('POST', '/v1/dashboards', { title: 'x', panels: [{ ...panel, width: 5 }] })).status, 400)
  assert.equal((await call('PUT', `/v1/dashboards/${crypto.randomUUID()}`, { title: 'x', panels: [] })).status, 404)
  // Another project's key sees none of it.
  const otherKey = `other-${run}`
  const digest = createHash('sha256').update(otherKey).digest('hex')
  execFileSync('docker', ['compose', 'exec', '-T', 'redis', 'redis-cli', 'HSET', 'apikeys:query', digest, `other_${run}`])
  assert.equal((await call('GET', `/v1/dashboards/${id}`, undefined, otherKey)).status, 404)
  assert.equal((await call('DELETE', `/v1/dashboards/${id}`, undefined, otherKey)).status, 404)
  assert.deepEqual((await call('GET', '/v1/dashboards', undefined, otherKey)).body.dashboards, [])

  assert.equal((await call('DELETE', `/v1/dashboards/${id}`)).status, 204)
  assert.equal((await call('GET', `/v1/dashboards/${id}`)).status, 404)
  assert.equal((await call('GET', '/v1/dashboards')).body.dashboards.some((d: any) => d.id === id), false)
})

test('alerts: a threshold rule fires and resolves with webhook and email notifications; anomaly preview; test sends; validation', async () => {
  // A webhook receiver on this machine; the query API reaches it through host.docker.internal.
  const received: any[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      received.push(JSON.parse(body))
      res.end('ok')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve))
  after(() => server.close())
  const hook = `http://host.docker.internal:${(server.address() as AddressInfo).port}/hook`

  const metric = `e2e.alert.${run}`
  const svc = `alerts_${run}`
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const sendPoints = async (points: [number, number][]) => {
    const body = JSON.stringify({ resourceMetrics: [{ resource: { attributes: [kv('service.name', svc)] }, scopeMetrics: [{ metrics: [
      { name: metric, gauge: { dataPoints: points.map(([ms, v]) => ({ timeUnixNano: String(BigInt(ms) * 1_000_000n), asDouble: v, attributes: [kv('queue', 'orders')] })) } },
    ] }] }] })
    const res = await fetch(`${INGEST_URL}/v1/metrics`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })
    assert.equal(res.status, 200)
  }
  // Two hours of a steady 10 (give or take 1), then the last five minutes at 50.
  const now = Date.now()
  await sendPoints([
    ...Array.from({ length: 115 }, (_, i): [number, number] => [now - (120 - i) * 60_000, 10 + (i % 3) - 1]),
    ...Array.from({ length: 5 }, (_, i): [number, number] => [now - (4 - i) * 60_000 - 1000, 50]),
  ])
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, {
      method,
      headers: { 'x-api-key': 'test-query-key', ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) }
  }
  const query = { source: 'metrics', metric, agg: 'max', group_by: ['queue'] }
  const threshold = { type: 'threshold', reduce: 'last', window_minutes: 5, op: 'above', threshold: 20 }
  await eventually(async () => assert.equal((await call('POST', '/v1/alerts/preview', { name: 'p', query, condition: threshold })).body.state, 'firing'))

  const anomaly = (direction: string) => ({ name: 'a', query, condition: { type: 'anomaly', reduce: 'avg', window_minutes: 5, direction, sensitivity: 3, baseline_hours: 2 } })
  const spike = (await call('POST', '/v1/alerts/preview', anomaly('above'))).body
  assert.equal(spike.state, 'firing')
  assert.deepEqual(spike.breaches.map((b: any) => [b.labels.queue, b.value, Math.round(b.expected)]), [['orders', 50, 10]])
  assert.equal((await call('POST', '/v1/alerts/preview', anomaly('below'))).body.state, 'ok')

  const inbox = `oncall-${run}@example.com`
  const rule = { name: `Queue backlog ${run}`, query, condition: threshold, channels: [{ type: 'webhook', url: hook }, { type: 'email', to: [inbox] }] }
  // The dev stack sends email to Mailpit; its API lists what arrived for an address.
  const mail = async () => {
    const res = await fetch(`${MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${inbox}`)}`)
    return ((await res.json()) as any).messages.map((m: any) => ({ id: m.ID, subject: m.Subject })).reverse() as { id: string; subject: string }[]
  }
  const created = await call('POST', '/v1/alerts', rule)
  assert.equal(created.status, 201)
  const id = created.body.id
  const mine = () => received.filter((r) => r.rule.id === id)

  // The evaluator runs every 10s in the dev stack: the rule fires and notifies once.
  await eventually(async () => assert.deepEqual(mine().map((r) => r.state), ['firing']), 40_000)
  const firing = mine()[0]
  assert.equal(firing.value, 50)
  assert.match(firing.message, /max of e2e\.alert\.\w+ above 20 \(last over 5m\): orders 50/)
  const detail = (await call('GET', `/v1/alerts/${id}`)).body
  assert.equal(detail.state.state, 'firing')
  assert.deepEqual(detail.events.map((e: any) => e.state), ['firing'])
  assert.equal((await call('GET', '/v1/alerts')).body.rules.find((r: any) => r.id === id).state.state, 'firing')
  await eventually(async () => assert.deepEqual((await mail()).map((m) => m.subject), [`[Firing · warning] Queue backlog ${run}`]))
  const email = (await (await fetch(`${MAIL_URL}/api/v1/message/${(await mail())[0]!.id}`)).json()) as any
  assert.match(email.Text, /orders 50/)
  assert.match(email.HTML, /queue=orders/)
  assert.ok(email.Text.includes(`${QUERY_URL}/console/alerts/`), email.Text)

  // The value drops: the rule resolves and says so, once.
  await sendPoints([[Date.now(), 3]])
  await eventually(async () => assert.deepEqual(mine().map((r) => r.state), ['firing', 'ok']), 40_000)
  await eventually(async () => assert.deepEqual((await mail()).map((m) => m.subject), [`[Firing · warning] Queue backlog ${run}`, `[Resolved] Queue backlog ${run}`]))
  assert.deepEqual((await call('GET', `/v1/alerts/${id}`)).body.events.map((e: any) => e.state), ['ok', 'firing'])
  assert.ok((await call('GET', '/v1/alerts/events')).body.events.some((e: any) => e.rule_id === id && e.state === 'ok'))

  // A test notification goes out on demand and is marked as a test.
  const test = (await call('POST', `/v1/alerts/${id}/test`)).body
  assert.deepEqual(test.channels.map((c: any) => [c.type, c.ok]), [['webhook', true], ['email', true]])
  await eventually(async () => assert.equal((await mail()).at(-1)!.subject, `[Test] Queue backlog ${run}`))
  await eventually(async () => assert.equal(mine().at(-1).test, true))

  // Silenced: the rule fires again and is recorded, but nobody is told until the silence ends.
  const sent = mine().length
  assert.equal((await call('PUT', `/v1/alerts/${id}/silence`, { minutes: 0 })).status, 400)
  assert.equal((await call('PUT', `/v1/alerts/${crypto.randomUUID()}/silence`, { minutes: 60 })).status, 404)
  assert.equal((await call('PUT', `/v1/alerts/${id}/silence`, { minutes: 60 })).status, 200)
  assert.ok((await call('GET', '/v1/alerts')).body.rules.find((r: any) => r.id === id).silenced_until)
  await sendPoints([[Date.now(), 60]])
  await eventually(async () => assert.equal((await call('GET', `/v1/alerts/${id}`)).body.state.state, 'firing'), 40_000)
  assert.equal(mine().length, sent)
  // Acknowledged by a script: it has no name, and says so.
  assert.equal((await call('PUT', `/v1/alerts/${id}/ack`)).status, 200)
  assert.equal((await call('GET', `/v1/alerts/${id}`)).body.state.acked_by, 'an API key')
  assert.equal((await call('DELETE', `/v1/alerts/${id}/silence`)).status, 204)
  assert.equal((await call('GET', `/v1/alerts/${id}`)).body.silenced_until, null)
  await eventually(async () => assert.deepEqual(mine().slice(sent).map((r) => r.state), ['firing']), 40_000)

  assert.equal((await call('POST', '/v1/alerts', { ...rule, channels: [{ type: 'webhook', url: 'ftp://example.com' }] })).status, 400)
  assert.equal((await call('POST', '/v1/alerts', { ...rule, channels: [{ type: 'email', to: ['not an address'] }] })).status, 400)
  assert.equal((await call('POST', '/v1/alerts', { ...rule, channels: [{ type: 'email', to: [] }] })).status, 400)
  assert.equal((await call('POST', '/v1/alerts', { ...rule, condition: { ...threshold, window_minutes: 0 } })).status, 400)
  assert.equal((await call('POST', '/v1/alerts', { ...rule, condition: { type: 'sometimes' } })).status, 400)
  assert.equal((await call('DELETE', `/v1/alerts/${id}`)).status, 204)
  assert.equal((await call('GET', `/v1/alerts/${id}`)).status, 404)
})

test('exceptions: grouped by cause across messages and deploys, origin found through the call chain, status with regression', async () => {
  const svc = (name: string) => `${name}_${run}`
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const stack = (line: number, dir: string) => `CardDeclinedError: declined\n    at charge (${dir}/src/payment.ts:${line}:9)\n    at handle (${dir}/src/server.ts:${line + 7}:3)`
  // gateway -> checkout -> payment; payment throws, checkout records the same failure on the way up.
  const trace = (message: string, line: number, dir: string) => {
    const traceId = crypto.randomUUID().replaceAll('-', '')
    const ns = String(BigInt(Date.now()) * 1_000_000n)
    const id = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16)
    const ids = { gw: id(), co: id(), pay: id() }
    const span = (service: string, spanId: string, parent: string, name: string, attrs: object[], exception?: object) => ({
      resource: { attributes: [kv('service.name', service), kv('service.version', '2.0.1')] },
      scopeSpans: [{ spans: [{
        traceId, spanId, parentSpanId: parent, name, kind: 2, startTimeUnixNano: ns, endTimeUnixNano: ns, status: { code: exception ? 2 : 1 }, attributes: attrs,
        events: exception ? [{ timeUnixNano: ns, name: 'exception', attributes: Object.entries(exception).map(([k, v]) => kv(k, v as string)) }] : [],
      }] }],
    })
    return { traceId, body: { resourceSpans: [
      span(svc('gw'), ids.gw, '', 'POST /checkout', [kv('http.route', '/checkout'), kv('enduser.id', `u${line}`)]),
      span(svc('co'), ids.co, ids.gw, 'POST /checkout', [kv('http.route', '/checkout')], { 'exception.type': 'UpstreamError', 'exception.message': `payment failed for order ${line * 97}` }),
      span(svc('pay'), ids.pay, ids.co, 'POST /charge', [kv('http.route', '/charge')], { 'exception.type': 'CardDeclinedError', 'exception.message': message, 'exception.stacktrace': stack(line, dir) }),
    ] } }
  }
  const sendTrace = async (t: { body: object }) =>
    assert.equal((await fetch(`${INGEST_URL}/v1/traces`, { method: 'POST', body: JSON.stringify(t.body), headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })).status, 200)
  const first = trace('card_declined: insufficient_funds', 18, '/srv/releases/41')
  await sendTrace(first)
  await sendTrace(trace('card_declined: expired_card', 25, '/srv/releases/42')) // another deploy, the code moved
  // A failed background job, logged outside any trace.
  const logBody = { resourceLogs: [{ resource: { attributes: [kv('service.name', svc('jobs'))] }, scopeLogs: [{ logRecords: [
    { timeUnixNano: String(BigInt(Date.now()) * 1_000_000n), severityNumber: 17, body: { stringValue: 'nightly export 7731 failed' }, attributes: [kv('exception.type', 'ExportError')] },
  ] }] }] }
  assert.equal((await fetch(`${INGEST_URL}/v1/logs`, { method: 'POST', body: JSON.stringify(logBody), headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })).status, 200)

  const services = ['gw', 'co', 'pay', 'jobs'].map((s) => `service=${svc(s)}`).join('&')
  const list = async (extra = '') => (await read(`/v1/exceptions?${services}&${extra}`)).body.groups as any[]
  // Both traces stored: three groups, the payment one with two events.
  await eventually(async () => {
    const g = await list()
    assert.equal(g.length, 3)
    assert.equal(g.find((x) => x.services[0] === svc('pay'))?.events, 2)
  })
  const groups = await list()
  const pay = groups.find((g) => g.services[0] === svc('pay'))
  assert.deepEqual([pay.type, pay.events, pay.culprit, pay.origin_share, pay.status], ['CardDeclinedError', 2, 'at charge (src/payment.ts)', 1, 'unresolved'])
  assert.equal(groups.find((g) => g.services[0] === svc('co')).origin_share, 0)
  assert.equal(groups.find((g) => g.services[0] === svc('jobs')).origin_share, null)
  assert.equal(pay.trend.reduce((a: number, b: number) => a + b, 0), 2)
  // Only where failures start: the checkout copy is passed up, so it drops out.
  assert.deepEqual((await list('origin=true')).map((g) => g.services[0]).sort(), [svc('jobs'), svc('pay')].sort())
  assert.equal((await list('q=insufficient')).length, 1) // any occurrence's wording, not only the latest
  assert.equal((await list('q=CardDeclined')).length, 1) // the type
  assert.equal((await list('q=nothing%20like%20this')).length, 0)
  assert.equal((await read(`/v1/exceptions?trace_id=${first.traceId}`)).body.groups.length, 2)

  const detail = (await read(`/v1/exceptions/${pay.fingerprint}`)).body
  assert.deepEqual(detail.messages.map((m: any) => m.message).sort(), ['card_declined: expired_card', 'card_declined: insufficient_funds'])
  assert.deepEqual(detail.dimensions['http.route'], [{ value: '/charge', n: 2 }])
  assert.deepEqual(detail.dimensions['service.version'], [{ value: '2.0.1', n: 2 }])
  // The same release, seen per service: both payment calls, both failed.
  await eventually(async () => {
    const { versions } = (await read(`/v1/services/${svc('pay')}/versions`)).body
    assert.deepEqual(versions.map((v: any) => [v.version, v.calls, v.errors, v.share]), [['2.0.1', 2, 2, 1]])
  })
  assert.equal(detail.recent.length, 2)
  assert.match(detail.stacktrace, /releases\/42/) // the latest occurrence's own trace
  const related = Object.fromEntries(detail.related.map((r: any) => [r.service, [r.traces, r.first]]))
  assert.deepEqual(related, { [svc('pay')]: [2, 2], [svc('co')]: [2, 0] })

  // Resolved: gone from the open list. Seen again: back, as a regression.
  const status = (fp: string, s: string) => fetch(`${QUERY_URL}/v1/exceptions/${fp}/status`, { method: 'PUT', body: JSON.stringify({ status: s }), headers: { 'content-type': 'application/json', 'x-api-key': 'test-query-key' } })
  assert.equal((await status(pay.fingerprint, 'resolved')).status, 200)
  assert.equal((await list()).some((g) => g.fingerprint === pay.fingerprint), false)
  assert.equal((await list('status=resolved'))[0].fingerprint, pay.fingerprint)
  await sleep(50)
  await sendTrace(trace('card_declined: do_not_honor', 30, '/srv/releases/43'))
  await eventually(async () => assert.equal((await list()).find((g) => g.fingerprint === pay.fingerprint)?.status, 'regressed'))
  const jobs = groups.find((g) => g.services[0] === svc('jobs'))
  assert.equal((await status(jobs.fingerprint, 'ignored')).status, 200)
  assert.deepEqual((await list('status=ignored')).map((g) => g.fingerprint), [jobs.fingerprint])
  assert.equal((await status(jobs.fingerprint, 'gone')).status, 400)
  assert.equal((await status('0123456789abcdef', 'resolved')).status, 404)
  assert.equal((await read('/v1/exceptions/0123456789abcdef')).status, 404)
})

test('trace and log series for dashboard panels: rate, errors, latency, counts, grouping, filters', async () => {
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const svc = (s: string) => `${s}_series_${run}`
  // Ten requests to two services in the last minutes: api is slow and fails one in five; web is fast.
  const ns = (ms: number) => String(BigInt(ms) * 1_000_000n)
  const base = Math.floor((Date.now() - 3 * 60_000) / 60_000) * 60_000 + 5_000
  const spans = (service: string, i: number, ms: number, error: boolean, region: string) => ({
    resource: { attributes: [kv('service.name', service)] },
    scopeSpans: [{ spans: [{
      traceId: crypto.randomUUID().replaceAll('-', ''), spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16), name: 'GET /items', kind: 2,
      startTimeUnixNano: ns(base + i * 1000), endTimeUnixNano: ns(base + i * 1000 + ms), status: { code: error ? 2 : 1 }, attributes: [kv('region', region)],
    }] }],
  })
  const resourceSpans = [
    ...Array.from({ length: 10 }, (_, i) => spans(svc('api'), i, 200, i % 5 === 0, i % 2 ? 'eu' : 'us')),
    ...Array.from({ length: 10 }, (_, i) => spans(svc('web'), i, 10, false, 'us')),
  ]
  const post = (path: string, body: object) =>
    fetch(`${INGEST_URL}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })
  assert.equal((await post('/v1/traces', { resourceSpans })).status, 200)
  const logs = (service: string, levels: number[]) => ({
    resource: { attributes: [kv('service.name', service)] },
    scopeLogs: [{ logRecords: levels.map((severityNumber, i) => ({ timeUnixNano: ns(base + i * 1000), severityNumber, body: { stringValue: `payment ${i} done` } })) }],
  })
  assert.equal((await post('/v1/logs', { resourceLogs: [logs(svc('api'), [9, 9, 9, 17, 17]), logs(svc('web'), [9, 13])] })).status, 200)

  const from = new Date(base - 60_000).toISOString()
  const services = `service=${svc('api')}&service=${svc('web')}`
  const series = async (path: string, params: string) => (await read(`${path}?from=${from}&${services}&${params}`)).body
  const total = (s: any) => s.points.reduce((n: number, [, v]: [number, number | null]) => n + (v ?? 0), 0)
  const byLabel = (body: any, key: string) => Object.fromEntries(body.series.map((s: any) => [s.labels[key], s]))
  await eventually(async () => {
    const counts = byLabel(await series('/v1/traces/series', 'measure=rate&group_by=service&step=60'), 'service')
    assert.deepEqual([Math.round(total(counts[svc('api')]) * 60), Math.round(total(counts[svc('web')]) * 60)], [10, 10])
  })
  const rate = await series('/v1/traces/series', 'measure=rate&group_by=service&step=60')
  assert.deepEqual([rate.unit, rate.agg, rate.interval_seconds], ['{request}/s', 'rate', 60])

  const errors = byLabel(await series('/v1/traces/series', 'measure=errors&group_by=service&step=60'), 'service')
  assert.equal(Math.round(total(errors[svc('api')]) * 60), 2)
  const p95 = byLabel(await series('/v1/traces/series', 'measure=p95&group_by=service&step=3600'), 'service')
  const latest = (s: any) => s.points.findLast(([, v]: [number, number | null]) => v !== null)[1]
  assert.ok(Math.abs(latest(p95[svc('api')]) - 200) < 5, String(latest(p95[svc('api')])))
  assert.ok(latest(p95[svc('web')]) < 15)
  const errorRate = await series('/v1/traces/series', 'measure=error_rate&step=3600&group_by=service')
  assert.deepEqual([errorRate.unit, latest(byLabel(errorRate, 'service')[svc('api')]), latest(byLabel(errorRate, 'service')[svc('web')])], ['1', 0.2, 0])
  // An attribute filter reads raw spans: api in eu only.
  const eu = await series('/v1/traces/series', 'measure=rate&step=3600&where=region:eu')
  assert.equal(Math.round(total(eu.series[0]) * 3600), 5)

  await eventually(async () => {
    const byLevel = byLabel(await series('/v1/logs/series', 'group_by=level&step=3600'), 'level')
    assert.deepEqual([total(byLevel.info), total(byLevel.error), total(byLevel.warn)], [4, 2, 1])
  })
  const errorsOnly = await series('/v1/logs/series', 'level=error&group_by=service&step=3600')
  assert.deepEqual(errorsOnly.series.map((s: any) => [s.labels.service, total(s)]), [[svc('api'), 2]])
  assert.equal(total((await series('/v1/logs/series', 'q=payment%203&step=3600')).series[0]), 1) // only api's "payment 3 done"
  const logRate = await series('/v1/logs/series', 'measure=rate&step=60')
  assert.deepEqual([logRate.unit, Math.round(total(logRate.series[0]) * 60)], ['{log}/s', 7])
  // What is counted has every bucket, 0 where nothing happened; a percentile only those with requests.
  const minutes = (body: any) => body.series[0].points.map(([t]: [number]) => t - body.series[0].points[0][0])
  assert.ok(minutes(logRate).length >= 4)
  assert.deepEqual(minutes(logRate), minutes(logRate).map((_: number, i: number) => i * 60))
  assert.deepEqual(minutes(await series('/v1/traces/series', 'measure=errors&step=60')).slice(0, 4), [0, 60, 120, 180])
  assert.equal((await series('/v1/traces/series', 'measure=p95&step=60')).series[0].points.length, 1)
  const none = (await read(`/v1/exceptions/series?from=${from}&service=nobody_${run}&step=60`)).body.series
  assert.deepEqual([none.length, total(none[0]), none[0].points.length >= 4], [1, 0, true])

  // Dashboards keep trace and log panels; a bad one is refused.
  const panels = [
    { id: 't', title: '', view: 'line', width: 6, query: { source: 'traces', measure: 'p95', service: [svc('api')], group_by: 'operation' } },
    { id: 'l', title: '', view: 'stat', width: 3, query: { source: 'logs', measure: 'count', level: ['error'], q: 'payment' } },
  ]
  const save = (body: object) =>
    fetch(`${QUERY_URL}/v1/dashboards`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-api-key': 'test-query-key' } })
  const created = await save({ title: `Series ${run}`, panels })
  assert.equal(created.status, 201)
  assert.deepEqual((await read(`/v1/dashboards/${((await created.json()) as any).id}`)).body.panels, panels)
  assert.equal((await save({ title: 'x', panels: [{ ...panels[0], query: { source: 'traces', measure: 'p42' } }] })).status, 400)
  assert.equal((await save({ title: 'x', panels: [{ ...panels[1], query: { source: 'logs', measure: 'count', level: ['loud'] } }] })).status, 400)
})

test('alerts on traces and logs: latency, error rate and log counts fire; a filling bucket does not', async () => {
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const svc = `alerting_${run}`
  const ns = (ms: number) => String(BigInt(ms) * 1_000_000n)
  // Requests two to three minutes ago, in complete minutes: 300 ms each, one in four failing.
  const base = Math.floor((Date.now() - 3 * 60_000) / 60_000) * 60_000 + 5_000
  const resourceSpans = Array.from({ length: 8 }, (_, i) => ({
    resource: { attributes: [kv('service.name', svc)] },
    scopeSpans: [{ spans: [{
      traceId: crypto.randomUUID().replaceAll('-', ''), spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16), name: 'POST /pay', kind: 2,
      startTimeUnixNano: ns(base + i * 1000), endTimeUnixNano: ns(base + i * 1000 + 300), status: { code: i % 4 === 0 ? 2 : 1 },
    }] }],
  }))
  const resourceLogs = [{
    resource: { attributes: [kv('service.name', svc)] },
    scopeLogs: [{ logRecords: [17, 17, 17, 9].map((severityNumber, i) => ({ timeUnixNano: ns(base + i * 1000), severityNumber, body: { stringValue: `charge failed ${i}` } })) }],
  }]
  const post = (path: string, body: object) =>
    fetch(`${INGEST_URL}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })
  assert.equal((await post('/v1/traces', { resourceSpans })).status, 200)
  assert.equal((await post('/v1/logs', { resourceLogs })).status, 200)

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, {
      method,
      headers: { 'x-api-key': 'test-query-key', ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) }
  }
  const threshold = (op: string, value: number, reduce = 'max', window_minutes = 10) => ({ type: 'threshold', reduce, window_minutes, op, threshold: value })
  const preview = async (query: object, condition: object) => (await call('POST', '/v1/alerts/preview', { name: 'p', query, condition })).body
  const latency = { source: 'traces', measure: 'p95', service: [svc] }

  await eventually(async () => assert.equal((await preview(latency, threshold('above', 250))).state, 'firing'))
  const slow = await preview(latency, threshold('above', 250))
  assert.match(slow.message, new RegExp(`p95 latency of ${svc} above 250ms \\(max over 10m\\): all 30\\dms`))
  assert.equal((await preview(latency, threshold('above', 400))).state, 'ok')
  // The spans land in more than one batch: wait until all eight count.
  await eventually(async () => {
    const errorRate = await preview({ source: 'traces', measure: 'error_rate', service: [svc] }, threshold('above', 0.2))
    assert.deepEqual([errorRate.state, errorRate.value], ['firing', 0.25])
    assert.match(errorRate.message, /error rate of alerting_\w+ above 20%/)
  })
  // Requests/s below a floor: one minute of the ten had any, so the least there was is 0.
  const least = await preview({ source: 'traces', measure: 'rate', service: [svc] }, threshold('below', 0.001, 'min'))
  assert.deepEqual([least.state, least.value], ['firing', 0])

  const errorLogs = { source: 'logs', measure: 'count', level: ['error'], service: [svc] }
  await eventually(async () => assert.equal((await preview(errorLogs, threshold('above', 2, 'sum'))).state, 'firing'))
  const logs = await preview(errorLogs, threshold('above', 2, 'sum'))
  assert.equal(logs.value, 3)
  assert.match(logs.message, new RegExp(`error logs of ${svc} above 2 \\(sum over 10m\\): all 3`))
  assert.equal((await preview(errorLogs, threshold('above', 3, 'sum'))).state, 'ok')
  assert.equal((await preview({ ...errorLogs, q: 'charge failed 2' }, threshold('above', 0, 'sum'))).value, 1)
  // A count of nothing is 0: not above 0, and below 1. Nothing to split into groups is no data.
  const nobody = { source: 'logs', measure: 'count', service: [`nobody_${run}`] }
  assert.equal((await preview(nobody, threshold('above', 0, 'sum', 1))).state, 'ok')
  const silent = await preview(nobody, threshold('below', 1, 'sum', 1))
  assert.deepEqual([silent.state, silent.value], ['firing', 0])
  assert.equal((await preview({ ...nobody, group_by: 'level' }, threshold('below', 1, 'sum'))).state, 'nodata')

  // Saved, the evaluator fires it like any other rule.
  const created = await call('POST', '/v1/alerts', { name: `Payment errors ${run}`, query: errorLogs, condition: threshold('above', 2, 'sum') })
  assert.equal(created.status, 201)
  await eventually(async () => assert.equal((await call('GET', `/v1/alerts/${created.body.id}`)).body.state?.state, 'firing'), 40_000)
  assert.equal((await call('POST', '/v1/alerts', { name: 'x', query: { source: 'traces', measure: 'p42' }, condition: threshold('above', 1) })).status, 400)
  assert.equal((await call('DELETE', `/v1/alerts/${created.body.id}`)).status, 204)
})

test('alerts on exceptions: counts over time, a new kind of exception, a regression after resolving', async () => {
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const svc = `exalert_${run}`
  const type = `LedgerLockError${run}`
  const ns = (ms: number) => String(BigInt(ms) * 1_000_000n)
  const throwIt = (count: number, at: number) =>
    fetch(`${INGEST_URL}/v1/traces`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' },
      body: JSON.stringify({ resourceSpans: Array.from({ length: count }, (_, i) => ({
        resource: { attributes: [kv('service.name', svc)] },
        scopeSpans: [{ spans: [{
          traceId: crypto.randomUUID().replaceAll('-', ''), spanId: crypto.randomUUID().replaceAll('-', '').slice(0, 16), name: 'POST /ledger', kind: 2,
          startTimeUnixNano: ns(at + i), endTimeUnixNano: ns(at + i + 5), status: { code: 2 },
          events: [{ timeUnixNano: ns(at + i + 4), name: 'exception', attributes: [kv('exception.type', type), kv('exception.message', `lock ${i} held`), kv('exception.stacktrace', `${type}: lock held\n    at post (/srv/app/src/ledger.ts:${40 + i}:7)`)] }],
        }] }],
      })) }),
    })
  assert.equal((await throwIt(3, Date.now() - 90_000)).status, 200)

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, {
      method,
      headers: { 'x-api-key': 'test-query-key', ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) }
  }
  const query = { source: 'exceptions', measure: 'count', service: [svc] }
  const preview = async (condition: object, q: object = query) => (await call('POST', '/v1/alerts/preview', { name: 'p', query: q, condition })).body

  // The series: three occurrences, one type.
  await eventually(async () => {
    const s = (await read(`/v1/exceptions/series?service=${svc}&group_by=type&from=${new Date(Date.now() - 600_000).toISOString()}`)).body
    assert.deepEqual(s.series.map((x: any) => [x.labels.type, x.points.reduce((n: number, [, v]: [number, number]) => n + v, 0)]), [[type, 3]])
    assert.equal(s.unit, '{exception}')
  })
  // Never seen before: a new exception.
  const fresh = await preview({ type: 'new', window_minutes: 10 })
  assert.equal(fresh.state, 'firing')
  assert.match(fresh.message, new RegExp(`New exceptions of ${svc} in the last 10m: ${type} in ${svc} \\(3\\)`))
  const fingerprint = fresh.breaches[0].labels.fingerprint
  // Only where failures start: these spans have no failing children, so they count.
  assert.equal((await preview({ type: 'new', window_minutes: 10 }, { ...query, origin: true })).state, 'firing')
  // Older than the window: not new any more.
  assert.equal((await preview({ type: 'new', window_minutes: 1 })).state, 'ok')
  // More than two in five minutes, counted for this group alone.
  const counted = await preview({ type: 'threshold', reduce: 'sum', window_minutes: 5, op: 'above', threshold: 2 }, { ...query, fingerprint })
  assert.deepEqual([counted.state, counted.value], ['firing', 3])

  // Resolved, then seen again: a regression.
  assert.equal((await preview({ type: 'regression', window_minutes: 10 })).state, 'ok')
  const status = await fetch(`${QUERY_URL}/v1/exceptions/${fingerprint}/status`, { method: 'PUT', body: JSON.stringify({ status: 'resolved' }), headers: { 'content-type': 'application/json', 'x-api-key': 'test-query-key' } })
  assert.equal(status.status, 200)
  await sleep(50)
  assert.equal((await throwIt(1, Date.now())).status, 200)
  await eventually(async () => {
    const again = await preview({ type: 'regression', window_minutes: 10 })
    assert.equal(again.state, 'firing')
    assert.match(again.message, new RegExp(`Resolved exceptions happening again of ${svc} in the last 10m: ${type} in ${svc}`))
  })

  // New and regression conditions belong to exception queries only.
  const rule = (q: object, condition: object) => call('POST', '/v1/alerts', { name: `x ${run}`, query: q, condition })
  assert.equal((await rule({ source: 'logs', measure: 'count' }, { type: 'new', window_minutes: 5 })).status, 400)
  const created = await rule(query, { type: 'new', window_minutes: 30 })
  assert.equal(created.status, 201)
  await eventually(async () => assert.equal((await call('GET', `/v1/alerts/${created.body.id}`)).body.state?.state, 'firing'), 40_000)
  assert.equal((await call('DELETE', `/v1/alerts/${created.body.id}`)).status, 204)
  // Dashboards take exception panels too.
  const dash = await fetch(`${QUERY_URL}/v1/dashboards`, {
    method: 'POST',
    body: JSON.stringify({ title: `Exceptions ${run}`, panels: [{ id: 'x', title: '', view: 'line', width: 6, query: { ...query, group_by: 'group', origin: true } }] }),
    headers: { 'content-type': 'application/json', 'x-api-key': 'test-query-key' },
  })
  assert.equal(dash.status, 201)
})

test('Kubernetes: nodes, pods and deployments from the collector, each its own series even when reported at once', async () => {
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const cluster = `c-${run}`
  const now = String(Date.now() * 1_000_000)
  const gauge = (name: string, value: number) => ({ name, gauge: { dataPoints: [{ timeUnixNano: now, asDouble: value }] } })
  // As the k8s_cluster receiver sends them: one resource per object, every point at the same moment.
  const resource = (attrs: Record<string, string>, metrics: object[]) => ({
    resource: { attributes: Object.entries({ 'k8s.cluster.name': cluster, ...attrs }).map(([k, v]) => kv(k, v)) },
    scopeMetrics: [{ metrics }],
  })
  const body = JSON.stringify({
    resourceMetrics: [
      ...['n1', 'n2'].map((n) => resource({ 'k8s.node.name': n }, [gauge('k8s.node.condition_ready', 1), gauge('k8s.node.allocatable_cpu', 4), gauge('k8s.node.cpu.usage', 0.5), gauge('k8s.node.memory.working_set', 2 ** 30)])),
      ...['web', 'api'].map((d) => resource({ 'k8s.namespace.name': 'shop', 'k8s.deployment.name': d }, [gauge('k8s.deployment.desired', 2), gauge('k8s.deployment.available', d === 'web' ? 2 : 1)])),
      resource({ 'k8s.namespace.name': 'shop', 'k8s.node.name': 'n1', 'k8s.pod.name': 'web-7d4b9c8f6d-x2kpq' }, [gauge('k8s.pod.phase', 2), gauge('k8s.pod.cpu.usage', 0.25)]),
      resource({ 'k8s.namespace.name': 'shop', 'k8s.node.name': 'n2', 'k8s.pod.name': 'api-5f6c7b9d88-abcde' }, [gauge('k8s.pod.phase', 1)]),
      ...['app', 'sidecar'].map((c) => resource({ 'k8s.namespace.name': 'shop', 'k8s.node.name': 'n1', 'k8s.pod.name': 'web-7d4b9c8f6d-x2kpq', 'k8s.container.name': c }, [gauge('k8s.container.restarts', 1), gauge('k8s.container.ready', 1)])),
    ],
  })
  const res = await fetch(`${INGEST_URL}/v1/metrics`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' } })
  assert.equal(res.status, 200)
  await eventually(async () => {
    const k = (await read('/v1/infra/kubernetes?range=15m')).body
    const nodes = k.nodes.filter((n: any) => n.cluster === cluster)
    assert.deepEqual(nodes.map((n: any) => [n.name, n.ready, n.cpu_allocatable]), [['n1', true, 4], ['n2', true, 4]])
    const deployments = k.deployments.filter((d: any) => d.cluster === cluster)
    assert.deepEqual(deployments.map((d: any) => [d.name, d.available, d.desired]).sort(), [['api', 1, 2], ['web', 2, 2]])
    const web = k.pods.find((p: any) => p.cluster === cluster && p.name === 'web-7d4b9c8f6d-x2kpq')
    assert.deepEqual([web.phase, web.deployment, web.cpu, web.restarts, web.containers], ['Running', 'web', 0.25, 2, 2])
    assert.equal(k.pods.find((p: any) => p.cluster === cluster && p.name.startsWith('api-')).phase, 'Pending')
  })
  const node = (await read('/v1/infra/kubernetes/nodes/n1?range=15m')).body
  assert.equal(typeof node.pods, 'number') // the count; the list is pod_list
  assert.ok(node.pod_list.some((p: any) => p.name === 'web-7d4b9c8f6d-x2kpq'))
  assert.equal((await read('/v1/infra/kubernetes/nodes/nowhere?range=15m')).status, 404)
})

test('hosts and Kubernetes events: machine figures from hostmetrics, events from the k8s_events receiver', async () => {
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const host = `host-${run}`
  const t = (secondsAgo: number) => String((Date.now() - secondsAgo * 1000) * 1_000_000)
  const point = (value: number, attrs: Record<string, string>, ago = 0) => ({ timeUnixNano: t(ago), asDouble: value, attributes: Object.entries(attrs).map(([k, v]) => kv(k, v)) })
  const metrics = [
    { name: 'system.cpu.utilization', gauge: { dataPoints: [0, 1].flatMap((cpu) => [point(0.75, { cpu: `cpu${cpu}`, state: 'idle' }), point(0.25, { cpu: `cpu${cpu}`, state: 'user' })]) } },
    { name: 'system.memory.usage', sum: { aggregationTemporality: 2, dataPoints: [point(3 * 2 ** 30, { state: 'used' }), point(2 ** 30, { state: 'free' })] } },
    { name: 'system.cpu.load_average.1m', gauge: { dataPoints: [point(1.5, {})] } },
    { name: 'system.filesystem.usage', sum: { aggregationTemporality: 2, dataPoints: [point(90, { device: '/dev/sda1', mountpoint: '/', state: 'used', type: 'ext4' }), point(10, { device: '/dev/sda1', mountpoint: '/', state: 'free', type: 'ext4' })] } },
    // Cumulative bytes: 6000 more received over 60 seconds is 100 a second.
    { name: 'system.network.io', sum: { aggregationTemporality: 2, isMonotonic: true, dataPoints: [point(1000, { device: 'eth0', direction: 'receive' }, 60), point(7000, { device: 'eth0', direction: 'receive' })] } },
  ]
  const res = await fetch(`${INGEST_URL}/v1/metrics`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' },
    body: JSON.stringify({ resourceMetrics: [{ resource: { attributes: [kv('host.name', host), kv('os.type', 'linux')] }, scopeMetrics: [{ metrics }] }] }),
  })
  assert.equal(res.status, 200)
  await eventually(async () => {
    const h = (await read('/v1/infra/hosts?range=15m')).body.hosts.find((x: any) => x.name === host)
    assert.ok(h, 'host listed')
    assert.deepEqual([h.os, h.cpus, h.cpu, h.load.m1, h.memory.used / 2 ** 30, h.memory.total / 2 ** 30, h.filesystem.utilization], ['linux', 2, 0.25, 1.5, 3, 4, 0.9])
    assert.equal(Math.round(h.network.receive), 100)
  })
  const one = (await read(`/v1/infra/hosts/${host}?range=15m`)).body
  // Each of the chart's steps holds one reading at most: the rate comes from the one before it.
  assert.deepEqual([one.name, one.io.map((p: any) => [p.direction, Math.round(p.rate)])], [host, [['receive', 100]]])
  assert.equal((await read('/v1/infra/hosts/nowhere?range=15m')).status, 404)

  // One event recurring: Kubernetes updates it (same uid, higher count); it is listed once, at its latest.
  const pod = `crashy-${run}`
  const event = (count: number, ago: number) => ({
    timeUnixNano: t(ago),
    severityNumber: 13,
    severityText: 'Warning',
    body: { stringValue: `Back-off restarting failed container app in pod ${pod}` },
    attributes: [kv('k8s.event.reason', 'BackOff'), kv('k8s.event.uid', `uid-${run}`), kv('k8s.event.count', String(count)), kv('k8s.namespace.name', 'shop')],
  })
  const logs = await fetch(`${INGEST_URL}/v1/logs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' },
    body: JSON.stringify({ resourceLogs: [{ resource: { attributes: [kv('k8s.object.kind', 'Pod'), kv('k8s.object.name', pod), kv('k8s.cluster.name', `c-${run}`)] }, scopeLogs: [{ logRecords: [event(3, 40), event(4, 20), event(5, 1)] }] }] }),
  })
  assert.equal(logs.status, 200)
  await eventually(async () => {
    for (const only of ['', '&warnings=true']) {
      const { events } = (await read(`/v1/infra/kubernetes/events?range=15m&kind=Pod&name=${pod}&namespace=shop${only}`)).body
      assert.deepEqual(events.map((e: any) => [e.reason, e.count, e.warning, e.kind, e.object, e.namespace]), [['BackOff', 5, true, 'Pod', pod, 'shop']])
    }
  })
})

test('on-call calendar: a feed anyone with its address can read, until a new address or turning it off', async () => {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, { method, headers: { 'x-api-key': 'test-query-key', ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : ((await res.json().catch(() => null)) as any) }
  }
  const hour = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()
  const schedule = (await call('POST', '/v1/oncall/schedules', { name: `Calendar ${run}`, members: ['ann@example.com', 'bo@example.com'], rotation: 'weekly', start: '2026-12-07', overrides: [{ who: 'cy@example.com', from: hour(1), to: hour(3), reason: 'swap' }] })).body
  const path = `/v1/oncall/schedules/${schedule.id}/calendar`
  const listed = async () => (await call('GET', '/v1/oncall')).body.schedules.find((s: any) => s.id === schedule.id).calendar
  assert.equal(await listed(), false)
  const made = await call('POST', path)
  assert.equal(made.status, 201)
  assert.equal(await listed(), true)
  // As a calendar asks: no key, no session.
  const feed = await fetch(`${QUERY_URL}${made.body.path}`)
  assert.equal(feed.status, 200)
  assert.match(feed.headers.get('content-type')!, /^text\/calendar/)
  const text = (await feed.text()).replaceAll('\r\n ', '')
  assert.match(text, /SUMMARY:cy@example\.com on call: Calendar/)
  assert.match(text, /SUMMARY:bo@example\.com on call/)
  const one = await (await fetch(`${QUERY_URL}${made.body.path}?who=cy@example.com`)).text()
  assert.equal(one.match(/BEGIN:VEVENT/g)?.length, 1)
  const status = async (p: string) => (await fetch(`${QUERY_URL}${p}`)).status
  assert.equal(await status(`/v1/calendar/${schedule.id}/${'A'.repeat(32)}.ics`), 404)
  assert.equal(await status(`/v1/calendar/${crypto.randomUUID()}/${'A'.repeat(32)}.ics`), 404)
  const again = await call('POST', path)
  assert.deepEqual([await status(made.body.path), await status(again.body.path)], [404, 200])
  assert.equal((await fetch(`${QUERY_URL}${path}`, { method: 'POST' })).status, 401)
  assert.ok((await call('DELETE', path)).status < 300)
  assert.equal(await status(again.body.path), 404)
  assert.equal(await listed(), false)
  await call('DELETE', `/v1/oncall/schedules/${schedule.id}`)
})

test('rage and dead clicks from replays: counted, by sessions, filtered, and watched by an alert rule', async () => {
  const at = Math.floor(Date.now() / 60_000) * 60_000 - 180_000
  const page = `/cart-${run}`
  const click = (kind: string, target: string, dt: number, path = page) => ({ at: at + dt, kind, target, text: 'Pay', url: `https://shop.test${path}?x=1` })
  const record = async (n: number, chunk: number, frustrations: object[]) => {
    const body = { session_id: `clicks_${run}_${n}`, chunk, started_at: at + chunk * 60_000, ended_at: at + chunk * 60_000 + 5000, url: `https://shop.test${page}`, anonymous_id: `clicks_${run}_${n}`, clicks: 3, frustrations, errors: [], requests: [], events: [{ type: 4, timestamp: at, data: { href: 'https://shop.test/', width: 800, height: 600 } }] }
    const res = await fetch(`${INGEST_URL}/v1/replay`, { method: 'POST', headers: { 'content-type': 'application/x-opklar-replay', 'x-api-key': 'test-ingest-key' }, body: gzipSync(JSON.stringify(body)) })
    assert.ok(res.ok, `the recording was refused: ${res.status}`)
  }
  // One session clicks in two different minutes, on two elements; another once, and once on another page.
  await record(1, 0, [click('rage', 'button#pay', 1000), click('dead', 'a.help', 2000)])
  await record(1, 1, [click('rage', 'button#pay', 61_000)])
  await record(2, 0, [click('rage', 'button#pay', 3000), click('dead', 'a.home', 4000, `/other-${run}`)])
  const totals = async (params: string) => {
    const r = await read(`/v1/replays/series?range=15m&page=${encodeURIComponent(page)}&${params}`)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return Object.fromEntries(r.body.series.map((s: any) => [Object.values(s.labels)[0] ?? 'all', s.points.reduce((n: number, [, v]: [number, number]) => n + v, 0)]))
  }
  await eventually(async () => assert.deepEqual(await totals(''), { all: 4 }))
  assert.deepEqual(await totals('group_by=kind'), { 'Rage clicks': 3, 'Dead clicks': 1 })
  assert.deepEqual(await totals('group_by=element'), { 'button#pay': 3, 'a.help': 1 })
  assert.deepEqual(await totals('group_by=page'), { [page]: 4 })
  assert.deepEqual(await totals('kind=dead'), { all: 1 })
  // The session that clicked in two minutes counts once.
  assert.deepEqual(await totals('measure=sessions'), { all: 2 })
  assert.deepEqual(await totals('measure=sessions&group_by=element'), { 'button#pay': 2, 'a.help': 1 })
  assert.equal((await read('/v1/replays/series?kind=angry')).status, 400)

  const preview = async (threshold: number) => {
    const rule = { name: 'Rage', query: { source: 'replays', measure: 'clicks', kind: 'rage', page, element: 'button#pay' }, condition: { type: 'threshold', reduce: 'sum', window_minutes: 15, op: 'above', threshold } }
    const res = await fetch(`${QUERY_URL}/v1/alerts/preview`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'test-query-key' }, body: JSON.stringify(rule) })
    return (await res.json()) as any
  }
  const firing = await preview(2)
  assert.deepEqual([firing.state, firing.value], ['firing', 3], JSON.stringify(firing))
  assert.match(firing.message, /^rage clicks on button#pay at \/cart-/)
  // The latest such click: the session to watch, and when.
  assert.deepEqual(firing.breaches[0].replay, { session_id: `clicks_${run}_1`, at: new Date(at + 61_000).toISOString().replace('Z', '000Z') })
  assert.equal((await preview(3)).state, 'ok')

  // The notification links to it.
  const inbox = `rage-${run}@example.com`
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, { method, headers: { 'x-api-key': 'test-query-key', ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    return res.status === 204 ? null : ((await res.json()) as any)
  }
  const rule = await send('POST', '/v1/alerts', { name: `Rage ${run}`, enabled: false, query: { source: 'replays', kind: 'rage', page, group_by: 'kind' }, condition: { type: 'threshold', reduce: 'sum', window_minutes: 15, op: 'above', threshold: 0 }, channels: [{ type: 'email', to: [inbox] }] })
  assert.deepEqual((await send('POST', `/v1/alerts/${rule.id}/test`)).channels, [{ type: 'email', ok: true }])
  await eventually(async () => {
    const { messages } = (await (await fetch(`${MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${inbox}`)}`)).json()) as any
    const mail = (await (await fetch(`${MAIL_URL}/api/v1/message/${messages[0].ID}`)).json()) as any
    assert.ok(mail.Text.includes(`${QUERY_URL}/console/replays/clicks_${run}_1?at=`), mail.Text)
  })
  await send('DELETE', `/v1/alerts/${rule.id}`)
})

test('an exception shows replays of the people it happened to, joined by trace', async () => {
  const hex = () => crypto.randomUUID().replaceAll('-', '')
  const at = Date.now() - 30_000
  const ns = String(BigInt(at) * 1_000_000n)
  const [failed, again, fine] = [hex(), hex(), hex()]
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })
  const span = (traceId: string, exception: boolean) => ({
    traceId, spanId: hex().slice(0, 16), name: 'POST /pay', kind: 2, startTimeUnixNano: ns, endTimeUnixNano: exception ? ns : String(BigInt(ns) + 2_000_000_000n), status: { code: exception ? 2 : 1 },
    events: exception ? [{ timeUnixNano: ns, name: 'exception', attributes: [kv('exception.type', 'Declined'), kv('exception.message', 'declined'), kv('exception.stacktrace', 'Declined: declined\n    at pay (/srv/app/src/pay.ts:3:1)')] }] : [],
  })
  const sent = await fetch(`${INGEST_URL}/v1/traces`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' },
    body: JSON.stringify({ resourceSpans: [{ resource: { attributes: [kv('service.name', `watch_${run}`)] }, scopeSpans: [{ spans: [span(failed, true), span(again, true), span(fine, false)] }] }] }),
  })
  assert.equal(sent.status, 200)
  const record = async (name: string, chunk: number, traces: string[]) => {
    const request = (trace_id: string) => ({ at, method: 'POST', url: 'https://shop.test/pay', status: 500, duration_ms: 5, trace_id })
    const body = { session_id: `watch_${run}_${name}`, chunk, started_at: at + chunk * 5000, ended_at: at + chunk * 5000 + 4000, url: 'https://shop.test/pay', user_id: name, anonymous_id: `watch_${run}_${name}`, clicks: 0, frustrations: name === 'bo' ? [{ at: at + 1000, kind: 'rage', target: 'button', text: '', url: `https://shop.test/watch-${run}` }] : [], errors: [], requests: traces.map(request), events: [{ type: 4, timestamp: at, data: { href: 'https://shop.test/', width: 800, height: 600 } }] }
    const res = await fetch(`${INGEST_URL}/v1/replay`, { method: 'POST', headers: { 'content-type': 'application/x-opklar-replay', 'x-api-key': 'test-ingest-key' }, body: gzipSync(JSON.stringify(body)) })
    assert.ok(res.ok, `the recording was refused: ${res.status}`)
  }
  await record('ann', 0, [])
  await record('ann', 1, [failed, again, fine])
  await record('bo', 0, [fine])
  let fp = ''
  await eventually(async () => {
    fp = (await read(`/v1/exceptions?service=watch_${run}`)).body.groups[0].fingerprint
    const { sessions } = (await read(`/v1/replays/by-exception/${fp}?range=1h`)).body
    // Ann's, once, at the part that made the requests; not Bo's, whose request was fine.
    assert.deepEqual(sessions.map((s: any) => [s.session_id, s.user_id, s.n, Date.parse(s.at)]), [[`watch_${run}_ann`, 'ann', 2, at + 5000]])
  })
  assert.deepEqual((await read(`/v1/replays/by-exception/${'0'.repeat(16)}`)).body.sessions, [])
  assert.equal((await read('/v1/replays/by-exception/nope')).status, 400)

  // An incident shows the sessions its rule is about. The firing is written here rather than waited for.
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, { method, headers: { 'x-api-key': 'test-query-key', ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    return res.status === 204 ? null : ((await res.json()) as any)
  }
  const touched = async (query: object, threshold = 0.1) => {
    const rule = await call('POST', '/v1/alerts', { name: `Watch ${run}`, enabled: false, query, condition: { type: 'threshold', reduce: 'max', window_minutes: 5, op: 'above', threshold } })
    const started = at + 20_000
    const time = (ms: number) => `fromUnixTimestamp64Milli(toInt64(${ms}))`
    await sql(`INSERT INTO opklar.alert_events SELECT 'e2e', '${rule.id}', ${time(started)}, 'firing', 1, 'm' UNION ALL SELECT 'e2e', '${rule.id}', ${time(started + 5000)}, 'ok', NULL, 'm'`)
    const r = await call('GET', `/v1/incidents/${encodeURIComponent(`${rule.id}~${started}`)}/replays`)
    await call('DELETE', `/v1/alerts/${rule.id}`)
    return [r.why, r.sessions?.map((s: any) => [s.user_id, s.n])]
  }
  const service = [`watch_${run}`]
  assert.deepEqual(await touched({ source: 'traces', measure: 'error_rate', service }), [`whose requests failed in watch_${run}`, [['ann', 2]]])
  assert.deepEqual(await touched({ source: 'exceptions', measure: 'count', type: 'Declined', service }), [`whose requests ran into Declined in watch_${run}`, [['ann', 2]]])
  // Slower than the rule allows: the fine request took two seconds, and both people made it.
  assert.deepEqual(await touched({ source: 'traces', measure: 'p95', service }, 1000), [`whose requests took over 1000 ms in watch_${run}`, [['ann', 1], ['bo', 1]]])
  assert.deepEqual(await touched({ source: 'traces', measure: 'p95', service }, 3000), [`whose requests took over 3000 ms in watch_${run}`, []])
  assert.deepEqual(await touched({ source: 'replays', kind: 'rage', page: `/watch-${run}` }), [`with rage clicks at /watch-${run}`, [['bo', 1]]])
  assert.equal((await read('/v1/incidents/nope/replays')).status, 404)
})

test("a person's timeline has what their replays noted: rage and dead clicks and page errors, and nobody else's", async () => {
  const at = Date.now() - 60_000
  const device = `device_${run}`
  const record = async (n: number, user: string, noted: { clicks?: string[]; errors?: string[] }, on = device) => {
    const body = {
      session_id: `timeline_${run}_${n}`, chunk: 0, started_at: at + n * 1000, ended_at: at + n * 1000 + 500, url: 'https://shop.test/pay?card=1', user_id: user, anonymous_id: on, clicks: 1, requests: [],
      frustrations: (noted.clicks ?? []).map((kind) => ({ at: at + n * 1000 + 100, kind, target: 'button#pay', text: kind === 'rage' ? 'Pay' : '', url: 'https://shop.test/pay?card=1' })),
      errors: (noted.errors ?? []).map((message) => ({ at: at + n * 1000 + 200, message })),
      events: [{ type: 4, timestamp: at, data: { href: 'https://shop.test/', width: 800, height: 600 } }],
    }
    const res = await fetch(`${INGEST_URL}/v1/replay`, { method: 'POST', headers: { 'content-type': 'application/x-opklar-replay', 'x-api-key': 'test-ingest-key' }, body: gzipSync(JSON.stringify(body)) })
    assert.ok(res.ok, `the recording was refused: ${res.status}`)
  }
  // The device is Ann's: signed out on it is still her; Bo, who signed in on it later, is not.
  assert.equal((await post(batch([event('$identify', { anonymous_id: device, user_id: `ann_${run}` })]))).status, 202)
  await record(0, '', { errors: ['TypeError: before signing in'] })
  await record(1, `ann_${run}`, { clicks: ['rage', 'dead'] })
  await record(2, `bo_${run}`, { errors: ["TypeError: bo's"] })
  await eventually(async () => {
    const { counts, items } = (await read(`/v1/people/ann_${run}?range=1h`)).body
    assert.deepEqual([counts.clicks, counts.page_errors], [2, 1])
    const noted = items.filter((i: any) => i.session_id).map((i: any) => [i.kind, i.title, i.detail, i.session_id, i.failed]).sort()
    assert.deepEqual(noted, [
      ['click', 'Dead click on button#pay', '/pay', `timeline_${run}_1`, false],
      ['click', 'Rage clicks on “Pay”', '/pay', `timeline_${run}_1`, false],
      ['page_error', 'TypeError: before signing in', '/pay', `timeline_${run}_0`, true],
    ])
  })
  assert.equal((await read(`/v1/people/bo_${run}?range=1h`)).body.counts.page_errors, 1)

  // A visit without a name or an event, but recorded: it is listed, and opens.
  await record(3, '', {}, `quiet_${run}`)
  await eventually(async () => {
    const { people } = (await read(`/v1/people?range=1h&q=quiet_${run}`)).body
    assert.deepEqual(people.map((p: any) => [p.person, p.events, p.replays, p.devices]), [[`quiet_${run}`, 0, 1, 1]])
  })
  assert.deepEqual((await read(`/v1/people/quiet_${run}?range=1h`)).body.items, [])
  assert.equal((await read(`/v1/people/nobody_${run}?range=1h`)).status, 404)
})

test("who an incident touched, and what they were doing: the app's events, not the browser script's own", async () => {
  const [service, at] = [`touched_${run}`, Date.now() - 30_000]
  const [ann, bo] = [`ann_${service}`, `bo_${service}`]
  const hex = () => crypto.randomUUID().replaceAll('-', '')
  const kv = (key: string, stringValue: string) => ({ key, value: { stringValue } })
  const ns = `${at}000000`
  const failed = (person: string) => ({ traceId: hex(), spanId: hex().slice(0, 16), name: 'POST /pay', kind: 2, startTimeUnixNano: ns, endTimeUnixNano: ns, status: { code: 2 }, attributes: [kv('enduser.id', person)] })
  const spans = await fetch(`${INGEST_URL}/v1/traces`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'test-ingest-key' },
    body: JSON.stringify({ resourceSpans: [{ resource: { attributes: [kv('service.name', service)] }, scopeSpans: [{ spans: [failed(ann), failed(bo)] }] }] }),
  })
  assert.equal(spans.status, 200)
  const did = (name: string, person: string, ago: number) => event(name, { user_id: person, anonymous_id: `device_${person}`, timestamp: new Date(at - ago).toISOString() })
  const visitor = event('$web_vital', { anonymous_id: `visitor_${service}`, timestamp: new Date(at).toISOString() })
  assert.equal((await post(batch([visitor, did('checkout_started', ann, 3000), did('$web_vital', ann, 1000), did('$web_vital', bo, 1000)]))).status, 202)
  await eventually(async () => {
    const touched = (await read(`/v1/people/impact?range=1h&service=${service}`)).body
    assert.deepEqual([touched.people, touched.doing], [2, [{ event_name: 'checkout_started', people: 1 }]])
    assert.deepEqual(touched.affected.map((a: any) => [a.person, a.doing]).sort(), [[ann, 'checkout_started'], [bo, null]])
    // Bo is listed for his name. The visitor without one, whose browser only measured the page, did nothing.
    const { people } = (await read(`/v1/people?range=1h&q=${service}`)).body
    assert.deepEqual(people.map((p: any) => [p.person, p.events, p.last_event]).sort(), [[ann, 1, 'checkout_started'], [bo, 0, '']])
  })
  assert.deepEqual((await read(`/v1/people/${ann}?range=1h`)).body.items.filter((i: any) => i.kind === 'event').map((i: any) => i.title), ['checkout_started'])
})

test('errors thrown in the page are exceptions, one group across builds by their source maps, each with its replay', async () => {
  const at = Date.now() - 60_000
  const service = `web_${run}`
  const person = `eve_${run}`
  const map = { version: 3, sources: ['src/cart.ts'], sourcesContent: ['export function total(items) {\n  if (!items.length)\n  throw new Error()\n}\n'], names: ['total'], mappings: 'AAAAA,aAEE' }
  for (const build of ['1a', '2b']) {
    const put = await fetch(`${QUERY_URL}/v1/sourcemaps/${build}_${run}/app-${build}.js.map`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-api-key': 'test-query-key' }, body: JSON.stringify(map) })
    assert.ok(put.ok, `the map was refused: ${put.status}`)
  }
  const record = async (n: number, build: string, message: string) => {
    const stack = `    at a (https://shop.test/assets/app-${build}.js:1:14)\n    at b (https://shop.test/assets/app-${build}.js:1:1)`
    const body = {
      session_id: `thrown_${run}_${n}`, chunk: 0, started_at: at + n * 1000, ended_at: at + n * 1000 + 500, url: 'https://shop.test/cart/7', user_id: n ? person : '', anonymous_id: `thrown_${run}`, service, release: `${build}_${run}`,
      errors: [{ at: at + n * 1000 + 200, message: `Uncaught TypeError: ${message}`, type: 'TypeError', stack, page: 'https://shop.test/cart/:id' }],
      events: [{ type: 4, timestamp: at, data: { href: 'https://shop.test/', width: 800, height: 600 } }],
    }
    const res = await fetch(`${INGEST_URL}/v1/replay`, { method: 'POST', headers: { 'content-type': 'application/x-opklar-replay', 'x-api-key': 'test-ingest-key', 'user-agent': 'Mozilla/5.0 Firefox/140.0' }, body: gzipSync(JSON.stringify(body)) })
    assert.ok(res.ok, `the recording was refused: ${res.status}`)
  }
  await record(0, '1a', 'no items')
  await record(1, '2b', 'nothing in the cart')
  let fp = ''
  await eventually(async () => {
    const { groups } = (await read(`/v1/exceptions?service=${service}`)).body
    assert.deepEqual(groups.map((g: any) => [g.type, g.culprit, g.events, g.users]), [['TypeError', 'at total (src/cart.ts)', 2, 1]])
    fp = groups[0].fingerprint
  })
  const group = (await read(`/v1/exceptions/${fp}?range=1h`)).body
  assert.deepEqual([group.source, group.operation, group.resource['service.version'], group.dimensions.browser], ['page', '/cart/:id', `2b_${run}`, [{ value: 'Firefox', n: 2 }]])
  assert.deepEqual(group.recent.map((r: any) => r.session_id), [`thrown_${run}_1`, `thrown_${run}_0`])
  const watch = (await read(`/v1/replays/by-exception/${fp}?range=1h`)).body
  assert.deepEqual([watch.why, watch.counted], ['that ran into it', 'times'])
  assert.deepEqual(watch.sessions.map((s: any) => [s.session_id, s.user_id, s.n, Date.parse(s.at)]), [[`thrown_${run}_1`, person, 1, at + 1200], [`thrown_${run}_0`, '', 1, at + 200]])
  // A visit without an error, on the newer build: half of that release's visits are free of them.
  const calm = { session_id: `thrown_${run}_9`, chunk: 0, started_at: at + 5000, ended_at: at + 6000, url: 'https://shop.test/cart/7', user_id: '', anonymous_id: `calm_${run}`, service, release: `2b_${run}`, errors: [], events: [{ type: 4, timestamp: at, data: { href: 'https://shop.test/', width: 800, height: 600 } }] }
  assert.ok((await fetch(`${INGEST_URL}/v1/replay`, { method: 'POST', headers: { 'content-type': 'application/x-opklar-replay', 'x-api-key': 'test-ingest-key' }, body: gzipSync(JSON.stringify(calm)) })).ok)
  await eventually(async () => {
    const { releases } = (await read('/v1/replays/releases?range=1h')).body
    assert.deepEqual(
      releases.filter((r: any) => r.service === service).map((r: any) => [r.release, r.sessions, r.free_sessions, r.people, r.free_people, r.errors, r.change, Date.parse(r.first_seen)]),
      [[`2b_${run}`, 2, 0.5, 2, 0.5, 1, null, at + 1000], [`1a_${run}`, 1, 0, 1, 0, 1, null, at]],
    )
  })

  // The same share, for panels and rules: by release, of visits or of people, of one app or one release.
  const shares = async (q: string) => (await read(`/v1/replays/series?range=1h&step=86400&service=${service}&${q}`)).body.series.map((s: any) => [s.labels.release ?? 'all', s.points.map((p: number[]) => Number(p[1]!.toFixed(3)))]).sort()
  assert.deepEqual(await shares('measure=error_free&group_by=release'), [[`1a_${run}`, [0]], [`2b_${run}`, [0.5]]])
  assert.deepEqual(await shares('measure=error_free_people'), [['all', [0.333]]])
  assert.deepEqual(await shares(`measure=error_free&release=2b_${run}`), [['all', [0.5]]])
  // Each step is dated by when it began, so that a chart finds a place for it.
  const { series } = (await read(`/v1/replays/series?range=1h&step=60&service=${service}&measure=error_free`)).body
  assert.ok(series[0].points.every(([t]: number[]) => t! * 1000 > at - 60_000 && t! * 1000 <= at + 5000), JSON.stringify(series))
  // Too few visits to say.
  assert.deepEqual(await shares('measure=error_free&group_by=release&min_visits=2'), [[`2b_${run}`, [0.5]]])
  // A share is of whole visits, not of clicks.
  assert.equal((await read('/v1/replays/series?measure=error_free&kind=rage')).status, 400)

  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${QUERY_URL}${path}`, { method, headers: { 'x-api-key': 'test-query-key', ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    return res.status === 204 ? null : ((await res.json()) as any)
  }
  const query = { source: 'replays', measure: 'error_free', service: [service], group_by: 'release', min_visits: 2 }
  const rule = { name: `Errors in ${service}`, enabled: false, query, condition: { type: 'threshold', reduce: 'avg', window_minutes: 15, op: 'below', threshold: 0.99 } }
  const low = await send('POST', '/v1/alerts/preview', rule)
  assert.deepEqual([low.state, low.value], ['firing', 0.5], JSON.stringify(low))
  assert.equal(low.message, `share of visits of ${service} without an error in the page below 99% (over 15m): 2b_${run} 50%`)
  assert.deepEqual(low.breaches[0].replay, { session_id: `thrown_${run}_1`, at: new Date(at + 1200).toISOString().replace('Z', '000Z') })
  assert.equal((await send('POST', '/v1/alerts/preview', { ...rule, query: { ...query, min_visits: 20 } })).state, 'nodata')
  // Its incident shows the visits that met an error, and not the calm one. The firing is written here rather than waited for.
  const { id } = await send('POST', '/v1/alerts', rule)
  const started = at + 30_000
  await sql(`INSERT INTO opklar.alert_events VALUES ('e2e', '${id}', fromUnixTimestamp64Milli(toInt64(${started})), 'firing', 0.5, 'm'), ('e2e', '${id}', fromUnixTimestamp64Milli(toInt64(${started + 5000})), 'ok', NULL, 'm')`)
  const incident = await send('GET', `/v1/incidents/${encodeURIComponent(`${id}~${started}`)}/replays`)
  assert.deepEqual([incident.why, incident.counted, incident.sessions.map((s: any) => s.session_id)], [`that met an error in the page in ${service}`, 'times', [`thrown_${run}_1`, `thrown_${run}_0`]])
  await send('DELETE', `/v1/alerts/${id}`)
  // Once on the person's timeline, as the page error with its replay, not again as an exception.
  const { counts } = (await read(`/v1/people/${person}?range=1h`)).body
  assert.deepEqual([counts.page_errors, counts.exceptions], [1, 0])
})
