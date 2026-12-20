// The layers every module is built from: routes.ts → Controller → Service → Repository.
//   Repository  data access only: SQL against ClickHouse (and Redis where a module keeps state there)
//   Service     the module's rules: what a request means, combined from one or more repositories
//   Controller  HTTP: validates the request, calls the service, shapes the response
//   routes.ts   the URL table: which controller handler answers which method and path
// Constructor parameters are assigned explicitly: Node runs this TypeScript by stripping types, which
// does not support parameter properties (erasableSyntaxOnly).
import type { ClickHouseSettings } from '@clickhouse/client'
import type { z } from 'zod'
import { createRows, type Db, insert, type Rows } from './clickhouse.ts'
import { parse } from './http.ts'

export abstract class Repository {
  protected readonly db: Db
  protected readonly rows: Rows

  /** `settings` are this repository's query limits, e.g. max_execution_time. */
  constructor(db: Db, settings: ClickHouseSettings = {}) {
    this.db = db
    this.rows = createRows(db, settings)
  }

  protected insert(table: string, values: object[]) {
    return insert(this.db, table, values)
  }
}

export abstract class Service<R extends Repository = Repository> {
  protected readonly repo: R

  constructor(repo: R) {
    this.repo = repo
  }
}

/**
 * Handlers are arrow-function fields, not methods: they keep `this` when handed to the router.
 * `parse` validates input and answers 400 with every problem found.
 */
export abstract class Controller<S extends Service = Service> {
  protected readonly service: S

  constructor(service: S) {
    this.service = service
  }

  protected parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
    return parse(schema, input)
  }
}
