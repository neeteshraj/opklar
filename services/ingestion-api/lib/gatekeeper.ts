import type { Redis } from 'ioredis'
import { createAuthenticator } from '../../shared/auth.ts'
import { Service } from '../../shared/di.ts'
import { log, meter } from '../../shared/runtime.ts'
import { REDIS } from '../../shared/tokens.ts'
import { IngestError } from './errors.ts'

export type Transport = 'http' | 'grpc' | 'otlp_http' | 'otlp_grpc' | 'elastic_bulk' | 'prometheus_remote_write'

const duration = meter.createHistogram('opklar.ingest.duration', {
  unit: 's',
  description: 'Time to acknowledge a batch',
  advice: { explicitBucketBoundaries: [0.002, 0.005, 0.01, 0.015, 0.025, 0.05, 0.1, 0.25, 1, 5] },
})

/** Every request comes through here: its key is checked, and how long it took and how it ended are recorded. */
@Service(REDIS)
export class Gatekeeper {
  private readonly authenticate: ReturnType<typeof createAuthenticator>

  constructor(redis: Redis) {
    this.authenticate = createAuthenticator(redis, 'ingest')
  }

  /** Runs `work` as the key's project. `signal` labels the duration metric (events by default). */
  async admit<T>(transport: Transport, apiKey: string | undefined, work: (project: string) => Promise<T>, signal?: string): Promise<T> {
    const start = performance.now()
    let status = 500
    try {
      const project = await this.authenticate(apiKey).catch((err) => {
        throw new IngestError(503, 'key store unavailable, retry the request', err)
      })
      if (!project) throw new IngestError(401, 'missing or unknown x-api-key')
      const result = await work(project)
      status = 202 // acknowledged, whatever the transport calls it
      return result
    } catch (err) {
      if (err instanceof IngestError) status = err.status
      if (status >= 500) log.error({ err, transport, signal }, 'ingest failed')
      throw err
    } finally {
      duration.record((performance.now() - start) / 1000, { transport: signal ? `${transport}_${signal}` : transport, status })
    }
  }
}
