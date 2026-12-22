// Where uptime checks may not go: the cloud metadata service and link-local addresses. A check's results show
// what it fetched (assertion messages, extracted values, a browser check's screenshot), and its steps can send
// values on to another address; pointed at http://169.254.169.254 on a cloud VM, a check could read the
// machine's credentials. So every connection a check makes is checked where it is made: the name is resolved
// and every address it gives is checked before connecting, which a name that changes its answer cannot get
// round. Private and loopback addresses stay open: checking internal services is what uptime checks are for.
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns'
import { isIP } from 'node:net'

/** IPv4 as a number, or null. */
const v4 = (ip: string) => {
  const p = ip.split('.').map(Number)
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? ((p[0]! << 24) >>> 0) + (p[1]! << 16) + (p[2]! << 8) + p[3]! : null
}
const inV4 = (ip: number, base: string, bits: number) => (ip >>> (32 - bits)) === (v4(base)! >>> (32 - bits))

/** Why an address is closed to checks, or null when it is open. */
export function blockedAddress(address: string): string | null {
  const a = address.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  // IPv4, also written inside IPv6 (::ffff:169.254.169.254).
  const mapped = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(a)?.[1]
  const n = mapped ? v4(mapped) : null
  if (n !== null) {
    if (inV4(n, '169.254.0.0', 16)) return 'a link-local address, where cloud machines keep their credentials'
    if (n === v4('100.100.100.200')) return 'the cloud metadata service'
    return null
  }
  if (isIP(a) === 6) {
    if (/^fe[89ab]/.test(a)) return 'a link-local address'
    if (a === 'fd00:ec2::254') return 'the cloud metadata service'
  }
  return null
}

/** A host name closed whatever it resolves to: the metadata service's own names. */
const BLOCKED_NAMES = new Set(['metadata.google.internal', 'metadata', 'instance-data', 'instance-data.ec2.internal'])

export class BlockedTarget extends Error {
  constructor(host: string, why: string) {
    super(`not allowed: ${host} is ${why}`)
  }
}

/** Throws when a URL's host is closed by its name or as a literal address (names are checked as they resolve). */
export function assertTarget(host: string) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (BLOCKED_NAMES.has(h)) throw new BlockedTarget(host, 'the cloud metadata service')
  if (isIP(h)) {
    const why = blockedAddress(h)
    if (why) throw new BlockedTarget(host, why)
  }
}

type Callback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

/**
 * dns.lookup for sockets that checks every address before one is used: give it as `lookup` to http(s).request
 * and net.connect. An address closed to checks fails the connection with the reason.
 */
export function safeLookup(hostname: string, options: LookupOptions | Callback, callback?: Callback) {
  const cb = (typeof options === 'function' ? options : callback)!
  const opts = typeof options === 'function' ? {} : options
  try {
    assertTarget(hostname)
  } catch (err) {
    return cb(err as NodeJS.ErrnoException, '', 0)
  }
  dnsLookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return cb(err, '', 0)
    const list = addresses as LookupAddress[]
    for (const a of list) {
      const why = blockedAddress(a.address)
      if (why) return cb(new BlockedTarget(hostname, `${a.address}: ${why}`) as NodeJS.ErrnoException, '', 0)
    }
    if (opts.all) return cb(null, list)
    cb(null, list[0]!.address, list[0]!.family)
  })
}

/** Resolves a host and says why it is closed, or null: for the browser, which resolves names itself. */
export function blockedHost(host: string): Promise<string | null> {
  try {
    assertTarget(host)
  } catch (err) {
    return Promise.resolve((err as Error).message)
  }
  if (isIP(host.replace(/^\[|\]$/g, ''))) return Promise.resolve(null)
  return new Promise((resolve) =>
    dnsLookup(host, { all: true }, (err, addresses) => {
      if (err) return resolve(null)
      const bad = (addresses as LookupAddress[]).map((a) => [a.address, blockedAddress(a.address)] as const).find(([, why]) => why)
      resolve(bad ? new BlockedTarget(host, `${bad[0]}: ${bad[1]}`).message : null)
    }),
  )
}
