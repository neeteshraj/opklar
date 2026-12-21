// A small shop API that shows what Oriel sees from a Node service: a span for every request, spans for
// its database and payment calls, logs tied to their trace, exceptions, and metrics of its own.
//   node --import ./instrument.ts server.ts            serves on PORT (3000)
//   TRAFFIC=5 node --import ./instrument.ts server.ts  also sends itself 5 requests a second
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { logs, metrics, SeverityNumber, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'

const PORT = Number(process.env.PORT ?? 3000)
const tracer = trace.getTracer('node-shop')
const logger = logs.getLogger('node-shop')
const meter = metrics.getMeter('node-shop')
const orders = meter.createCounter('shop.orders', { description: 'Orders placed, by outcome' })
const orderValue = meter.createHistogram('shop.order.value', { description: 'Value of each order', unit: 'USD' })
const stock = meter.createObservableGauge('shop.stock.items', { description: 'Items in stock' })
let inStock = 500
stock.addCallback((r) => r.observe(inStock))

const PRODUCTS = [
  { id: 'p1', name: 'Mechanical keyboard', price: 129 },
  { id: 'p2', name: 'Noise-cancelling headphones', price: 249 },
  { id: 'p3', name: 'USB-C dock', price: 89 },
  { id: 'p4', name: '4K monitor', price: 399 },
]

const log = (severity: SeverityNumber, body: string, attributes: Record<string, string | number> = {}) =>
  logger.emit({ severityNumber: severity, severityText: SeverityNumber[severity], body, attributes })

/** A database call, as a client span with the attributes OpenTelemetry defines for databases. */
async function query<T>(statement: string, table: string, result: () => T): Promise<T> {
  return tracer.startActiveSpan(`SELECT ${table}`, { kind: SpanKind.CLIENT, attributes: { 'db.system.name': 'postgresql', 'db.query.text': statement, 'db.collection.name': table, 'server.address': 'db.internal' } }, async (span) => {
    await sleep(3 + Math.random() * 20)
    span.end()
    return result()
  })
}

/** A call to the card processor: slow now and then, and declined a few times in a hundred. */
async function charge(amount: number) {
  return tracer.startActiveSpan('POST /v1/charges', { kind: SpanKind.CLIENT, attributes: { 'http.request.method': 'POST', 'server.address': 'api.payments.example', 'peer.service': 'payments-api', 'payment.amount': amount } }, async (span) => {
    try {
      await sleep(40 + Math.random() * (Math.random() < 0.05 ? 900 : 120))
      if (Math.random() < 0.04) throw new PaymentDeclined(Math.random() < 0.5 ? 'insufficient_funds' : 'card_expired')
      span.setAttribute('http.response.status_code', 200)
    } catch (err) {
      span.setAttribute('http.response.status_code', 402)
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message })
      throw err
    } finally {
      span.end()
    }
  })
}

class PaymentDeclined extends Error {
  constructor(reason: string) {
    super(`card declined: ${reason}`)
    this.name = 'PaymentDeclined'
  }
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  }
  // The server span the instrumentation made for this request: name it by route, not by raw URL.
  const span = trace.getActiveSpan()
  const named = (r: string) => span?.updateName(`${req.method} ${r}`) && span.setAttribute('http.route', r)

  if (req.method === 'GET' && url.pathname === '/health') return send(200, { ok: true })

  if (req.method === 'GET' && url.pathname === '/api/products') {
    named('/api/products')
    return send(200, await query('SELECT id, name, price FROM products WHERE active = true', 'products', () => PRODUCTS))
  }

  const product = url.pathname.match(/^\/api\/products\/(\w+)$/)
  if (req.method === 'GET' && product) {
    named('/api/products/:id')
    const found = await query('SELECT * FROM products WHERE id = $1', 'products', () => PRODUCTS.find((p) => p.id === product[1]))
    if (!found) {
      log(SeverityNumber.WARN, `product ${product[1]} not found`, { 'product.id': product[1]! })
      return send(404, { error: 'no such product' })
    }
    return send(200, found)
  }

  if (req.method === 'POST' && url.pathname === '/api/checkout') {
    named('/api/checkout')
    const item = PRODUCTS[Math.floor(Math.random() * PRODUCTS.length)]!
    const quantity = 1 + Math.floor(Math.random() * 3)
    const amount = item.price * quantity
    await query('UPDATE stock SET count = count - $1 WHERE product_id = $2', 'stock', () => (inStock = Math.max(0, inStock - quantity)))
    try {
      await charge(amount)
    } catch (err) {
      // Recorded on the request's span, so Oriel groups it under Exceptions with its stack.
      span?.recordException(err as Error)
      span?.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message })
      orders.add(1, { outcome: 'declined' })
      log(SeverityNumber.ERROR, `checkout failed: ${(err as Error).message}`, { 'product.id': item.id, 'order.amount': amount })
      return send(402, { error: (err as Error).message })
    }
    orders.add(1, { outcome: 'placed' })
    orderValue.record(amount, { 'product.id': item.id })
    log(SeverityNumber.INFO, `order placed: ${quantity} x ${item.name}`, { 'product.id': item.id, 'order.amount': amount })
    if (inStock < 50) inStock += 400 // restocked
    return send(201, { product: item.id, quantity, amount })
  }

  if (req.method === 'GET' && url.pathname === '/api/report') {
    named('/api/report')
    // A slow endpoint: what a latency alert or SLO would catch.
    const rows = await query('SELECT date, sum(amount) FROM orders GROUP BY date', 'orders', () => 30)
    await sleep(300 + Math.random() * 1200)
    log(SeverityNumber.WARN, 'report took long to build', { rows })
    return send(200, { rows })
  }

  named('unknown')
  send(404, { error: 'not found' })
}

createServer((req, res) => {
  route(req, res).catch((err: Error) => {
    trace.getActiveSpan()?.recordException(err)
    log(SeverityNumber.ERROR, `request failed: ${err.message}`)
    if (!res.headersSent) res.writeHead(500).end()
  })
}).listen(PORT, () => {
  log(SeverityNumber.INFO, `node-shop listening on ${PORT}`)
  console.log(`node-shop on http://localhost:${PORT}`)
})

// Optional traffic of its own, so a dashboard fills in without anything else running. It uses fetch, which
// the http instrumentation does not trace, so only the server side of each request shows.
const perSecond = Number(process.env.TRAFFIC ?? 0)
if (perSecond > 0) {
  const paths: [string, string][] = [['GET', '/api/products'], ['GET', '/api/products/p2'], ['GET', '/api/products/p9'], ['POST', '/api/checkout'], ['POST', '/api/checkout'], ['GET', '/api/report']]
  setInterval(() => {
    const [method, path] = paths[Math.floor(Math.random() * paths.length)]!
    fetch(`http://localhost:${PORT}${path}`, { method }).catch(() => {})
  }, 1000 / perSecond)
}
