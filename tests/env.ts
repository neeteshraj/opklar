// Where the stack under test listens: the ports docker-compose.yml publishes, from .env when set.
const port = (name: string, fallback: string) => process.env[name] || fallback
export const QUERY_URL = `http://localhost:${port('ORIEL_PORT', '8081')}`
export const INGEST_URL = `http://localhost:${port('ORIEL_INGEST_PORT', '8080')}`
export const GRPC_ADDRESS = `localhost:${port('ORIEL_GRPC_PORT', '50051')}`
export const CLICKHOUSE_URL = `http://localhost:${port('ORIEL_CLICKHOUSE_PORT', '8123')}`
export const MAIL_URL = `http://localhost:${port('ORIEL_MAIL_PORT', '8025')}`
