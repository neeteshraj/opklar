import { log } from '../../../shared/runtime.ts'
import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { RETENTION_DEFAULTS, type Retention, setRetentionCache } from '../../lib/retention.ts'
import { Service } from '../../../shared/di.ts'
import { ServerRepository, TABLES, ttlFor } from './repository.ts'

export type RetentionSettings = { retention: Retention; cold_after: number | null }

@Service(ServerRepository)
export class ServerService extends BaseService<ServerRepository> {
  /** The settings, defaults filled in. */
  async current(): Promise<RetentionSettings> {
    const s = await this.repo.settings()
    return { retention: { ...RETENTION_DEFAULTS, ...s.retention }, cold_after: s.cold_after ?? null }
  }

  async view(userId: string | undefined) {
    const [settings, owner, tiered] = await Promise.all([this.current(), this.repo.owner(), this.repo.tiered().catch(() => false)])
    return { ...settings, tiered, can_edit: !!userId && userId === owner }
  }

  /** Saves and applies new retention: only the server's owner may, since it changes every project's data. */
  async update(userId: string | undefined, next: RetentionSettings) {
    if (!userId || userId !== (await this.repo.owner())) throw fail(403, "only this server's owner (its first account) can change how long data is kept")
    const tiered = next.cold_after !== null
    if (tiered && !(await this.repo.tiered())) throw fail(400, 'object storage is not set up on this ClickHouse: add the oriel_tiered storage policy first')
    const rollups = Math.max(next.retention.traces, next.retention.metrics)
    for (const t of TABLES) {
      const days = t.kind === 'rollups' ? rollups : next.retention[t.kind]
      // Product events are small and kept until deleted unless a limit is set; they never move to cold storage.
      const cold = t.kind === 'events' ? null : next.cold_after
      await this.repo.applyTtl(t.table, ttlFor(t.column, days, cold), tiered && t.kind !== 'events')
    }
    await this.repo.saveSettings(next)
    setRetentionCache(next.retention)
    log.info({ retention: next.retention, cold_after: next.cold_after }, 'retention changed')
    return this.view(userId)
  }

  /** Keeps this replica's copy of the retention current, for the window limits. Returns a stop function. */
  startRefresh(seconds = 60) {
    const load = () => this.current().then((s) => setRetentionCache(s.retention), (err: Error) => log.warn({ err: err.message }, 'could not read retention'))
    void load()
    const timer = setInterval(load, seconds * 1000)
    timer.unref()
    return () => clearInterval(timer)
  }
}
