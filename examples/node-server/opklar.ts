// A small client for Opklar's product event API. Uses only web standard APIs: works in Node 20+,
// Next.js edge, Deno, Bun and browsers.

export type Event = {
  event_name: string
  anonymous_id?: string
  user_id?: string
  properties?: Record<string, unknown>
}

const MAX_BATCH = 500
const MAX_BUFFER = 10_000

export class Opklar {
  #url: string
  #apiKey: string
  #buffer: (Event & { event_id: string; timestamp: string })[] = []
  #sending: Promise<void> | undefined
  #timer: ReturnType<typeof setTimeout> | undefined
  #failures = 0

  constructor(url: string, apiKey: string) {
    this.#url = url
    this.#apiKey = apiKey
  }

  /** Never blocks and never throws. */
  track(event: Event) {
    this.#buffer.push({ ...event, event_id: crypto.randomUUID(), timestamp: new Date().toISOString() })
    if (this.#buffer.length > MAX_BUFFER) this.#buffer.shift()
    if (this.#buffer.length >= MAX_BATCH && this.#failures === 0) void this.flush()
    else this.#schedule()
  }

  /** Await this before the process exits or an edge function returns (`waitUntil(client.flush())`). */
  flush(): Promise<void> {
    clearTimeout(this.#timer)
    this.#timer = undefined
    this.#sending ??= this.#drain().finally(() => {
      this.#sending = undefined
      if (this.#buffer.length > 0) this.#schedule()
    })
    return this.#sending
  }

  #schedule() {
    this.#timer ??= setTimeout(() => void this.flush(), Math.min(1000 * 2 ** this.#failures, 30_000))
  }

  async #drain() {
    while (this.#buffer.length > 0) {
      const events = this.#buffer.splice(0, MAX_BATCH)
      if (await this.#send(events)) {
        this.#failures = 0
        continue
      }
      // Same event_ids on the retry, so nothing is counted twice.
      this.#buffer = [...events, ...this.#buffer].slice(-MAX_BUFFER)
      this.#failures++
      return
    }
  }

  /** False means "try again later". */
  async #send(events: unknown[]): Promise<boolean> {
    try {
      const res = await fetch(`${this.#url}/v1/events/batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.#apiKey },
        body: JSON.stringify({ batch_id: crypto.randomUUID(), sent_at: new Date().toISOString(), events }),
        signal: AbortSignal.timeout(10_000),
      })
      const body = await res.text()
      if (res.status === 401 || res.status === 429 || res.status >= 500) return false
      if (res.status !== 202) console.error(`opklar: batch refused (${res.status}): ${body}`)
      return true
    } catch {
      return false
    }
  }
}
