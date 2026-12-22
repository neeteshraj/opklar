// Uptime checks as JSON: every check's settings without ids, to review, keep in a repository, or copy to another
// project or server. Import is all or nothing, and matches checks by name. Pure, so tested apart.
import { checkSchema, type Check, type CheckSpec } from './schema.ts'
import { secretNames } from '../secrets/service.ts'

export const FORMAT = 'oriel.uptime-checks/1'

/** What export writes. */
export function exportChecks(checks: Check[]) {
  return { format: FORMAT, checks: checks.map(({ id: _, project: __, ...spec }) => spec).sort((a, b) => a.name.localeCompare(b.name)) }
}

export type ImportPlan = { errors: string[] } | { creates: CheckSpec[]; updates: { id: string; spec: CheckSpec }[]; missingSecrets: string[] }

/**
 * Checks each imported check as a save would, then pairs it with an existing check of the same name (updated) or
 * none (created). Any error and nothing is planned: a half-imported file is worse than none.
 */
export function planImport(raw: unknown, existing: Pick<Check, 'id' | 'name'>[], locations: string[], secrets: string[], limit = 200): ImportPlan {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { checks?: unknown }).checks) ? (raw as { checks: unknown[] }).checks : null
  if (!list) return { errors: ['expected {"checks": [...]}, as export writes it'] }
  const errors: string[] = []
  const specs: CheckSpec[] = []
  list.forEach((item, i) => {
    const parsed = checkSchema.safeParse(item)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!
      errors.push(`checks.${i}${issue.path.length ? `.${issue.path.join('.')}` : ''}: ${issue.message}`)
      return
    }
    const unknown = parsed.data.locations.filter((l) => l !== 'server' && !locations.includes(l))
    if (unknown.length) errors.push(`checks.${i}.locations: no probe location ${unknown.join(', ')} in this project`)
    specs.push(parsed.data)
  })
  const names = new Map<string, number>()
  for (const s of specs) names.set(s.name, (names.get(s.name) ?? 0) + 1)
  for (const [name, n] of names) if (n > 1) errors.push(`"${name}" is in the file ${n} times: names say which check to update`)
  if (errors.length) return { errors: errors.slice(0, 20) }
  const byName = new Map(existing.map((c) => [c.name, c.id]))
  const creates = specs.filter((s) => !byName.has(s.name))
  if (existing.length + creates.length > limit) return { errors: [`at most ${limit} uptime checks per project: this would make ${existing.length + creates.length}`] }
  const used = new Set(specs.flatMap((s) => secretNames(JSON.stringify([s.steps, s.browser?.actions ?? []]))))
  return {
    creates,
    updates: specs.filter((s) => byName.has(s.name)).map((spec) => ({ id: byName.get(spec.name)!, spec })),
    missingSecrets: [...used].filter((n) => !secrets.includes(n)).sort(),
  }
}
