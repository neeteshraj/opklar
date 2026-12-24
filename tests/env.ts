// Where the stack under test listens: the ports docker-compose.yml publishes, from .env when set.
import { formerly } from '../services/shared/names.ts'

const port = (name: string, fallback: string) => process.env[name] || process.env[formerly(name)] || fallback
export const QUERY_URL = `http://localhost:${port('OPKLAR_PORT', '8081')}`
export const INGEST_URL = `http://localhost:${port('OPKLAR_INGEST_PORT', '8080')}`
export const GRPC_ADDRESS = `localhost:${port('OPKLAR_GRPC_PORT', '50051')}`
export const CLICKHOUSE_URL = `http://localhost:${port('OPKLAR_CLICKHOUSE_PORT', '8123')}`
export const MAIL_URL = `http://localhost:${port('OPKLAR_MAIL_PORT', '8025')}`
