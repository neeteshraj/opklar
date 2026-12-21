// The gateway of the example shop: the public API the shopper app calls. It answers from the catalog
// (Python) and places orders through the orders service (.NET), which charges through payments (Java).
// Every call between them carries the trace, so one request is one trace across four languages.
//   node --import ./instrument.ts server.ts
import { request as httpRequest, createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { logs, metrics, SeverityNumber, trace } from '@opentelemetry/api'
import { Oriel } from '../typescript-node/oriel.ts'

const PORT = Number(process.env.PORT ?? 3000)
const CATALOG = process.env.CATALOG_URL ?? 'http://localhost:8000'
const ORDERS = process.env.ORDERS_URL ?? 'http://localhost:8080'
const logger = logs.getLogger('gateway')
const checkouts = metrics.getMeter('gateway').createCounter('gateway.checkouts', { description: 'Checkouts started, by result' })
// Product events (what people do), beside the telemetry (how the system behaves).
const events = new Oriel(process.env.ORIEL_URL ?? 'http://localhost:8080', process.env.ORIEL_API_KEY ?? 'dev-ingest-key')

const log = (severity: SeverityNumber, body: string, attributes: Record<string, string | number> = {}) =>
  logger.emit({ severityNumber: severity, severityText: SeverityNumber[severity], body, attributes })

/**
 * A call to another service. node:http is instrumented, so this is a client span, and the trace goes along
 * in a traceparent header for the next service to continue.
 */
function call(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest(new URL(path, base), { method, headers: payload ? { 'content-type': 'application/json' } : {}, timeout: 5000 }, (res) => {
      let text = ''
      res.on('data', (chunk) => (text += chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 502, body: text ? JSON.parse(text) : null }))
    })
    req.on('timeout', () => req.destroy(new Error(`${method} ${path} timed out`)))
    req.on('error', reject)
    req.end(payload)
  })
}

async function readJson(req: IncomingMessage) {
  let text = ''
  for await (const chunk of req) text += chunk
  return text ? JSON.parse(text) : {}
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  // The server span the instrumentation made for this request: named by route, not by raw URL.
  const span = trace.getActiveSpan()
  const named = (r: string) => {
    span?.updateName(`${req.method} ${r}`)
    span?.setAttribute('http.route', r)
  }
  const visitor = req.headers['x-visitor-id']?.toString() ?? 'anonymous'

  if (req.method === 'GET' && url.pathname === '/health') return send(200, { ok: true })

  if (req.method === 'GET' && url.pathname === '/api/products') {
    named('/api/products')
    const r = await call(CATALOG, 'GET', '/products')
    return send(r.status, r.body)
  }

  const product = url.pathname.match(/^\/api\/products\/(\w+)$/)
  if (req.method === 'GET' && product) {
    named('/api/products/:id')
    const r = await call(CATALOG, 'GET', `/products/${product[1]}`)
    if (r.status === 200) events.track({ event_name: 'product_viewed', anonymous_id: visitor, properties: { product_id: product[1] } })
    return send(r.status, r.body)
  }

  if (req.method === 'GET' && url.pathname === '/api/pricing') {
    named('/api/pricing')
    const r = await call(CATALOG, 'GET', `/pricing?anonymous_id=${encodeURIComponent(visitor)}`)
    return send(r.status, r.body)
  }

  if (req.method === 'POST' && url.pathname === '/api/checkout') {
    named('/api/checkout')
    const body = await readJson(req)
    events.track({ event_name: 'checkout_started', anonymous_id: visitor, properties: { product_id: body.product_id } })
    const r = await call(ORDERS, 'POST', '/orders', { product_id: body.product_id, quantity: body.quantity ?? 1, customer: visitor })
    checkouts.add(1, { result: r.status < 300 ? 'ok' : String(r.status) })
    if (r.status >= 500) log(SeverityNumber.ERROR, `checkout failed in orders: ${r.status}`, { 'product.id': body.product_id })
    return send(r.status, r.body)
  }

  if (req.method === 'GET' && url.pathname === '/api/report') {
    named('/api/report')
    // Slow on purpose: what a latency alert or an SLO catches.
    await sleep(300 + Math.random() * 1200)
    log(SeverityNumber.WARN, 'sales report took long to build')
    return send(200, { ok: true })
  }

  named('unknown')
  send(404, { error: 'not found' })
}

createServer((req, res) => {
  route(req, res).catch((err: Error) => {
    // A downstream service that is down or timed out: recorded on this request's span.
    trace.getActiveSpan()?.recordException(err)
    log(SeverityNumber.ERROR, `request failed: ${err.message}`)
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'upstream failed' }))
  })
}).listen(PORT, () => {
  log(SeverityNumber.INFO, `gateway listening on ${PORT}`)
  console.log(`gateway on http://localhost:${PORT}`)
})

process.once('beforeExit', () => void events.flush())
