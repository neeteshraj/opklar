// One uptime probe: an HTTP(S) request, timed, with redirects followed, the status and body checked, and the
// TLS certificate's expiry read from the connection (which fetch does not expose).
import { Agent as HttpAgent, request as http } from 'node:http'
import { Agent as HttpsAgent, request as https } from 'node:https'
import type { TLSSocket } from 'node:tls'
import { assertTarget, safeLookup } from './egress.ts'

export type ProbeSpec = {
  url: string
  method: 'GET' | 'HEAD'
  timeout_ms: number
  /** Accepted statuses: "2xx", "200", "200-299" and lists of them, e.g. "2xx,301". */
  expect_status: string
  /** Text the body must contain (GET only); empty: not checked. */
  body_contains: string
  follow_redirects: boolean
}
export type ProbeResult = { ok: boolean; status: number; duration_ms: number; error: string; cert_expires_at: string | null }

/** Who a check says it is. By both names: a firewall may let it through by the former one. */
export const USER_AGENT = 'opklar-uptime/1 (oriel-uptime/1)'
const MAX_REDIRECTS = 5
// A new connection and a full TLS handshake every time: a probe should pay what a new visitor pays, and a
// resumed TLS session does not resend the certificate, so its expiry could not be read.
const agents = { http: new HttpAgent({ keepAlive: false }), https: new HttpsAgent({ keepAlive: false, maxCachedSessions: 0 }) }
const MAX_BODY = 256 * 1024

/** Whether a status matches an expectation such as "2xx,301" or "200-204". */
export function statusAccepted(status: number, expect: string) {
  return expect.split(',').some((part) => {
    const p = part.trim().toLowerCase()
    if (/^[1-5]xx$/.test(p)) return Math.floor(status / 100) === Number(p[0])
    const range = /^(\d{3})-(\d{3})$/.exec(p)
    if (range) return status >= Number(range[1]) && status <= Number(range[2])
    return /^\d{3}$/.test(p) && status === Number(p)
  })
}

type Hop = { status: number; location?: string; body: string; cert: string | null }

function hop(url: URL, spec: ProbeSpec, deadline: number): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) return reject(new Error(`timed out after ${spec.timeout_ms} ms`))
    try {
      assertTarget(url.hostname)
    } catch (err) {
      return reject(err)
    }
    const req = (url.protocol === 'https:' ? https : http)(
      url,
      // Every address the name gives is checked before connecting (lib/egress.ts).
      { method: spec.method, headers: { 'user-agent': USER_AGENT, accept: '*/*' }, timeout: remaining, agent: url.protocol === 'https:' ? agents.https : agents.http, lookup: safeLookup as never },
      (res) => {
        const socket = res.socket as TLSSocket
        const peer = typeof socket.getPeerCertificate === 'function' ? socket.getPeerCertificate() : null
        const cert = peer?.valid_to ? new Date(peer.valid_to).toISOString() : null
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          // Enough to find the expected text; the rest is not read.
          if (body.length < MAX_BODY) body += chunk
          else res.destroy()
        })
        const done = () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, body, cert })
        res.on('end', done)
        res.on('close', done)
      },
    )
    req.on('timeout', () => req.destroy(new Error(`timed out after ${spec.timeout_ms} ms`)))
    req.on('error', reject)
    req.end()
  })
}

/** Runs one probe. Never throws: a failure is a result with ok false and the reason. */
export async function probe(spec: ProbeSpec): Promise<ProbeResult> {
  const start = performance.now()
  const deadline = Date.now() + spec.timeout_ms
  let url = new URL(spec.url)
  let cert: string | null = null
  const result = (ok: boolean, status: number, error: string): ProbeResult => ({ ok, status, duration_ms: Math.round((performance.now() - start) * 10) / 10, error, cert_expires_at: cert })
  try {
    for (let redirects = 0; ; redirects++) {
      const h = await hop(url, spec, deadline)
      // The certificate of the address checked, not of wherever it redirects.
      if (redirects === 0) cert = h.cert
      if (spec.follow_redirects && h.status >= 300 && h.status < 400 && h.location) {
        if (redirects >= MAX_REDIRECTS) return result(false, h.status, `more than ${MAX_REDIRECTS} redirects`)
        url = new URL(h.location, url)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return result(false, h.status, `redirected to ${url.protocol}`)
        continue
      }
      if (!statusAccepted(h.status, spec.expect_status)) return result(false, h.status, `status ${h.status}, expected ${spec.expect_status}`)
      if (spec.body_contains && spec.method === 'GET' && !h.body.includes(spec.body_contains)) return result(false, h.status, `the response does not contain “${spec.body_contains}”`)
      return result(true, h.status, '')
    }
  } catch (err) {
    const e = err as NodeJS.ErrnoException
    const reason =
      e.code === 'ENOTFOUND' ? `no such host: ${url.hostname}` :
      e.code === 'ECONNREFUSED' ? `connection refused by ${url.host}` :
      e.code === 'CERT_HAS_EXPIRED' ? 'the TLS certificate has expired' :
      e.code?.startsWith('ERR_TLS') || e.code?.includes('CERT') ? `TLS: ${e.message}` :
      e.message
    return result(false, 0, reason)
  }
}
