import { createHash } from 'node:crypto'
import { TOPICS } from '../shared/event.ts'

export type Incoming = {
  topic: string
  partition: number
  offset: string
  key: Buffer | null
  value: Buffer | null
  headers: Record<string, string>
}
export type Outgoing = { key: Buffer | null; value: Buffer | null; headers: Record<string, string> }
/** How one signal (events, spans) turns messages into rows. Everything else is shared. */
type Deps<T, R> = {
  /** Validates one decoded message. Throw (ideally a SchemaError) to dead-letter it. */
  parse: (payload: unknown) => T
  /** Turns valid items into rows. Rejecting blocks the partition, so nothing overtakes it. */
  prepare: (items: T[]) => Promise<R[]>
  insert: (rows: R[]) => Promise<void>
  /** Where inserts that failed for a temporary reason wait before the next attempt. */
  retryTopic: string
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

export function createProcessor<T, R>({ parse, prepare, insert, retryTopic, produce, onOutcome, recordDeadLetter }: Deps<T, R>) {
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

  async function store(entries: { message: Incoming; row: R }[]): Promise<void> {
    if (entries.length === 0) return
    try {
      await insert(entries.map((e) => e.row))
      onOutcome('stored', entries.length)
    } catch (err) {
      if (!isPoison(err)) {
        await produce(
          retryTopic,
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
    const good: { message: Incoming; item: T }[] = []
    for (const message of messages) {
      try {
        good.push({ message, item: parse(JSON.parse(message.value?.toString() ?? '')) })
      } catch (err) {
        await deadLetter(message, err)
      }
    }
    if (good.length === 0) return
    const rows = await prepare(good.map((g) => g.item))
    await store(good.map(({ message }, i) => ({ message, row: rows[i]! })))
  }
}

export const schemaError = (message: string) => Object.assign(new Error(message), { name: 'SchemaError' })
