import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { secretNames, SecretService } from './service.ts'

function memoryRepo() {
  const store = new Map<string, Record<string, unknown>>()
  return {
    store,
    all: async (p: string) => (store.get(p) ?? {}) as Record<string, never>,
    save: async (p: string, name: string, s: unknown) => void store.set(p, { ...(store.get(p) ?? {}), [name]: s }),
    remove: async (p: string, name: string) => {
      const m = store.get(p) ?? {}
      if (!(name in m)) return false
      delete m[name]
      return true
    },
  }
}

test('secrets: listed by name only, opened only as asked, bound to their project', async () => {
  const repo = memoryRepo()
  const s = new SecretService(repo as never, randomBytes(32))
  await s.put('p1', 'stripe_key', 'sk_live_abc', 'ann@acme.example')
  await s.put('p1', 'db_password', 'hunter2!', 'ann@acme.example')
  const listed = await s.list('p1')
  assert.deepEqual(listed.map((x) => [x.name, x.updated_by]), [['db_password', 'ann@acme.example'], ['stripe_key', 'ann@acme.example']])
  assert.doesNotMatch(JSON.stringify(listed) + JSON.stringify([...repo.store.values()]), /sk_live_abc|hunter2/)
  assert.deepEqual(await s.values('p1', ['stripe_key', 'missing']), { 'secret.stripe_key': 'sk_live_abc' })
  // Copied into another project, it does not open there.
  repo.store.set('p2', { stripe_key: repo.store.get('p1')!.stripe_key })
  assert.deepEqual(await s.values('p2', ['stripe_key']), {})
  await s.remove('p1', 'stripe_key')
  assert.deepEqual(await s.values('p1', ['stripe_key']), {})
  await assert.rejects(s.remove('p1', 'stripe_key'), /no secret/)
})

test('without SECRETS_KEY: off, said so; names found in templates', async () => {
  const off = new SecretService(memoryRepo() as never, null)
  assert.equal(off.enabled, false)
  await assert.rejects(off.put('p', 'x', 'v', 'a'), /SECRETS_KEY/)
  assert.deepEqual(await off.values('p', ['x']), {})
  assert.deepEqual(secretNames('{"authorization":"Bearer {{secret.api_token}}","b":"{{ secret.db_pw }} {{token}} {{secret.}}"}'), ['api_token', 'db_pw'])
})
