// What pages look up: the names of people, and the units of metrics.
import { nameNow } from '@/components/metric-words'
import { type MetricInfo, type PanelQuery, useApi } from '@/lib/api'
import { useCurrentProject } from '@/lib/session'

type Member = { id: string; email: string; name: string; avatar?: string }
export type Person = { id: string; name: string; first: string; avatar?: string }

export function useMembers(): Member[] {
  const project = useCurrentProject()
  return useApi<{ members: Member[] }>(project ? `/v1/projects/${project.id}/members` : null, {}, { staleTime: 5 * 60_000 }).data?.members ?? []
}

/** Finds who an id or an email address stands for, among the members. Anyone else goes by what is before the @. */
export function usePeople() {
  const members = useMembers()
  return (who: string): Person => {
    const m = members.find((x) => x.id === who || x.email.toLowerCase() === who.toLowerCase())
    // An id nobody has any more: they left the project. What a key did reads "api_key" in one log, "an API key" in another.
    const name = m?.name.trim() || (!who || /^[\da-f-]{36}$/.test(who) ? 'Someone' : /^(an )?api.key$/i.test(who) ? 'an API key' : (m?.email ?? who).split('@')[0]!)
    // Only people have a first name: "an API key" stays whole.
    return { id: who, ...m, name, first: m ? name.split(' ')[0]! : name }
  }
}

/** The unit of the metric that a query asks for. Every other source knows its own. */
export function useUnits() {
  const metrics = useApi<{ metrics: MetricInfo[] }>('/v1/metrics').data?.metrics
  return (q: PanelQuery) => (q.source === 'metrics' ? metrics?.find((m) => m.metric === nameNow(q.metric))?.unit : undefined)
}
