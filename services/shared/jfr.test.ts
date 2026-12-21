import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseJfr } from './jfr.ts'
import { LabelsSnapshot, toProfileRows } from './profile.ts'

// A minimal JFR writer: enough of the format (LEB128 integers, metadata, one checkpoint, events) to test the reader.
// The reader was also checked against JDK 21 and 25 recordings, sample for sample, with the JDK's own `jfr print`.
const varint = (n: number) => {
  const out: number[] = []
  do {
    let b = n % 128
    n = Math.floor(n / 128)
    if (n) b |= 0x80
    out.push(b)
  } while (n)
  return out
}
const str = (s: string) => [3, ...varint(Buffer.byteLength(s)), ...Buffer.from(s)]
// Sizes padded to four LEB128 bytes, so an event's size can be written before its length is known.
const event = (body: number[]) => {
  const n = body.length + 4
  return [(n & 0x7f) | 0x80, ((n >> 7) & 0x7f) | 0x80, ((n >> 14) & 0x7f) | 0x80, (n >> 21) & 0x7f, ...body]
}

function recording() {
  const strings: string[] = []
  const s = (x: string) => {
    if (!strings.includes(x)) strings.push(x)
    return strings.indexOf(x)
  }
  type El = { name: string; attrs: Record<string, string>; children: El[] }
  const el = (name: string, attrs: Record<string, string>, children: El[] = []): El => ({ name, attrs, children })
  const field = (name: string, cls: number, extra: Record<string, string> = {}) => el('field', { name, class: String(cls), ...extra })
  const cls = (id: number, name: string, fields: El[] = []) => el('class', { id: String(id), name }, fields)
  const tree = el('root', {}, [
    el('metadata', {}, [
      cls(2, 'long'),
      cls(3, 'int'),
      cls(4, 'java.lang.String'),
      cls(5, 'boolean'),
      cls(20, 'jdk.types.Symbol', [field('string', 4)]),
      cls(21, 'java.lang.Class', [field('name', 20, { constantPool: 'true' })]),
      cls(22, 'jdk.types.Method', [field('type', 21, { constantPool: 'true' }), field('name', 20, { constantPool: 'true' })]),
      cls(23, 'jdk.types.StackFrame', [field('method', 22, { constantPool: 'true' }), field('lineNumber', 3)]),
      cls(24, 'jdk.types.StackTrace', [field('truncated', 5), field('frames', 23, { dimension: '1' })]),
      cls(100, 'jdk.ExecutionSample', [field('startTime', 2), field('stackTrace', 24, { constantPool: 'true' }), field('contextId', 2)]),
      cls(101, 'jdk.ObjectAllocationSample', [field('startTime', 2), field('stackTrace', 24, { constantPool: 'true' }), field('weight', 2)]),
      cls(102, 'jdk.GCHeapSummary', [field('startTime', 2)]),
    ]),
    el('region', {}),
  ])
  // Strings first, so the element tree can refer to them.
  const walk = (e: El) => {
    s(e.name)
    for (const [k, v] of Object.entries(e.attrs)) {
      s(k)
      s(v)
    }
    e.children.forEach(walk)
  }
  walk(tree)
  const encode = (e: El): number[] => [
    ...varint(s(e.name)),
    ...varint(Object.keys(e.attrs).length),
    ...Object.entries(e.attrs).flatMap(([k, v]) => [...varint(s(k)), ...varint(s(v))]),
    ...varint(e.children.length),
    ...e.children.flatMap(encode),
  ]
  const metadata = event([0, 0, 0, 0, ...varint(strings.length), ...strings.flatMap(str), ...encode(tree)])
  const pool = (type: number, entries: [number, number[]][]) => [...varint(type), ...varint(entries.length), ...entries.flatMap(([k, v]) => [...varint(k), ...v])]
  const checkpoint = event([
    1, 0, 0, 0, 1, ...varint(4),
    ...pool(20, [[1, str('com/shop/Cart')], [2, str('main')], [3, str('price')], [4, str('java/util/Arrays')], [5, str('copyOf')]]),
    ...pool(21, [[1, [1]], [2, [4]]]),
    ...pool(22, [[1, [1, 2]], [2, [1, 3]], [3, [2, 5]]]),
    // Frames leaf first: (method, line).
    ...pool(24, [[1, [0, 2, 2, 10, 1, 5]], [2, [0, 2, 3, 0, 1, 7]]]),
  ])
  const sample = (stack: number, ctx: number) => event([100, 9, stack, ...varint(ctx)])
  const events = [metadata, checkpoint, sample(1, 0), sample(1, 7), sample(1, 7), sample(2, 0), event([101, 9, 2, ...varint(4096)]), event([102, 9])].flat()
  const size = 68 + events.length
  const header = Buffer.alloc(68)
  header.write('FLR\0', 0, 'latin1')
  header.writeUInt16BE(2, 4)
  header.writeUInt16BE(1, 6)
  header.writeBigInt64BE(BigInt(size), 8)
  header.writeBigInt64BE(1_000_000_000n, 56)
  header.writeInt32BE(1, 64)
  return Buffer.concat([header, Buffer.from(events)])
}

test('JFR: samples by kind, stacks root first with class names dotted, other events skipped', () => {
  const rows = parseJfr(recording())
  assert.deepEqual(
    rows.map((r) => [r.type, r.stack.join(';'), r.value, r.contextId]),
    [
      ['cpu', 'com.shop.Cart.main;com.shop.Cart.price', 1, 0],
      ['cpu', 'com.shop.Cart.main;com.shop.Cart.price', 1, 7],
      ['cpu', 'com.shop.Cart.main;com.shop.Cart.price', 1, 7],
      ['cpu', 'com.shop.Cart.main;java.util.Arrays.copyOf', 1, 0],
      ['alloc_objects', 'com.shop.Cart.main;java.util.Arrays.copyOf', 1, 0],
      ['alloc_space', 'com.shop.Cart.main;java.util.Arrays.copyOf', 4096, 0],
    ],
  )
  assert.throws(() => parseJfr(Buffer.from('not a recording at all, just some text that is long enough to have a header')), /not a JFR file/)
})

test('JFR uploads: multipart jfr field, with labels naming the span of a context', () => {
  // LabelsSnapshot: context 7 → { span_id: 00f067aa0ba902b7 }
  const labels = Buffer.from(LabelsSnapshot.encode(LabelsSnapshot.fromObject({ contexts: { 7: { labels: { 1: 2 } } }, strings: { 1: 'span_id', 2: '00f067aa0ba902b7' } })).finish())
  const b = 'B0und'
  const part = (name: string, data: Buffer) => [Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${name}"; filename="${name}"\r\n\r\n`), data, Buffer.from('\r\n')]
  const body = Buffer.concat([...part('jfr', recording()), ...part('labels', labels), Buffer.from(`--${b}--\r\n`)])
  const rows = toProfileRows('p', { name: 'cart{env=prod}', format: 'jfr', contentType: `multipart/form-data; boundary=${b}`, body })
  const cpu = rows.filter((r) => r.type === 'cpu').map((r) => [r.stack.at(-1), r.value, r.span_id])
  assert.deepEqual(cpu, [
    ['com.shop.Cart.price', 2, '00f067aa0ba902b7'],
    ['com.shop.Cart.price', 1, ''],
    ['java.util.Arrays.copyOf', 1, ''],
  ])
  assert.equal(rows.find((r) => r.type === 'alloc_space')?.unit, 'bytes')
  assert.equal(rows[0]!.service, 'cart')
})
