// Decorators that declare what a class is and what it needs, and a container that builds them:
//
//   @Repository(DB)                   class AlertRepository extends BaseRepository { ... }
//   @Service(AlertRepository)         class AlertService extends BaseService<AlertRepository> { ... }
//   @Controller('/v1', AlertService)  class AlertController extends BaseController<AlertService> {
//     @Get('/alerts/:id') get(req) { ... }
//   }
//
// The arguments after a controller's path, and those of @Service and @Repository, are its constructor's
// dependencies, in order: classes, built by the container, or tokens for values given to it (DB, REDIS).
// These are standard (TC39) decorators, compiled by tsc; they keep what they record in the class's metadata.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

// Node does not define Symbol.metadata yet; the compiled decorators look for it.
;(Symbol as { metadata?: symbol }).metadata ??= Symbol.for('Symbol.metadata')

type Class<T = unknown> = abstract new (...args: any[]) => T

/** A dependency that is a value rather than a class, such as a database client. */
export class Token<T> {
  readonly description: string
  declare readonly type: T

  constructor(description: string) {
    this.description = description
  }
}
export type Dependency<T = unknown> = Class<T> | Token<T>

type Kind = 'controller' | 'service' | 'repository'
type Route = { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; handler: string | symbol; status?: number }
type Declaration = { kind: Kind; deps: Dependency[]; prefix?: string; routes: Route[] }

const DECLARATION = Symbol('declaration')
const ROUTES = Symbol('routes')

const declare =
  (kind: Kind, deps: Dependency[], prefix?: string) =>
  (_target: Class, context: ClassDecoratorContext) => {
    const routes = (context.metadata[ROUTES] as Route[] | undefined) ?? []
    context.metadata[DECLARATION] = { kind, deps, prefix, routes } satisfies Declaration
  }

export const Repository = (...deps: Dependency[]) => declare('repository', deps)
export const Service = (...deps: Dependency[]) => declare('service', deps)
/** A class of request handlers, mounted under `prefix`. */
export const Controller = (prefix: string, ...deps: Dependency[]) => declare('controller', deps, prefix)

const route =
  (method: Route['method']) =>
  (path = '', options: { status?: number } = {}) =>
  (_handler: unknown, context: ClassMethodDecoratorContext) => {
    context.metadata[ROUTES] ??= []
    ;(context.metadata[ROUTES] as Route[]).push({ method, path, handler: context.name, status: options.status })
  }
export const Get = route('GET')
/** `status`: the code to answer with instead of 200, such as 201 for a create. */
export const Post = route('POST')
export const Put = route('PUT')
/** Answers 204 with no body unless `status` says otherwise. */
export const Delete = (path = '', options: { status?: number } = {}) => route('DELETE')(path, { status: options.status ?? 204 })

const declarationOf = (target: Class): Declaration | undefined =>
  (target as unknown as Record<symbol, Record<symbol, Declaration> | undefined>)[Symbol.metadata]?.[DECLARATION]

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
    if (this.building.has(dep)) throw new Error(`${dep.name} depends on itself through ${[...this.building].map((d) => (d instanceof Token ? d.description : d.name)).join(' → ')}`)
    this.building.add(dep)
    try {
      const args = declaration.deps.map((d) => this.get(d))
      const instance = new (dep as unknown as new (...args: unknown[]) => T)(...args)
      this.built.set(dep, instance)
      return instance
    } finally {
      this.building.delete(dep)
    }
  }
}

/** Registers every route of the given controllers on `api`, each handler called on its controller. */
export function mount(api: FastifyInstance, container: Container, controllers: Class[]) {
  for (const cls of controllers) {
    const declaration = declarationOf(cls)
    if (declaration?.kind !== 'controller') throw new Error(`${cls.name} is not a @Controller`)
    const controller = container.get(cls) as Record<string | symbol, (req: FastifyRequest) => unknown>
    for (const r of declaration.routes) {
      api.route({
        method: r.method,
        url: `${declaration.prefix}${r.path}`.replace(/\/+$/, '') || '/',
        handler: async (req: FastifyRequest, reply: FastifyReply) => {
          const result = await controller[r.handler]!.call(controller, req)
          if (r.status) reply.code(r.status)
          return r.status === 204 ? reply.send() : result
        },
      })
    }
  }
}
