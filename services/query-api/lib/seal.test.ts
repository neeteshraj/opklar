import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { open, seal, secretsKey } from './seal.ts'

test('sealed values open with the same key and context only', () => {
  const key = randomBytes(32)
  const s = seal(key, 'sk_live_51H…', 'p1/stripe_key')
  assert.equal(open(key, s, 'p1/stripe_key'), 'sk_live_51H…')
  assert.doesNotMatch(JSON.stringify(s), /sk_live/)
  // Each seal is different, though the value is the same.
  assert.notEqual(seal(key, 'x', 'c').data + seal(key, 'x', 'c').iv, seal(key, 'x', 'c').data + seal(key, 'x', 'c').iv)
  assert.throws(() => open(key, s, 'p2/stripe_key'))
  assert.throws(() => open(randomBytes(32), s, 'p1/stripe_key'))
  assert.throws(() => open(key, { ...s, data: Buffer.from('tampered').toString('base64') }, 'p1/stripe_key'))
})

test('SECRETS_KEY: hex or base64 of 32 bytes; unset is off; anything else refused', () => {
  const k = randomBytes(32)
  assert.deepEqual(secretsKey(k.toString('hex')), k)
  assert.deepEqual(secretsKey(k.toString('base64')), k)
  assert.equal(secretsKey(undefined), null)
  assert.equal(secretsKey('  '), null)
  assert.throws(() => secretsKey('short'), /32 bytes/)
})
