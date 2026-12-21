// A dashboard as JSON, for editing all of it at once, exporting and importing. No React here: the parser is
// tested on its own.
import type { Dashboard, DashboardPanel, DashboardVariable } from './api'

const panelId = () => crypto.randomUUID().slice(0, 8)

/** The part of a dashboard that is its content, without ids: what export writes and import reads. */
export const toJson = (d: Pick<Dashboard, 'title' | 'description' | 'panels'> & { variables?: DashboardVariable[] }) =>
  JSON.stringify(
    { title: d.title, description: d.description ?? '', variables: d.variables ?? [], panels: d.panels.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'id'))) },
    null,
    2,
  )

/** Reads pasted or uploaded JSON into a dashboard body, or says what is wrong with it. */
export function parseDashboard(text: string): { body: { title: string; description: string; panels: DashboardPanel[]; variables: DashboardVariable[] } } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (err) {
    return { error: `Not valid JSON: ${(err as Error).message}` }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'Expected an object with title and panels.' }
  const v = value as Record<string, unknown>
  if (typeof v.title !== 'string' || !v.title.trim()) return { error: 'title: a dashboard needs a title.' }
  if (!Array.isArray(v.panels)) return { error: 'panels: expected a list of panels.' }
  // Every panel gets a fresh id: ids are the server's business, and a copy must not share them.
  const panels = v.panels.map((p) => ({ ...(p as object), id: panelId() }) as DashboardPanel)
  // The server checks each variable's shape; here only that it is a list.
  const variables = Array.isArray(v.variables) ? (v.variables as DashboardVariable[]) : []
  return { body: { title: v.title, description: typeof v.description === 'string' ? v.description : '', panels, variables } }
}

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[^\w.-]+/g, '-').toLowerCase() || 'dashboard'}.json` })
  a.click()
  URL.revokeObjectURL(url)
}

