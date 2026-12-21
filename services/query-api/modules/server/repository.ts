// Server-wide settings: how long data is kept (applied to ClickHouse as TTLs), and who owns the server.
import type { Redis } from 'ioredis'
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB, REDIS } from '../../lib/core.ts'
import type { Retention } from '../../lib/retention.ts'
import type { Security } from '../../lib/security.ts'
import { Repository } from '../../../shared/di.ts'

/** The tables each kind of data lives in, and the column its age is read from. */
export const TABLES: { table: string; column: string; kind: keyof Retention | 'rollups' }[] = [
  { table: 'spans', column: 'timestamp', kind: 'traces' },
  { table: 'logs', column: 'timestamp', kind: 'logs' },
  { table: 'exceptions', column: 'timestamp', kind: 'exceptions' },
  { table: 'metric_points', column: 'timestamp', kind: 'metrics' },
  { table: 'span_metrics_1m', column: 'minute', kind: 'rollups' },
  { table: 'span_sli_1m', column: 'minute', kind: 'rollups' },
  { table: 'raw_events', column: 'timestamp', kind: 'events' },
]
/** The ClickHouse storage policy, with a volume named cold, that moves older data to object storage. */
export const TIERED_POLICY = 'oriel_tiered'

/** A table's TTL: kept `days`, moved to the cold volume after `cold` days first if given; null keeps it forever. */
export function ttlFor(column: string, days: number | null, cold: number | null) {
  if (days === null) return null
  const age = column === 'minute' ? column : `toDateTime(${column})`
  return cold !== null && cold < days ? `${age} + INTERVAL ${cold} DAY TO VOLUME 'cold', ${age} + INTERVAL ${days} DAY` : `${age} + INTERVAL ${days} DAY`
}

@Repository(DB, REDIS)
export class ServerRepository extends BaseRepository {
  private readonly redis: Redis

  constructor(db: Db, redis: Redis) {
    super(db, { max_execution_time: 30 })
    this.redis = redis
  }

  async settings(): Promise<{ retention: Partial<Retention>; cold_after: number | null }> {
    const raw = await this.redis.get('server:retention')
    return raw ? JSON.parse(raw) : { retention: {}, cold_after: null }
  }
  saveSettings(s: { retention: Retention; cold_after: number | null }) {
    return this.redis.set('server:retention', JSON.stringify(s))
  }

  /** Whether a user has two-factor sign-in on. */
  async hasTwoFactor(userId: string) {
    return !!(await this.redis.hget(`user:${userId}`, 'totp'))
  }

  async security(): Promise<Partial<Security>> {
    const raw = await this.redis.get('server:security')
    return raw ? JSON.parse(raw) : {}
  }
  saveSecurity(s: Security) {
    return this.redis.set('server:security', JSON.stringify(s))
  }

  /** The first account on the server: recorded at sign-up, or found once for servers older than that. */
  async owner(): Promise<string | null> {
    const known = await this.redis.get('server:owner')
    if (known) return known
    let first: { id: string; created_at: string } | null = null
    let cursor = '0'
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'user:*', 'COUNT', 500)
      cursor = next
      for (const key of keys.filter((k) => /^user:[^:]+$/.test(k))) {
        const [id, created_at] = await this.redis.hmget(key, 'id', 'created_at')
        if (id && created_at && (!first || created_at < first.created_at)) first = { id, created_at }
      }
    } while (cursor !== '0')
    if (first) await this.redis.set('server:owner', first.id, 'NX')
    return first?.id ?? null
  }

  async tiered() {
    const rows = await this.rows<{ n: number }>(`SELECT count() AS n FROM system.storage_policies WHERE policy_name = {p:String} AND volume_name = 'cold'`, { p: TIERED_POLICY })
    return Number(rows[0]?.n) > 0
  }

  /** Sets a table's TTL (ClickHouse recomputes existing parts in the background), or removes it. */
  async applyTtl(table: string, ttl: string | null, tiered: boolean) {
    if (tiered) await this.db.command({ query: `ALTER TABLE ${table} MODIFY SETTING storage_policy = '${TIERED_POLICY}'` })
    await this.db.command({ query: ttl ? `ALTER TABLE ${table} MODIFY TTL ${ttl}` : `ALTER TABLE ${table} REMOVE TTL` })
  }
}
