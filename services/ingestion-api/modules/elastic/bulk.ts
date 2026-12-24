// The Elasticsearch _bulk API, as log shippers speak it (Filebeat, Logstash, Vector, Fluent Bit's es output):
// NDJSON with an action line, then the document. Each indexed document becomes an OTLP log record, so it
// takes the same path as any other log from here on.

type KeyValue = { key: string; value: { stringValue: string } }
type Record_ = { timeUnixNano: string; severityText: string; body: { stringValue: string }; attributes: KeyValue[]; traceId?: string; spanId?: string }
type ResourceLogs = { resource: { attributes: KeyValue[] }; scopeLogs: { scope: { name: string }; logRecords: Record_[] }[] }
export type BulkItem = { index: { _index: string; _id: string; status: number; result?: string; error?: { type: string; reason: string } } }

const kv = (key: string, value: unknown): KeyValue => ({ key, value: { stringValue: typeof value === 'string' ? value : JSON.stringify(value) } })

/** A document's nested objects as dotted keys: {kubernetes: {pod: {name}}} as kubernetes.pod.name. */
function flatten(doc: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}) {
  for (const [k, v] of Object.entries(doc)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, key, out)
    else out[key] = v
  }
  return out
}

const first = (doc: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) {
    const v = doc[k]
    if (v !== undefined && v !== null && v !== '') return { key: k, value: v }
  }
  return null
}

// Where each part of a log usually is, across Beats (ECS), Logstash, Vector and Fluent Bit.
const BODY = ['message', 'log.original', 'log', 'msg', 'event.original']
const TIME = ['@timestamp', 'timestamp', 'time', 'ts']
const LEVEL = ['log.level', 'level', 'severity', 'loglevel', 'log_level', 'lvl']
const SERVICE = ['service.name', 'kubernetes.container.name', 'kubernetes.labels.app', 'container.name', 'app', 'application', 'program']
const TRACE = ['trace.id', 'trace_id', 'traceId']
const SPAN = ['span.id', 'span_id', 'spanId']
// Become resource attributes, under their OpenTelemetry names, so infrastructure views find them.
const RESOURCE: Record<string, string> = {
  'host.name': 'host.name',
  'host.hostname': 'host.name',
  'kubernetes.namespace': 'k8s.namespace.name',
  'kubernetes.namespace_name': 'k8s.namespace.name',
  'kubernetes.pod.name': 'k8s.pod.name',
  'kubernetes.pod_name': 'k8s.pod.name',
  'kubernetes.node.name': 'k8s.node.name',
  'kubernetes.host': 'k8s.node.name',
  'container.id': 'container.id',
  'service.version': 'service.version',
  'service.environment': 'deployment.environment.name',
}

const nanos = (v: unknown, now: number) => {
  const ms = typeof v === 'number' ? (v > 1e12 ? v : v * 1000) : Date.parse(String(v))
  return `${BigInt(Math.round(Number.isFinite(ms) ? ms : now)) * 1_000_000n}`
}

/**
 * Reads a _bulk body. Index and create actions are stored; delete and update are answered as not supported,
 * since logs are not changed after the fact. `index` is the index in the path, if any.
 */
export function bulkToOtlp(body: string, index: string | undefined, now = Date.now()) {
  const lines = body.split('\n').filter((l) => l.trim())
  const items: BulkItem[] = []
  const byResource = new Map<string, ResourceLogs>()
  for (let i = 0; i < lines.length; i++) {
    let action: Record<string, { _index?: string; _id?: string }>
    try {
      action = JSON.parse(lines[i]!)
    } catch {
      items.push({ index: { _index: index ?? '', _id: '', status: 400, error: { type: 'parse_exception', reason: `line ${i + 1} is not JSON` } } })
      continue
    }
    const [op, meta = {}] = Object.entries(action)[0] ?? []
    const target = meta._index ?? index ?? 'logs'
    const id = meta._id ?? `${now}-${i}`
    if (op === 'delete') {
      items.push({ index: { _index: target, _id: id, status: 400, error: { type: 'illegal_argument_exception', reason: 'logs are not deleted through _bulk' } } })
      continue
    }
    const raw = lines[++i]
    if (op !== 'index' && op !== 'create') {
      items.push({ index: { _index: target, _id: id, status: 400, error: { type: 'illegal_argument_exception', reason: `${op ?? 'that action'} is not supported; use index or create` } } })
      continue
    }
    let doc: Record<string, unknown>
    try {
      const parsed = JSON.parse(raw ?? '')
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
      doc = flatten(parsed)
    } catch {
      items.push({ index: { _index: target, _id: id, status: 400, error: { type: 'mapper_parsing_exception', reason: 'the document is not a JSON object' } } })
      continue
    }
    const used = new Set<string>()
    const take = (keys: string[]) => {
      const hit = first(doc, keys)
      if (hit) used.add(hit.key)
      return hit?.value
    }
    const message = take(BODY)
    const time = take(TIME)
    const level = take(LEVEL)
    const service = String(take(SERVICE) ?? target)
    const traceId = take(TRACE)
    const spanId = take(SPAN)
    const resource: KeyValue[] = [kv('service.name', service), kv('elasticsearch.index', target)]
    for (const [from, to] of Object.entries(RESOURCE)) {
      if (doc[from] !== undefined) {
        resource.push(kv(to, doc[from]))
        used.add(from)
      }
    }
    const attributes = Object.entries(doc)
      .filter(([k, v]) => !used.has(k) && v !== null && v !== undefined)
      .slice(0, 128)
      .map(([k, v]) => kv(k, v))
    const record: Record_ = {
      timeUnixNano: nanos(time ?? now, now),
      severityText: level ? String(level) : '',
      body: { stringValue: message === undefined ? JSON.stringify(Object.fromEntries(Object.entries(doc).filter(([k]) => !used.has(k)))) : typeof message === 'string' ? message : JSON.stringify(message) },
      attributes,
      ...(typeof traceId === 'string' && /^[0-9a-f]{32}$/i.test(traceId) && { traceId }),
      ...(typeof spanId === 'string' && /^[0-9a-f]{16}$/i.test(spanId) && { spanId }),
    }
    const key = JSON.stringify(resource)
    const group = byResource.get(key) ?? { resource: { attributes: resource }, scopeLogs: [{ scope: { name: 'elasticsearch-bulk' }, logRecords: [] }] }
    group.scopeLogs[0]!.logRecords.push(record)
    byResource.set(key, group)
    items.push({ index: { _index: target, _id: id, status: 201, result: 'created' } })
  }
  return { request: { resourceLogs: [...byResource.values()] }, items }
}

/** The key, from wherever a shipper can put it: x-api-key, an Elasticsearch ApiKey, a bearer token or a basic-auth password. */
export function keyFrom(headers: Record<string, string | string[] | undefined>) {
  const direct = headers['x-api-key']?.toString()
  if (direct) return direct
  const auth = headers.authorization?.toString() ?? ''
  const [scheme, value = ''] = auth.split(' ')
  if (/^bearer$/i.test(scheme ?? '')) return value
  if (/^(apikey|basic)$/i.test(scheme ?? '')) {
    if (/^(opklar|oriel)_/.test(value)) return value
    // Elasticsearch clients send base64("id:key"); basic auth base64("user:password"). The key is the second part.
    const decoded = Buffer.from(value, 'base64').toString()
    const colon = decoded.indexOf(':')
    return colon >= 0 ? decoded.slice(colon + 1) : decoded
  }
  return undefined
}
