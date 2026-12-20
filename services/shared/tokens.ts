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
