// Continuous profiling: what Pyroscope-style profilers upload (pprof, or folded text), turned into rows of
// root-to-leaf stacks with their value. Shared by the ingestion API (parsing) and the worker (validation).
import protobuf from 'protobufjs'
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'
import { parseJfr } from './jfr.ts'
import { type AnyValue, hexId, type KeyValue, nanosOf, value as attrValue } from './span.ts'

/** The parts of pprof's profile.proto read here. */
const root = protobuf.Root.fromJSON({
  nested: {
    Profile: {
      fields: {
        sample_type: { rule: 'repeated', type: 'ValueType', id: 1 },
        sample: { rule: 'repeated', type: 'Sample', id: 2 },
        location: { rule: 'repeated', type: 'Location', id: 4 },
        function: { rule: 'repeated', type: 'Function', id: 5 },
        string_table: { rule: 'repeated', type: 'string', id: 6 },
        time_nanos: { type: 'int64', id: 9 },
        duration_nanos: { type: 'int64', id: 10 },
      },
    },
    ValueType: { fields: { type: { type: 'int64', id: 1 }, unit: { type: 'int64', id: 2 } } },
    Sample: {
      fields: {
        location_id: { rule: 'repeated', type: 'uint64', id: 1 },
        value: { rule: 'repeated', type: 'int64', id: 2 },
        label: { rule: 'repeated', type: 'Label', id: 3 },
      },
    },
    Label: { fields: { key: { type: 'int64', id: 1 }, str: { type: 'int64', id: 2 }, num: { type: 'int64', id: 3 } } },
    Location: { fields: { id: { type: 'uint64', id: 1 }, line: { rule: 'repeated', type: 'Line', id: 4 } } },
    Line: { fields: { function_id: { type: 'uint64', id: 1 }, line: { type: 'int64', id: 2 } } },
    Function: { fields: { id: { type: 'uint64', id: 1 }, name: { type: 'int64', id: 2 }, filename: { type: 'int64', id: 4 } } },
  },
})
export const ProfileMessage = root.lookupType('Profile')

// The Pyroscope Java agent's labels beside a JFR: each sample's context id names a set of label ids.
const labelsRoot = protobuf.Root.fromJSON({
  nested: {
    Context: { fields: { labels: { keyType: 'int64', type: 'int64', id: 1 } } },
    LabelsSnapshot: { fields: { contexts: { keyType: 'int64', type: 'Context', id: 1 }, strings: { keyType: 'int64', type: 'string', id: 2 } } },
  },
} as unknown as protobuf.INamespace)
/** protobufjs (without long.js) gives int64 map keys as 8 bytes, little-endian, in a string. */
const mapKey = (k: string) => (/^\d+$/.test(k) ? Number(k) : [...k].reduce((a, c, i) => a + c.charCodeAt(0) * 256 ** i, 0))
export const LabelsSnapshot = labelsRoot.lookupType('LabelsSnapshot')

/** Context id → span id, from a LabelsSnapshot. */
function spansOfContexts(labels: Buffer | undefined) {
  const out = new Map<number, string>()
  if (!labels?.length) return out
  const snap = LabelsSnapshot.toObject(LabelsSnapshot.decode(labels), { longs: String }) as { contexts?: Record<string, { labels?: Record<string, string> }>; strings?: Record<string, string> }
  const strings = new Map(Object.entries(snap.strings ?? {}).map(([k, v]) => [mapKey(k), v]))
  for (const [ctx, c] of Object.entries(snap.contexts ?? {})) {
    for (const [k, v] of Object.entries(c.labels ?? {})) {
      const span = strings.get(Number(v))
      if (strings.get(mapKey(k)) === 'span_id' && span) out.set(mapKey(ctx), span)
    }
  }
  return out
}

/** A JFR recording: one result per kind of sample (CPU, allocations, locks). */
export function parseJfrProfiles(body: Buffer, labels?: Buffer): Parsed[] {
  const raw = body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body, { maxOutputLength: MAX_UNPACKED }) : body
  const spans = spansOfContexts(labels)
  const byType = new Map<string, Parsed>()
  for (const s of parseJfr(raw)) {
    let p = byType.get(s.type)
    if (!p) {
      p = { type: s.type, unit: s.unit, stacks: new Map() }
      byType.set(s.type, p)
    }
    add(p, s.stack, spans.get(s.contextId) ?? '', s.value)
  }
  return [...byType.values()].filter((p) => p.stacks.size)
}

/** One upload's limits: the heaviest stacks are kept, and each to its innermost frames. */
export const MAX_STACKS = 5000
export const MAX_FRAMES = 256
export const MAX_PROFILE_BYTES = 8 * 1024 * 1024
const MAX_UNPACKED = 64 * 1024 * 1024

export type ProfileRow = {
  project_id: string
  service: string
  type: string
  unit: string
  at: string
  duration_ms: number
  /** Root first. */
  stack: string[]
  value: number
  span_id: string
  labels: Record<string, string>
}

export const profileSchema = z.object({
  project_id: z.string().min(1),
  service: z.string().min(1).max(256),
  type: z.string().min(1).max(64),
  unit: z.string().max(64),
  at: z.string(),
  duration_ms: z.number().int().min(0),
  stack: z.array(z.string().max(1024)).min(1).max(MAX_FRAMES),
  value: z.number().int(),
  span_id: z.string().max(32),
  labels: z.record(z.string().max(128), z.string().max(256)),
})

/** Pyroscope's name parameter: "app.cpu{env=prod,region=eu}" → the app and its labels. */
export function parseName(name: string): { app: string; labels: Record<string, string> } {
  const m = /^([^{}]+)(?:\{([^}]*)\})?$/.exec(name.trim())
  if (!m) throw new Error('name: expected app or app{key=value,...}')
  const labels: Record<string, string> = {}
  for (const pair of (m[2] ?? '').split(',')) {
    const i = pair.indexOf('=')
    if (i > 0) labels[pair.slice(0, i).trim()] = pair.slice(i + 1).trim()
  }
  return { app: m[1]!.trim(), labels }
}

/** Folded names carry the profile type as a suffix ("app.cpu"); pprof names do not. */
const TYPE_SUFFIX = /\.(cpu|itimer|wall|alloc_objects|alloc_space|inuse_objects|inuse_space|goroutines|mutex_count|mutex_duration|block_count|block_duration|lock_count|lock_duration)$/

type Parsed = { type: string; unit: string; stacks: Map<string, { stack: string[]; span_id: string; value: number }> }

const add = (p: Parsed, stack: string[], span_id: string, value: number) => {
  if (!value || !stack.length) return
  const frames = stack.length > MAX_FRAMES ? stack.slice(-MAX_FRAMES) : stack
  const key = `${span_id}\u0000${frames.join('\u0001')}`
  const s = p.stacks.get(key)
  if (s) s.value += value
  else p.stacks.set(key, { stack: frames, span_id, value })
}

/** A pprof profile (gzipped or not): one result per sample type, such as cpu and samples. */
export function parsePprof(body: Buffer): Parsed[] {
  const raw = body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body, { maxOutputLength: MAX_UNPACKED }) : body
  const p = ProfileMessage.toObject(ProfileMessage.decode(raw), { longs: Number, defaults: true }) as {
    sample_type: { type: number; unit: number }[]
    sample: { location_id: number[]; value: number[]; label: { key: number; str: number }[] }[]
    location: { id: number; line: { function_id: number }[] }[]
    function: { id: number; name: number }[]
    string_table: string[]
  }
  const str = (i: number) => p.string_table[i] ?? ''
  const fn = new Map(p.function.map((f) => [f.id, str(f.name) || '?']))
  // A location's lines run innermost (inlined) first; the stack is read leaf first, so both are reversed.
  const frames = new Map(p.location.map((l) => [l.id, l.line.map((ln) => fn.get(ln.function_id) ?? '?')]))
  const out: Parsed[] = p.sample_type.map((t) => ({ type: str(t.type) || 'samples', unit: str(t.unit), stacks: new Map() }))
  for (const s of p.sample) {
    const stack = s.location_id.flatMap((id) => frames.get(id) ?? ['?']).reverse()
    const span = s.label.find((l) => str(l.key) === 'span_id')
    const span_id = span ? str(span.str) : ''
    s.value.forEach((v, i) => {
      if (out[i]) add(out[i], stack, span_id, v)
    })
  }
  return out.filter((o) => o.stacks.size)
}

/** Folded ("a;b;c 12" per line) or lines ("a;b;c" per sample) text. */
export function parseFolded(text: string, type: string): Parsed {
  const p: Parsed = { type, unit: type === 'cpu' || type === 'itimer' || type === 'wall' ? 'samples' : '', stacks: new Map() }
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) continue
    const m = /^(.*?)\s+(\d+)$/.exec(t)
    add(p, (m ? m[1]! : t).split(';').filter(Boolean), '', m ? Number(m[2]) : 1)
  }
  return p
}

/** multipart/form-data: the named file field's bytes. */
export function formField(body: Buffer, contentType: string, field: string): Buffer | undefined {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1]
  if (!boundary) return undefined
  const delim = Buffer.from(`--${boundary}`)
  let at = body.indexOf(delim)
  while (at !== -1) {
    const next = body.indexOf(delim, at + delim.length)
    if (next === -1) break
    const part = body.subarray(at + delim.length, next)
    const head = part.indexOf('\r\n\r\n')
    if (head !== -1 && new RegExp(`name="${field}"`, 'i').test(part.subarray(0, head).toString('latin1'))) return part.subarray(head + 4, part.length - 2)
    at = next
  }
  return undefined
}

export type Upload = { name: string; from?: string; until?: string; format?: string; contentType: string; body: Buffer }

/** One upload as rows: the heaviest MAX_STACKS stacks of each profile type. */
export function toProfileRows(project: string, u: Upload): ProfileRow[] {
  const { app, labels } = parseName(u.name)
  const multipart = u.contentType.startsWith('multipart/form-data')
  const fmt = (u.format ?? '').toLowerCase()
  const jfrField = multipart ? formField(u.body, u.contentType, 'jfr') : undefined
  const data = multipart ? (jfrField ?? formField(u.body, u.contentType, 'profile')) : u.body
  if (!data?.length) throw new Error(multipart ? 'multipart upload without a profile or jfr field' : 'empty profile')
  const unpacked = data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data, { maxOutputLength: MAX_UNPACKED }) : data
  const jfr = fmt === 'jfr' || !!jfrField || unpacked.toString('latin1', 0, 4) === 'FLR\0'
  const pprof = !jfr && (multipart || fmt === 'pprof' || data !== unpacked)
  const suffix = TYPE_SUFFIX.exec(app)
  const service = labels.service_name || (suffix ? app.slice(0, suffix.index) : app)
  const parsed = jfr
    ? parseJfrProfiles(unpacked, multipart ? formField(u.body, u.contentType, 'labels') : undefined)
    : pprof
      ? parsePprof(unpacked)
      : [parseFolded(unpacked.toString('utf8'), suffix?.[1] ?? 'cpu')]
  const now = Date.now()
  const from = toMs(u.from) ?? now - 10_000
  const until = Math.max(from, toMs(u.until) ?? now)
  const { service_name: _, ...rest } = labels
  return parsed.flatMap((p) => rowsOf(project, service, p, from, until, rest))
}

/** One profile's heaviest MAX_STACKS stacks as rows, names cut to what is stored. */
function rowsOf(project: string, service: string, p: Parsed, from: number, until: number, labels: Record<string, string>): ProfileRow[] {
  const base = {
    project_id: project, service: service.slice(0, 256), type: p.type.slice(0, 64), unit: p.unit.slice(0, 64), at: new Date(from).toISOString(), duration_ms: Math.max(0, until - from),
    labels: Object.fromEntries(Object.entries(labels).map(([k, v]) => [k.slice(0, 128), v.slice(0, 256)])),
  }
  return [...p.stacks.values()]
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .slice(0, MAX_STACKS)
    .map((s) => ({ ...base, stack: s.stack.map((f) => f.slice(0, 1024)), value: s.value, span_id: s.span_id }))
}

// ---------- OpenTelemetry profiles (OTLP, v1development) ----------

type Long = string | number | undefined
/** An OTLP profiles export request, as protobuf decoding (camelCase, longs and bytes as strings) or OTLP/JSON gives it. */
export type OtlpProfilesRequest = {
  resourceProfiles?: {
    resource?: { attributes?: KeyValue[] }
    scopeProfiles?: {
      profiles?: {
        sampleType?: { typeStrindex?: number; unitStrindex?: number }
        samples?: { stackIndex?: number; attributeIndices?: number[]; linkIndex?: number; values?: Long[]; timestampsUnixNano?: Long[] }[]
        timeUnixNano?: Long
        durationNano?: Long
        attributeIndices?: number[]
      }[]
    }[]
  }[]
  dictionary?: {
    mappingTable?: { filenameStrindex?: number }[]
    locationTable?: { mappingIndex?: number; address?: Long; lines?: { functionIndex?: number }[] }[]
    functionTable?: { nameStrindex?: number; systemNameStrindex?: number; filenameStrindex?: number }[]
    linkTable?: { traceId?: string; spanId?: string }[]
    stringTable?: string[]
    attributeTable?: { keyStrindex?: number; value?: AnyValue }[]
    stackTable?: { locationIndices?: number[] }[]
  }
}

/**
 * An OTLP profiles request as rows: one profile per resource and type, stacks root first. A sample's service is
 * the resource's service.name, else its process.executable.name (whole-host profilers such as the eBPF profiler).
 */
export function otlpToProfileRows(project: string, req: OtlpProfilesRequest): ProfileRow[] {
  const d = req.dictionary ?? {}
  const strings = d.stringTable ?? []
  const str = (i: number | undefined) => strings[i ?? 0] ?? ''
  const attr = (i: number) => {
    const a = d.attributeTable?.[i]
    return a ? [str(a.keyStrindex), attrValue(a.value)] : ['', '']
  }
  const fnName = (i: number | undefined) => {
    const f = d.functionTable?.[i ?? 0]
    return (f && (str(f.nameStrindex) || str(f.systemNameStrindex) || str(f.filenameStrindex))) || '?'
  }
  // Native frames the profiler could not name: their file and address, as "libc.so.6+0x2a1f0".
  const frames = (locIndex: number) => {
    const l = d.locationTable?.[locIndex]
    if (!l) return ['?']
    if (l.lines?.length) return l.lines.map((ln) => fnName(ln.functionIndex))
    const file = str(d.mappingTable?.[l.mappingIndex ?? 0]?.filenameStrindex).split('/').pop() || '?'
    return [`${file}+0x${BigInt(l.address ?? 0).toString(16)}`]
  }
  const stacks = new Map<number, string[]>()
  const stackOf = (i: number) => {
    let s = stacks.get(i)
    if (!s) {
      // Locations leaf first, each one's lines inlined first: reversed together, the root comes first.
      s = (d.stackTable?.[i]?.locationIndices ?? []).flatMap(frames).reverse()
      stacks.set(i, s)
    }
    return s
  }
  const rows: ProfileRow[] = []
  for (const rp of req.resourceProfiles ?? []) {
    const resource = Object.fromEntries((rp.resource?.attributes ?? []).map((a) => [a.key, attrValue(a.value)]))
    for (const sp of rp.scopeProfiles ?? []) {
      for (const p of sp.profiles ?? []) {
        const from = Math.floor(Number(nanosOf(p.timeUnixNano)) / 1e6) || Date.now()
        const until = from + Math.floor(Number(p.durationNano ?? 0) / 1e6)
        const labels = Object.fromEntries((p.attributeIndices ?? []).map(attr).filter(([k, v]) => k && v && k !== 'service.name'))
        const byService = new Map<string, Parsed>()
        for (const s of p.samples ?? []) {
          const own = Object.fromEntries((s.attributeIndices ?? []).map(attr))
          const service = resource['service.name'] || own['service.name'] || own['process.executable.name'] || 'unknown_service'
          let parsed = byService.get(service)
          if (!parsed) {
            parsed = { type: str(p.sampleType?.typeStrindex) || 'samples', unit: str(p.sampleType?.unitStrindex), stacks: new Map() }
            byService.set(service, parsed)
          }
          const value = s.values?.length ? s.values.reduce<number>((a, v) => a + Number(v ?? 0), 0) : (s.timestampsUnixNano?.length ?? 0)
          const link = s.linkIndex ? d.linkTable?.[s.linkIndex] : undefined
          add(parsed, stackOf(s.stackIndex ?? 0), link ? hexId(link.spanId, 8) : '', value)
        }
        for (const [service, parsed] of byService) rows.push(...rowsOf(project, service, parsed, from, until, labels))
      }
    }
  }
  return rows
}

/** from and until: Unix seconds, milliseconds or nanoseconds. */
function toMs(v: string | undefined) {
  if (!v || !/^\d+$/.test(v)) return undefined
  const n = Number(v)
  return n > 1e17 ? Math.floor(n / 1e6) : n > 1e12 ? n : n * 1000
}
