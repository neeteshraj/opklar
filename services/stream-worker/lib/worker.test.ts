import assert from 'node:assert/strict'
import { test } from 'node:test'
import { issues, storedEventSchema, TOPICS } from '../../shared/event.ts'
import { createBatcher } from './batcher.ts'
import { backoffMs, type DeadLetterRow, type Incoming, type Outgoing, SignalProcessor, schemaError } from './processor.ts'

type Row = { event_name: string }

const message = (name: string, headers = {}): Incoming => ({
  topic: TOPICS.raw, partition: 0, offset: '7', key: null, headers,
  value: Buffer.from(JSON.stringify({
    event_id: crypto.randomUUID(), event_name: name, anonymous_id: 'a', project_id: 'p',
    timestamp: new Date().toISOString(), received_at: new Date().toISOString(),
  })),
})

function setup(insertError: (rows: Row[]) => unknown, drop: (r: Row) => boolean = () => false) {
  const stored: string[] = []
  const sent: { topic: string; m: Outgoing }[] = []
  const recorded: DeadLetterRow[] = []
  // A processor like the real ones, with Kafka and ClickHouse replaced by arrays.
  class TestProcessor extends SignalProcessor<Row, Row> {
    protected readonly signal = 'events'
    protected readonly retryTopic = TOPICS.retry
    protected parse(payload: unknown) {
      const parsed = storedEventSchema.safeParse(payload)
      if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
      return parsed.data as Row
    }
    protected override async prepare(rows: Row[]) {
      return rows.map((r) => (drop(r) ? null : r))
    }
    protected async insert(rows: Row[]) {
      const err = insertError(rows)
      if (err) throw err
      stored.push(...rows.map((r) => r.event_name))
    }
  }
  const processor = new TestProcessor(
    { produce: async (topic, messages) => sent.push(...messages.map((m) => ({ topic, m }))) },
    { record: async (row) => void recorded.push(row) },
  )
  const process = (messages: Incoming[]) => processor.process(messages)
  return { process, stored, sent, recorded }
}

test('one poison row goes to the DLQ, its neighbours are stored', async () => {
  const t = setup((rows) => rows.some((r) => r.event_name === 'bad') && Object.assign(new Error('cannot parse'), { code: '26' }))
  await t.process(['a', 'b', 'bad', 'c', 'd'].map((n) => message(n)))
  assert.deepEqual(t.stored, ['a', 'b', 'c', 'd'])
  assert.deepEqual(t.sent.map((s) => s.topic), [TOPICS.dlq])
  assert.equal(t.sent[0]!.m.headers['source-offset'], '7')
  assert.deepEqual(t.recorded.map((r) => [r.project_id, r.error_message, r.source]), [['p', 'cannot parse', `${TOPICS.raw}/0/7`]])
})

test('malformed payloads are dead-lettered unchanged, one hash per kind of failure', async () => {
  const t = setup(() => null)
  const bad = (s: string) => ({ ...message('x'), value: Buffer.from(s) })
  await t.process([bad('{nope'), bad('{"a":1}'), bad('{"b":1}'), message('ok')])
  assert.deepEqual(t.stored, ['ok'])
  assert.equal(t.sent[0]!.m.value?.toString(), '{nope')
  const hash = t.sent.map((s) => s.m.headers['error-stack-hash'])
  assert.equal(hash[1], hash[2])
  assert.notEqual(hash[0], hash[1])
  // Only payloads that name a project are copied for the console.
  assert.equal(t.recorded.length, 0)
})

test('unknown insert errors are retried with growing, capped backoff, never dead-lettered', async () => {
  const t = setup(() => new Error('ECONNREFUSED'))
  await t.process([message('a'), message('b', { 'retry-attempt': '3' })])
  assert.deepEqual(t.sent.map((s) => [s.topic, s.m.headers['retry-attempt']]), [[TOPICS.retry, '1'], [TOPICS.retry, '4']])
  assert.deepEqual([1, 2, 5, 6, 500].map(backoffMs), [1000, 2000, 16_000, 30_000, 30_000])
})

test('batcher flushes on size or time, and add() settles with its own flush', async () => {
  const flushes: number[][] = []
  const b = createBatcher<number>(async (items) => {
    flushes.push(items)
    if (items.includes(13)) throw new Error('boom')
  }, 3, 20)
  await Promise.all([b.add([1, 2]), b.add([3])])
  assert.deepEqual(flushes, [[1, 2, 3]])
  await b.add([4])
  assert.deepEqual(flushes[1], [4])
  await Promise.all([b.add([5, 6]), assert.rejects(b.add([13, 14]))])
  await b.add([])
  assert.deepEqual(flushes.slice(2), [[5, 6], [13, 14]])
})

test('rows a pipeline drops are skipped; the rest stay paired with their messages', async () => {
  const t = setup((rows) => rows.some((r) => r.event_name === 'bad') && Object.assign(new Error('cannot parse'), { code: '407' }), (r) => r.event_name.startsWith('drop'))
  await t.process(['a', 'drop-1', 'bad', 'drop-2', 'b'].map((n, i) => ({ ...message(n), offset: String(i) })))
  assert.deepEqual(t.stored, ['a', 'b'])
  // The poison row is found by halving and dead-lettered with its own message, not a neighbour's.
  assert.deepEqual(t.sent.map((s) => s.m.headers['source-offset']), ['2'])
})
