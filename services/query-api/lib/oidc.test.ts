import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto'
import { test } from 'node:test'
import { pkce, verifyIdToken } from './oidc.ts'

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
const NOW = 1_800_000_000_000
const ISS = 'https://idp.example.com'

function token(claims: object, o: { alg?: string; key?: KeyObject } = {}) {
  const alg = o.alg ?? 'RS256'
  const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const data = `${enc({ alg, kid: 'k1' })}.${enc(claims)}`
  if (alg === 'none') return `${data}.`
  const sig = alg === 'ES256' ? sign('sha256', Buffer.from(data), { key: o.key ?? ec.privateKey, dsaEncoding: 'ieee-p1363' }) : sign('sha256', Buffer.from(data), o.key ?? rsa.privateKey)
  return `${data}.${sig.toString('base64url')}`
}
const good = { iss: ISS, sub: 'u1', aud: 'opklar', exp: NOW / 1000 + 300, iat: NOW / 1000, nonce: 'n1', email: 'a@b.co', email_verified: true }
const opts = (key: KeyObject = rsa.publicKey) => ({ issuer: ISS, clientId: 'opklar', nonce: 'n1', key: async () => key, now: NOW })

test('a well-formed token from the provider is accepted', async () => {
  assert.equal((await verifyIdToken(token(good), opts())).email, 'a@b.co')
  assert.equal((await verifyIdToken(token(good, { alg: 'ES256' }), opts(ec.publicKey))).sub, 'u1')
  assert.equal((await verifyIdToken(token({ ...good, aud: ['x', 'opklar'] }), opts())).sub, 'u1')
})

test('anything else is refused', async () => {
  const refused = (t: string, o: ReturnType<typeof opts>, why: RegExp) => assert.rejects(verifyIdToken(t, o), why)
  await refused(token(good, { key: other.privateKey }), opts(), /signature/)
  await refused(token(good, { alg: 'none' }), opts(), /not accepted/)
  await refused(token({ ...good, iss: 'https://evil.example' }), opts(), /issuer/)
  await refused(token({ ...good, aud: 'someone-else' }), opts(), /application/)
  await refused(token({ ...good, exp: NOW / 1000 - 120 }), opts(), /expired/)
  await refused(token({ ...good, nonce: 'n2' }), opts(), /sign-in/)
  await refused(token({ ...good, iat: NOW / 1000 + 600 }), opts(), /future/)
  await refused('a.b', opts(), /signed/)
})

test('PKCE challenge is the S256 of the verifier', () => {
  const { verifier, challenge } = pkce()
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'))
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/)
})
