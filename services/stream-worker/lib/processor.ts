// How a batch of Kafka messages becomes stored rows, for every signal: each signal's processor says how to
// parse, prepare and insert its rows; failures are handled the same way for all of them.
import { metrics } from '@opentelemetry/api'
import { createHash } from 'node:crypto'
import { TOPICS } from '../../shared/event.ts'
import { log } from '../../shared/logger.ts'

export type Incoming = {
  topic: string
  partition: number
  offset: string
  key: Buffer | null
  value: Buffer | null
  headers: Record<string, string>
}
export type Outgoing = { key: Buffer | null; value: Buffer | null; headers: Record<string, string> }
export type DeadLetterRow = {
  project_id: string
  failed_at: string
  error_type: string
  error_message: string
  stack_hash: string
  source: string
  payload: string
}
/** Where retries and dead letters are written (Kafka). */
export type Queue = { produce: (topic: string, messages: Outgoing[]) => Promise<unknown> }
/** Where dead letters are copied for the console (ClickHouse). Best effort. */
export type DeadLetters = { record: (row: DeadLetterRow) => Promise<void> }
export type Outcome = 'stored' | 'retried' | 'dead_lettered' | 'dropped'

// ClickHouse error codes that mean "this row can never be inserted". Everything else (network, memory,
// too many parts, missing table, ...) is treated as transient, so an unknown error delays data, never drops it.
const POISON = new Set(['6', '25', '26', '27', '33', '38', '41', '53', '69', '70', '72', '117', '130', '349', '376', '407'])
const isPoison = (err: unknown) => POISON.has(String((err as { code?: unknown })?.code))

const MAX_BACKOFF_MS = 30_000
export const backoffMs = (attempt: number) => Math.min(1000 * 2 ** (attempt - 1), MAX_BACKOFF_MS)
export const schemaError = (message: string) => Object.assign(new Error(message), { name: 'SchemaError' })

const outcomes = metrics.getMeter('opklar').createCounter('opklar.worker.events', { description: 'Rows processed, by signal and outcome' })
// Start at zero: Prometheus cannot see an increase in a series that appears already counted.
for (const signal of ['events', 'spans', 'logs', 'metrics', 'replay']) for (const outcome of ['stored', 'retried', 'dead_lettered', 'dropped']) outcomes.add(0, { outcome, signal })

function projectOf(payload: string): string | undefined {
  try {
    const project = JSON.parse(payload)?.project_id
    return typeof project === 'string' ? project : undefined
  } catch {
    return undefined
  }
}

/**
 * Turns messages of one signal into rows and stores them. A message that can never be stored (it does not
 * parse, or ClickHouse rejects its row) goes to the dead-letter queue; a batch that failed for a temporary
 * reason goes to the retry topic with a growing delay. Nothing is dropped.
 */
export abstract class SignalProcessor<T, R> {
  /** The signal's name, for metrics and logs: events, spans, logs, metrics. */
  protected abstract readonly signal: string
  /** Where inserts that failed for a temporary reason wait before the next attempt. */
  protected abstract readonly retryTopic: string
  protected readonly queue: Queue
  protected readonly deadLetters: DeadLetters

  constructor(queue: Queue, deadLetters: DeadLetters) {
    this.queue = queue
    this.deadLetters = deadLetters
  }

  /** Validates one decoded message. Throw (ideally a schemaError) to dead-letter it. */
  protected abstract parse(payload: unknown): T
  /**
   * Turns valid items into rows: one per item, in the same order, or null for an item deliberately not stored
   * (a log pipeline dropped it). Rejecting blocks the partition, so nothing overtakes it.
   */
  protected async prepare(items: T[]): Promise<(R | null)[]> {
    return items as unknown as R[]
  }
  protected abstract insert(rows: R[]): Promise<void>

  protected report(outcome: Outcome, count: number, err?: unknown) {
    outcomes.add(count, { outcome, signal: this.signal })
    if (err) log.warn({ err, outcome, count, signal: this.signal }, `${this.signal} not stored`)
  }

  /** Resolves once every message is stored, queued for retry, or dead-lettered. Rejects if none of those was possible. */
  async process(messages: Incoming[]): Promise<void> {
    const good: { message: Incoming; item: T }[] = []
    for (const message of messages) {
      try {
        good.push({ message, item: this.parse(JSON.parse(message.value?.toString() ?? '')) })
      } catch (err) {
        await this.deadLetter(message, err)
      }
    }
    if (good.length === 0) return
    const rows = await this.prepare(good.map((g) => g.item))
    if (rows.length !== good.length) throw new Error(`${this.signal}: prepare returned ${rows.length} rows for ${good.length} items`)
    const kept = good.flatMap(({ message }, i) => (rows[i] === null ? [] : [{ message, row: rows[i]! }]))
    if (kept.length < good.length) this.report('dropped', good.length - kept.length)
    await this.store(kept)
  }

  private async store(entries: { message: Incoming; row: R }[]): Promise<void> {
    if (entries.length === 0) return
    try {
      await this.insert(entries.map((e) => e.row))
      this.report('stored', entries.length)
    } catch (err) {
      if (!isPoison(err)) {
        await this.queue.produce(
          this.retryTopic,
          entries.map(({ message: m }) => {
            const attempt = Number(m.headers['retry-attempt'] ?? 0) + 1
            return { key: m.key, value: m.value, headers: { ...m.headers, 'retry-attempt': String(attempt), 'retry-at': String(Date.now() + backoffMs(attempt)) } }
          }),
        )
        this.report('retried', entries.length, err)
      } else if (entries.length === 1) {
        await this.deadLetter(entries[0]!.message, err)
      } else {
        // ClickHouse rejects the whole insert for one bad row: halve until that row is alone.
        const mid = entries.length >> 1
        await this.store(entries.slice(0, mid))
        await this.store(entries.slice(mid))
      }
    }
  }

  private async deadLetter(m: Incoming, err: unknown) {
    const e = err instanceof Error ? err : new Error(String(err))
    // Same failure -> same hash, so a flood of one bug groups into one line. Frames only: messages vary per row.
    const frames = (e.stack ?? '').split('\n').filter((l) => l.trimStart().startsWith('at ')).join('\n')
    const hash = createHash('sha256').update(`${e.name}\n${frames}`).digest('hex').slice(0, 16)
    await this.queue.produce(TOPICS.dlq, [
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
    this.report('dead_lettered', 1, e)
    const payload = m.value?.toString() ?? ''
    const project_id = projectOf(payload)
    if (!project_id) return
    await this.deadLetters
      .record({
        project_id,
        failed_at: new Date().toISOString(),
        error_type: e.name,
        error_message: e.message.slice(0, 1000),
        stack_hash: hash,
        source: `${m.topic}/${m.partition}/${m.offset}`,
        payload: payload.slice(0, 65_536),
      })
      .catch(() => {})
  }
}
