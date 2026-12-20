import { env, log, onShutdown } from '../shared/runtime.ts'
import { createClient } from '@clickhouse/client'
import { Redis } from 'ioredis'
import { fileURLToPath } from 'node:url'
import { createAuthenticator } from '../shared/auth.ts'
import { createApp } from './app.ts'

const clickhouse = createClient({ url: env('CLICKHOUSE_URL'), request_timeout: 10_000 })
const redis = new Redis(env('REDIS_URL'), { enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 1000 })
redis.on('error', (err) => log.warn({ err: err.message }, 'redis unavailable'))

const app = await createApp({
  clickhouse,
  redis,
  authenticate: createAuthenticator(redis, 'query'),
  config: {
    consoleDir: process.env.CONSOLE_DIR ?? fileURLToPath(new URL('../../console/dist', import.meta.url)),
    corsOrigin: process.env.CORS_ORIGIN || undefined,
    alertEvalSeconds: Number(process.env.ALERT_EVAL_SECONDS ?? 60),
    notifier: { smtpUrl: process.env.SMTP_URL, emailFrom: process.env.ALERT_EMAIL_FROM, publicUrl: process.env.ORIEL_PUBLIC_URL },
  },
})
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8081) })

onShutdown(async () => {
  await app.close()
  await clickhouse.close()
  redis.disconnect()
})
