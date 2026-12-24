import { Service } from '../../../shared/di.ts'
import { TOPICS } from '../../../shared/event.ts'
import { type OtlpProfilesRequest, otlpToProfileRows, type ProfileRow, profileSchema, toProfileRows, type Upload } from '../../../shared/profile.ts'
import { meter } from '../../../shared/runtime.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import { IngestError } from '../../lib/errors.ts'
import { SignalPublisher, warning } from '../../lib/signals.ts'

const uploads = meter.createCounter('opklar.ingest.profiles', { description: 'Profiles received' })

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
    const refused = await this.publish(project, rows)
    uploads.add(1)
    return { accepted: rows.length - refused.length }
  }

  /** OpenTelemetry profiles: decoded by the route (protobuf or JSON). A profile missing some stacks is not a refused one. */
  async ingestOtlp(project: string, request: OtlpProfilesRequest) {
    let rows: ProfileRow[]
    try {
      rows = otlpToProfileRows(project, request ?? {})
    } catch (err) {
      throw new IngestError(400, `not a readable OTLP profiles request: ${(err as Error).message}`)
    }
    const refused = await this.publish(project, rows)
    uploads.add(1)
    return warning('rejectedProfiles', refused[0] && `${refused.length} stacks were left out: ${refused[0]}`)
  }

  private publish(project: string, rows: ProfileRow[]) {
    return this.signals.publish<ProfileRow>(project, rows, { topic: TOPICS.profiles, limit: this.config.limits.profiles, unit: 'profile stacks', key: (r) => r.service, schema: profileSchema, what: (r) => `${r.type} profile of ${r.service}` })
  }
}
