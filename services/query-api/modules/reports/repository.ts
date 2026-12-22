// Weekly report settings and state in Redis: report:weekly:{project} (JSON settings), reports:weekly (projects that
// have it on), report:weekly:{project}:sent (when it last went), and a lock so one replica sends.
import type { Redis } from 'ioredis'
import { Repository } from '../../../shared/di.ts'
import { REDIS } from '../../../shared/tokens.ts'

export type WeeklySettings = { enabled: boolean; recipients: string[]; weekday: number; hour: number }
export const WEEKLY_DEFAULTS: WeeklySettings = { enabled: false, recipients: [], weekday: 1, hour: 9 }

@Repository(REDIS)
export class ReportRepository {
  private readonly redis: Redis

  constructor(redis: Redis) {
    this.redis = redis
  }

  async settings(project: string): Promise<WeeklySettings> {
    const raw = await this.redis.get(`report:weekly:${project}`)
    return raw ? { ...WEEKLY_DEFAULTS, ...JSON.parse(raw) } : WEEKLY_DEFAULTS
  }
  async save(project: string, s: WeeklySettings) {
    const m = this.redis.multi().set(`report:weekly:${project}`, JSON.stringify(s))
    if (s.enabled && s.recipients.length) m.sadd('reports:weekly', project)
    else m.srem('reports:weekly', project)
    await m.exec()
  }
  projects() {
    return this.redis.smembers('reports:weekly')
  }
  async lastSent(project: string) {
    return Number((await this.redis.get(`report:weekly:${project}:sent`)) ?? 0)
  }
  setSent(project: string, at: number) {
    return this.redis.set(`report:weekly:${project}:sent`, String(at))
  }
  async lock(seconds: number) {
    return (await this.redis.set('reports:weekly:lock', String(process.pid), 'EX', Math.max(1, seconds), 'NX')) === 'OK'
  }
}
