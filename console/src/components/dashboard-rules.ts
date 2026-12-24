// What holds for every dashboard: what a panel is called and how wide it can be, how panels fill the rows, and what the filters above them do.
import type { DashboardPanel, PanelQuery, PanelWidth } from '../lib/api.ts'
import { isShare, queryLabel } from '../lib/query.ts'

/** The name of a panel; one without a name is called after what it shows. What a metric or a profile is called stays as it is. */
export const nameOf = ({ title, query }: Pick<DashboardPanel, 'title' | 'query'>) => title.trim() || queryLabel(query).replace(query.source === 'metrics' || query.source === 'profiles' ? '' : /^[a-z]+(?= |$)/, (w) => w.slice(0, 1).toUpperCase() + w.slice(1))

/** What is counted as it happens, so that where nothing did it is 0. What is measured has a gap where nobody reported. */
export const happens = (q: PanelQuery) => q.source === 'logs' || q.source === 'exceptions' || (q.source === 'traces' && (q.measure === 'rate' || q.measure === 'errors')) || (q.source === 'replays' && !isShare(q))

/** A panel's width of twelve columns, in words. */
export const WIDTHS: [width: PanelWidth, words: string][] = [[3, 'Quarter'], [4, 'Third'], [6, 'Half'], [8, 'Two thirds'], [12, 'Full']]
/** The width nearest to so many columns. */
export const snap = (columns: number) => WIDTHS.map(([w]) => w).reduce((a, b) => (Math.abs(b - columns) < Math.abs(a - columns) ? b : a))

/** The panels row by row, as the grid lays them out: one that no longer fits begins the next row. */
export function rowsOf<T extends Pick<DashboardPanel, 'width'>>(panels: T[]): T[][] {
  const rows: T[][] = []
  let left = 0
  for (const p of panels) {
    if (p.width > left) {
      rows.push([])
      left = 12
    }
    rows.at(-1)!.push(p)
    left -= p.width
  }
  return rows
}

/** A panel put before or after another. */
export function placed(panels: DashboardPanel[], id: string, target: string, after: boolean) {
  const held = panels.find((p) => p.id === id)
  const rest = panels.filter((p) => p.id !== id)
  const at = rest.findIndex((p) => p.id === target)
  return held && at >= 0 ? [...rest.slice(0, at + Number(after)), held, ...rest.slice(at + Number(after))] : panels
}

const isService = (key: string) => key === 'service' || key === 'service.name'
/**
 * A panel's query narrowed by the dashboard's filters: the service, then each variable with a value chosen. The very
 * same query comes back where they have no say: web vitals come from browsers, clicks happen on pages, uptime checks
 * are chosen by name or tag, and exceptions know no attribute but their service.
 */
export function narrow(q: PanelQuery, service: string | undefined, filters: { key: string; value: string }[]): PanelQuery {
  if (q.source === 'vitals' || q.source === 'uptime' || q.source === 'replays') return q
  // A profile is of one service: the dashboard's, when it has one, takes its place.
  if (q.source === 'profiles') return service ? { ...q, service } : q
  let out = q
  const one = filters.filter((f) => isService(f.key)).at(-1)?.value ?? service
  if (one) out = out.source === 'metrics' ? { ...out, where: [...(out.where ?? []).filter((w) => !w.startsWith('service:')), `service:${one}`] } : { ...out, service: [one] }
  const rest = filters.filter((f) => !isService(f.key))
  // The server takes ten at most. The dashboard's own come last, so they are the ones to keep.
  if (rest.length && out.source !== 'exceptions') out = { ...out, where: [...(out.where ?? []).filter((w) => !rest.some((f) => w.startsWith(`${f.key}:`))), ...rest.map((f) => `${f.key}:${f.value}`)].slice(-10) }
  return out
}

/** The name a variable has in the address, from its label, and unlike those that are taken. */
export function variableName(label: string, taken: string[]) {
  const name = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'v_$1').slice(0, 28) || 'var'
  for (let n = 1; ; n++) {
    const free = n === 1 ? name : `${name}_${n}`
    if (!taken.includes(free)) return free
  }
}
