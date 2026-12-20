// The logger, importable anywhere, including unit tests: unlike runtime.ts, this starts nothing.
// (Metrics stay in runtime.ts: a meter taken before the OpenTelemetry SDK starts never records.)
import { trace } from '@opentelemetry/api'
import { pino } from 'pino'

export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: process.env.OTEL_SERVICE_NAME },
  mixin: () => {
    const span = trace.getActiveSpan()?.spanContext()
    return span ? { trace_id: span.traceId, span_id: span.spanId } : {}
  },
})
