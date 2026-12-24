// gRPC entry points, declared like HTTP routes: @Rpc('package.Service', 'method') on a controller method.
import { context, propagation } from '@opentelemetry/api'
import { type GrpcObject, type handleUnaryCall, type Server, type ServiceDefinition, status } from '@grpc/grpc-js'
import { type Class, type Container, declarationOf, recall, remember } from '../../shared/di.ts'
import { IngestError } from './errors.ts'

type Rpc = { service: string; method: string; handler: string | symbol }
/** What a gRPC handler gets: the decoded request and the caller's x-api-key. */
export type RpcHandler = (request: unknown, apiKey: string | undefined) => Promise<unknown>
const RPCS = Symbol('rpcs')

/** Answers `method` of the gRPC service `service` (its full name, e.g. opklar.v1.Opklar). */
export const Rpc = (service: string, method: string) => (_handler: unknown, context: ClassMethodDecoratorContext) =>
  remember<Rpc>(context, RPCS, { service, method, handler: context.name })

const CODES = { 400: status.INVALID_ARGUMENT, 401: status.UNAUTHENTICATED, 429: status.RESOURCE_EXHAUSTED, 503: status.UNAVAILABLE }

/** Runs a handler in the caller's trace and turns IngestErrors into gRPC status codes. */
function unary(handler: RpcHandler): handleUnaryCall<unknown, unknown> {
  return (call, reply) => {
    const parent = propagation.extract(context.active(), call.metadata.getMap())
    context
      .with(parent, () => handler(call.request, call.metadata.get('x-api-key')[0]?.toString()))
      .then(
        (result) => reply(null, result),
        (err) =>
          err instanceof IngestError
            ? reply({ code: CODES[err.status], details: err.message })
            : reply({ code: status.INTERNAL, details: 'internal error' }),
      )
  }
}

/** Adds every @Rpc method of the controllers to `server`, finding each service in the loaded protos. Runs once, at startup. */
export function mountRpcs(server: Server, container: Container, controllers: Class[], protos: GrpcObject[]) {
  const services = new Map<string, Record<string, handleUnaryCall<unknown, unknown>>>()
  for (const cls of controllers) {
    if (!declarationOf(cls)) throw new Error(`${cls.name} is not declared`)
    const rpcs = recall<Rpc>(cls, RPCS)
    if (!rpcs.length) continue
    const controller = container.get(cls) as Record<string | symbol, RpcHandler>
    for (const r of rpcs) {
      const methods = services.get(r.service) ?? {}
      methods[r.method] = unary(controller[r.handler]!.bind(controller))
      services.set(r.service, methods)
    }
  }
  for (const [name, methods] of services) {
    const definition = protos
      .map((p) => name.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], p) as { service?: ServiceDefinition } | undefined)
      .find((d) => d?.service)
    if (!definition?.service) throw new Error(`no gRPC service ${name} in the loaded protos`)
    server.addService(definition.service, methods)
  }
}
