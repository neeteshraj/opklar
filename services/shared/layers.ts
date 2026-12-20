// Base classes for the layers every service is built from (see di.ts for the decorators that declare them).
//   Repository  data access: SQL, Redis, Kafka. Each service's repositories share a base of their own
//               where they share a connection (the query API's BaseRepository for ClickHouse).
//   Service     a module's rules, combined from repositories and other services.
//   Controller  an entry point: HTTP routes, gRPC methods, or Kafka subscriptions. It validates input,
//               calls its service, and shapes the response.
import type { z } from 'zod'
import { parse } from './validation.ts'

export abstract class BaseService<R extends object = object> {
  protected readonly repo: R

  constructor(repo: R) {
    this.repo = repo
  }
}

export abstract class BaseController<S extends object = object> {
  protected readonly service: S

  constructor(service: S) {
    this.service = service
  }

  /** Validates input, answering 400 with every problem found. */
  protected parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
    return parse(schema, input)
  }
}
