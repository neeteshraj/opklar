// The layers every module is built from: a @Controller, a @Service and a @Repository (see di.ts).
//   Repository  data access only: SQL against ClickHouse (and Redis where a module keeps state there)
//   Service     the module's rules: what a request means, combined from one or more repositories
//   Controller  HTTP: its decorated methods are the module's routes; each validates the request, calls
//               the service, and shapes the response
import type { ClickHouseSettings } from '@clickhouse/client'
import { createRows, type Db, insert, type Rows } from './clickhouse.ts'
import { type ChangeKind, changeRow } from './history.ts'
import { log } from '../../shared/runtime.ts'

export { DB, REDIS } from '../../shared/tokens.ts'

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

  /**
   * Records a save in the setup history (lib/history.ts). A history that cannot be written does not stop the
   * save: it is said in the log instead.
   */
  protected async recordChange(kind: ChangeKind, project: string, id: string, name: string, before: unknown, after: unknown, deleted: boolean) {
    const row = changeRow(kind, project, id, name, before, after, deleted)
    if (row) await insert(this.db, 'setup_changes', [row]).catch((err) => log.warn({ err: (err as Error).message, kind, id }, 'setup change not recorded'))
  }
}

export { BaseController, BaseService } from '../../shared/layers.ts'
