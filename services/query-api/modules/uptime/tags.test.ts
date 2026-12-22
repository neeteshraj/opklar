import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkSchema } from './schema.ts'

test('tags: trimmed, each once, at most ten, plain characters', () => {
  const base = { name: 'api', url: 'https://example.com' }
  assert.deepEqual(checkSchema.parse({ ...base, tags: [' payments ', 'payments', 'env:prod', 'Équipe A'] }).tags, ['payments', 'env:prod', 'Équipe A'])
  assert.deepEqual(checkSchema.parse(base).tags, [])
  assert.equal(checkSchema.safeParse({ ...base, tags: ['<b>'] }).success, false)
  assert.equal(checkSchema.safeParse({ ...base, tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }).success, false)
})
