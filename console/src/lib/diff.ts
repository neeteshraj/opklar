// What changed between two settings, field by field: "condition.threshold: 0.05 → 0.1". No React here: tested on
// its own. Lists are compared item by item ("panels.2.title"); a value that is itself new or gone shows whole.

export type FieldChange = { path: string; before: unknown; after: unknown }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'

export function fieldChanges(before: unknown, after: unknown, path = ''): FieldChange[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return []
  if (isObject(before) && isObject(after) && Array.isArray(before) === Array.isArray(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    return keys.flatMap((k) => fieldChanges(before[k], after[k], path ? `${path}.${k}` : k))
  }
  return [{ path: path || '(all)', before, after }]
}

/** A value as one short line. */
export function brief(v: unknown, max = 80) {
  if (v === undefined) return '–'
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
