import { createHash } from 'node:crypto'
import { issues, storedEventSchema, TOPICS, type StoredEvent } from '../shared/event.ts'
import type { Attribution } from './attribution.ts'

export type Incoming = {
  topic: string
  partition: number
  offset: string
  key: Buffer | null
  value: Buffer | null
  headers: Record<string, string>
}
export type Outgoing = { key: Buffer | null; value: Buffer | null; headers: Record<string, string> }
export type Row = Omit<StoredEvent, 'properties'> & { properties: string; attributions: Attribution[] }

type Deps = {
  attribute: (events: StoredEvent[]) => Promise<Attribution[][]>
  insert: (rows: Row[]) => Promise<void>
  produce: (topic: string, messages: Outgoing[]) => Promise<unknown>
  onOutcome: (outcome: 'stored' | 'retried' | 'dead_lettered', count: number, err?: unknown) => void
  /** Best effort: the Kafka DLQ is the record. */
  recordDeadLetter?: (row: DeadLetterRow) => Promise<void>
}
export type DeadLetterRow = {
  project_id: string
  failed_at: string
  error_type: string
  error_message: string
  stack_hash: string
  source: string
  payload: string
}

// ClickHouse error codes that mean "this row can never be inserted". Everything else (network, memory,
// too many parts, missing table, ...) is treated as transient, so an unknown error delays data, never drops it.
const POISON = new Set(['6', '25', '26', '27', '33', '38', '41', '53', '69', '70', '72', '117', '130', '349', '376'])
const isPoison = (err: unknown) => POISON.has(String((err as { code?: unknown })?.code))

const MAX_BACKOFF_MS = 30_000
export const backoffMs = (attempt: number) => Math.min(1000 * 2 ** (attempt - 1), MAX_BACKOFF_MS)

function projectOf(payload: string): string | undefined {
  try {
    const project = JSON.parse(payload)?.project_id
    return typeof project === 'string' ? project : undefined
  } catch {
    return undefined
  }
}

export function createProcessor({ attribute, insert, produce, onOutcome, recordDeadLetter }: Deps) {
  async function deadLetter(m: Incoming, err: unknown) {
    const e = err instanceof Error ? err : new Error(String(err))
    // Same failure -> same hash, so a flood of one bug groups into one line. Frames only: messages vary per row.
    const frames = (e.stack ?? '').split('\n').filter((l) => l.trimStart().startsWith('at ')).join('\n')
    const hash = createHash('sha256').update(`${e.name}\n${frames}`).digest('hex').slice(0, 16)
    await produce(TOPICS.dlq, [
      {
        key: m.key,
        value: m.value,
        headers: {
          ...m.headers,
          'error-type': e.name,
          'error-message': e.message.slice(0, 1000),
          'error-stack-hash': hash,
          'source-topic': m.topic,
          'source-partition': String(m.partition),
          'source-offset': m.offset,
          'failed-at': new Date().toISOString(),
        },
      },
    ])
    onOutcome('dead_lettered', 1, e)
    const payload = m.value?.toString() ?? ''
    const project_id = projectOf(payload)
    if (project_id && recordDeadLetter) {
      await recordDeadLetter({
        project_id,
        failed_at: new Date().toISOString(),
        error_type: e.name,
        error_message: e.message.slice(0, 1000),
        stack_hash: hash,
        source: `${m.topic}/${m.partition}/${m.offset}`,
        payload: payload.slice(0, 65_536),
      }).catch(() => {})
    }
  }

  async function store(entries: { message: Incoming; row: Row }[]): Promise<void> {
    if (entries.length === 0) return
    try {
      await insert(entries.map((e) => e.row))
      onOutcome('stored', entries.length)
    } catch (err) {
      if (!isPoison(err)) {
        await produce(
          TOPICS.retry,
          entries.map(({ message: m }) => {
            const attempt = Number(m.headers['retry-attempt'] ?? 0) + 1
            return {
              key: m.key,
              value: m.value,
              headers: { ...m.headers, 'retry-attempt': String(attempt), 'retry-at': String(Date.now() + backoffMs(attempt)) },
            }
          }),
        )
        onOutcome('retried', entries.length, err)
      } else if (entries.length === 1) {
        await deadLetter(entries[0]!.message, err)
      } else {
        // ClickHouse rejects the whole insert for one bad row: halve until that row is alone.
        const mid = entries.length >> 1
        await store(entries.slice(0, mid))
        await store(entries.slice(mid))
      }
    }
  }

  /** Resolves once every message is stored, queued for retry, or dead-lettered. Rejects if none of those was possible. */
  return async function process(messages: Incoming[]): Promise<void> {
    const good: { message: Incoming; event: StoredEvent }[] = []
    for (const message of messages) {
      try {
        const parsed = storedEventSchema.safeParse(JSON.parse(message.value?.toString() ?? ''))
        if (!parsed.success) throw Object.assign(new Error(issues(parsed.error).join('; ')), { name: 'SchemaError' })
        good.push({ message, event: parsed.data })
      } catch (err) {
        await deadLetter(message, err)
      }
    }
    if (good.length === 0) return
    // A Redis failure rejects here and blocks the partition instead of using the retry topic:
    // letting conversions overtake their exposures would lose the attribution for good.
    const attributions = await attribute(good.map((g) => g.event))
    await store(
      good.map(({ message, event }, i) => ({
        message,
        row: { ...event, properties: JSON.stringify(event.properties ?? {}), attributions: attributions[i]! },
      })),
    )
  }
}
