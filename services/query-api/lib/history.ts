// The history of a project's setup: each save of an alert rule, on-call schedule or route, uptime check,
// dashboard, SLO or status page, with who made it and the settings before and after. Repositories record it as
// they save, so every way of changing them (the console, the API, imports, bulk pauses) is in it.
import { AsyncLocalStorage } from 'node:async_hooks'
import { chTime } from './clickhouse.ts'

/** Who is acting in this request, read when a save happens (after sign-in has said who it is). */
export const requestContext = new AsyncLocalStorage<{ actor: () => string }>()
/** The person or key behind the current request; Opklar itself outside one (its own runners). */
export const currentActor = () => requestContext.getStore()?.actor() || 'Opklar'

export const CHANGE_KINDS = ['alert_rule', 'schedule', 'route', 'uptime_check', 'dashboard', 'slo', 'status_page'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

/** Ids and timestamps are the store's, not the setting's: left out, so a change shows only what someone changed. */
const strip = (v: unknown) => {
  if (!v || typeof v !== 'object') return v
  const { id: _, project: __, project_id: ___, updated_at: ____, deleted: _____, ...rest } = v as Record<string, unknown>
  return rest
}

/** The row for a save, or null when it changes nothing (the same settings saved again). */
export function changeRow(kind: ChangeKind, project: string, id: string, name: string, before: unknown, after: unknown, deleted: boolean, now = Date.now()) {
  const b = before ? JSON.stringify(strip(before)) : ''
  const a = deleted ? '' : JSON.stringify(strip(after))
  if (b === a) return null
  return { project_id: project, at: chTime(now), kind, item_id: id, name, actor: currentActor().slice(0, 254), action: !b ? 'created' : deleted ? 'deleted' : 'changed', before: b, after: a }
}
