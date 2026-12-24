// Infrastructure: the nodes of Kubernetes clusters with their pods, or the machines, as the OpenTelemetry Collector reports
// them; and under that picture a table of the pods, nodes, deployments, namespaces and events. A node, a pod and a machine
// have pages of their own (infrastructure-details.tsx).
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { FilterBar, FilterMenu, SearchField } from '@/components/filters'
import { Box, Monitor, Ship } from '@/components/icons'
import { DeploymentsTable, EventsTable, HostsTable, NamespacesTable, NodesTable, PodsTable } from '@/components/infrastructure-tables'
import { HostTiles, NodeTiles } from '@/components/infrastructure-tiles'
import { Empty, ErrorBox, Loading, Once, Segmented, State } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useApi } from '@/lib/api'
import { iso } from '@/lib/time'
import { byTone, type Events, honest, type Host, hostMatters, hostStanding, keepTime, type Kubernetes, type Stand, standing } from './infrastructure-state'

export { InfraHostPage, InfraNodePage, InfraPodPage } from './infrastructure-details'

export function InfrastructurePage() {
  return useSearch({ from: '/infrastructure' }).section === 'hosts' ? <Hosts /> : <Clusters />
}

/** What both halves of the page need: what is asked for in its address, and the window it shows. */
function useAsked() {
  const range = useTimeRange('1h', '7d')
  // `nodes` and `reason` are this page's own: the router lets keys it does not know pass.
  const known = useSearch({ from: '/infrastructure' })
  const search = known as typeof known & { nodes?: boolean; reason?: string[] }
  const navigate = useNavigate({ from: '/infrastructure' })
  const set = (s: Partial<typeof search>) => navigate({ search: (old) => ({ ...old, ...s }), replace: true })
  return { search, set, during: { from: iso(range.from), to: iso(range.to) } }
}

function Bar({ stand, children }: { stand: Stand | null; children?: ReactNode }) {
  const { section } = useSearch({ from: '/infrastructure' })
  const navigate = useNavigate({ from: '/infrastructure' })
  return (
    <PageBar title="Infrastructure" state={stand && <State tone={stand.tone}>{stand.words}</State>}>
      {children}
      <Segmented
        label="Show"
        value={section ?? 'kubernetes'}
        onChange={(v) => navigate({ search: (old) => ({ ...keepTime(old), section: v === 'hosts' ? v : undefined }), replace: true })}
        options={[
          { value: 'kubernetes', label: 'Kubernetes' },
          { value: 'hosts', label: 'Hosts' },
        ]}
      />
      <TimeRangePicker fallback="1h" max="7d" />
    </PageBar>
  )
}

const VIEWS = { pods: 'Pods', nodes: 'Nodes', deployments: 'Deployments', namespaces: 'Namespaces', events: 'Events' } as const
type View = keyof typeof VIEWS

/** On a phone the tabs are wider than the screen: the chosen one moves to the middle. */
const toMiddle = (tab: HTMLElement | null) => {
  const list = tab?.parentElement
  if (tab && list) list.scrollLeft = tab.offsetLeft - list.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2
}

function Clusters() {
  const { search, set, during } = useAsked()
  const view: View = search.nodes ? 'nodes' : (search.view ?? 'pods')
  const show = (v: View, more: Partial<typeof search> = {}) => set({ nodes: v === 'nodes' || undefined, view: v === 'nodes' || v === 'pods' ? undefined : v, ...more })
  const answer = useApi<Kubernetes>('/v1/infra/kubernetes', during, { refetchInterval: 20_000 })
  const events = useApi<Events>(view === 'events' ? '/v1/infra/kubernetes/events' : null, { ...during, warnings: search.warnings ? 'true' : undefined }, { refetchInterval: 20_000 })

  const { data } = answer
  const clusters = data?.clusters ?? []
  const cluster = clusters.find((c) => c === search.cluster)
  const inCluster = <T extends { cluster: string }>(all: T[] = []) => (cluster ? all.filter((r) => r.cluster === cluster) : all)
  const nodes = inCluster(data?.nodes)
  const pods = inCluster(data?.pods)
  const deployments = inCluster(data?.deployments)
  const namespaces = inCluster(data?.namespaces)
  const several = clusters.length > 1 && !cluster

  const q = (search.q ?? '').toLowerCase()
  const fits = (r: { name: string; namespace?: string }) => r.name.toLowerCase().includes(q) && (!search.namespace || !('namespace' in r) || r.namespace === search.namespace)
  const reasons = [search.reason ?? []].flat()
  const totals: Partial<Record<View, number>> = { pods: pods.length, nodes: nodes.length, deployments: deployments.length, namespaces: namespaces.length }
  const none = !!data && !data.nodes.length && !data.pods.length

  return (
    <>
      <Bar stand={honest(data ? standing(nodes, pods) : null, answer.error)}>
        {clusters.length > 1 && <FilterMenu label="Cluster" single options={clusters.map((c) => ({ value: c }))} value={cluster ? [cluster] : []} onChange={(c) => set({ cluster: c?.[0] })} />}
      </Bar>
      <div className="page">
        <ErrorBox error={answer.error} />
        {none ? (
          <Empty icon={<Ship />} title="Nothing from Kubernetes in this range">
            <p>
              The OpenTelemetry Collector sends it: on every node the <code>kubeletstats</code> receiver with the <code>k8sattributes</code> processor, and once in the cluster the <code>k8s_cluster</code> receiver. <code>examples/kubernetes/collector.yaml</code> has all
              of it, and <code>examples/kubernetes/up.sh</code> starts a small cluster with a shop in it to try.
            </p>
            <Button asChild size="sm" className="mt-4"><Link to="/welcome">Connect a cluster</Link></Button>
          </Empty>
        ) : !data ? (
          !answer.error && <Coming tiles={2} />
        ) : (
          <>
            <NodeTiles nodes={nodes} pods={pods} several={several} lit={view === 'pods' && (q || search.namespace) ? fits : undefined} />
            <Tabs value={view} onValueChange={(v) => show(v as View)} className="min-w-0 gap-4">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
                <TabsList aria-label="What to list">
                  {(Object.keys(VIEWS) as View[]).map((v) => <TabsTrigger key={v} value={v} ref={v === view ? toMiddle : undefined}>{VIEWS[v]}{totals[v] !== undefined && <span className="num text-xs font-normal text-muted-foreground">{totals[v]}</span>}</TabsTrigger>)}
                </TabsList>
                <FilterBar>
                  {(view === 'pods' || view === 'deployments') && (
                    <FilterMenu label="Namespace" single options={namespaceCounts(view === 'pods' ? pods : deployments)} value={search.namespace ? [search.namespace] : []} onChange={(n) => set({ namespace: n?.[0] })} />
                  )}
                  {view === 'events' && (
                    <>
                      <Segmented
                        label="Which events"
                        value={search.warnings ? 'warnings' : 'all'}
                        onChange={(v) => set({ warnings: v === 'warnings' || undefined })}
                        options={[
                          { value: 'all', label: 'All' },
                          { value: 'warnings', label: 'Warnings' },
                        ]}
                      />
                      <FilterMenu label="Reason" options={(events.data?.reasons ?? []).map((r) => ({ value: r.reason, count: r.n }))} value={reasons} onChange={(reason) => set({ reason })} />
                    </>
                  )}
                  <SearchField value={search.q ?? ''} onChange={(v) => set({ q: v || undefined })} placeholder={view === 'events' ? 'Find in events' : `Find a ${VIEWS[view].toLowerCase().slice(0, -1)}`} />
                </FilterBar>
              </div>
              {/* The rows in it take the focus, not the panel as a whole. */}
              <TabsContent value={view} tabIndex={-1} className="min-w-0">
                {view === 'pods' && <PodsTable pods={pods.filter(fits)} empty={<Empty icon={<Box />} title={pods.length ? 'No pod like that' : 'No pods'}>{pods.length ? 'Clear the search or the namespace to see the others.' : <>They come from the <code>kubeletstats</code> and <code>k8s_cluster</code> receivers.</>}</Empty>} />}
                {view === 'nodes' && <NodesTable nodes={nodes.filter(fits)} several={several} />}
                {view === 'deployments' && <DeploymentsTable deployments={deployments.filter(fits)} pods={pods} onPick={(d) => show('pods', { namespace: d.namespace, q: d.name })} />}
                {view === 'namespaces' && <NamespacesTable namespaces={namespaces.filter(fits)} pods={pods} onPick={(n) => show('pods', { namespace: n.name, q: undefined })} />}
                {view === 'events' && (
                  <Once of={[events]} rows={9}>
                    <EventsTable
                      events={inCluster(events.data?.events).filter((e) => (!search.warnings || e.warning) && (!reasons.length || reasons.includes(e.reason)) && `${e.object} ${e.reason} ${e.message}`.toLowerCase().includes(q))}
                      empty={q || reasons.length || search.warnings ? <Empty icon={<Ship />} title={search.warnings && !q && !reasons.length ? 'No warnings in this range' : 'No event like that'} /> : undefined}
                    />
                  </Once>
                )}
              </TabsContent>
            </Tabs>
          </>
        )}
      </div>
    </>
  )
}

function namespaceCounts(all: { namespace: string }[]) {
  const counts = new Map<string, number>()
  for (const { namespace } of all) counts.set(namespace, (counts.get(namespace) ?? 0) + 1)
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([value, count]) => ({ value, count }))
}

function Hosts() {
  const { search, set, during } = useAsked()
  const answer = useApi<{ hosts: Host[] }>('/v1/infra/hosts', during, { refetchInterval: 20_000 })
  const worst = (h: Host) => hostMatters(h)[0] ?? { tone: 'green' as const }
  const hosts = [...(answer.data?.hosts ?? [])].sort((a, b) => byTone(worst(a), worst(b)) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  return (
    <>
      <Bar stand={honest(hostStanding(hosts), answer.error)} />
      <div className="page">
        <ErrorBox error={answer.error} />
        {!answer.data ? (
          !answer.error && <Coming tiles={4} />
        ) : !hosts.length ? (
          <Empty icon={<Monitor />} title="Nothing from any machine in this range">
            <p>
              The OpenTelemetry Collector on each machine sends it, with the <code>hostmetrics</code> receiver (cpu, load, memory, filesystem, network and disk) and the <code>resourcedetection</code> processor for its name. On Kubernetes,{' '}
              <code>examples/kubernetes/collector.yaml</code> does it on every node.
            </p>
            <Button asChild size="sm" className="mt-4"><Link to="/welcome">Connect a machine</Link></Button>
          </Empty>
        ) : (
          <>
            <HostTiles hosts={hosts} />
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
              <SearchField value={search.q ?? ''} onChange={(v) => set({ q: v || undefined })} placeholder="Find a host" />
              <HostsTable hosts={hosts.filter((h) => h.name.toLowerCase().includes((search.q ?? '').toLowerCase()))} />
            </div>
          </>
        )}
      </div>
    </>
  )
}

/** Where the tiles and the table will be. */
const Coming = ({ tiles }: { tiles: number }) => (
  <>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-3.5" aria-busy aria-label="Loading">{Array.from({ length: tiles }, (_, i) => <div key={i} className="placeholder h-44 rounded-xl" />)}</div>
    <Loading rows={8} />
  </>
)
