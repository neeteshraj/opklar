// Settings as JSON, between projects and servers: export writes them without ids; import is all or nothing and
// matches what exists by name. Shared by uptime checks and alert rules. Pure, so tested apart.
import type { z } from 'zod'

export type Plan<S> = { errors: string[] } | { creates: S[]; updates: { id: string; spec: S }[] }

/** Each item without its id and project, by name: what export writes. */
export function exported<T extends { id: string; name: string; project?: string }, K extends string>(format: string, items: T[], key: K) {
  const specs = items.map(({ id: _, project: __, ...spec }) => spec).sort((a, b) => String(a.name).localeCompare(String(b.name)))
  return { format, [key]: specs } as { format: string } & Record<K, Omit<T, 'id' | 'project'>[]>
}

/**
 * Checks each item as a save would (and by `more`, for what only the server knows), then pairs it with an
 * existing one of the same name (updated) or none (created). Any error and nothing is planned.
 */
export function plan<S extends object>(
  raw: unknown,
  key: string,
  schema: z.ZodType<S, unknown>,
  existing: { id: string; name: string }[],
  limit: number,
  noun: string,
  more: (spec: S) => string | null = () => null,
  /** What matches an item to one that exists: its name, unless said otherwise (a dashboard's title, a page's address). */
  nameOf: (spec: S) => string = (s) => (s as { name: string }).name,
): Plan<S> {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>)[key]) ? ((raw as Record<string, unknown>)[key] as unknown[]) : null
  if (!list) return { errors: [`expected {"${key}": [...]}, as export writes it`] }
  const errors: string[] = []
  const specs: S[] = []
  list.forEach((item, i) => {
    const parsed = schema.safeParse(item)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!
      errors.push(`${key}.${i}${issue.path.length ? `.${issue.path.join('.')}` : ''}: ${issue.message}`)
      return
    }
    const problem = more(parsed.data)
    if (problem) errors.push(`${key}.${i}.${problem}`)
    specs.push(parsed.data)
  })
  const names = new Map<string, number>()
  for (const s of specs) names.set(nameOf(s), (names.get(nameOf(s)) ?? 0) + 1)
  for (const [name, n] of names) if (n > 1) errors.push(`"${name}" is in the file ${n} times: names say which to update`)
  if (errors.length) return { errors: errors.slice(0, 20) }
  const byName = new Map(existing.map((c) => [c.name, c.id]))
  const creates = specs.filter((s) => !byName.has(nameOf(s)))
  if (existing.length + creates.length > limit) return { errors: [`at most ${limit} ${noun} per project: this would make ${existing.length + creates.length}`] }
  return { creates, updates: specs.filter((s) => byName.has(nameOf(s))).map((spec) => ({ id: byName.get(nameOf(spec))!, spec })) }
}
