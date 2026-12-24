// Where the worker writes: ClickHouse tables, and Kafka for retries and dead letters.
import type { ClickHouseClient } from '@clickhouse/client'
import type { KafkaJS } from '@confluentinc/kafka-javascript'
import { metrics } from '@opentelemetry/api'
import { Repository } from '../../shared/di.ts'
import { DB, PRODUCER } from '../../shared/tokens.ts'
import { type Pipeline, pipelineSchema } from '../../shared/log-pipeline.ts'
import type { DeadLetterRow, Outgoing } from './processor.ts'

const insertDuration = metrics.getMeter('opklar').createHistogram('opklar.worker.clickhouse_insert.duration', {
  unit: 's',
  advice: { explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30] },
})

/** Batched inserts into ClickHouse, timed per table. */
@Repository(DB)
export class TelemetryRepository {
  private readonly db: ClickHouseClient

  constructor(db: ClickHouseClient) {
    this.db = db
  }

  async insert(table: string, rows: object[]) {
    if (rows.length === 0) return
    const start = performance.now()
    try {
      await this.db.insert({ table, values: rows, format: 'JSONEachRow' })
    } finally {
      insertDuration.record((performance.now() - start) / 1000, { table })
    }
  }
}

/** Dead letters, copied to ClickHouse for the console. Best effort: the Kafka DLQ is the record. */
@Repository(DB)
export class DeadLetterRepository {
  private readonly db: ClickHouseClient

  constructor(db: ClickHouseClient) {
    this.db = db
  }

  async record(row: DeadLetterRow) {
    await this.db.insert({ table: 'dead_letters', values: [row], format: 'JSONEachRow' })
  }
}

/** Kafka writes: retries and dead letters. */
@Repository(PRODUCER)
export class MessageQueue {
  private readonly producer: KafkaJS.Producer

  constructor(producer: KafkaJS.Producer) {
    this.producer = producer
  }

  produce(topic: string, messages: Outgoing[]) {
    return this.producer.send({ topic, messages })
  }
}

/** Source maps, for grouping errors thrown in minified pages by the code they came from. */
@Repository(DB)
export class SourceMapRepository {
  private readonly db: ClickHouseClient

  constructor(db: ClickHouseClient) {
    this.db = db
  }

  /** A map over 20 MB is left out: reading it would hold up every recording behind it. */
  async maps(project: string, release: string, files: string[]) {
    const result = await this.db.query({
      query: 'SELECT file, map FROM source_maps FINAL WHERE project_id = {project:String} AND release = {release:String} AND file IN {files:Array(String)} AND NOT deleted AND bytes <= 20000000',
      query_params: { project, release, files },
      format: 'JSONEachRow',
    })
    return result.json<{ file: string; map: string }>()
  }
}

/** Every project's log pipelines, as the console saved them. */
@Repository(DB)
export class PipelineRepository {
  private readonly db: ClickHouseClient

  constructor(db: ClickHouseClient) {
    this.db = db
  }

  async all(): Promise<{ project_id: string; pipeline: Pipeline }[]> {
    const result = await this.db.query({ query: 'SELECT project_id, id, spec FROM log_pipelines FINAL WHERE NOT deleted LIMIT 100000', format: 'JSONEachRow' })
    const rows = await result.json<{ project_id: string; id: string; spec: string }>()
    // Only what the API would accept: a spec written some other way is skipped, not run.
    return rows.flatMap((r) => {
      try {
        const spec = pipelineSchema.safeParse(JSON.parse(r.spec))
        return spec.success ? [{ project_id: r.project_id, pipeline: { ...spec.data, id: r.id } }] : []
      } catch {
        return []
      }
    })
  }
}
