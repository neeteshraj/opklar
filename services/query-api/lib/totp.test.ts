import assert from 'node:assert/strict'
import { test } from 'node:test'
import { base32, codeAt, fromBase32, recoveryCodes, verify } from './totp.ts'

// RFC 6238 appendix B, SHA-1: the secret is the ASCII "12345678901234567890".
const SECRET = base32(Buffer.from('12345678901234567890'))

test('codes match the RFC 6238 test vectors', () => {
  assert.equal(SECRET, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  assert.equal(fromBase32(SECRET).toString(), '12345678901234567890')
  for (const [seconds, code] of [[59, '94287082'], [1111111109, '07081804'], [1234567890, '89005924'], [2000000000, '69279037']] as const) {
    assert.equal(codeAt(SECRET, Math.floor(seconds / 30), 8), code)
  }
})

test('a code is accepted a step either side, and never twice', () => {
  const now = 1_700_000_000_000
  const step = Math.floor(now / 30_000)
  assert.equal(verify(SECRET, codeAt(SECRET, step), now), step)
  assert.equal(verify(SECRET, codeAt(SECRET, step - 1), now), step - 1)
  assert.equal(verify(SECRET, codeAt(SECRET, step - 2), now), null)
  assert.equal(verify(SECRET, codeAt(SECRET, step), now, step), null)
  assert.equal(verify(SECRET, 'abcdef', now), null)
})

test('recovery codes look alike and differ', () => {
  const codes = recoveryCodes()
  assert.equal(codes.length, 10)
  assert.equal(new Set(codes).size, 10)
  for (const c of codes) assert.match(c, /^[a-z2-9]{5}-[a-z2-9]{5}$/)
})
