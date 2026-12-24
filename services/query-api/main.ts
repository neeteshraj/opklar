import { env, log, onShutdown } from '../shared/runtime.ts'
import { secretsKey } from './lib/seal.ts'
import { parseScimGroups } from './modules/scim/groups.ts'
import { createClient } from '@clickhouse/client'
import { Redis } from 'ioredis'
import { createAuthenticator } from '../shared/auth.ts'
import { fromRoot } from '../shared/paths.ts'
import { installedAs, setting } from '../shared/names.ts'
import { ROW_JSON } from '../shared/tokens.ts'
import { createApp } from './app.ts'

const clickhouse = createClient({ url: env('CLICKHOUSE_URL'), request_timeout: 10_000, json: ROW_JSON })
const redis = new Redis(env('REDIS_URL'), { enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 1000 })
redis.on('error', (err) => log.warn({ err: err.message }, 'redis unavailable'))

const app = await createApp({
  clickhouse,
  redis,
  authenticate: createAuthenticator(redis, 'query'),
  config: {
    consoleDir: process.env.CONSOLE_DIR ?? fromRoot('console/dist'),
    // Behind a load balancer: true, or its addresses, so client IPs and the scheme are right. Fastify ignores a
    // hop count (it cannot check the peer), so a number here would quietly trust nothing.
    trustProxy: process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY || false,
    corsOrigin: process.env.CORS_ORIGIN || undefined,
    alertEvalSeconds: Number(process.env.ALERT_EVAL_SECONDS ?? 60),
    secretsKey: secretsKey(process.env.SECRETS_KEY),
    browserUrl: process.env.BROWSER_URL || null,
    notifier: { smtpUrl: process.env.SMTP_URL, emailFrom: process.env.ALERT_EMAIL_FROM, publicUrl: setting('OPKLAR_PUBLIC_URL'), source: installedAs(env('CLICKHOUSE_URL')) },
    auth: {
      signup: (['open', 'first', 'closed'] as const).find((m) => m === process.env.SIGNUP) ?? 'first',
      // Secure unless explicitly turned off for plain-HTTP local development.
      secureCookies: process.env.COOKIE_SECURE !== 'false',
      ingestUrl: setting('OPKLAR_INGEST_URL') ?? 'http://localhost:8080',
      grpcUrl: setting('OPKLAR_GRPC_URL') ?? 'localhost:50051',
      trustedOrigins: (process.env.TRUSTED_ORIGINS ?? '').split(',').filter(Boolean),
      selfProject: process.env.SELF_PROJECT ? { id: process.env.SELF_PROJECT, access: process.env.SELF_PROJECT_ACCESS === 'all' ? 'all' : 'first' } : undefined,
      sso: process.env.SAML_ENTRY_POINT
        ? {
            name: process.env.SAML_NAME || 'single sign-on',
            saml: {
              entryPoint: process.env.SAML_ENTRY_POINT,
              idpCert: env('SAML_IDP_CERT'),
              idpIssuer: process.env.SAML_IDP_ENTITY_ID || undefined,
              spEntityId: process.env.SAML_SP_ENTITY_ID || undefined,
              acsUrl: process.env.SAML_ACS_URL || undefined,
            },
            issuer: '',
            clientId: '',
            clientSecret: '',
            domains: (process.env.SAML_ALLOWED_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
            project: process.env.SAML_DEFAULT_PROJECT || undefined,
            role: (['viewer', 'editor', 'admin'] as const).find((r) => r === process.env.SAML_DEFAULT_ROLE) ?? 'viewer',
            trustMfa: process.env.SAML_TRUST_MFA === 'true',
            only: process.env.SAML_ONLY === 'true',
          }
        : process.env.OIDC_ISSUER
        ? {
            name: process.env.OIDC_NAME || 'single sign-on',
            issuer: process.env.OIDC_ISSUER,
            clientId: env('OIDC_CLIENT_ID'),
            clientSecret: env('OIDC_CLIENT_SECRET'),
            redirectUrl: process.env.OIDC_REDIRECT_URL || undefined,
            domains: (process.env.OIDC_ALLOWED_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
            project: process.env.OIDC_DEFAULT_PROJECT || undefined,
            role: (['viewer', 'editor', 'admin'] as const).find((r) => r === process.env.OIDC_DEFAULT_ROLE) ?? 'viewer',
            trustMfa: process.env.OIDC_TRUST_MFA === 'true',
            only: process.env.OIDC_ONLY === 'true',
          }
        : undefined,
      scim: process.env.SCIM_TOKEN
        ? {
            token: process.env.SCIM_TOKEN,
            project: process.env.SCIM_DEFAULT_PROJECT || undefined,
            role: (['viewer', 'editor', 'admin'] as const).find((r) => r === process.env.SCIM_DEFAULT_ROLE) ?? 'viewer',
            groups: parseScimGroups(process.env.SCIM_GROUPS ?? ''),
          }
        : undefined,
      limits: { signupsPerHour: Number(process.env.SIGNUPS_PER_HOUR ?? 10), signinsPerMinute: Number(process.env.SIGNINS_PER_MINUTE ?? 20) },
    },
  },
})
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8081) })

onShutdown(async () => {
  await app.close()
  await clickhouse.close()
  redis.disconnect()
})
