// Uptime probes below HTTP: a TCP port that must accept a connection (tcp://host:port), and a DNS name that must
// resolve (dns://name), to the answer expected when one is given.
import { Socket } from 'node:net'
import { Resolver } from 'node:dns/promises'
import { assertTarget, safeLookup } from './egress.ts'
import type { ProbeResult } from './probe.ts'

export const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'] as const
export type DnsOptions = { type: (typeof DNS_TYPES)[number]; expect: string; resolver: string }

const timed = (start: number) => Math.round((performance.now() - start) * 10) / 10

/** Connects to host:port and closes at once; ok when the connection is accepted in time. */
export function tcpProbe(url: string, timeoutMs: number): Promise<ProbeResult> {
  const { hostname, port } = new URL(url)
  const host = hostname.replace(/^\[|\]$/g, '')
  const start = performance.now()
  return new Promise((resolve) => {
    const socket = new Socket()
    const done = (ok: boolean, error: string) => {
      socket.destroy()
      resolve({ ok, status: 0, duration_ms: timed(start), error, cert_expires_at: null })
    }
    socket.setTimeout(timeoutMs, () => done(false, `timed out after ${timeoutMs} ms`))
    socket.once('connect', () => done(true, ''))
    socket.once('error', (e: NodeJS.ErrnoException) =>
      done(false, e.code === 'ECONNREFUSED' ? `connection refused by ${host}:${port}` : e.code === 'ENOTFOUND' ? `no such host: ${host}` : e.message),
    )
    try {
      assertTarget(host)
    } catch (err) {
      return done(false, (err as Error).message)
    }
    // Every address the name gives is checked before connecting (lib/egress.ts).
    socket.connect({ port: Number(port), host, lookup: safeLookup as never })
  })
}

/** Every answer of a lookup as text: addresses, names, "10 mail.example.com" for MX, joined strings for TXT. */
async function answers(r: Resolver, name: string, type: DnsOptions['type']): Promise<string[]> {
  switch (type) {
    case 'A':
      return r.resolve4(name)
    case 'AAAA':
      return r.resolve6(name)
    case 'CNAME':
      return r.resolveCname(name)
    case 'NS':
      return r.resolveNs(name)
    case 'MX':
      return (await r.resolveMx(name)).map((m) => `${m.priority} ${m.exchange}`)
    case 'TXT':
      return (await r.resolveTxt(name)).map((t) => t.join(''))
  }
}

/** Resolves the name; ok when it has an answer of the type, and one containing `expect` when that is set. */
export async function dnsProbe(url: string, opts: Partial<DnsOptions> | null | undefined, timeoutMs: number): Promise<ProbeResult> {
  const name = new URL(url).hostname
  const type = opts?.type ?? 'A'
  const start = performance.now()
  const result = (ok: boolean, error: string): ProbeResult => ({ ok, status: 0, duration_ms: timed(start), error, cert_expires_at: null })
  const r = new Resolver({ timeout: timeoutMs, tries: 1 })
  if (opts?.resolver) r.setServers([opts.resolver])
  try {
    const got = await Promise.race([answers(r, name, type), new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error(''), { code: 'ETIMEOUT' })), timeoutMs).unref())])
    if (!got.length) return result(false, `no ${type} record for ${name}`)
    const want = opts?.expect?.trim().toLowerCase()
    if (want && !got.some((a) => a.toLowerCase().includes(want))) return result(false, `${type} is ${got.slice(0, 5).join(', ')}, not “${opts!.expect}”`)
    return result(true, '')
  } catch (err) {
    const e = err as NodeJS.ErrnoException
    r.cancel()
    return result(
      false,
      e.code === 'ENOTFOUND' ? `no such name: ${name}` : e.code === 'ENODATA' ? `no ${type} record for ${name}` : e.code === 'ETIMEOUT' ? `no answer in ${timeoutMs} ms` : e.code === 'ESERVFAIL' ? `the resolver failed for ${name}` : e.message,
    )
  }
}
