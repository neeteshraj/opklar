// The ingestion API: HTTP and gRPC servers built from the modules' controllers. main.ts starts them.
import { type GrpcObject, loadPackageDefinition, Server, ServerCredentials } from '@grpc/grpc-js'
import Fastify, { type FastifyBaseLogger, type FastifyInstance, LogController } from 'fastify'
import { createGunzip } from 'node:zlib'
import { type Container, mount } from '../shared/di.ts'
import { log } from '../shared/runtime.ts'
import { IngestError } from './lib/errors.ts'
import { mountRpcs } from './lib/rpc.ts'
import { EventController } from './modules/events/controller.ts'
import { orielDefinition } from './modules/events/proto.ts'
import { LogController as LogsController } from './modules/logs/controller.ts'
import { otlpDefinition } from './modules/logs/otlp.ts'
import { MetricController } from './modules/metrics/controller.ts'
import { metricsDefinition } from './modules/metrics/otlp.ts'
import { TraceController } from './modules/traces/controller.ts'
import { traceDefinition } from './modules/traces/otlp.ts'

/** Every module's controller: each answers over HTTP and gRPC. */
const CONTROLLERS = [EventController, LogsController, TraceController, MetricController]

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
  // OTLP/HTTP protobuf arrives raw; each route decodes its own message type.
  app.addContentTypeParser('application/x-protobuf', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err instanceof IngestError ? err.status : (err.statusCode ?? 500)
    if (status === 429 || status === 503) reply.header('retry-after', '1')
    if (status >= 500 && !(err instanceof IngestError)) log.error({ err }, 'request failed')
    return reply.code(status).send({ error: status === 500 ? 'internal error' : err.message })
  })
  app.get('/healthz', async () => ({ status: 'ok' }))
  mount(app, container, CONTROLLERS)
  return app
}

export function createGrpcServer(container: Container) {
  const server = new Server({ 'grpc.max_receive_message_length': 4 * 1024 * 1024 })
  const protos = [orielDefinition, otlpDefinition, traceDefinition, metricsDefinition].map((d) => loadPackageDefinition(d) as GrpcObject)
  mountRpcs(server, container, CONTROLLERS, protos)
  return {
    listen: (port: number) =>
      new Promise<void>((resolve, reject) => server.bindAsync(`0.0.0.0:${port}`, ServerCredentials.createInsecure(), (err) => (err ? reject(err) : resolve()))),
    close: () => new Promise<void>((resolve) => server.tryShutdown(() => resolve())),
  }
}
