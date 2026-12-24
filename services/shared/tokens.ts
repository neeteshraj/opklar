// Values every service is given at startup and injects by token: its connections.
import type { ClickHouseClient } from '@clickhouse/client'
import type { KafkaJS } from '@confluentinc/kafka-javascript'
import type { Redis } from 'ioredis'
import { Token } from './di.ts'

export const DB = new Token<ClickHouseClient>('ClickHouse client')
export const REDIS = new Token<Redis>('Redis client')
export const KAFKA = new Token<KafkaJS.Kafka>('Kafka client')
/** The connected producer, shared by everything that writes to Kafka. */
export const PRODUCER = new Token<KafkaJS.Producer>('Kafka producer')

const whole = (_key: string, v: unknown) => (typeof v === 'string' ? v.toWellFormed() : v)
/** How a ClickHouse client writes rows: it refuses a whole insert over half an emoji, which is what a text cut by length can end in. */
export const ROW_JSON = {
  stringify: (row: unknown) => {
    const text = JSON.stringify(row)
    return text.includes('\\ud') ? JSON.stringify(row, whole) : text
  },
}
