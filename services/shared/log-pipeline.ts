// Log pipelines: per-project rules that reshape log records before they are stored. Each pipeline picks the
// records it applies to with a filter, then runs its processors in order. Pipelines run in their order too, so
// a later pipeline sees what an earlier one did. The stream worker applies them; the query API previews them.
import { z } from 'zod'
import { LEVELS, type LogRow, levelOf } from './log.ts'

/** A field a processor reads: `body` is the message; anything else is an attribute's key. */
const field = z.string().min(1).max(256)

/**
 * Patterns run on every matching log, in the worker, with no time limit (JavaScript has none). Refuse the shapes
 * that backtrack catastrophically: a quantified group that itself contains a quantifier, and backreferences.
 * ponytail: a heuristic, not a proof; switch to RE2 (linear time) if pipelines ever accept untrusted patterns.
 */
export function unsafePattern(pattern: string): string | null {
  try {
    new RegExp(pattern)
  } catch (e) {
    return `not a valid pattern: ${(e as Error).message}`
  }
  if (/\\[1-9]|\\k</.test(pattern)) return 'backreferences are not allowed'
  // A group holding + or * (or {n,}), then quantified again: (a+)+, (\w*)*, (x+){2,}.
  if (/\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,\d*\})(?:[^()\\]|\\.)*\)(?:[+*]|\{\d+,\d*\})/.test(pattern)) return 'a repeated group may not contain a repeat itself, as in (a+)+'
  return null
}
const pattern = z.string().min(1).max(500).superRefine((p, ctx) => {
  const problem = unsafePattern(p)
  if (problem) ctx.addIssue({ code: 'custom', message: problem })
})

export const processorSchema = z.discriminatedUnion('type', [
  /** Reads a JSON object from the field and adds its keys as attributes (nested keys joined with dots). */
  z.strictObject({ type: z.literal('parse_json'), from: field }),
  /** Named groups of the pattern, (?<name>...), become attributes. */
  z.strictObject({ type: z.literal('regex'), from: field, pattern }),
  /** The field's value becomes the level: error, warn, warning, info, debug, trace, fatal, critical... */
  z.strictObject({ type: z.literal('set_level'), from: field }),
  /** The field's value becomes the message. */
  z.strictObject({ type: z.literal('set_body'), from: field }),
  /** The field's value becomes the service. */
  z.strictObject({ type: z.literal('set_service'), from: field }),
  z.strictObject({ type: z.literal('add'), key: field, value: z.string().max(4096) }),
  z.strictObject({ type: z.literal('rename'), from: field, to: field }),
  z.strictObject({ type: z.literal('remove'), keys: z.array(field).min(1).max(50) }),
  /** Replaces every match in the message and in attribute values: for emails, tokens, card numbers. */
  z.strictObject({ type: z.literal('mask'), pattern, replacement: z.string().max(64) }),
  /** Discards the record: it is not stored. */
  z.strictObject({ type: z.literal('drop') }),
])
export type Processor = z.infer<typeof processorSchema>

export const filterSchema = z.strictObject({
  services: z.array(z.string().min(1).max(256)).max(50).default([]),
  levels: z.array(z.enum([...LEVELS, 'unknown'])).max(7).default([]),
  /** The message contains this text, case ignored. */
  contains: z.string().max(256).default(''),
  /** An attribute has this value; an empty value means the attribute is present. */
  attribute: z.strictObject({ key: field, value: z.string().max(1024) }).nullable().default(null),
})
export type Filter = z.infer<typeof filterSchema>

export const pipelineSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  /** Lower runs first. */
  position: z.number().int().min(0).max(10_000).default(0),
  filter: filterSchema,
  processors: z.array(processorSchema).min(1).max(30),
})
export type PipelineSpec = z.infer<typeof pipelineSchema>
export type Pipeline = PipelineSpec & { id: string }

/** Regular expressions per pattern text, compiled once. */
const compiled = new Map<string, RegExp>()
const regex = (p: string, flags = '') => {
  const key = `${flags}/${p}`
  let r = compiled.get(key)
  if (!r) {
    r = new RegExp(p, flags)
    if (compiled.size > 2000) compiled.clear()
    compiled.set(key, r)
  }
  return r
}
/** Patterns read at most this much of a value, so one huge record cannot hold the worker. */
const MAX_SCAN = 16_384

const read = (row: LogRow, from: string) => (from === 'body' ? row.body : row.attributes[from])

export function matches(row: LogRow, f: Filter) {
  if (f.services.length && !f.services.includes(row.service)) return false
  if (f.levels.length && !f.levels.includes(row.level)) return false
  if (f.contains && !row.body.toLowerCase().includes(f.contains.toLowerCase())) return false
  if (f.attribute) {
    const v = row.attributes[f.attribute.key]
    if (v === undefined || (f.attribute.value !== '' && v !== f.attribute.value)) return false
  }
  return true
}

/** Flattens a JSON object into dotted keys with string values, at most `limit` keys. */
function flattenJson(value: unknown, prefix: string, out: Record<string, string>, limit: number) {
  if (Object.keys(out).length >= limit) return
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flattenJson(v, prefix ? `${prefix}.${k}` : k, out, limit)
  } else if (prefix) {
    out[prefix] = typeof value === 'string' ? value : JSON.stringify(value)
  }
}

const BAND = { trace: 1, debug: 5, info: 9, warn: 13, error: 17, fatal: 21, unknown: 0 } as const

/** Runs one processor. Returns false when the record is to be dropped. A processor that finds nothing to do leaves the record as it was. */
function run(row: LogRow, p: Processor): boolean {
  switch (p.type) {
    case 'drop':
      return false
    case 'parse_json': {
      const text = read(row, p.from)?.trim()
      if (!text?.startsWith('{')) return true
      try {
        const out: Record<string, string> = {}
        flattenJson(JSON.parse(text), '', out, 200)
        Object.assign(row.attributes, out)
      } catch {
        // Not JSON after all: leave the record alone.
      }
      return true
    }
    case 'regex': {
      const text = read(row, p.from)
      const groups = text === undefined ? undefined : regex(p.pattern).exec(text.slice(0, MAX_SCAN))?.groups
      if (groups) for (const [k, v] of Object.entries(groups)) if (v !== undefined) row.attributes[k] = v
      return true
    }
    case 'set_level': {
      const v = read(row, p.from)
      const level = v === undefined ? 'unknown' : levelOf(0, v)
      if (level !== 'unknown') {
        row.level = level
        row.severity_number = BAND[level]
        row.severity_text = v!.slice(0, 64)
      }
      return true
    }
    case 'set_body': {
      const v = read(row, p.from)
      if (v !== undefined) row.body = v
      return true
    }
    case 'set_service': {
      const v = read(row, p.from)?.trim()
      if (v) row.service = v.slice(0, 256)
      return true
    }
    case 'add':
      row.attributes[p.key] = p.value
      return true
    case 'rename': {
      const v = row.attributes[p.from]
      if (v !== undefined) {
        delete row.attributes[p.from]
        row.attributes[p.to] = v
      }
      return true
    }
    case 'remove':
      for (const k of p.keys) delete row.attributes[k]
      return true
    case 'mask': {
      const r = regex(p.pattern, 'g')
      const mask = (s: string) => (s.length > MAX_SCAN ? s.slice(0, MAX_SCAN).replace(r, p.replacement) + s.slice(MAX_SCAN) : s.replace(r, p.replacement))
      row.body = mask(row.body)
      for (const k of Object.keys(row.attributes)) row.attributes[k] = mask(row.attributes[k]!)
      return true
    }
  }
}

/**
 * Applies a project's pipelines, in position order, to its records. Records are changed in place; dropped ones
 * are left out of the result. Disabled pipelines are skipped.
 */
export function applyPipelines(rows: LogRow[], pipelines: Pipeline[]): LogRow[] {
  const apply = pipelineRunner(pipelines)
  return rows.flatMap((r) => apply(r) ?? [])
}

/** A function applying the pipelines to one record: the record, changed in place, or null when dropped. */
export function pipelineRunner(pipelines: Pipeline[]): (row: LogRow) => LogRow | null {
  const active = pipelines.filter((p) => p.enabled).sort((a, b) => a.position - b.position)
  return (row) => {
    for (const p of active) {
      if (!matches(row, p.filter)) continue
      for (const step of p.processors) if (!run(row, step)) return null
    }
    return row
  }
}
