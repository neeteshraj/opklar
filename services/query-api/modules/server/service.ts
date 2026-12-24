import { log } from '../../../shared/runtime.ts'
import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { RETENTION_DEFAULTS, type Retention, setRetentionCache } from '../../lib/retention.ts'
import { SECURITY_DEFAULTS, type Security, setSecurityCache } from '../../lib/security.ts'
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
    const [settings, owner, tiered] = await Promise.all([this.current(), this.repo.owner(), this.repo.tiered().catch(() => undefined)])
    return { ...settings, tiered: !!tiered, can_edit: !!userId && userId === owner }
  }

  /** Saves and applies new retention: only the server's owner may, since it changes every project's data. */
  async update(userId: string | undefined, next: RetentionSettings) {
    if (!userId || userId !== (await this.repo.owner())) throw fail(403, "only this server's owner (its first account) can change how long data is kept")
    const policy = next.cold_after === null ? undefined : await this.repo.tiered()
    if (next.cold_after !== null && !policy) throw fail(400, 'object storage is not set up on this ClickHouse: add the opklar_tiered storage policy first')
    const rollups = Math.max(next.retention.traces, next.retention.metrics)
    for (const t of TABLES) {
      const days = t.kind === 'rollups' ? rollups : next.retention[t.kind]
      // Product events are small and kept until deleted unless a limit is set; they never move to cold storage.
      const cold = t.kind === 'events' ? null : next.cold_after
      await this.repo.applyTtl(t.table, ttlFor(t.column, days, cold), t.kind === 'events' ? undefined : policy)
    }
    await this.repo.saveSettings(next)
    setRetentionCache(next.retention)
    log.info({ retention: next.retention, cold_after: next.cold_after }, 'retention changed')
    return this.view(userId)
  }

  /** Whether this user owns the server: its first account. */
  async isOwner(userId: string | undefined) {
    return !!userId && userId === (await this.repo.owner())
  }

  async security(): Promise<Security> {
    return { ...SECURITY_DEFAULTS, ...(await this.repo.security()) }
  }

  async viewSecurity(userId: string | undefined) {
    const [settings, owner] = await Promise.all([this.security(), this.repo.owner()])
    return { ...settings, can_edit: !!userId && userId === owner }
  }

  /** Audit and sign-out settings: the owner's alone, like retention, since they cover every project. */
  async updateSecurity(userId: string | undefined, next: Security) {
    if (!userId || userId !== (await this.repo.owner())) throw fail(403, "only this server's owner (its first account) can change security settings")
    // Requiring it while the owner has it off would lock the owner out of this very setting.
    if (next.require_2fa && !(await this.repo.hasTwoFactor(userId))) throw fail(400, 'turn on two-factor sign-in for your own account first (Settings, Account)')
    await this.repo.saveSecurity(next)
    setSecurityCache(next)
    log.info(next, 'security settings changed')
    return this.viewSecurity(userId)
  }

  /** Keeps this replica's copy of retention and security settings current. Returns a stop function. */
  startRefresh(seconds = 60) {
    const load = () =>
      Promise.all([
        this.current().then((s) => setRetentionCache(s.retention)),
        this.security().then(setSecurityCache),
      ]).catch((err: Error) => log.warn({ err: err.message }, 'could not read server settings'))
    void load()
    const timer = setInterval(load, seconds * 1000)
    timer.unref()
    return () => clearInterval(timer)
  }
}
