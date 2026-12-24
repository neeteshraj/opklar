import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'
import { LlmRepository } from './repository.ts'

const ms = (ns: number) => Math.round(Number(ns) / 1e4) / 100
const n = (v: unknown) => Number(v) || 0

@Service(LlmRepository)
export class LlmService extends BaseService<LlmRepository> {
  /** Calls to language models in the window: totals, per model, over time, per service, and the latest calls. */
  async overview(project: string, w: Window) {
    // About sixty points across the window, never under a minute.
    const step = Math.max(60, Math.round((w.to - w.from) / 1000 / 60 / 60) * 60)
    const [models, series, services, recent, buckets, [now], [before], errorTypes] = await this.repo.overview(project, w, step)
    const all = models.map((m) => ({ model: m.model || 'unknown', provider: m.provider, calls: n(m.calls), errors: n(m.errors), p50_ms: ms(m.p50), p95_ms: ms(m.p95), input_tokens: n(m.input), output_tokens: n(m.output), cost: n(m.costed) ? n(m.cost) : null }))
    return {
      step,
      totals: {
        calls: n(now?.calls),
        errors: n(now?.errors),
        input_tokens: n(now?.input),
        output_tokens: n(now?.output),
        cache_read_tokens: n(now?.cache_read),
        cache_write_tokens: n(now?.cache_write),
        avg_ms: ms(n(now?.avg)),
        // Only what instrumentation reported; null when nothing did.
        cost: n(now?.costed) ? n(now?.cost) : null,
      },
      // The same figures for the window just before, to compare with.
      previous: {
        calls: n(before?.calls),
        errors: n(before?.errors),
        input_tokens: n(before?.input),
        output_tokens: n(before?.output),
        avg_ms: ms(n(before?.avg)),
        cost: n(before?.costed) ? n(before?.cost) : null,
      },
      buckets: buckets.map((b) => ({ t: n(b.t), calls: n(b.calls), errors: n(b.errors), input_tokens: n(b.input), output_tokens: n(b.output), cache_read_tokens: n(b.cache_read), cache_write_tokens: n(b.cache_write), avg_ms: ms(b.avg), p95_ms: ms(b.p95) })),
      errors: errorTypes.map((e) => ({ type: e.type, errors: n(e.errors), model: e.model || 'unknown', trace_id: e.trace_id })),
      models: all,
      series: series.map((r) => ({ t: n(r.t), model: r.model || 'unknown', calls: n(r.calls), tokens: n(r.tokens) })),
      services: services.map((s) => ({ service: s.service, calls: n(s.calls), tokens: n(s.tokens), cost: n(s.cost) || null })),
      recent: recent.map((r) => ({ ...r, model: r.model || 'unknown', duration_ms: ms(r.duration_ns), input_tokens: n(r.input), output_tokens: n(r.output), cost: n(r.cost) || null, failed: !!n(r.failed) })),
    }
  }
}
