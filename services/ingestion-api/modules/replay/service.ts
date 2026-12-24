import { Service } from '../../../shared/di.ts'
import { TOPICS } from '../../../shared/event.ts'
import { type ReplayRow, replaySchema, toReplayRow } from '../../../shared/replay.ts'
import { meter } from '../../../shared/runtime.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import { IngestError } from '../../lib/errors.ts'
import { SignalPublisher } from '../../lib/signals.ts'

const chunksTotal = meter.createCounter('opklar.ingest.replay.chunks', { description: 'Session replay chunks received' })

/** Session replay chunks from web pages, queued as they came (still compressed), one session per partition key. */
@Service(SignalPublisher, INGEST_CONFIG)
export class ReplayIngestService {
  private readonly signals: SignalPublisher
  private readonly config: IngestConfig

  constructor(signals: SignalPublisher, config: IngestConfig) {
    this.signals = signals
    this.config = config
  }

  async ingest(project: string, body: unknown, userAgent: string) {
    if (!Buffer.isBuffer(body)) throw new IngestError(400, 'send the chunk as gzipped JSON with content-type application/x-opklar-replay')
    let row: ReplayRow
    try {
      row = toReplayRow(project, body, userAgent)
    } catch (err) {
      throw new IngestError(400, (err as Error).message)
    }
    const [refused] = await this.signals.publish<ReplayRow>(project, [row], { topic: TOPICS.replay, limit: this.config.limits.replay, unit: 'replay chunks', key: (r) => r.session_id, schema: replaySchema, what: () => 'replay chunk' })
    if (refused) throw new IngestError(400, refused)
    chunksTotal.add(1)
    return { accepted: 1 }
  }
}
