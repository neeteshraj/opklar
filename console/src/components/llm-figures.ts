// What the page of LLM calls draws and says, worked out from the answer. Without React, so that it is tested by itself.
import { compact, duration, percent } from '../lib/format.ts'

type Sums = { calls: number; errors: number; input_tokens: number; output_tokens: number; avg_ms: number; cost: number | null }
export type Model = { model: string; provider: string; calls: number; errors: number; p50_ms: number; p95_ms: number; input_tokens: number; output_tokens: number; cost: number | null }
export type Call = { time: string; trace_id: string; span_id: string; service: string; name: string; model: string; provider: string; operation: string; duration_ms: number; input_tokens: number; output_tokens: number; cost: number | null; failed: boolean }
type Bucket = { t: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; avg_ms: number; p95_ms: number }
export type LlmCalls = {
  step: number
  totals: Sums & { cache_read_tokens: number; cache_write_tokens: number }
  previous: Sums
  models: Model[]
  series: { t: number; model: string; tokens: number }[]
  buckets: Bucket[]
  /** By their kind, each with the trace of the latest one. */
  errors: { type: string; errors: number; model: string; trace_id?: string }[]
  services: { service: string; calls: number; tokens: number; cost: number | null }[]
  recent: Call[]
}

export const tokensOf = (x: { input_tokens: number; output_tokens: number }) => x.input_tokens + x.output_tokens

type Row = { name: string; values: number[] }
/** As many models as there are colours to tell them apart. */
const MOST = 8

/** The tokens of each model in each bucket, the largest first. Where there are more than colours, the small ones are one. */
export function byModel(series: LlmCalls['series'], times: number[]): Row[] {
  const at = new Map(times.map((t, i) => [t, i]))
  const rows = new Map<string, Row & { sum: number }>()
  for (const s of series) {
    const i = at.get(s.t)
    if (i === undefined || !s.tokens) continue
    const row = rows.get(s.model) ?? { name: s.model, values: times.map(() => 0), sum: 0 }
    row.values[i]! += s.tokens
    row.sum += s.tokens
    rows.set(s.model, row)
  }
  const all = [...rows.values()].sort((a, b) => b.sum - a.sum)
  if (all.length <= MOST) return all
  const small = all.slice(MOST - 1)
  return [...all.slice(0, MOST - 1), { name: `${small.length} others`, values: times.map((_, i) => small.reduce((n, r) => n + r.values[i]!, 0)) }]
}

/**
 * The tokens of each kind in each bucket. By the conventions, what was read from a cache or written to one is part of
 * what was sent: taken out of it here, the kinds add up to the same bars as the models.
 */
export function byKind(buckets: Bucket[], times: number[]): Row[] {
  const at = new Map(buckets.map((b) => [b.t, b]))
  const cached = (b: Bucket) => b.cache_read_tokens + b.cache_write_tokens
  const kind = (name: string, of: (b: Bucket) => number): Row => ({ name, values: times.map((t) => (at.has(t) ? of(at.get(t)!) : 0)) })
  return [
    kind(buckets.some(cached) ? 'sent, not cached' : 'sent', (b) => Math.max(0, b.input_tokens - cached(b))),
    kind('read from the cache', (b) => b.cache_read_tokens),
    kind('written to the cache', (b) => b.cache_write_tokens),
    kind('received', (b) => b.output_tokens),
  ].filter((k) => k.values.some(Boolean))
}

/** A share the way one says it. Close to none and close to all of it are not rounded away. */
const share = (v: number) => (v < 0.01 || v > 0.99 ? percent(v) : `${Math.round(v * 100)}%`)

/** What stands out, each a sentence that begins with its figure: what a call takes, where the money goes, what fails, what is slow. */
export function standouts({ totals: t, previous: p, models, errors }: LlmCalls): [figure: string, words: string][] {
  const said: [string, string][] = []
  const each = tokensOf(t) / t.calls
  if (each) {
    const both = `${compact(Math.round(t.input_tokens / t.calls))} sent, ${compact(Math.round(t.output_tokens / t.calls))} received`
    const grew = tokensOf(p) ? each / (tokensOf(p) / p.calls) - 1 : 0
    if (grew >= 1) said.push([`${(grew + 1).toFixed(1)} times`, `as many tokens with each call as before: ${both}`])
    else if (Math.abs(grew) >= 0.1) said.push([share(Math.abs(grew)), `${grew > 0 ? 'more' : 'fewer'} tokens with each call than before: ${both}`])
    else said.push([compact(Math.round(each)), `tokens with each call: ${both}`])
  }
  if (models.length > 1) {
    const costliest = [...models].sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0))[0]!
    if (t.cost) said.push([share(costliest.cost! / t.cost), `of the cost is ${costliest.model}, with ${share(costliest.calls / t.calls)} of the calls`])
    else said.push([share(models[0]!.calls / t.calls), `of the calls go to ${models[0]!.model}`])
  }
  if (errors[0] && t.errors) said.push([share(errors[0].errors / t.errors), `of the failures are ${errors[0].type}${models.length > 1 ? `, most often on ${errors[0].model}` : ''}`])
  if (models.length > 1) {
    const slowest = [...models].sort((a, b) => b.p95_ms - a.p95_ms)[0]!
    if (slowest.p95_ms) said.push([duration(slowest.p95_ms), `is the p95 of ${slowest.model}, the slowest model`])
  }
  if (t.cache_read_tokens && t.input_tokens) said.push([share(t.cache_read_tokens / t.input_tokens), 'of what is sent comes from the prompt cache'])
  return said
}
