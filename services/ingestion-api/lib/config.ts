import { Token } from '../../shared/di.ts'

export type IngestConfig = {
  /** Per project, per second. Events must allow at least one full batch (MAX_BATCH). */
  limits: { events: number; spans: number; logs: number; points: number; replay: number; profiles: number }
  /** How long an event id is remembered, to drop client retries of a batch already stored. */
  dedupeTtlSeconds: number
}
export const INGEST_CONFIG = new Token<IngestConfig>('ingestion settings')
