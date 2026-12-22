// Uptime checks as JSON: every check's settings without ids, to review, keep in a repository, or copy to another
// project or server. Import is all or nothing, and matches checks by name (lib/transfer.ts).
import { exported, plan } from '../../lib/transfer.ts'
import { secretNames } from '../secrets/service.ts'
import { checkSchema, type Check, type CheckSpec } from './schema.ts'

export const FORMAT = 'oriel.uptime-checks/1'

/** What export writes. */
export const exportChecks = (checks: Check[]) => exported(FORMAT, checks, 'checks') as { format: string; checks: CheckSpec[] }

export type ImportPlan = { errors: string[] } | { creates: CheckSpec[]; updates: { id: string; spec: CheckSpec }[]; missingSecrets: string[] }

/** The plan for an import, with probe locations that must exist here, and the secrets the project lacks. */
export function planImport(raw: unknown, existing: Pick<Check, 'id' | 'name'>[], locations: string[], secrets: string[], limit = 200): ImportPlan {
  const p = plan(raw, 'checks', checkSchema, existing, limit, 'uptime checks', (s) => {
    const unknown = s.locations.filter((l) => l !== 'server' && !locations.includes(l))
    return unknown.length ? `locations: no probe location ${unknown.join(', ')} in this project` : null
  })
  if ('errors' in p) return p
  const used = new Set([...p.creates, ...p.updates.map((u) => u.spec)].flatMap((s) => secretNames(JSON.stringify([s.steps, s.browser?.actions ?? []]))))
  return { ...p, missingSecrets: [...used].filter((n) => !secrets.includes(n)).sort() }
}
