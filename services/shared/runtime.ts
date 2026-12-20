// Import this first in every main.ts: OpenTelemetry has to patch node:http before anything loads it.
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { metrics, trace } from '@opentelemetry/api'
import { pino } from 'pino'
import type { KafkaJS } from '@confluentinc/kafka-javascript'

// Exporter, endpoint, sampling and service name all come from the standard OTEL_* env vars.
const sdk = new NodeSDK({
  instrumentations: [new HttpInstrumentation({ ignoreIncomingRequestHook: (req) => req.url === '/healthz' })],
})
sdk.start()

export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: process.env.OTEL_SERVICE_NAME },
  mixin: () => {
    const span = trace.getActiveSpan()?.spanContext()
    return span ? { trace_id: span.traceId, span_id: span.spanId } : {}
  },
})

/** Routes the Kafka client's own logging through pino, so every log line is JSON. */
export const kafkaLogger: KafkaJS.Logger = {
  info: (msg, extra) => log.info(extra, msg),
  warn: (msg, extra) => log.warn(extra, msg),
  error: (msg, extra) => log.error(extra, msg),
  debug: (msg, extra) => log.debug(extra, msg),
  namespace: () => kafkaLogger,
  setLogLevel: () => {},
}

export const meter = metrics.getMeter('splitstream')

export function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`missing required env var ${name}`)
  return value
}

export function onShutdown(close: () => Promise<unknown>) {
  const stop = async (signal: string) => {
    log.info({ signal }, 'shutting down')
    setTimeout(() => process.exit(1), 15_000).unref()
    try {
      await close()
      await sdk.shutdown()
      process.exit(0)
    } catch (err) {
      log.error({ err }, 'unclean shutdown')
      process.exit(1)
    }
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
