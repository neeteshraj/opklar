// Idempotent setup, run before the services start: Kafka topics, ClickHouse schema, API keys.
// Docker Compose runs it once; the Helm chart runs it as an init container in every pod.
import { createClient } from '@clickhouse/client'
import { KafkaJS } from '@confluentinc/kafka-javascript'
import { Redis } from 'ioredis'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { TOPICS } from '../shared/event.ts'
import { kafkaConnection, kafkaExtra } from '../shared/runtime.ts'
import { databaseOf } from '../shared/names.ts'

const env = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`missing required env var ${name}`)
  return value
}
const DAY = 86_400_000

async function topics() {
  const kafka = new KafkaJS.Kafka({ ...kafkaExtra(), kafkaJS: { ...kafkaConnection(), logLevel: KafkaJS.logLevel.ERROR } })
  const admin = kafka.admin()
  await admin.connect()
  const partitions = Number(process.env.TOPIC_PARTITIONS ?? 6)
  const replicationFactor = Number(process.env.TOPIC_REPLICATION_FACTOR ?? 1)
  const topic = (name: string, numPartitions: number, retention: number) => ({
    topic: name,
    numPartitions,
    replicationFactor,
    configEntries: [{ name: 'retention.ms', value: String(retention) }],
  })
  // Existing topics are left as they are.
  await admin.createTopics({
    topics: [
      topic(TOPICS.raw, partitions, 7 * DAY),
      topic(TOPICS.retry, partitions, 7 * DAY),
      topic(TOPICS.spans, partitions, 3 * DAY),
      topic(TOPICS.spansRetry, partitions, 3 * DAY),
      topic(TOPICS.logs, partitions, 3 * DAY),
      topic(TOPICS.logsRetry, partitions, 3 * DAY),
      topic(TOPICS.metrics, partitions, 3 * DAY),
      topic(TOPICS.metricsRetry, partitions, 3 * DAY),
      // Replay chunks only pass through on their way to ClickHouse: a day is plenty.
      topic(TOPICS.replay, partitions, DAY),
      topic(TOPICS.replayRetry, partitions, DAY),
      topic(TOPICS.profiles, partitions, DAY),
      topic(TOPICS.profilesRetry, partitions, DAY),
      topic(TOPICS.dlq, 1, 30 * DAY),
    ],
  })
  await admin.disconnect()
}

async function schema() {
  // The database is the one the URL names: created first, over a connection that does not name it.
  const url = new URL(env('CLICKHOUSE_URL'))
  const database = databaseOf(url.href)
  url.pathname = '/'
  const server = createClient({ url })
  await server.command({ query: 'CREATE DATABASE IF NOT EXISTS {database:Identifier}', query_params: { database } })
  await server.close()
  // Filling a new rollup reads every span still kept, which takes minutes where there are billions.
  const clickhouse = createClient({ url, database, request_timeout: 30 * 60_000 })
  const sql = readFileSync(new URL('schema.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '')
  for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
    if (statement.startsWith('INSERT')) console.log(JSON.stringify({ level: 30, service: 'setup', msg: 'a new rollup is filled from what is kept, once: with hundreds of millions of spans that takes minutes' }))
    await clickhouse.command({ query: statement })
  }
  // A rollup added after spans were stored starts empty: fill it once from the spans still kept.
  // ponytail: spans stored between the view's creation and this insert are counted twice; a minute at most.
  const [rolled] = await (await clickhouse.query({ query: 'SELECT count() AS n FROM span_sli_1m', format: 'JSONEachRow' })).json<{ n: string }>()
  if (Number(rolled?.n) === 0)
    await clickhouse.command({
      query: `INSERT INTO span_sli_1m
              SELECT project_id, service, kind, toStartOfMinute(timestamp) AS minute, count(), countIf(status_code = 2),
                     sumForEachState(arrayMap(t -> toUInt64(duration_ns <= t * 1000000), [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]))
              FROM spans WHERE timestamp < toStartOfMinute(now()) GROUP BY project_id, service, kind, minute`,
    })
  await clickhouse.close()
}

/** API_KEYS="ingest:key1:project_a,query:key2:project_a". Adds or updates keys; never removes one. */
async function apiKeys() {
  const keys = process.env.API_KEYS?.split(',').filter(Boolean) ?? []
  if (keys.length === 0) return
  const redis = new Redis(env('REDIS_URL'), { maxRetriesPerRequest: 3 })
  for (const entry of keys) {
    const [scope, key, project, ...rest] = entry.split(':')
    if (!(scope === 'ingest' || scope === 'query') || !key || !project || rest.length) {
      throw new Error('API_KEYS entries must look like ingest:key:project or query:key:project (with Docker Compose, set OPKLAR_SELF_KEY in .env)')
    }
    await redis.hset(`apikeys:${scope}`, createHash('sha256').update(key).digest('hex'), project)
  }
  redis.disconnect()
}

await Promise.all([topics(), schema(), apiKeys()])
console.log(JSON.stringify({ level: 30, service: 'setup', msg: 'topics, schema and API keys are in place' }))
process.exit(0)
