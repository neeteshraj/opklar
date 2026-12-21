// JDK Flight Recorder files (what the Pyroscope Java agent and async-profiler send): read from the recording's own
// metadata, so any JDK's event layout works. Only what profiles need is resolved: samples and their stacks.
//
// A file is one or more chunks. Each chunk: a 68-byte header, then events, each `size, type, fields...`. Event 0
// describes every type (metadata); event 1 holds constant pools (checkpoints) that stacks, methods, classes and
// strings refer to by key. Integers are LEB128 when the chunk says so (every JDK since 11 and async-profiler do).

type Field = { name: string; type: number; cp: boolean; array: boolean }
type Type = { id: number; name: string; fields: Field[]; simple: boolean }
type Ref = { pool: number; key: number }
type Element = { name: string; attrs: Record<string, string>; children: Element[] }
type Value = number | string | boolean | null | Ref | Value[] | { [k: string]: Value }

class Reader {
  pos: number
  readonly buf: Buffer
  constructor(buf: Buffer, pos: number) {
    this.buf = buf
    this.pos = pos
  }
  byte() {
    if (this.pos >= this.buf.length) throw new Error('JFR: unexpected end of data')
    return this.buf[this.pos++]!
  }
  /** LEB128, up to 9 bytes; the ninth carries 8 bits. Large values lose precision past 2^53, which ids and ticks do not reach. */
  long() {
    let v = 0
    for (let i = 0; i < 8; i++) {
      const b = this.byte()
      v += (b & 0x7f) * 2 ** (7 * i)
      if (!(b & 0x80)) return v
    }
    return v + this.byte() * 2 ** 56
  }
  int() {
    return this.long()
  }
  string(pools: Pools | null): string | null {
    const enc = this.byte()
    if (enc === 0) return null
    if (enc === 1) return ''
    if (enc === 2) {
      const key = this.long()
      return pools ? String(pools.resolveString(key) ?? '') : ''
    }
    if (enc === 3 || enc === 5) {
      const n = this.int()
      const s = this.buf.toString(enc === 3 ? 'utf8' : 'latin1', this.pos, this.pos + n)
      this.pos += n
      return s
    }
    if (enc === 4) {
      const n = this.int()
      let s = ''
      for (let i = 0; i < n; i++) s += String.fromCharCode(this.int())
      return s
    }
    throw new Error(`JFR: unknown string encoding ${enc}`)
  }
}

/** A chunk's constant pools: entries read raw, resolved when asked. */
class Pools {
  readonly entries = new Map<number, Map<number, Value>>()
  stringPool = -1
  resolveString(key: number) {
    const v = this.entries.get(this.stringPool)?.get(key)
    return typeof v === 'string' ? v : null
  }
  get(ref: Value | undefined): Value {
    if (ref && typeof ref === 'object' && 'pool' in ref && 'key' in ref && Object.keys(ref).length === 2) return this.entries.get((ref as Ref).pool)?.get((ref as Ref).key) ?? null
    return ref ?? null
  }
}

function readValue(r: Reader, t: Type, types: Map<number, Type>, pools: Pools | null): Value {
  switch (t.name) {
    case 'boolean':
      return r.byte() !== 0
    case 'byte':
      return r.byte()
    case 'float':
      r.pos += 4
      return r.buf.readFloatBE(r.pos - 4)
    case 'double':
      r.pos += 8
      return r.buf.readDoubleBE(r.pos - 8)
    case 'char':
    case 'short':
    case 'int':
    case 'long':
      return r.long()
    case 'java.lang.String':
      return r.string(pools)
  }
  const out: { [k: string]: Value } = {}
  for (const f of t.fields) out[f.name] = readField(r, f, types, pools)
  return out
}

function readField(r: Reader, f: Field, types: Map<number, Type>, pools: Pools | null): Value {
  const one = (): Value => {
    if (f.cp) return { pool: f.type, key: r.long() }
    const t = types.get(f.type)
    if (!t) throw new Error(`JFR: unknown type ${f.type}`)
    return readValue(r, t, types, pools)
  }
  if (!f.array) return one()
  const n = r.int()
  const out: Value[] = []
  for (let i = 0; i < n; i++) out.push(one())
  return out
}

/** Event 0: the string table, then an element tree whose "class" elements are the types. */
function readMetadata(r: Reader): Map<number, Type> {
  r.long() // start time
  r.long() // duration
  r.long() // metadata id
  const strings: (string | null)[] = []
  const count = r.int()
  for (let i = 0; i < count; i++) strings.push(r.string(null))
  const types = new Map<number, Type>()
  const element = (): Element => {
    const name = strings[r.int()] ?? ''
    const attrs: Record<string, string> = {}
    const n = r.int()
    for (let i = 0; i < n; i++) attrs[strings[r.int()] ?? ''] = strings[r.int()] ?? ''
    const children: Element[] = []
    const c = r.int()
    for (let i = 0; i < c; i++) children.push(element())
    return { name, attrs, children }
  }
  const walk = (e: Element) => {
    if (e.name === 'class') {
      const fields = e.children
        .filter((c) => c.name === 'field')
        .map((c) => ({ name: c.attrs.name ?? '', type: Number(c.attrs.class), cp: c.attrs.constantPool === 'true', array: c.attrs.dimension === '1' }))
      types.set(Number(e.attrs.id), { id: Number(e.attrs.id), name: e.attrs.name ?? '', fields, simple: e.attrs.simpleType === 'true' })
    }
    e.children.forEach(walk)
  }
  walk(element())
  return types
}

function readCheckpoint(r: Reader, types: Map<number, Type>, pools: Pools) {
  r.long() // start time
  r.long() // duration
  r.long() // delta to the previous checkpoint
  r.byte() // checkpoint kind (flush, chunk header, ...)
  const n = r.int()
  for (let i = 0; i < n; i++) {
    const id = r.long()
    const t = types.get(id)
    if (!t) throw new Error(`JFR: constant pool of unknown type ${id}`)
    if (t.name === 'java.lang.String') pools.stringPool = id
    const pool = pools.entries.get(id) ?? new Map<number, Value>()
    pools.entries.set(id, pool)
    const count = r.int()
    for (let k = 0; k < count; k++) {
      const key = r.long()
      // String values in pools are read without resolving: a string pool may refer to itself only by encoding 3-5.
      pool.set(key, readValue(r, t, types, null))
    }
  }
}

/** What each sample event counts toward. */
export const JFR_EVENTS: Record<string, { type: string; unit: string; value: (e: Record<string, Value>, ticks: number) => number }[]> = {
  'jdk.ExecutionSample': [{ type: 'cpu', unit: 'samples', value: () => 1 }],
  'jdk.NativeMethodSample': [{ type: 'wall', unit: 'samples', value: () => 1 }],
  // JDK 16+: one sampled allocation stands for `weight` bytes.
  'jdk.ObjectAllocationSample': [
    { type: 'alloc_objects', unit: 'count', value: () => 1 },
    { type: 'alloc_space', unit: 'bytes', value: (e) => Number(e.weight ?? 0) },
  ],
  'jdk.ObjectAllocationInNewTLAB': [
    { type: 'alloc_objects', unit: 'count', value: () => 1 },
    { type: 'alloc_space', unit: 'bytes', value: (e) => Number(e.tlabSize ?? 0) },
  ],
  'jdk.ObjectAllocationOutsideTLAB': [
    { type: 'alloc_objects', unit: 'count', value: () => 1 },
    { type: 'alloc_space', unit: 'bytes', value: (e) => Number(e.allocationSize ?? 0) },
  ],
  'jdk.JavaMonitorEnter': [
    { type: 'lock_count', unit: 'count', value: () => 1 },
    { type: 'lock_duration', unit: 'nanoseconds', value: (e, ticks) => Math.round((Number(e.duration ?? 0) / ticks) * 1e9) },
  ],
  'jdk.ThreadPark': [
    { type: 'lock_count', unit: 'count', value: () => 1 },
    { type: 'lock_duration', unit: 'nanoseconds', value: (e, ticks) => Math.round((Number(e.duration ?? 0) / ticks) * 1e9) },
  ],
}

/** Profiles from a JFR file, one per kind of sample (CPU, allocations, locks): stacks root first. */
export function parseJfr(buf: Buffer): { type: string; unit: string; stack: string[]; value: number; contextId: number }[] {
  const out: { type: string; unit: string; stack: string[]; value: number; contextId: number }[] = []
  if (buf.length < 68) throw new Error('not a JFR file')
  let at = 0
  while (at + 68 <= buf.length) {
    if (buf.toString('latin1', at, at + 4) !== 'FLR\0') throw new Error('not a JFR file')
    const major = buf.readUInt16BE(at + 4)
    if (major !== 2) throw new Error(`JFR version ${major} is not supported`)
    const size = Number(buf.readBigInt64BE(at + 8))
    const ticks = Number(buf.readBigInt64BE(at + 56)) || 1e9
    const compressed = (buf.readInt32BE(at + 64) & 1) === 1
    if (!compressed) throw new Error('JFR without compressed integers is not supported')
    if (size < 68 || at + size > buf.length) throw new Error('JFR: truncated chunk')
    const end = at + size

    // First pass: metadata and constant pools, which events refer to; events are kept to read after.
    let types = new Map<number, Type>()
    const pools = new Pools()
    const events: { type: number; pos: number }[] = []
    const r = new Reader(buf, at + 68)
    while (r.pos < end) {
      const start = r.pos
      const len = r.int()
      if (len <= 0) throw new Error('JFR: bad event size')
      const type = r.long()
      if (type === 0) types = readMetadata(r)
      else if (type === 1) events.push({ type: -1, pos: r.pos })
      else events.push({ type, pos: r.pos })
      r.pos = start + len
    }
    for (const e of events.filter((e) => e.type === -1)) readCheckpoint(new Reader(buf, e.pos), types, pools)

    // Stacks are shared by many samples: each is named once.
    const named = new Map<number, string[]>()
    const frameName = (frame: Value) => {
      const f = frame as Record<string, Value>
      const m = pools.get(f.method) as Record<string, Value> | null
      if (!m) return '?'
      const sym = (v: Value | undefined) => {
        const s = pools.get(v) as Record<string, Value> | string | null
        return typeof s === 'string' ? s : String((s as Record<string, Value> | null)?.string ?? '')
      }
      const cls = pools.get(m.type) as Record<string, Value> | null
      const className = cls ? sym(cls.name).replaceAll('/', '.') : ''
      const name = sym(m.name)
      return className ? `${className}.${name}` : name || '?'
    }
    const stackOf = (ref: Value | undefined) => {
      const key = (ref as Ref | null)?.key ?? -1
      let s = named.get(key)
      if (!s) {
        const st = pools.get(ref) as Record<string, Value> | null
        // Frames leaf first: reversed, the root comes first.
        s = ((st?.frames as Value[] | undefined) ?? []).map(frameName).reverse()
        named.set(key, s)
      }
      return s
    }
    const byName = new Map([...types.values()].map((t) => [t.id, t]))
    for (const e of events) {
      if (e.type < 0) continue
      const t = byName.get(e.type)
      const kinds = t && JFR_EVENTS[t.name]
      if (!t || !kinds) continue
      const v = readValue(new Reader(buf, e.pos), t, types, pools) as Record<string, Value>
      const stack = stackOf(v.stackTrace ?? null)
      if (!stack.length) continue
      for (const k of kinds) out.push({ type: k.type, unit: k.unit, stack, value: k.value(v, ticks), contextId: Number(v.contextId ?? 0) })
    }
    at = end
  }
  return out
}
