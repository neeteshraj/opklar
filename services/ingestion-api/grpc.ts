import { context, propagation } from '@opentelemetry/api'
import { loadPackageDefinition, Server, ServerCredentials, status, type sendUnaryData, type ServerUnaryCall } from '@grpc/grpc-js'
import { loadSync } from '@grpc/proto-loader'
import { fileURLToPath } from 'node:url'
import { IngestError, type IngestResult } from './ingest.ts'
import { otlpDefinition } from './otlp.ts'
import { traceDefinition } from './traces.ts'
import { metricsDefinition } from './metrics.ts'

const PROTO = fileURLToPath(new URL('../../contracts/oriel.proto', import.meta.url))

type PbValue = {
  nullValue?: unknown
  numberValue?: number
  stringValue?: string
  boolValue?: boolean
  structValue?: PbStruct
  listValue?: { values?: PbValue[] }
}
type PbStruct = { fields?: Record<string, PbValue> }
type PbTimestamp = { seconds?: string; nanos?: number }
type PbEvent = { timestamp?: PbTimestamp; properties?: PbStruct; [field: string]: unknown }
type PbRequest = { batch_id?: string; sent_at?: PbTimestamp; events?: PbEvent[] }

function fromValue(v: PbValue): unknown {
  if (v.structValue) return fromStruct(v.structValue)
  if (v.listValue) return (v.listValue.values ?? []).map(fromValue)
  return v.stringValue ?? v.numberValue ?? v.boolValue ?? null
}
const fromStruct = (s: PbStruct) => Object.fromEntries(Object.entries(s.fields ?? {}).map(([k, v]) => [k, fromValue(v)]))

function fromTimestamp(t: PbTimestamp | undefined) {
  if (!t) return undefined
  const date = new Date(Number(t.seconds ?? 0) * 1000 + (t.nanos ?? 0) / 1e6)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

/** Protobuf request -> the same JSON shape REST clients send, so both go through one validator. */
export const fromProto = (req: PbRequest) => ({
  ...req,
  sent_at: fromTimestamp(req.sent_at),
  events: (req.events ?? []).map(({ properties, ...event }) => ({
    ...event,
    timestamp: fromTimestamp(event.timestamp),
    ...(properties && { properties: fromStruct(properties) }),
  })),
})

const CODES = { 400: status.INVALID_ARGUMENT, 401: status.UNAUTHENTICATED, 429: status.RESOURCE_EXHAUSTED, 503: status.UNAVAILABLE }

type Handlers = {
  ingestBatch: (apiKey: string | undefined, body: unknown) => Promise<IngestResult>
  exportLogs: (apiKey: string | undefined, request: unknown) => Promise<object>
  exportTraces: (apiKey: string | undefined, request: unknown) => Promise<object>
  exportMetrics: (apiKey: string | undefined, request: unknown) => Promise<object>
}

/** Runs `work` in the caller's trace and turns IngestErrors into gRPC status codes. */
function unary<Req, Res>(work: (apiKey: string | undefined, request: Req) => Promise<Res>) {
  return (call: ServerUnaryCall<Req, Res>, reply: sendUnaryData<Res>) => {
    const parent = propagation.extract(context.active(), call.metadata.getMap())
    context
      .with(parent, () => work(call.metadata.get('x-api-key')[0]?.toString(), call.request))
      .then(
        (result) => reply(null, result),
        (err) =>
          err instanceof IngestError
            ? reply({ code: CODES[err.status], details: err.message })
            : reply({ code: status.INTERNAL, details: 'internal error' }),
      )
  }
}

export function createGrpcServer(handlers: Handlers) {
  const pkg = loadPackageDefinition(loadSync(PROTO, { keepCase: true, longs: String, enums: String })) as any
  const otlp = loadPackageDefinition(otlpDefinition) as any
  const traces = loadPackageDefinition(traceDefinition) as any
  const metricsPkg = loadPackageDefinition(metricsDefinition) as any
  const server = new Server({ 'grpc.max_receive_message_length': 4 * 1024 * 1024 })
  server.addService(pkg.oriel.v1.Oriel.service, {
    ingestBatch: unary<PbRequest, IngestResult>((apiKey, request) => handlers.ingestBatch(apiKey, fromProto(request))),
  })
  // OTLP/gRPC logs, the same service an OpenTelemetry Collector exports to.
  server.addService(otlp.opentelemetry.proto.collector.logs.v1.LogsService.service, { export: unary(handlers.exportLogs) })
  server.addService(traces.opentelemetry.proto.collector.trace.v1.TraceService.service, { export: unary(handlers.exportTraces) })
  server.addService(metricsPkg.opentelemetry.proto.collector.metrics.v1.MetricsService.service, { export: unary(handlers.exportMetrics) })
  return {
    listen: (port: number) =>
      new Promise<void>((resolve, reject) =>
        server.bindAsync(`0.0.0.0:${port}`, ServerCredentials.createInsecure(), (err) => (err ? reject(err) : resolve())),
      ),
    close: () => new Promise<void>((resolve) => server.tryShutdown(() => resolve())),
  }
}
