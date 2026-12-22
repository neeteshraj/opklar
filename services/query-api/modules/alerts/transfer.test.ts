import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AlertService, RULES_FORMAT } from './service.ts'
import { ruleSchema } from './schema.ts'

const errorsRule = ruleSchema.parse({ name: 'Errors', query: { source: 'traces', measure: 'error_rate' }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 0.05 } })

function setup(email = false) {
  const saved: { id: string; spec: { name: string } }[] = []
  const repo = {
    list: async () => [{ ...errorsRule, id: 'r1', project: 'p' }, ...saved.map((s) => ({ ...s.spec, id: s.id, project: 'p' }))],
    save: async (_p: string, id: string, spec: { name: string }) => void saved.push({ id, spec }),
  }
  const notifier = { email }
  const service = new AlertService(repo as never, {} as never, {} as never, {} as never, {} as never, notifier as never, {} as never, {} as never, {} as never, {} as never)
  return { service, saved }
}

test('rules as JSON: export by name without ids; import creates new names and leaves unchanged rules alone', async () => {
  const { service, saved } = setup()
  const out = (await service.exportAll('p')) as { format: string; rules: { name: string }[] }
  assert.equal(out.format, RULES_FORMAT)
  assert.ok(!('id' in out.rules[0]!))
  const latency = { name: 'Slow', query: { source: 'traces', measure: 'p95' }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 800 } }
  const r = await service.importAll('p', { rules: [...out.rules, latency] })
  assert.deepEqual(r, { created: 1, updated: 0, unchanged: 1 })
  assert.deepEqual(saved.map((s) => s.spec.name), ['Slow'])
})

test('rules import: refused whole when a rule cannot be saved here, such as email without a mail server', async () => {
  const { service, saved } = setup(false)
  const mail = { name: 'Mail me', channels: [{ type: 'email', to: ['ops@acme.example'] }], query: { source: 'traces', measure: 'p95' }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 800 } }
  await assert.rejects(service.importAll('p', { rules: [mail, { name: 'Fine', query: mail.query, condition: mail.condition }] }), /rules\.0\.channels: email is not set up/)
  assert.equal(saved.length, 0)
})
