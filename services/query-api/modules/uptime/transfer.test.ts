import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportChecks, FORMAT, planImport } from './transfer.ts'
import { checkSchema, type Check } from './schema.ts'

const check = (id: string, over: object): Check => ({ ...checkSchema.parse({ name: id, url: 'https://example.com', ...over }), id, project: 'p' })

test('export: settings only, by name; import of that file updates the same checks', () => {
  const out = exportChecks([check('b', { name: 'Search' }), check('a', { name: 'Checkout' })])
  assert.equal(out.format, FORMAT)
  assert.deepEqual(out.checks.map((c) => c.name), ['Checkout', 'Search'])
  assert.ok(!('id' in out.checks[0]!) && !('project' in out.checks[0]!))
  const plan = planImport(JSON.parse(JSON.stringify(out)), [{ id: 'a', name: 'Checkout' }, { id: 'b', name: 'Search' }], [], [])
  assert.ok(!('errors' in plan))
  assert.deepEqual([plan.creates.length, plan.updates.map((u) => u.id)], [0, ['a', 'b']])
})

test('import: new names are created, secrets the project lacks are named, a bare list is fine', () => {
  const steps = [{ name: 'log in', url: 'https://api.example.com/login', body: '{"key":"{{secret.api_key}}"}' }]
  const plan = planImport([{ name: 'Login', url: 'https://api.example.com', steps }, { name: 'Home', url: 'https://example.com' }], [{ id: 'h', name: 'Home' }], [], ['other'])
  assert.ok(!('errors' in plan))
  assert.deepEqual([plan.creates.map((c) => c.name), plan.updates.map((u) => u.id), plan.missingSecrets], [['Login'], ['h'], ['api_key']])
})

test('import: all or nothing, with every problem named', () => {
  const plan = planImport(
    { checks: [{ name: 'A', url: 'ftp://x' }, { name: 'B', url: 'https://x.example', locations: ['mars'] }, { name: 'C', url: 'https://x.example' }, { name: 'C', url: 'https://y.example' }] },
    [],
    ['frankfurt'],
    [],
  )
  assert.ok('errors' in plan)
  assert.equal(plan.errors.length, 3)
  assert.match(plan.errors[0]!, /^checks\.0\.url: /)
  assert.equal(plan.errors[1], 'checks.1.locations: no probe location mars in this project')
  assert.match(plan.errors[2]!, /"C" is in the file 2 times/)
  assert.deepEqual(planImport('nope', [], [], []), { errors: ['expected {"checks": [...]}, as export writes it'] })
  const full = planImport([{ name: 'new', url: 'https://x.example' }], Array.from({ length: 200 }, (_, i) => ({ id: `${i}`, name: `c${i}` })), [], [])
  assert.ok('errors' in full && /at most 200/.test(full.errors[0]!))
})
