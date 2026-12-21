// Calls to language models, read from spans as the OpenTelemetry GenAI conventions describe them (current and
// earlier attribute names). Cost is only what the instrumentation reported (gen_ai.usage.cost); none is guessed.
import { between, type Db, windowParams } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'

const attr = (...keys: string[]) => `coalesce(${keys.map((k) => `nullIf(attributes['${k}'], '')`).join(', ')}, '')`
const MODEL = attr('gen_ai.response.model', 'gen_ai.request.model', 'llm.request.model')
const PROVIDER = attr('gen_ai.provider.name', 'gen_ai.system', 'llm.vendor')
const OPERATION = attr('gen_ai.operation.name', 'llm.request.type')
const INPUT = `toFloat64OrZero(${attr('gen_ai.usage.input_tokens', 'gen_ai.usage.prompt_tokens', 'llm.usage.prompt_tokens')})`
const OUTPUT = `toFloat64OrZero(${attr('gen_ai.usage.output_tokens', 'gen_ai.usage.completion_tokens', 'llm.usage.completion_tokens')})`
const COST = `toFloat64OrZero(${attr('gen_ai.usage.cost')})`
const IS_LLM = `(mapContains(attributes, 'gen_ai.operation.name') OR mapContains(attributes, 'gen_ai.system') OR mapContains(attributes, 'gen_ai.provider.name') OR mapContains(attributes, 'llm.request.type'))`

export type ModelRow = { model: string; provider: string; calls: number; errors: number; p50: number; p95: number; input: number; output: number; cost: number; costed: number }

@Repository(DB)
export class LlmRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
  }

  overview(project: string, w: Window, step: number) {
    const params = { project, step, ...windowParams(w) }
    const scope = `project_id = {project:String} AND ${between('timestamp')} AND ${IS_LLM}`
    const figures = `count() AS calls, countIf(status_code = 2) AS errors, quantile(0.5)(duration_ns) AS p50, quantile(0.95)(duration_ns) AS p95,
      sum(${INPUT}) AS input, sum(${OUTPUT}) AS output, sum(${COST}) AS cost, countIf(${COST} > 0) AS costed`
    return Promise.all([
      this.rows<ModelRow>(`SELECT ${MODEL} AS model, any(${PROVIDER}) AS provider, ${figures} FROM spans WHERE ${scope} GROUP BY model ORDER BY calls DESC LIMIT 50`, params),
      this.rows<{ t: number; model: string; calls: number; tokens: number }>(
        `SELECT toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS t, ${MODEL} AS model, count() AS calls, sum(${INPUT} + ${OUTPUT}) AS tokens
         FROM spans WHERE ${scope} GROUP BY t, model ORDER BY t`,
        params,
      ),
      this.rows<{ service: string; calls: number; tokens: number; cost: number }>(
        `SELECT service, count() AS calls, sum(${INPUT} + ${OUTPUT}) AS tokens, sum(${COST}) AS cost FROM spans WHERE ${scope} GROUP BY service ORDER BY calls DESC LIMIT 20`,
        params,
      ),
      this.rows<{ time: string; trace_id: string; span_id: string; service: string; name: string; model: string; provider: string; operation: string; duration_ns: number; input: number; output: number; cost: number; failed: number }>(
        `SELECT formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS time, trace_id, span_id, service, name, ${MODEL} AS model, ${PROVIDER} AS provider, ${OPERATION} AS operation,
                duration_ns, ${INPUT} AS input, ${OUTPUT} AS output, ${COST} AS cost, status_code = 2 AS failed
         FROM spans WHERE ${scope} ORDER BY timestamp DESC LIMIT 50`,
        params,
      ),
    ])
  }
}
