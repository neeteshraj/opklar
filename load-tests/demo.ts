// Realistic demo traffic: traces from a small shop's services, plus the product events those requests
// produce. Uses the real OpenTelemetry SDK. Run with: make demo (Ctrl-C to stop).
//   node load-tests/demo.ts [requests per second, default 20]
import { context, SpanKind, SpanStatusCode, trace, type Tracer } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { setTimeout as sleep } from 'node:timers/promises'

const URL = process.env.ORIEL_URL ?? 'http://localhost:8080'
const KEY = process.env.ORIEL_API_KEY ?? 'dev-ingest-key'
const RATE = Number(process.argv[2] ?? 20)

context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
const exporter = new OTLPTraceExporter({ url: `${URL}/v1/traces`, headers: { 'x-api-key': KEY } })
const logExporter = new OTLPLogExporter({ url: `${URL}/v1/logs`, headers: { 'x-api-key': KEY } })
const providers: { shutdown: () => Promise<void> }[] = []
// Severity numbers from the OpenTelemetry spec: 5 debug, 9 info, 13 warn, 17 error.
const SEVERITY = { debug: 5, info: 9, warn: 13, error: 17 } as const
type Log = (level: keyof typeof SEVERITY, body: string, attributes?: Record<string, string | number>) => void
const loggers = new Map<Tracer, Log>()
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
  // Emitted inside the active span, so each record carries its trace and span ids.
  loggers.set(tracer, (level, body, attributes) => logger.emit({ severityNumber: SEVERITY[level], severityText: level.toUpperCase(), body, attributes }))
  return tracer
}
const log = (tracer: Tracer): Log => loggers.get(tracer)!

const web = service('web-frontend', { 'telemetry.sdk.language': 'webjs' })
const gateway = service('api-gateway', { 'k8s.pod.name': 'api-gateway-7d9f' })
const checkout = service('checkout', { 'k8s.pod.name': 'checkout-5c2a' })
const payment = service('payment', { 'k8s.pod.name': 'payment-91be' })
const inventory = service('inventory', { 'k8s.pod.name': 'inventory-44f0' })
const catalog = service('catalog', { 'k8s.pod.name': 'catalog-0b17' })

const r = Math.random
const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]!
// Mostly fast, a long tail, and an occasional spike: what real latency looks like.
const latency = (median: number) => median * Math.exp((r() - 0.5) * 0.9) * (r() < 0.02 ? 6 + r() * 6 : 1)

/** Runs `work` inside a span that lasts `ms` plus whatever the work takes. */
async function span<T>(tracer: Tracer, name: string, kind: SpanKind, attributes: Record<string, string | number>, ms: number, work?: () => Promise<T>) {
  return tracer.startActiveSpan(name, { kind, attributes }, async (s) => {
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
      throw err
    } finally {
      s.end()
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
const http = (tracer: Tracer, method: string, route: string, peer: string, ms: number, work: () => Promise<unknown>) =>
  span(tracer, `${method} ${route}`, SpanKind.CLIENT, { 'http.request.method': method, 'url.path': route, 'server.address': peer }, 0.4, () =>
    span(services[peer]!, `${method} ${route}`, SpanKind.SERVER, { 'http.request.method': method, 'http.route': route, 'http.response.status_code': 200 }, latency(ms), work),
  )
const services: Record<string, Tracer> = { 'api-gateway': gateway, checkout, payment, inventory, catalog }

class CardDeclined extends Error {
  override name = 'CardDeclinedError'
}
class Timeout extends Error {
  override name = 'UpstreamTimeoutError'
}

async function browse() {
  await span(web, 'page_load /products', SpanKind.CLIENT, { 'url.path': '/products' }, latency(40), () =>
    http(web, 'GET', '/api/products', 'api-gateway', 3, () =>
      http(gateway, 'GET', '/products', 'catalog', 6, async () => {
        await cache(catalog, 'products')
        if (r() < 0.2) log(catalog)('debug', 'cache miss for products, loading from postgres')
        if (r() < 0.3) await span(catalog, 'SELECT products', SpanKind.CLIENT, { 'db.system.name': 'postgresql', 'db.operation.name': 'SELECT' }, latency(9))
      }),
    ),
  )
}

async function buy(user: string) {
  await span(web, 'click Place order', SpanKind.CLIENT, { 'enduser.id': user }, latency(20), () =>
    http(web, 'POST', '/api/checkout', 'api-gateway', 4, () =>
      http(gateway, 'POST', '/checkout', 'checkout', 8, async () => {
        await sql('SELECT', 'carts', 3)
        await http(checkout, 'POST', '/reserve', 'inventory', 7, async () => {
          await cache(inventory, 'stock')
          if (r() < 0.01) throw new Timeout('inventory lock timed out after 2s')
        })
        await http(checkout, 'POST', '/charge', 'payment', 120, async () => {
          if (r() < 0.04) throw new CardDeclined(pick(['card_declined: insufficient_funds', 'card_declined: expired_card', 'card_declined: do_not_honor']))
        })
        await sql('INSERT', 'orders', 5)
        log(checkout)('info', `order placed for ${user}`, { 'enduser.id': user, 'order.items': 1 + Math.floor(r() * 4) })
      }),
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

for (const t of [gateway, checkout, payment, inventory, catalog]) log(t)('info', 'service started', { 'process.pid': 1000 + Math.floor(r() * 9000) })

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
