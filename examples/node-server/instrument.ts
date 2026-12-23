// OpenTelemetry for this process: traces, metrics and logs over OTLP. Load it before the app:
//   node --import ./instrument.ts server.ts
// Where to send, and with which key, come from the standard variables every OpenTelemetry SDK reads:
//   OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8080
//   OTEL_EXPORTER_OTLP_HEADERS=x-api-key=<your ingest key>
//   OTEL_SERVICE_NAME=node-shop
// Nothing here is specific to Opklar: point the same variables at any OTLP backend.
import { register } from 'node:module'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs'
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace'

// The app is ES modules: this hook lets instrumentations patch what it imports (node:http here).
register('@opentelemetry/instrumentation/hook.mjs', import.meta.url)

const sdk = new NodeSDK({
  spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
  metricReaders: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 10_000 })],
  logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
  // Every incoming request becomes a server span, and http.server.request.duration is recorded.
  instrumentations: [new HttpInstrumentation()],
})
sdk.start()

// Send what is still buffered before exiting.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => sdk.shutdown().finally(() => process.exit(0)))
}
