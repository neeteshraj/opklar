import { Service } from '../../../shared/di.ts'
import { TOPICS } from '../../../shared/event.ts'
import { type ProfileRow, toProfileRows, type Upload } from '../../../shared/profile.ts'
import { meter } from '../../../shared/runtime.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import { IngestError } from '../../lib/errors.ts'
import { SignalPublisher } from '../../lib/signals.ts'

const uploads = meter.createCounter('oriel.ingest.profiles', { description: 'Profiles received' })

/** Profiles from Pyroscope SDKs: parsed here into stacks, queued one row per stack and profile type. */
@Service(SignalPublisher, INGEST_CONFIG)
export class ProfileIngestService {
  private readonly signals: SignalPublisher
  private readonly config: IngestConfig

  constructor(signals: SignalPublisher, config: IngestConfig) {
    this.signals = signals
    this.config = config
  }

  async ingest(project: string, upload: Upload) {
    if (!Buffer.isBuffer(upload.body)) throw new IngestError(400, 'send the profile as the request body')
    if (!upload.name) throw new IngestError(400, 'name: required, the application name')
    let rows: ProfileRow[]
    try {
      rows = toProfileRows(project, upload)
    } catch (err) {
      throw new IngestError(400, (err as Error).message)
    }
    await this.signals.publish<ProfileRow>(project, rows, { topic: TOPICS.profiles, limit: this.config.limits.profiles, unit: 'profile stacks', key: (r) => r.service })
    uploads.add(1)
    return { accepted: rows.length }
  }
}
