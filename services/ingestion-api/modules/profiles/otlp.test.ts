import assert from 'node:assert/strict'
import { test } from 'node:test'
import protobuf from 'protobufjs'
import { fromRoot } from '../../../shared/paths.ts'
import { otlpToProfileRows, type OtlpProfilesRequest } from '../../../shared/profile.ts'
import { decodeProfiles } from './otlp.ts'

const root = new protobuf.Root()
root.resolvePath = (_origin, target) => fromRoot(`contracts/otlp/${target}`)
root.loadSync('opentelemetry/proto/collector/profiles/v1development/profiles_service.proto')
const Request = root.lookupType('opentelemetry.proto.collector.profiles.v1development.ExportProfilesServiceRequest')

// strings: 0 '', 1 cpu, 2 nanoseconds, 3 main, 4 work, 5 inlined, 6 /usr/lib/libc.so.6, 7 service.name, 8 checkout,
// 9 process.executable.name, 10 nginx, 11 samples, 12 count, 13 env, 14 prod
const strings = ['', 'cpu', 'nanoseconds', 'main', 'work', 'inlined', '/usr/lib/libc.so.6', 'service.name', 'checkout', 'process.executable.name', 'nginx', 'samples', 'count', 'env', 'prod']
const span = Buffer.from('0102030405060708', 'hex')
const body = Request.encode(
  Request.fromObject({
    dictionary: {
      mappingTable: [{}, { filenameStrindex: 6 }],
      // 1: main; 2: work with inlined inlined into it; 3: an unnamed frame in libc
      locationTable: [{}, { lines: [{ functionIndex: 1 }] }, { lines: [{ functionIndex: 3 }, { functionIndex: 2 }] }, { mappingIndex: 1, address: 0x2a1f0 }],
      functionTable: [{}, { nameStrindex: 3 }, { nameStrindex: 4 }, { nameStrindex: 5 }],
      linkTable: [{}, { traceId: Buffer.alloc(16, 1), spanId: span }],
      stringTable: strings,
      attributeTable: [{}, { keyStrindex: 9, value: { stringValue: 'nginx' } }, { keyStrindex: 13, value: { stringValue: 'prod' } }],
      // leaf first
      stackTable: [{}, { locationIndices: [2, 1] }, { locationIndices: [3, 1] }],
    },
    resourceProfiles: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'checkout' } }] },
        scopeProfiles: [
          {
            profiles: [
              {
                sampleType: { typeStrindex: 1, unitStrindex: 2 },
                timeUnixNano: '1700000000000000000',
                durationNano: '10000000000',
                attributeIndices: [2],
                samples: [
                  { stackIndex: 1, linkIndex: 1, values: [30, 20] },
                  { stackIndex: 2, values: [10] },
                ],
              },
            ],
          },
        ],
      },
      // A whole-host profiler: no service.name, the process on each sample; timestamps only, each counting 1.
      {
        scopeProfiles: [{ profiles: [{ sampleType: { typeStrindex: 11, unitStrindex: 12 }, timeUnixNano: '1700000000000000000', samples: [{ stackIndex: 2, attributeIndices: [1], timestampsUnixNano: ['1700000000100000000', '1700000000200000000'] }] }] }],
      },
    ],
  }),
).finish()

test('OTLP profiles: dictionary resolved, stacks root first, inlined and unnamed frames, span links, service fallbacks', () => {
  const rows = otlpToProfileRows('p', decodeProfiles(Buffer.from(body)) as OtlpProfilesRequest)
  assert.deepEqual(
    rows.map((r) => [r.service, r.type, r.unit, r.stack.join(';'), r.value, r.span_id]),
    [
      ['checkout', 'cpu', 'nanoseconds', 'main;work;inlined', 50, '0102030405060708'],
      ['checkout', 'cpu', 'nanoseconds', 'main;libc.so.6+0x2a1f0', 10, ''],
      ['nginx', 'samples', 'count', 'main;libc.so.6+0x2a1f0', 2, ''],
    ],
  )
  assert.equal(rows[0]!.at, '2023-11-14T22:13:20.000Z')
  assert.equal(rows[0]!.duration_ms, 10_000)
  assert.deepEqual(rows[0]!.labels, { env: 'prod' })
})

test('OTLP profiles: an empty request is no rows', () => {
  assert.deepEqual(otlpToProfileRows('p', {}), [])
})
