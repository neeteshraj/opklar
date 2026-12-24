import { Service } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'
import { buckets } from '../../lib/series.ts'
import { ExternalRepository, type Stats } from './repository.ts'

const ms = (ns: unknown) => Math.round(Number(ns) / 1e3) / 1e3
/** About 60 points across the window, never under a minute. */
const stepOf = (w: Window) => Math.max(60, Math.round((w.to - w.from) / 1000 / 60 / 60) * 60)
const shape = ({ n, failed, q }: Stats) => ({ calls: n, errors: failed, error_rate: n ? failed / n : 0, p50_ms: ms(q[0]), p95_ms: ms(q[1]), p99_ms: ms(q[2]) })
/** Each caller, and all of them together: the row that names none. */
const split = (rows: (Stats & { service: string })[]) => ({
  total: shape(rows.find((r) => !r.service)!),
  callers: rows.filter((r) => r.service).map((r) => ({ service: r.service, ...shape(r) })),
})

@Service(ExternalRepository)
export class ExternalService {
  private readonly repo: ExternalRepository

  constructor(repo: ExternalRepository) {
    this.repo = repo
  }

  async hosts(project: string, w: Window) {
    const step = stepOf(w)
    const [called, trend] = await this.repo.hosts(project, w, step)
    // Every target on the same time axis, so the sparklines line up.
    const times = buckets(w, step)
    const series = new Map<string, Map<number, number>>()
    for (const t of trend) {
      const key = `${t.store} ${t.target}`
      const s = series.get(key) ?? new Map<number, number>()
      s.set(t.bucket, t.n)
      series.set(key, s)
    }
    const minutes = (w.to - w.from) / 60_000
    const row = (h: (typeof called)[number]) => ({
      target: h.target,
      callers: h.callers.sort(),
      ...shape(h),
      per_minute: h.n / minutes,
      trend: times.map((t) => series.get(`${h.system ? 1 : 0} ${h.target}`)?.get(t) ?? 0),
    })
    return {
      step,
      hosts: called.filter((h) => !h.system).map((h) => ({ ...row(h), internal: !!h.internal })),
      datastores: called.filter((h) => h.system).map((h) => ({ ...row(h), system: h.system })),
    }
  }

  async datastore(project: string, target: string, w: Window) {
    const step = stepOf(w)
    const [operations, callers, series, statements, failures] = await this.repo.datastore(project, target, w, step)
    return {
      target,
      system: operations[0]?.system ?? '',
      step,
      operations: operations.map((o) => ({ operation: o.operation, collection: o.collection, ...shape(o) })),
      ...split(callers),
      series: series.map((s) => ({ time: s.bucket, calls: s.n, errors: s.failed, p95_ms: ms(s.p95) })),
      statements: statements.map((s) => ({ statement: s.statement, trace_id: s.trace_id, ...shape(s) })),
      failures: failures.map((f) => ({ ...f, duration_ms: ms(f.duration_ns), duration_ns: undefined })),
    }
  }

  async host(project: string, target: string, w: Window) {
    const step = stepOf(w)
    const [endpoints, callers, codes, series, failures] = await this.repo.host(project, target, w, step)
    return {
      target,
      step,
      endpoints: endpoints.map((e) => ({ method: e.method, path: e.path, ...shape(e) })),
      ...split(callers),
      status_codes: codes.map((c) => ({ code: c.code, calls: c.n })),
      series: series.map((s) => ({ time: s.bucket, calls: s.n, errors: s.failed, p95_ms: ms(s.p95) })),
      failures: failures.map((f) => ({ ...f, duration_ms: ms(f.duration_ns), duration_ns: undefined })),
    }
  }
}
