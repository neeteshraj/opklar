// Decorators that declare what a class is and what it needs, and a container that builds them. Every
// service uses them; each adds the decorators for its own entry points (HTTP routes here, gRPC methods,
// Kafka subscriptions):
//
//   @Repository(DB)                   class AlertRepository extends BaseRepository { ... }
//   @Service(AlertRepository)         class AlertService extends BaseService<AlertRepository> { ... }
//   @Controller('/v1', AlertService)  class AlertController extends BaseController<AlertService> {
//     @Get('/alerts/:id') get(req) { ... }
//   }
//
// The arguments after a controller's path, and those of @Service and @Repository, are its constructor's
// dependencies, in order: classes, built by the container, or tokens for values given to it (DB, REDIS).
// These are standard (TC39) decorators, compiled by tsc. They run once, when a class is defined, and only
// record what they are told in the class's metadata: requests pay nothing for them.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

// Node does not define Symbol.metadata yet; the compiled decorators look for it.
;(Symbol as { metadata?: symbol }).metadata ??= Symbol.for('Symbol.metadata')

export type Class<T = unknown> = abstract new (...args: any[]) => T

/** A dependency that is a value rather than a class, such as a database client. */
export class Token<T> {
  readonly description: string
  declare readonly type: T

  constructor(description: string) {
    this.description = description
  }
}
export type Dependency<T = unknown> = Class<T> | Token<T>

// ---------- metadata ----------

/** Adds `value` to the list kept under `key` in the decorated class's metadata. */
export function remember<T>(context: { metadata: DecoratorMetadataObject }, key: symbol, value: T) {
  context.metadata[key] ??= []
  ;(context.metadata[key] as T[]).push(value)
}
/** The list kept under `key` for a class, empty when nothing was recorded. */
export function recall<T>(cls: Class, key: symbol): T[] {
  return ((cls as unknown as Record<symbol, DecoratorMetadataObject | undefined>)[Symbol.metadata]?.[key] as T[] | undefined) ?? []
}

// ---------- declarations ----------

export type Kind = 'controller' | 'service' | 'repository' | 'consumer'
type Declaration = { kind: Kind; deps: Dependency[]; prefix: string }
const DECLARATION = Symbol('declaration')

/** Declares a class: what it is, and what its constructor takes. Other declaring decorators build on this. */
export const Injectable =
  (kind: Kind, deps: Dependency[], prefix = '') =>
  (_target: Class, context: ClassDecoratorContext) => {
    context.metadata[DECLARATION] = { kind, deps, prefix } satisfies Declaration
  }
export const declarationOf = (cls: Class) =>
  (cls as unknown as Record<symbol, DecoratorMetadataObject | undefined>)[Symbol.metadata]?.[DECLARATION] as Declaration | undefined

/** Data access: SQL, Redis, Kafka. */
export const Repository = (...deps: Dependency[]) => Injectable('repository', deps)
/** A module's rules, combined from repositories and other services. */
export const Service = (...deps: Dependency[]) => Injectable('service', deps)
/** A class of HTTP handlers, mounted under `prefix`. */
export const Controller = (prefix: string, ...deps: Dependency[]) => Injectable('controller', deps, prefix)

// ---------- HTTP routes ----------

/**
 * `scope`: the permission a signed-in person's role must grant to call the route (see the auth module's
 * SCOPES). `false`: a change anyone allowed in may make. `reads`: no change at all, only a question too long for
 * a GET, which the audit trail takes for a read ('dry_run': only when called with ?dry_run=true). Every route in
 * a mount that requires scopes must say which it is unless it is a GET, so a new route cannot forget it.
 */
/** `bodyLimit`: the largest body the route takes, in bytes, when it must take more than the server's default. */
type RouteOptions = { status?: number; scope?: string | false; reads?: true | 'dry_run'; bodyLimit?: number }
type Route = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; handler: string | symbol } & RouteOptions

declare module 'fastify' {
  interface FastifyContextConfig {
    scope?: string | false
    reads?: true | 'dry_run'
  }
}
const ROUTES = Symbol('routes')

const route =
  (method: Route['method']) =>
  (path = '', options: RouteOptions = {}) =>
  (_handler: unknown, context: ClassMethodDecoratorContext) =>
    remember<Route>(context, ROUTES, { method, path, handler: context.name, ...options })
export const Get = route('GET')
/** `status`: the code to answer with instead of 200, such as 201 for a create. */
export const Post = route('POST')
export const Put = route('PUT')
export const Patch = route('PATCH')
/** Answers 204 with no body unless `status` says otherwise. */
export const Delete = (path = '', options: RouteOptions = {}) => route('DELETE')(path, { ...options, status: options.status ?? 204 })

type Handler = (req: FastifyRequest, reply: FastifyReply) => unknown

/**
 * Registers every route of the given controllers on `api`. A handler gets the request and the reply, and
 * returns the response body (or sends it itself). This runs once, at startup.
 */
export function mount(api: FastifyInstance, container: Container, controllers: Class[], opts: { requireScopes?: boolean } = {}) {
  for (const cls of controllers) {
    const declaration = declarationOf(cls)
    if (declaration?.kind !== 'controller') throw new Error(`${cls.name} is not a @Controller`)
    const controller = container.get(cls) as Record<string | symbol, Handler>
    for (const r of recall<Route>(cls, ROUTES)) {
      const handler = controller[r.handler]!.bind(controller)
      const status = r.status
      const url = `${declaration.prefix}${r.path}`.replace(/\/+$/, '') || '/'
      if (opts.requireScopes && r.method !== 'GET' && r.scope === undefined && r.reads !== true)
        throw new Error(`${r.method} ${url} must declare a scope, scope: false (a change anyone allowed in may make) or reads: true (it only asks)`)
      api.route({
        method: r.method,
        url,
        config: { scope: r.scope, reads: r.reads },
        ...(r.bodyLimit ? { bodyLimit: r.bodyLimit } : {}),
        handler: status
          ? async (req: FastifyRequest, reply: FastifyReply) => {
              const result = await handler(req, reply)
              reply.code(status)
              return status === 204 ? reply.send() : result
            }
          : async (req: FastifyRequest, reply: FastifyReply) => handler(req, reply),
      })
    }
  }
}

// ---------- the container ----------

/** Builds each declared class once, with its dependencies, and hands out the same instance after that. */
export class Container {
  private readonly built = new Map<Dependency, unknown>()
  private readonly building = new Set<Dependency>()

  /** A value for a token, such as the ClickHouse client for DB. */
  provide<T>(token: Token<T>, value: T) {
    this.built.set(token, value)
    return this
  }

  get<T>(dep: Dependency<T>): T {
    if (this.built.has(dep)) return this.built.get(dep) as T
    if (dep instanceof Token) throw new Error(`nothing provided for ${dep.description}`)
    const declaration = declarationOf(dep)
    if (!declaration) throw new Error(`${dep.name} is not declared: add @Controller, @Service or @Repository`)
    if (this.building.has(dep)) throw new Error(`${dep.name} depends on itself through ${[...this.building].map(name).join(' → ')}`)
    this.building.add(dep)
    try {
      const instance = new (dep as unknown as new (...args: unknown[]) => T)(...declaration.deps.map((d) => this.get(d)))
      this.built.set(dep, instance)
      return instance
    } finally {
      this.building.delete(dep)
    }
  }
}
const name = (d: Dependency) => (d instanceof Token ? d.description : d.name)
