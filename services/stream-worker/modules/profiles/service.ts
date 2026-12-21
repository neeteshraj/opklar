import { Service } from '../../../shared/di.ts'
import { issues, TOPICS } from '../../../shared/event.ts'
import { type ProfileRow, profileSchema } from '../../../shared/profile.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, TelemetryRepository } from '../../lib/repositories.ts'

/** Profile stacks, stored as they came. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository)
export class ProfileProcessor extends SignalProcessor<ProfileRow, ProfileRow> {
  protected readonly signal = 'profiles'
  protected readonly retryTopic = TOPICS.profilesRetry
  private readonly tables: TelemetryRepository

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository) {
    super(queue, deadLetters)
    this.tables = tables
  }

  protected parse(payload: unknown) {
    const parsed = profileSchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  protected async insert(rows: ProfileRow[]) {
    await this.tables.insert('profile_samples', rows)
  }
}
