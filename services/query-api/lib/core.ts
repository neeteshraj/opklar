// The layers every module is built from: a @Controller, a @Service and a @Repository (see di.ts).
//   Repository  data access only: SQL against ClickHouse (and Redis where a module keeps state there)
//   Service     the module's rules: what a request means, combined from one or more repositories
//   Controller  HTTP: its decorated methods are the module's routes; each validates the request, calls
//               the service, and shapes the response
import type { ClickHouseSettings } from '@clickhouse/client'
import type { Redis } from 'ioredis'
import type { z } from 'zod'
import { createRows, type Db, insert, type Rows } from './clickhouse.ts'
import { Token } from './di.ts'
import { parse } from './http.ts'

export const DB = new Token<Db>('ClickHouse client')
export const REDIS = new Token<Redis>('Redis client')

export abstract class BaseRepository {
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

export abstract class BaseService<R extends BaseRepository = BaseRepository> {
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
