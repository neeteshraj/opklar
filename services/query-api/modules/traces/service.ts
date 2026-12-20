import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail, HOUR, type Window } from '../../lib/http.ts'
import { TraceRepository } from './repository.ts'
import type { SearchQuery } from './schema.ts'

const ms = (ns: unknown) => Math.round(Number(ns) / 1e3) / 1e3
const INTERVALS = { minute: 60, '5m': 300, hour: 3600 } as const
const stepFor = (w: Window) => INTERVALS[w.to - w.from <= 3 * HOUR ? 'minute' : w.to - w.from <= 24 * HOUR ? '5m' : 'hour']
const rate = (n: number, failed: number) => (n ? failed / n : 0)

@Service(TraceRepository)
export class TraceService extends BaseService<TraceRepository> {
  /**
   * Each service's golden signals. Entry spans (server, consumer) describe what callers see; a service
   * with none (a frontend, a batch job) falls back to all its spans.
   */
  async services(project: string, w: Window) {
    const seconds = (w.to - w.from) / 1000
    return (await this.repo.services(project, w)).map((r) => {
      const entry = r.entry_calls > 0
      const calls = entry ? r.entry_calls : r.all_calls
      const errors = entry ? r.entry_errors : r.all_errors
      const q = (entry ? r.entry_q : r.all_q) as number[]
      return {
        service: r.service,
        calls,
        errors,
        error_rate: rate(calls, errors),
        rate_per_second: calls / seconds,
        p50_ms: ms(q[0]),
        p90_ms: ms(q[1]),
        p95_ms: ms(q[2]),
        p99_ms: ms(q[3]),
        measured_on: entry ? 'entry spans' : 'all spans',
      }
    })
  }

  async service(project: string, service: string, w: Window) {
    const step = stepFor(w)
    const { series, operations } = await this.repo.service(project, service, w, step)
    if (series.length === 0 && operations.length === 0) throw fail(404, 'no spans for this service in the window')
    return {
      service,
      interval_seconds: step,
      series: series.map((r) => ({
        time: r.time,
        rate_per_second: r.n / step,
        error_rate: rate(r.n, r.failed),
        p50_ms: ms(r.q[0]),
        p95_ms: ms(r.q[2]),
        p99_ms: ms(r.q[3]),
      })),
      operations: operations.map((r) => ({
        name: r.name,
        kind: r.span_kind,
        calls: r.n,
        errors: r.failed,
        error_rate: rate(r.n, r.failed),
        p50_ms: ms(r.q[0]),
        p95_ms: ms(r.q[2]),
        p99_ms: ms(r.q[3]),
      })),
    }
  }

  async dependencies(project: string, service: string, w: Window) {
    const [external, databases] = await this.repo.dependencies(project, service, w)
    const shape = ({ n, failed, q, ...rest }: Record<string, any>) => ({
      ...rest,
      calls: n,
      errors: failed,
      error_rate: rate(n, failed),
      p50_ms: ms(q[0]),
      p95_ms: ms(q[1]),
      p99_ms: ms(q[2]),
    })
    return { external: external.map(shape), databases: databases.map(shape) }
  }

  async search(project: string, q: SearchQuery, w: Window) {
    const { spans, summary } = await this.repo.search(project, q, w)
    return {
      from: new Date(w.from).toISOString(),
      to: new Date(w.to).toISOString(),
      total: summary?.total ?? 0,
      errors: summary?.errors ?? 0,
      p50_ms: ms(summary?.q?.[0] ?? 0),
      p95_ms: ms(summary?.q?.[1] ?? 0),
      p99_ms: ms(summary?.q?.[2] ?? 0),
      max_ms: ms(summary?.max ?? 0),
      spans: spans.map(({ duration_ns, ...s }) => ({ ...s, duration_ms: ms(duration_ns) })),
    }
  }

  /** One whole trace, each span placed by its offset from the trace's start. */
  async trace(project: string, traceId: string) {
    const trace = traceId.toLowerCase()
    const spans = await this.repo.trace(project, trace)
    if (spans.length === 0) throw fail(404, 'no spans with this trace id (traces are kept for 15 days)')
    const start = Math.min(...spans.map((s) => Number(s.start_ns)))
    const end = Math.max(...spans.map((s) => Number(s.start_ns) + Number(s.duration_ns)))
    return {
      trace_id: trace,
      start: spans[0]!.timestamp,
      duration_ms: ms(end - start),
      services: [...new Set(spans.map((s) => s.service))],
      spans: spans.map(({ start_ns, duration_ns, events, links, ...s }) => ({
        ...s,
        offset_ms: ms(Number(start_ns) - start),
        duration_ms: ms(duration_ns),
        // Named tuples arrive as objects.
        events: (events as { timestamp: string; name: string; attributes: string }[]).map((e) => ({
          timestamp: e.timestamp,
          name: e.name,
          attributes: JSON.parse(e.attributes || '{}'),
        })),
        links: links as { trace_id: string; span_id: string }[],
      })),
    }
  }

  /** Who calls whom, with databases as nodes of their own. */
  async serviceMap(project: string, w: Window) {
    const [calls, databases] = await this.repo.edges(project, w)
    const edges = [...calls.map((e) => ({ ...e, type: 'service' as const })), ...databases.map((e) => ({ ...e, type: 'database' as const }))].map(
      ({ p95, ...e }) => ({ ...e, error_rate: rate(e.calls, e.errors), p95_ms: ms(p95) }),
    )
    const nodes = new Map<string, 'service' | 'database'>()
    for (const e of edges) {
      nodes.set(e.source, nodes.get(e.source) ?? 'service')
      if (!nodes.has(e.target) || e.type === 'service') nodes.set(e.target, e.type)
    }
    return { nodes: [...nodes].map(([id, type]) => ({ id, type })), edges }
  }
}
