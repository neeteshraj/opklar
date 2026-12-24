// The ingestion API: HTTP and gRPC servers built from the modules' controllers. main.ts starts them.
import { type GrpcObject, loadPackageDefinition, Server, ServerCredentials } from '@grpc/grpc-js'
import Fastify, { type FastifyBaseLogger, type FastifyInstance, LogController } from 'fastify'
import { createGunzip } from 'node:zlib'
import { type Container, mount } from '../shared/di.ts'
import { log } from '../shared/runtime.ts'
import { IngestError } from './lib/errors.ts'
import { mountRpcs } from './lib/rpc.ts'
import { ElasticController } from './modules/elastic/controller.ts'
import { PrometheusController } from './modules/prometheus/controller.ts'
import { EventController } from './modules/events/controller.ts'
import { opklarDefinition, orielDefinition } from './modules/events/proto.ts'
import { LogController as LogsController } from './modules/logs/controller.ts'
import { otlpDefinition } from './modules/logs/otlp.ts'
import { MetricController } from './modules/metrics/controller.ts'
import { metricsDefinition } from './modules/metrics/otlp.ts'
import { TraceController } from './modules/traces/controller.ts'
import { ReplayController } from './modules/replay/controller.ts'
import { ProfileController } from './modules/profiles/controller.ts'
import { OtlpProfileController } from './modules/profiles/otlp-controller.ts'
import { profilesDefinition } from './modules/profiles/otlp.ts'
import { traceDefinition } from './modules/traces/otlp.ts'

/** What a web page may send to from another origin. */
const BROWSER_PATHS = new Set(['/v1/traces', '/v1/logs', '/v1/metrics', '/v1/events/batch', '/v1/replay'])

/** Every module's controller: each answers over HTTP and gRPC. */
const CONTROLLERS = [EventController, LogsController, TraceController, MetricController, ElasticController, PrometheusController, ReplayController, OtlpProfileController]

export function createHttpServer(container: Container): FastifyInstance {
  const app: FastifyInstance = Fastify({
    loggerInstance: log as FastifyBaseLogger,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 2 * 1024 * 1024,
  })

  // Fastify counts bodyLimit on the stream returned here, so gzip bombs are cut off at 2 MiB too.
  app.addHook('preParsing', async (req, _reply, payload) => {
    if (req.headers['content-encoding'] !== 'gzip') return payload
    const gunzip = createGunzip()
    let received = 0
    payload.on('error', (err) => gunzip.destroy(err))
    payload.on('data', (chunk: Buffer) => {
      received += chunk.length
    })
    Object.defineProperty(gunzip, 'receivedEncodedLength', { get: () => received })
    gunzip.on('error', (err) => Object.assign(err, { statusCode: 400 }))
    return payload.pipe(gunzip)
  })
  // _bulk bodies are NDJSON, which some shippers label application/json: on _bulk they are read as text.
  app.addContentTypeParser('application/x-ndjson', { parseAs: 'string' }, (_req, body, done) => done(null, body))
  app.addHook('onRequest', async (req) => {
    if (req.url.split('?')[0]!.endsWith('/_bulk')) req.headers['content-type'] = 'application/x-ndjson'
  })
  // OTLP/HTTP protobuf arrives raw; each route decodes its own message type.
  app.addContentTypeParser('application/x-protobuf', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
  // Session replay chunks: gzipped JSON, kept compressed (the route unpacks only to check them). Open pages may still
  // run the script that sends them by their former name.
  app.addContentTypeParser(['application/x-opklar-replay', 'application/x-oriel-replay'], { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err instanceof IngestError ? err.status : (err.statusCode ?? 500)
    if (status === 429 || status === 503) reply.header('retry-after', '1')
    if (status >= 500 && !(err instanceof IngestError)) log.error({ err }, 'request failed')
    return reply.code(status).send({ error: status === 500 ? 'internal error' : err.message })
  })
  // Web pages send from their own origins: the OTLP and event routes accept any origin. Only the key, in a
  // header, authorises a request; no cookies are read or allowed, so a page cannot borrow anyone's session.
  // ponytail: any origin may use a key it holds; restrict keys to origins if browser keys get abused.
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin
    if (!origin || !BROWSER_PATHS.has(req.url.split('?')[0]!)) return
    reply.header('access-control-allow-origin', origin).header('vary', 'origin')
    if (req.method === 'OPTIONS') {
      reply.header('access-control-allow-methods', 'POST').header('access-control-allow-headers', 'content-type, content-encoding, x-api-key').header('access-control-max-age', '86400')
      return reply.code(204).send()
    }
  })
  for (const path of BROWSER_PATHS) app.options(path, async (_req, reply) => reply.code(204).send())
  app.get('/healthz', async () => ({ status: 'ok' }))
  mount(app, container, CONTROLLERS)
  // Profiles: pprof, multipart or folded text, whatever content type the SDK sent; each is read as bytes.
  app.register(async (profiles) => {
    profiles.removeAllContentTypeParsers()
    profiles.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
    mount(profiles, container, [ProfileController])
  })
  return app
}

export function createGrpcServer(container: Container) {
  const server = new Server({ 'grpc.max_receive_message_length': 4 * 1024 * 1024 })
  const protos = [opklarDefinition, orielDefinition, otlpDefinition, traceDefinition, metricsDefinition, profilesDefinition].map((d) => loadPackageDefinition(d) as GrpcObject)
  mountRpcs(server, container, CONTROLLERS, protos)
  return {
    listen: (port: number) =>
      new Promise<void>((resolve, reject) => server.bindAsync(`0.0.0.0:${port}`, ServerCredentials.createInsecure(), (err) => (err ? reject(err) : resolve()))),
    close: () => new Promise<void>((resolve) => server.tryShutdown(() => resolve())),
  }
}
