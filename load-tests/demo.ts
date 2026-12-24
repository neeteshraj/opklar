// Realistic demo traffic: traces from a small shop's services, plus the product events those requests
// produce. Uses the real OpenTelemetry SDK. Run with: make demo (Ctrl-C to stop).
//   node load-tests/demo.ts [requests per second, default 20]
import { context, type Meter, SpanKind, SpanStatusCode, trace, type Tracer } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { setTimeout as sleep } from 'node:timers/promises'

const URL = process.env.OPKLAR_URL ?? `http://localhost:${process.env.OPKLAR_INGEST_PORT ?? 8080}`
const KEY = process.env.OPKLAR_API_KEY ?? 'dev-ingest-key'
const RATE = Number(process.argv[2] ?? 20)

context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
const exporter = new OTLPTraceExporter({ url: `${URL}/v1/traces`, headers: { 'x-api-key': KEY } })
const logExporter = new OTLPLogExporter({ url: `${URL}/v1/logs`, headers: { 'x-api-key': KEY } })
const providers: { shutdown: () => Promise<void> }[] = []
// Severity numbers from the OpenTelemetry spec: 5 debug, 9 info, 13 warn, 17 error.
const SEVERITY = { debug: 5, info: 9, warn: 13, error: 17 } as const
type Log = (level: keyof typeof SEVERITY, body: string, attributes?: Record<string, string | number>) => void
const loggers = new Map<Tracer, Log>()
const meters = new Map<Tracer, Meter>()
const durations = new Map<Tracer, ReturnType<Meter['createHistogram']>>()
// One provider per service, so each span carries its own service.name, as separate processes would.
function service(name: string, extra: Record<string, string> = {}): Tracer {
  const resource = resourceFromAttributes({ 'service.name': name, 'deployment.environment.name': 'demo', 'service.version': '1.4.2', ...extra })
  const logs = new LoggerProvider({ resource, processors: [new BatchLogRecordProcessor({ exporter: logExporter, scheduledDelayMillis: 500 })] })
  providers.push(logs)
  const logger = logs.getLogger(name)
  const provider = new TracerProvider({
    resource,
    spanProcessors: [new BatchSpanProcessor({ exporter, maxExportBatchSize: 512, maxQueueSize: 8192, scheduledDelayMillis: 500 })],
  })
  providers.push(provider)
  const tracer = provider.getTracer(name)
  const metrics = new MeterProvider({
    resource,
    readers: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter({ url: `${URL}/v1/metrics`, headers: { 'x-api-key': KEY } }), exportIntervalMillis: 5000 })],
  })
  providers.push(metrics)
  const meter = metrics.getMeter(name)
  meters.set(tracer, meter)
  durations.set(tracer, meter.createHistogram('http.server.request.duration', {
      unit: 's',
      description: 'Duration of HTTP server requests',
      // The OpenTelemetry semantic conventions' boundaries for this metric; the SDK default suits milliseconds.
      advice: { explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10] },
    }))
  // Runtime figures, drifting a little around a per-service baseline.
  const base = 80 + r() * 200
  meter.createObservableGauge('process.memory.usage', { unit: 'By', description: 'Resident memory' }).addCallback((o) => o.observe(Math.round((base + r() * 20 + (Date.now() / 1000) % 60) * 2 ** 20)))
  meter.createObservableGauge('process.cpu.utilization', { unit: '1', description: 'CPU time used, as a fraction of one core' }).addCallback((o) => o.observe(0.05 + r() * 0.3))
  // Emitted inside the active span, so each record carries its trace and span ids.
  loggers.set(tracer, (level, body, attributes) => logger.emit({ severityNumber: SEVERITY[level], severityText: level.toUpperCase(), body, attributes }))
  return tracer
}
const log = (tracer: Tracer): Log => loggers.get(tracer)!
const r = Math.random

// Where each service runs: two namespaces on a three-node cluster, as the Kubernetes attributes processor reports it.
const k8s = (deployment: string, pod: string, namespace: string, node: string, language: string) => ({
  'k8s.cluster.name': 'shop-prod-eu',
  'k8s.namespace.name': namespace,
  'k8s.node.name': node,
  'k8s.deployment.name': deployment,
  'k8s.pod.name': pod,
  'telemetry.sdk.language': language,
})
const web = service('web-frontend', { 'telemetry.sdk.language': 'webjs' })
const gateway = service('api-gateway', k8s('api-gateway', 'api-gateway-7d9f', 'edge', 'node-a1', 'go'))
const checkout = service('checkout', k8s('checkout', 'checkout-5c2a', 'shop', 'node-a2', 'java'))
const payment = service('payment', k8s('payment', 'payment-91be', 'shop', 'node-a3', 'go'))
const inventory = service('inventory', k8s('inventory', 'inventory-44f0', 'shop', 'node-a2', 'python'))
const catalog = service('catalog', k8s('catalog', 'catalog-0b17', 'shop', 'node-a3', 'nodejs'))
// A release being rolled out to one pod: a little slower than the version it replaces.
// Event-driven: they consume what checkout and payment publish, from Kafka and RabbitMQ.
const fulfillment = service('fulfillment', k8s('fulfillment', 'fulfillment-3c8d', 'shop', 'node-a3', 'python'))
const notifications = service('notifications', k8s('notifications', 'notifications-77b1', 'shop', 'node-a1', 'java'))
const catalogCanary = service('catalog', { ...k8s('catalog', 'catalog-canary-1', 'shop', 'node-a1', 'nodejs'), 'service.version': '1.5.0-rc.1' })

const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]!
// Mostly fast, a long tail, and an occasional spike: what real latency looks like.
const latency = (median: number) => median * Math.exp((r() - 0.5) * 0.9) * (r() < 0.02 ? 6 + r() * 6 : 1)

/** Runs `work` inside a span that lasts `ms` plus whatever the work takes. */
async function span<T>(tracer: Tracer, name: string, kind: SpanKind, attributes: Record<string, string | number>, ms: number, work?: () => Promise<T>) {
  return tracer.startActiveSpan(name, { kind, attributes }, async (s) => {
    const started = performance.now()
    let status = 200
    try {
      await sleep(ms / 2)
      const result = work ? await work() : undefined
      await sleep(ms / 2)
      return result
    } catch (err) {
      const e = err as Error
      if (kind === SpanKind.SERVER) log(tracer)('error', `${name} failed: ${e.message}`, { 'exception.type': e.name, 'exception.message': e.message })
      s.recordException(e)
      s.setStatus({ code: SpanStatusCode.ERROR, message: e.message })
      if (kind === SpanKind.SERVER) s.setAttribute('http.response.status_code', 500)
      status = 500
      throw err
    } finally {
      s.end()
      if (kind === SpanKind.SERVER && attributes['http.request.method'])
        durations.get(tracer)!.record((performance.now() - started) / 1000, { 'http.request.method': String(attributes['http.request.method']), 'http.route': String(attributes['http.route']), 'http.response.status_code': status })
    }
  })
}
async function sql(op: string, table: string, ms: number) {
  const took = latency(ms)
  await span(checkout, `${op} ${table}`, SpanKind.CLIENT, { 'db.system.name': 'postgresql', 'db.operation.name': op, 'db.collection.name': table, 'db.query.text': `${op} ... FROM ${table} WHERE id = $1` }, took, async () => {
    if (took > ms * 4) log(checkout)('warn', `slow query: ${op} ${table} took ${took.toFixed(0)}ms`, { 'db.collection.name': table, 'duration.ms': Math.round(took) })
  })
}
const cache = (tracer: Tracer, key: string) =>
  span(tracer, 'GET', SpanKind.CLIENT, { 'db.system.name': 'redis', 'db.operation.name': 'GET', 'db.query.text': `GET ${key}:*` }, latency(0.8))
const http = (tracer: Tracer, method: string, route: string, peer: string, ms: number, work: () => Promise<unknown>, callee = services[peer]!) =>
  span(tracer, `${method} ${route}`, SpanKind.CLIENT, { 'http.request.method': method, 'url.path': route, 'server.address': peer }, 0.4, () =>
    span(callee, `${method} ${route}`, SpanKind.SERVER, { 'http.request.method': method, 'http.route': route, 'http.response.status_code': 200 }, latency(ms), work),
  )
/** A gRPC call: client and server spans named service/method, with the rpc.* attributes gRPC instrumentations set. */
const grpc = (tracer: Tracer, rpcService: string, method: string, peer: string, ms: number, work: () => Promise<unknown>) => {
  const attrs = { 'rpc.system': 'grpc', 'rpc.service': rpcService, 'rpc.method': method }
  return span(tracer, `${rpcService}/${method}`, SpanKind.CLIENT, { ...attrs, 'server.address': peer, 'server.port': 50051 }, 0.3, () =>
    span(services[peer]!, `${rpcService}/${method}`, SpanKind.SERVER, { ...attrs, 'rpc.grpc.status_code': 0 }, latency(ms), work),
  )
}
/**
 * Publishing to a broker, and a consumer picking it up a little later in another service: producer and
 * consumer spans with the messaging.* attributes, the consumer continuing the producer's trace.
 */
function publish(tracer: Tracer, system: 'kafka' | 'rabbitmq', destination: string, consumer: Tracer, handle: () => Promise<unknown>) {
  const attrs = { 'messaging.system': system, 'messaging.destination.name': destination }
  return span(tracer, `${destination} publish`, SpanKind.PRODUCER, { ...attrs, 'messaging.operation.type': 'send', 'server.address': system === 'kafka' ? 'kafka-0.kafka' : 'rabbitmq' }, latency(1.5), async () => {
    const sent = context.active()
    setTimeout(() => {
      void context.with(sent, () =>
        span(consumer, `${destination} process`, SpanKind.CONSUMER, { ...attrs, 'messaging.operation.type': 'process', ...(system === 'kafka' ? { 'messaging.consumer.group.name': 'fulfillment' } : {}) }, latency(6), handle),
      ).catch(() => {})
    }, latency(25))
  })
}

// The checkout service's Postgres pool, named as OpenTelemetry's database client conventions name it.
const pool = { used: 0, max: 8, pending: 0 }
/** Holds a pool connection for the whole checkout transaction; past the limit, requests queue. */
async function withConnection<T>(work: () => Promise<T>) {
  const queued = pool.used >= pool.max
  if (queued) {
    pool.pending++
    await sleep(latency(15))
    pool.pending--
  }
  pool.used++
  try {
    return await work()
  } finally {
    pool.used--
  }
}
const checkoutMeter = meters.get(checkout)!
const poolName = { 'db.client.connection.pool.name': 'checkout-pg' }
checkoutMeter.createObservableUpDownCounter('db.client.connection.count', { unit: '{connection}', description: 'Connections in the pool, by state' }).addCallback((o) => {
  o.observe(pool.used, { ...poolName, 'db.client.connection.state': 'used' })
  o.observe(pool.max - pool.used, { ...poolName, 'db.client.connection.state': 'idle' })
})
checkoutMeter.createObservableUpDownCounter('db.client.connection.max', { unit: '{connection}' }).addCallback((o) => o.observe(pool.max, poolName))
checkoutMeter.createObservableUpDownCounter('db.client.connection.pending_requests', { unit: '{request}' }).addCallback((o) => o.observe(pool.pending, poolName))
const orders = checkoutMeter.createCounter('orders.placed', { unit: '{order}', description: 'Orders placed' })
const services: Record<string, Tracer> = { 'api-gateway': gateway, checkout, payment, inventory, catalog }

class CardDeclined extends Error {
  override name = 'CardDeclinedError'
}
class Timeout extends Error {
  override name = 'UpstreamTimeoutError'
}

async function browse() {
  const cat = r() < 0.15 ? catalogCanary : catalog
  await span(web, 'page_load /products', SpanKind.CLIENT, { 'url.path': '/products' }, latency(40), () =>
    http(web, 'GET', '/api/products', 'api-gateway', 3, () =>
      http(gateway, 'GET', '/products', 'catalog', cat === catalog ? 6 : 9, async () => {
        await cache(cat, 'products')
        if (r() < 0.2) log(cat)('debug', 'cache miss for products, loading from postgres')
        if (r() < 0.3) await span(cat, 'SELECT products', SpanKind.CLIENT, { 'db.system.name': 'postgresql', 'db.operation.name': 'SELECT' }, latency(9))
      }, cat),
    ),
  )
}

async function buy(user: string) {
  await span(web, 'click Place order', SpanKind.CLIENT, { 'enduser.id': user }, latency(20), () =>
    http(web, 'POST', '/api/checkout', 'api-gateway', 4, () =>
      http(gateway, 'POST', '/checkout', 'checkout', 8, () => withConnection(async () => {
        await sql('SELECT', 'carts', 3)
        await grpc(checkout, 'inventory.v1.Inventory', 'Reserve', 'inventory', 7, async () => {
          await cache(inventory, 'stock')
          if (r() < 0.01) throw new Timeout('inventory lock timed out after 2s')
        })
        await http(checkout, 'POST', '/charge', 'payment', 120, async () => {
          // One provider declines far more than the other: what "what's different" should find.
          const provider = r() < 0.3 ? 'acmepay' : 'stripe'
          trace.getActiveSpan()?.setAttributes({ 'payment.provider': provider, 'payment.currency': pick(['usd', 'usd', 'eur', 'gbp']) })
          if (r() < (provider === 'acmepay' ? 0.1 : 0.015)) throw new CardDeclined(pick(['card_declined: insufficient_funds', 'card_declined: expired_card', 'card_declined: do_not_honor']))
          // A receipt to send: queued on RabbitMQ for the notifications service, which emails it.
          await publish(payment, 'rabbitmq', 'receipts', notifications, () =>
            span(notifications, 'POST /v3/mail/send', SpanKind.CLIENT, { 'http.request.method': 'POST', 'server.address': 'api.sendgrid.example', 'url.full': 'https://api.sendgrid.example/v3/mail/send', 'http.response.status_code': 202 }, latency(80)),
          )
        })
        await sql('INSERT', 'orders', 5)
        orders.add(1, { 'payment.method': pick(['card', 'card', 'wallet']) })
        // The order goes on Kafka; fulfillment picks it up and records the shipment in MongoDB.
        await publish(checkout, 'kafka', 'orders.placed', fulfillment, async () => {
          await span(fulfillment, 'insert shipments', SpanKind.CLIENT, { 'db.system.name': 'mongodb', 'db.operation.name': 'insert', 'db.collection.name': 'shipments', 'db.namespace': 'logistics', 'server.address': 'mongo-logistics' }, latency(4))
          if (r() < 0.02) log(fulfillment)('warn', 'no courier slot left today: shipment scheduled for tomorrow', { 'enduser.id': user })
        })
        log(checkout)('info', `order placed for ${user}`, { 'enduser.id': user, 'order.items': 1 + Math.floor(r() * 4) })
      })),
    ),
  )
}

async function track(events: object[]) {
  await fetch(`${URL}/v1/events/batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY },
    body: JSON.stringify({ batch_id: crypto.randomUUID(), sent_at: new Date().toISOString(), events }),
  }).catch(() => {})
}

for (const t of [gateway, checkout, payment, inventory, catalog, fulfillment, notifications]) log(t)('info', 'service started', { 'process.pid': 1000 + Math.floor(r() * 9000) })

let running = true
process.on('SIGINT', () => {
  running = false
})
let sent = 0
console.log(`Sending about ${RATE} requests/s to ${URL}. Ctrl-C to stop.`)
while (running) {
  for (let i = 0; i < RATE; i++) {
    const user = `user_${Math.floor(r() * 400)}`
    const buying = r() < 0.25
    const event = (name: string, properties?: object) =>
      track([{ event_id: crypto.randomUUID(), event_name: name, timestamp: new Date().toISOString(), user_id: user, ...(properties && { properties }) }])
    if (buying) {
      buy(user).then(
        () => event('order_placed', { amount: Math.round(10 + r() * 190) }),
        () => event('checkout_failed'),
      )
    } else {
      browse().catch(() => {})
    }
    sent++
  }
  await sleep(1000)
  if (sent % (RATE * 10) === 0) console.log(`${sent} requests`)
}
await Promise.all(providers.map((p) => p.shutdown()))
console.log(`stopped after ${sent} requests`)
