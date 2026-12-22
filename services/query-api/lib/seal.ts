// Sealing small secrets (API keys, passwords) with AES-256-GCM under the server's SECRETS_KEY. What a value is
// for (its project and name) is bound in as associated data, so a sealed value moved to another project or name
// does not open.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export type Sealed = { iv: string; tag: string; data: string }

/** The key from SECRETS_KEY: 32 bytes, as 64 hex characters or base64. Null when unset; an error when malformed. */
export function secretsKey(raw: string | undefined): Buffer | null {
  if (!raw?.trim()) return null
  const v = raw.trim()
  const key = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64')
  if (key.length !== 32) throw new Error('SECRETS_KEY must be 32 bytes: 64 hex characters, or base64 (openssl rand -base64 32)')
  return key
}

export function seal(key: Buffer, plain: string, context: string): Sealed {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(Buffer.from(context))
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }
}

/** The value, or an error if the key, the context or the sealed bytes are not the ones it was sealed with. */
export function open(key: Buffer, s: Sealed, context: string) {
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(s.iv, 'base64'))
  d.setAAD(Buffer.from(context))
  d.setAuthTag(Buffer.from(s.tag, 'base64'))
  return Buffer.concat([d.update(Buffer.from(s.data, 'base64')), d.final()]).toString('utf8')
}
