import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { formField, parseName, ProfileMessage, toProfileRows } from './profile.ts'

// strings: 0 '', 1 samples, 2 count, 3 cpu, 4 nanoseconds, 5 main, 6 handle, 7 inlinedHash, 8 span_id, 9 abc123
const strings = ['', 'samples', 'count', 'cpu', 'nanoseconds', 'main', 'handle', 'inlinedHash', 'span_id', 'abc123']
const pprof = gzipSync(
  ProfileMessage.encode(
    ProfileMessage.fromObject({
      sample_type: [
        { type: 1, unit: 2 },
        { type: 3, unit: 4 },
      ],
      function: [
        { id: 1, name: 5 },
        { id: 2, name: 6 },
        { id: 3, name: 7 },
      ],
      // Location 2 holds handle with inlinedHash inlined into it: innermost line first.
      location: [
        { id: 1, line: [{ function_id: 1 }] },
        { id: 2, line: [{ function_id: 3 }, { function_id: 2 }] },
      ],
      sample: [
        { location_id: [2, 1], value: [3, 30_000_000], label: [{ key: 8, str: 9 }] },
        { location_id: [2, 1], value: [2, 20_000_000], label: [{ key: 8, str: 9 }] },
        { location_id: [1], value: [1, 10_000_000] },
      ],
      string_table: strings,
    }),
  ).finish(),
)

test('pprof: one row per stack and type, root first, inlined frames kept, span ids read', () => {
  const rows = toProfileRows('p', { name: 'checkout{env=prod}', from: '1700000000', until: '1700000010', format: 'pprof', contentType: 'application/octet-stream', body: pprof })
  const cpu = rows.filter((r) => r.type === 'cpu')
  assert.equal(rows.length, 4)
  assert.deepEqual(cpu[0], {
    project_id: 'p',
    service: 'checkout',
    type: 'cpu',
    unit: 'nanoseconds',
    at: '2023-11-14T22:13:20.000Z',
    duration_ms: 10_000,
    stack: ['main', 'handle', 'inlinedHash'],
    value: 50_000_000,
    span_id: 'abc123',
    labels: { env: 'prod' },
  })
  assert.deepEqual(cpu[1]!.stack, ['main'])
  assert.equal(cpu[1]!.span_id, '')
})

test('folded text: the type comes from the name suffix', () => {
  const rows = toProfileRows('p', { name: 'shop.cpu{service_name=shop-api}', contentType: 'text/plain', body: Buffer.from('main;a;b 7\nmain;a 3\nmain;a;b 1\n') })
  assert.deepEqual(
    rows.map((r) => [r.service, r.type, r.stack.join(';'), r.value]),
    [
      ['shop-api', 'cpu', 'main;a;b', 8],
      ['shop-api', 'cpu', 'main;a', 3],
    ],
  )
  assert.deepEqual(rows[0]!.labels, {})
})

test('multipart: the profile field', () => {
  const b = 'XyZ'
  const body = Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="profile"; filename="profile.pprof"\r\nContent-Type: application/octet-stream\r\n\r\n`), pprof, Buffer.from(`\r\n--${b}--\r\n`)])
  assert.deepEqual(formField(body, `multipart/form-data; boundary=${b}`, 'profile'), pprof)
  assert.equal(toProfileRows('p', { name: 'checkout', contentType: `multipart/form-data; boundary=${b}`, body }).length, 4)
})

test('names and refusals', () => {
  assert.deepEqual(parseName('my.app.cpu{env=staging,region=us-west-1}'), { app: 'my.app.cpu', labels: { env: 'staging', region: 'us-west-1' } })
  assert.throws(() => parseName('a{b'))
  assert.throws(() => toProfileRows('p', { name: 'x', format: 'jfr', contentType: 'application/octet-stream', body: Buffer.from('x') }), /JFR/)
  assert.throws(() => toProfileRows('p', { name: 'x', contentType: 'text/plain', body: Buffer.alloc(0) }), /empty/)
})
