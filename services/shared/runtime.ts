// Import this first in every main.ts: OpenTelemetry has to patch node:http before anything loads it.
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { metrics } from '@opentelemetry/api'
import type { KafkaJS } from '@confluentinc/kafka-javascript'
import { log } from './logger.ts'

// Exporter, endpoint, sampling and service name all come from the standard OTEL_* env vars.
const sdk = new NodeSDK({
  instrumentations: [new HttpInstrumentation({ ignoreIncomingRequestHook: (req) => req.url === '/healthz' })],
})
sdk.start()

export { log } from './logger.ts'
/** Taken after the SDK started, so its instruments record. */
export const meter = metrics.getMeter('opklar')

/** Routes the Kafka client's own logging through pino, so every log line is JSON. */
export const kafkaLogger: KafkaJS.Logger = {
  info: (msg, extra) => log.info(extra, msg),
  warn: (msg, extra) => log.warn(extra, msg),
  error: (msg, extra) => log.error(extra, msg),
  debug: (msg, extra) => log.debug(extra, msg),
  namespace: () => kafkaLogger,
  setLogLevel: () => {},
}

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

/**
 * How every service connects to Kafka: the brokers, and TLS and SASL when the cluster needs them.
 *   KAFKA_TLS=true                   encrypt connections (KAFKA_CA_FILE: a CA bundle, for a private CA)
 *   KAFKA_SASL_MECHANISM             plain, scram-sha-256 or scram-sha-512, with KAFKA_SASL_USERNAME and KAFKA_SASL_PASSWORD
 */
export function kafkaConnection() {
  const mechanism = process.env.KAFKA_SASL_MECHANISM as 'plain' | 'scram-sha-256' | 'scram-sha-512' | undefined
  if (mechanism && !['plain', 'scram-sha-256', 'scram-sha-512'].includes(mechanism)) throw new Error(`KAFKA_SASL_MECHANISM must be plain, scram-sha-256 or scram-sha-512, not ${mechanism}`)
  return {
    brokers: env('KAFKA_BROKERS').split(','),
    ssl: process.env.KAFKA_TLS === 'true',
    ...(mechanism && { sasl: { mechanism, username: env('KAFKA_SASL_USERNAME'), password: env('KAFKA_SASL_PASSWORD') } }),
  }
}
/** librdkafka settings beside the KafkaJS ones: a CA bundle for TLS, when given. */
export const kafkaExtra = () => (process.env.KAFKA_CA_FILE ? { 'ssl.ca.location': process.env.KAFKA_CA_FILE } : {})
