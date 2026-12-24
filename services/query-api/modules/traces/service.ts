import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { DAY, fail, HOUR, type Window } from '../../lib/http.ts'
import { retention } from '../../lib/retention.ts'
import { lines, stepsOf } from '../../lib/series.ts'
import { classifyDatastore, classifyOutside, classifyService, type NodeKind, protocolLabel } from './node-kinds.ts'
import { TraceRepository } from './repository.ts'
import type { ApdexCounts } from './repository.ts'
import type { CompareQuery, SearchQuery, SeriesQuery, ServiceSettings } from './schema.ts'

const ms = (ns: unknown) => Math.round(Number(ns) / 1e3) / 1e3
const INTERVALS = { minute: 60, '5m': 300, hour: 3600 } as const
const stepFor = (w: Window) => INTERVALS[w.to - w.from <= 3 * HOUR ? 'minute' : w.to - w.from <= 24 * HOUR ? '5m' : 'hour']
const rate = (n: number, failed: number) => (n ? failed / n : 0)
/** The Apdex threshold a service has until someone sets one: 500 ms, a common default for web requests. */
export const DEFAULT_APDEX_MS = 500
/** Apdex: satisfied plus half the tolerating, over all requests; null with no requests to judge. */
export const apdex = (c: ApdexCounts) => (Number(c.n) ? Math.round(((Number(c.sat) + Number(c.tol) / 2) / Number(c.n)) * 1000) / 1000 : null)
const SERIES_STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 21_600, 43_200, 86_400]
const QUANTILE_INDEX = { p50: 0, p90: 1, p95: 2, p99: 3 } as const
/** What each measure is in, for the console to print it: per second, a share, milliseconds. */
const UNITS = { rate: '{request}/s', errors: '{error}/s', error_rate: '1', p50: 'ms', p90: 'ms', p95: 'ms', p99: 'ms' } as const
const MAX_SERIES = 30

/**
 * Calls between one pair split by what they spoke. Spans that said nothing (no HTTP, RPC or messaging
 * attributes) join the pair's one labelled line rather than drawing a second, unlabelled one; a pair that
 * truly talks two ways (HTTP and gRPC) keeps a line for each.
 */
export function mergeUnspoken<T extends { source: string; target: string; protocol: string; calls: number; errors: number; p95: number }>(rows: T[]): T[] {
  const out: T[] = []
  const pairs = new Map<string, T[]>()
  for (const r of rows) pairs.set(`${r.source}\u0000${r.target}`, [...(pairs.get(`${r.source}\u0000${r.target}`) ?? []), r])
  for (const group of pairs.values()) {
    const spoken = group.filter((r) => r.protocol)
    const unspoken = group.filter((r) => !r.protocol)
    if (spoken.length === 1 && unspoken.length) {
      const into = spoken[0]!
      out.push({ ...into, calls: into.calls + unspoken.reduce((n, r) => n + r.calls, 0), errors: into.errors + unspoken.reduce((n, r) => n + r.errors, 0), p95: Math.max(into.p95, ...unspoken.map((r) => r.p95)) })
    } else out.push(...group)
  }
  return out
}

@Service(TraceRepository)
export class TraceService extends BaseService<TraceRepository> {
  /**
   * Each service's golden signals. Entry spans (server, consumer) describe what callers see; a service
   * with none (a frontend, a batch job) falls back to all its spans.
   */
  /**
   * What sets the failed (or slow) requests apart: the attribute values much commoner among them than
   * among the rest, biggest difference first.
   */
  async compare(project: string, q: CompareQuery, w: Window) {
    const { values, selected, rest } = await this.repo.compare(project, q, w, 100_000)
    const differences = values
      .map((r) => ({ key: r.k, value: r.v, selected: r.s, rest: r.b, selected_share: selected ? r.s / selected : 0, rest_share: rest ? r.b / rest : 0 }))
      .filter((d) => d.selected >= 2 && d.selected_share - d.rest_share >= 0.05)
      .sort((a, b) => b.selected_share - b.rest_share - (a.selected_share - a.rest_share))
      .slice(0, 15)
    return { selected, rest, differences }
  }

  /** A service per release, newest first, each against the service as a whole. */
  async versions(project: string, service: string, w: Window) {
    const rows = await this.repo.versions(project, service, w)
    const firsts = new Map((await this.repo.firstSeen(project, service, rows.map((r) => r.version))).map((r) => [r.version, r.first]))
    const total = rows.reduce((n, r) => n + r.n, 0)
    return {
      versions: rows.map((r) => ({
        version: r.version,
        calls: r.n,
        share: total ? r.n / total : 0,
        errors: r.failed,
        error_rate: rate(r.n, r.failed),
        p50_ms: ms(r.q[0]),
        p95_ms: ms(r.q[1]),
        p99_ms: ms(r.q[2]),
        first_seen: firsts.get(r.version) ?? r.first,
        last_seen: r.last,
      })),
    }
  }

  async services(project: string, w: Window) {
    const seconds = (w.to - w.from) / 1000
    const settings = await this.repo.settings(project)
    const [rows, scores] = await Promise.all([this.repo.services(project, w), this.repo.apdexByService(project, w, new Map(settings.map((s) => [s.service, s.apdex_ms])), DEFAULT_APDEX_MS)])
    const scoreOf = new Map(scores.map((s) => [s.service, s]))
    const thresholdOf = new Map(settings.map((s) => [s.service, s.apdex_ms]))
    return rows.map((r) => {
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
        apdex: (() => {
          const s = scoreOf.get(r.service)
          return s ? apdex(entry ? { n: s.e_n, sat: s.e_sat, tol: s.e_tol } : s) : null
        })(),
        apdex_threshold_ms: thresholdOf.get(r.service) ?? DEFAULT_APDEX_MS,
      }
    })
  }

  async service(project: string, service: string, w: Window) {
    const step = stepFor(w)
    const settings = await this.settings(project, service)
    const [{ series, operations, spoke, entry, q }, scores] = await Promise.all([
      this.repo.service(project, service, w, step),
      // Entry spans first; a service without any is re-read on all its spans below.
      this.repo.apdexForService(project, service, w, step, settings.apdex_ms, true),
    ])
    const protocolOf = new Map(spoke.map((r) => [r.name, r]))
    if (series.length === 0 && operations.length === 0) throw fail(404, 'no spans for this service in the window')
    // A service without entry spans is measured on all of its spans, like its other figures.
    const apdexSeries = entry ? scores.series : (await this.repo.apdexForService(project, service, w, step, settings.apdex_ms, false)).series
    const apdexAt = new Map(apdexSeries.map((r) => [r.time, apdex(r)]))
    const opApdex = new Map(scores.operations.map((r) => [r.name, apdex(r)]))
    const total = apdexSeries.reduce((t, r) => ({ n: t.n + Number(r.n), sat: t.sat + Number(r.sat), tol: t.tol + Number(r.tol) }), { n: 0, sat: 0, tol: 0 })
    return {
      service,
      interval_seconds: step,
      apdex: apdex(total),
      apdex_threshold_ms: settings.apdex_ms,
      p50_ms: ms(q[0]),
      p95_ms: ms(q[2]),
      p99_ms: ms(q[3]),
      key_operations: settings.key_operations,
      series: series.map((r) => ({
        time: r.time,
        apdex: apdexAt.get(r.time) ?? null,
        rate_per_second: r.n / step,
        error_rate: rate(r.n, r.failed),
        p50_ms: ms(r.q[0]),
        p95_ms: ms(r.q[2]),
        p99_ms: ms(r.q[3]),
      })),
      operations: operations.map((r) => ({
        ...(protocolOf.get(r.name)?.protocol ? { protocol: protocolOf.get(r.name)!.protocol, protocol_label: protocolLabel(protocolOf.get(r.name)!.protocol, protocolOf.get(r.name)!.system) } : {}),
        name: r.name,
        kind: r.span_kind,
        key: settings.key_operations.includes(r.name),
        apdex: opApdex.get(r.name) ?? null,
        calls: r.n,
        errors: r.failed,
        error_rate: rate(r.n, r.failed),
        p50_ms: ms(r.q[0]),
        p95_ms: ms(r.q[2]),
        p99_ms: ms(r.q[3]),
      })),
    }
  }

  /** A service's Apdex threshold and key operations; defaults when nobody has set them. */
  async settings(project: string, service: string): Promise<ServiceSettings> {
    const s = (await this.repo.settings(project)).find((r) => r.service === service)
    return { apdex_ms: s?.apdex_ms ?? DEFAULT_APDEX_MS, key_operations: s?.key_operations ?? [] }
  }

  async saveSettings(project: string, service: string, s: ServiceSettings) {
    await this.repo.saveSettings(project, service, s)
    return s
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
    const { spans, summary, histogram, sizes } = await this.repo.search(project, q, w)
    const size = new Map(sizes.map((r) => [r.trace_id, r]))
    return {
      from: new Date(w.from).toISOString(),
      to: new Date(w.to).toISOString(),
      total: summary?.total ?? 0,
      errors: summary?.errors ?? 0,
      p50_ms: ms(summary?.q?.[0] ?? 0),
      p95_ms: ms(summary?.q?.[1] ?? 0),
      p99_ms: ms(summary?.q?.[2] ?? 0),
      max_ms: ms(summary?.max ?? 0),
      spans: spans.map(({ duration_ns, ...s }) => {
        const t = size.get(s.trace_id)
        return { ...s, duration_ms: ms(duration_ns), trace_spans: t?.n ?? null, trace_services: t?.services ?? null, trace_errors: t?.failed ?? null }
      }),
      // Bucket b holds durations from 10^(b/10) ms up to 10^((b+1)/10) ms.
      histogram: histogram.map((h) => ({ from_ms: 10 ** (h.b / 10), to_ms: 10 ** ((h.b + 1) / 10), count: h.n, errors: h.failed })),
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
  /**
   * The map: services and what they call, each node with what it is (service, gateway, database, cache,
   * queue, external...), its technology, and where it runs in Kubernetes when the resource says.
   */
  async serviceMap(project: string, w: Window) {
    const [calls, datastores, outside, consumers, facts] = await this.repo.edges(project, w)
    // Every line says what it spoke: HTTP, gRPC, a broker (event-driven), a database.
    const edge = ({ p95, protocol, system, detail, ...e }: { source: string; target: string; calls: number; errors: number; p95: number; protocol: string; system: string; detail?: string }) => ({
      ...e,
      protocol: protocol || 'other',
      label: protocolLabel(protocol, system),
      detail: detail || undefined,
      error_rate: rate(e.calls, e.errors),
      p95_ms: ms(p95),
    })
    type MapNode = { id: string; kind: NodeKind; tech?: string; language?: string; k8s?: { cluster?: string; namespaces: string[]; nodes: string[]; pods: number; deployment?: string }; instances?: number }
    const nodes = new Map<string, MapNode>()
    const byService = new Map(facts.map((f) => [f.service, f]))
    const service = (id: string) => {
      if (nodes.has(id)) return
      const f = byService.get(id)
      const { kind, tech } = classifyService(id, { language: f?.language, scopes: f?.scopes, envoy: !!f?.envoy, gatewayKeys: !!f?.gateway_keys })
      const k8s = f && (f.namespaces.length || f.k8s_nodes.length || f.pods) ? { cluster: f.cluster || undefined, namespaces: f.namespaces, nodes: f.k8s_nodes, pods: f.pods, deployment: f.deployment || undefined } : undefined
      nodes.set(id, { id, kind, tech, language: f?.language || undefined, k8s, instances: f?.instances })
    }
    for (const e of calls) {
      service(e.source)
      service(e.target)
    }
    for (const e of datastores) {
      service(e.source)
      if (!nodes.has(e.target)) nodes.set(e.target, { id: e.target, ...classifyDatastore(e.system) })
    }
    for (const e of outside) {
      service(e.source)
      if (!nodes.has(e.target)) nodes.set(e.target, { id: e.target, ...classifyOutside(e.messaging) })
    }
    // A topic or queue, to the services consuming from it.
    for (const e of consumers) {
      service(e.target)
      if (!nodes.has(e.source)) nodes.set(e.source, { id: e.source, ...classifyOutside(e.messaging) })
    }
    return {
      nodes: [...nodes.values()],
      edges: [
        ...mergeUnspoken(calls).map(edge),
        ...datastores.map((e) => edge({ ...e, protocol: 'db' })),
        ...outside.map((e) => edge({ ...e, protocol: e.messaging ? 'messaging' : e.protocol, system: e.messaging || e.system })),
        ...consumers.map((e) => edge({ ...e, protocol: 'messaging', system: e.messaging })),
      ],
    }
  }

  /** A trace panel: one measure over time, per service or operation, in the shape metric queries answer with. `zeros`: false for only what there was. */
  async series(project: string, q: SeriesQuery, asked: Window, zeros = true) {
    // Attribute filters read the raw spans, which may be kept less long than the rollup.
    const w = q.where?.length ? { ...asked, from: Math.max(asked.from, asked.to - retention().traces * DAY) } : asked
    const { step, origin } = stepsOf(w, q.step, SERIES_STEPS)
    const rows = await this.repo.series(project, q, w, step, origin)
    // The rollup holds whole minutes: the one the window begins in is not read, and is no 0.
    const from = q.where?.length ? w.from : Math.ceil(w.from / 60_000) * 60_000
    const value = (r: (typeof rows)[number]) => {
      if (q.measure === 'rate') return r.n / step
      if (q.measure === 'errors') return r.failed / step
      if (q.measure === 'error_rate') return rate(r.n, r.failed)
      return r.n ? ms(r.q[QUANTILE_INDEX[q.measure]]) : null
    }
    return {
      source: 'traces',
      unit: UNITS[q.measure],
      agg: q.measure,
      interval_seconds: step,
      ...lines(rows, value, MAX_SERIES, q.group_by, zeros && !origin && (q.measure === 'rate' || q.measure === 'errors') ? { window: { from, to: w.to }, step } : undefined),
    }
  }

  /** Requests received per operation, across services: the busiest 500, for ranking by load, latency or errors. */
  async operations(project: string, w: Window) {
    const seconds = (w.to - w.from) / 1000
    return (await this.repo.operations(project, w, 500)).map((r) => ({
      service: r.service,
      name: r.name,
      calls: r.n,
      errors: r.failed,
      error_rate: rate(r.n, r.failed),
      rate_per_second: r.n / seconds,
      p50_ms: ms(r.q[0]),
      p95_ms: ms(r.q[2]),
      p99_ms: ms(r.q[3]),
    }))
  }
}
