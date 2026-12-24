// The audit trail through the real app and its routes, over stores that answer "nothing there".
import assert from 'node:assert/strict'
import { test } from 'node:test'
import Fastify from 'fastify'
import { Container, Controller, mount, Post } from '../shared/di.ts'
import { type AppDeps, createApp } from './app.ts'
import type { AuditEntry } from './lib/audit.ts'
import { SECURITY_DEFAULTS, setSecurityCache } from './lib/security.ts'

const entries: AuditEntry[] = []
const pipeline: object = new Proxy({}, { get: (_, command) => (command === 'exec' ? async () => [] : () => pipeline) })
const deps = {
  clickhouse: { insert: async ({ values }: { values: AuditEntry[] }) => entries.push(...values), query: async () => ({ json: async () => [] }) },
  redis: new Proxy({}, { get: (_, command) => (command === 'multi' || command === 'pipeline' ? () => pipeline : async () => (command === 'hgetall' ? {} : [])) }),
  authenticate: async (key?: string) => (key === 'good' ? 'p' : undefined),
  config: { consoleDir: '/nonexistent', trustProxy: false, alertEvalSeconds: 3600, secretsKey: null, browserUrl: null, notifier: {}, auth: { signup: 'first', trustedOrigins: [], limits: {} } },
} as unknown as AppDeps

test('a question sent with POST is a read in the audit trail, and still recorded when refused', async () => {
  const app = await createApp(deps)
  const post = (url: string, key = 'good') => app.inject({ method: 'POST', url, headers: { 'x-api-key': key }, payload: {} })
  const questions = ['/v1/alerts/preview', '/v1/alerts/backtest', '/v1/pipelines/preview', '/v1/sourcemaps/resolve', '/v1/configuration/import?dry_run=true']

  for (const url of questions) await post(url)
  await post('/v1/configuration/import')
  // Only the route that knows dry runs has them: nobody hides a change by adding the parameter.
  await post('/v1/alerts?dry_run=true')
  await post('/v1/alerts/preview', 'unknown')
  setSecurityCache({ ...SECURITY_DEFAULTS, audit_reads: true })
  for (const url of questions) await post(url)
  setSecurityCache(SECURITY_DEFAULTS)
  await app.close()

  assert.deepEqual(
    entries.map((e) => `${e.action} ${e.outcome}`),
    ['POST /v1/configuration/import failed', 'POST /v1/alerts failed', 'POST /v1/alerts/preview denied', ...questions.map((url) => `POST ${url} failed`)],
  )
})

test('a route that is not a GET must say whether it changes something or only asks', () => {
  @Controller('/v1/new')
  class Undeclared {
    @Post('/route')
    handle() {}
  }
  assert.throws(() => mount(Fastify(), new Container(), [Undeclared], { requireScopes: true }), /POST \/v1\/new\/route must declare a scope, scope: false .* or reads: true/)
})
