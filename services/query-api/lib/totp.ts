// Time-based one-time codes (RFC 6238, HMAC-SHA1, 6 digits, 30-second steps): what every authenticator app makes.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32(bytes: Buffer) {
  let bits = 0
  let value = 0
  let out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function fromBase32(text: string) {
  const clean = text.toUpperCase().replace(/[\s=]/g, '')
  const bytes: number[] = []
  let bits = 0
  let value = 0
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch)
    if (i < 0) throw new Error('not base32')
    value = (value << 5) | i
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

/** A new secret: 20 random bytes, as base32 for the authenticator. */
export const newSecret = () => base32(randomBytes(20))

/** The code for one 30-second step. */
export function codeAt(secret: string, step: number, digits = 6) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest()
  const offset = mac[mac.length - 1]! & 15
  const n = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits
  return String(n).padStart(digits, '0')
}

export const stepAt = (ms: number) => Math.floor(ms / 30_000)

/**
 * The step a code belongs to, allowing one step either side for clock drift, or null. Steps at or before
 * `after` are refused, so a code seen once cannot be used again.
 */
export function verify(secret: string, code: string, now = Date.now(), after = -1) {
  if (!/^\d{6}$/.test(code)) return null
  const current = stepAt(now)
  for (const step of [current - 1, current, current + 1]) {
    if (step <= after) continue
    if (timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) return step
  }
  return null
}

/** The link an authenticator app reads from the QR code. */
export const otpauthUri = (secret: string, account: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`

/** Ten one-use recovery codes, for when the phone is lost: xxxxx-xxxxx, unambiguous letters and digits. */
export function recoveryCodes(n = 10) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: n }, () => {
    const b = randomBytes(10)
    const s = [...b].map((x) => alphabet[x % alphabet.length]).join('')
    return `${s.slice(0, 5)}-${s.slice(5)}`
  })
}
