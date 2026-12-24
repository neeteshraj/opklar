import { Link } from '@tanstack/react-router'
import { TimeSeries } from '@/components/chart'
import { ChartSkeleton, ErrorBox, errorTone, Lamp, State } from '@/components/kit'
import { useDeployMarkers, useMetric } from '@/components/metric-chart'
import { Facts, SheetPart, SideSheet } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import type { NodeKind } from '@/lib/api'
import { apdexOf, compact, duration, percent, rate } from '@/lib/format'
import { LIGHT } from '@/lib/health'
import type { Call, Part } from '@/pages/service-map-graph'

/** The page a part has to itself, and what that page calls it. A queue has none. */
const PAGE: Partial<Record<NodeKind, [to: string, param: string]>> = {
  service: ['/services/$service', 'service'],
  gateway: ['/services/$service', 'service'],
  frontend: ['/services/$service', 'service'],
  database: ['/datastores/$target', 'target'],
  cache: ['/datastores/$target', 'target'],
  external: ['/external/$target', 'target'],
}
const WORST = { bad: 0, warn: 1, ok: 2 }

/** What is known about one part of the map: how it does, who calls it, what it calls, and the way to its pages. */
export function PartSheet({ part, kind, calls, range, onChoose, onClose, className }: { part: Part; kind: string; calls: Call[]; range: { from: number; to: number }; onChoose: (id: string) => void; onClose: () => void; className?: string }) {
  const { node, summary: s, handles: h } = part
  const page = PAGE[node.kind]
  const time = (now: Record<string, unknown>) => ({ range: now.range, from: now.from, to: now.to })
  const apdex = apdexOf(s?.apdex)
  const target = s?.apdex_threshold_ms
  // The last word of "SQL · PostgreSQL" is its name; the first only says again what kind it is.
  const tech = node.tech?.split(' · ').at(-1)
  return (
    <SideSheet label="Details" title={node.id} note={[...new Set([kind, tech, node.language].filter(Boolean))].join(', ')} onClose={onClose} className={className}>
      {part.zone !== 'ok' && h && (
        <State tone={LIGHT[part.zone]} className="-mt-2 font-medium">
          {part.fails ? `${percent(h.errorRate)} of requests fail` : `p95 is ${duration(h.p95)}${target ? `, the target ${duration(target)}` : ''}`}
        </State>
      )}
      {page && (
        <div className="-mt-2 flex flex-wrap gap-2">
          <Button asChild size="sm"><Link to={page[0]} params={{ [page[1]]: node.id } as never} search={time as never}>Open {kind[0]!.toLowerCase() + kind.slice(1)}</Link></Button>
          {s && <Button asChild variant="outline" size="sm"><Link to="/traces" search={((now: Record<string, unknown>) => ({ ...time(now), service: [node.id] })) as never}>Traces</Link></Button>}
          {s && <Button asChild variant="outline" size="sm"><Link to="/logs" search={((now: Record<string, unknown>) => ({ ...time(now), service: [node.id] })) as never}>Logs</Link></Button>}
        </div>
      )}
      {s && <Trend key={node.id} service={node.id} errors={part.fails} target={part.zone === 'ok' ? undefined : target} range={range} />}
      <Facts
        rows={[
          h ? ['Requests', `${rate(h.perSecond)}, ${compact(h.calls)} in all`] : ['Requests', 'None in this range'],
          h && ['Errors', <span className={errorTone(h.errorRate)}>{percent(h.errorRate)}{h.errors > 0 && `, ${compact(h.errors)} failed`}</span>],
          h && ['p95', duration(h.p95)],
          s && ['Apdex', <span className={apdex.tone}>{apdex.text}, {apdex.rating}</span>],
        ]}
      />
      <Talks title="Called by" end="source" calls={calls.filter((c) => c.target === node.id)} onChoose={onChoose} />
      <Talks title="Calls" end="target" calls={calls.filter((c) => c.source === node.id)} onChoose={onChoose} />
      {node.k8s && (
        <SheetPart title="Where it runs">
          <Facts
            rows={[
              !!node.k8s.namespaces.length && ['Namespace', node.k8s.namespaces.join(', ')],
              !!node.k8s.pods && ['Pods', <Link to="/infrastructure" search={((now: Record<string, unknown>) => ({ ...time(now), view: 'pods', q: node.k8s?.deployment ?? node.id })) as never} className="text-primary">{node.k8s.pods === 1 ? 'See it' : `See all ${node.k8s.pods}`}</Link>],
              !!node.k8s.nodes.length && ['Nodes', node.k8s.nodes.map((n, i) => <span key={n}>{i > 0 && ', '}<Link to="/infrastructure/nodes/$node" params={{ node: n }} search={((now: Record<string, unknown>) => ({ ...time(now), cluster: node.k8s?.cluster || undefined })) as never} className="text-primary">{n}</Link></span>)],
              node.k8s.cluster && ['Cluster', node.k8s.cluster],
            ]}
          />
        </SheetPart>
      )}
    </SideSheet>
  )
}

/** A service's errors over time if they are what is wrong with it, else its p95. */
function Trend({ service, errors, target, range }: { service: string; errors: boolean; target?: number; range: { from: number; to: number } }) {
  const m = useMetric({ source: 'traces', measure: errors ? 'error_rate' : 'p95', service: [service] }, range)
  const markers = useDeployMarkers(range, [service])
  if (m.result.error) return <ErrorBox error={m.result.error} />
  if (!m.result.data) return <ChartSkeleton height={110} />
  if (!m.series.length) return null
  return <TimeSeries label={errors ? 'Errors' : 'p95'} quiet times={m.times} series={errors ? m.series.map((l) => ({ ...l, color: 'var(--red)' })) : m.series} height={110} format={(v) => m.format(v)} markers={markers} limit={!errors && target ? { value: target, label: `target ${duration(target)}` } : undefined} />
}

/** The parts at the other end of its calls, what needs a look first; pressing one goes on to it. */
function Talks({ title, end, calls, onChoose }: { title: string; end: 'source' | 'target'; calls: Call[]; onChoose: (id: string) => void }) {
  if (!calls.length) return null
  return (
    <SheetPart title={title}>
      <ul className="-mx-2.5">
        {[...calls].sort((a, b) => WORST[a.zone] - WORST[b.zone] || b.calls - a.calls).map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onChoose(c[end])} className="flex w-full items-baseline gap-3 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/5">
              <Lamp tone={LIGHT[c.zone]} says={c.zone === 'ok' ? 'working' : 'needs a look'} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{c[end]}</span>
                <span className="block truncate text-sm text-muted-foreground">{c.label ?? c.protocol} {c.detail}</span>
              </span>
              <span className="num shrink-0 text-right">
                <span className="block">{rate(c.perSecond)}</span>
                <span className="block text-sm text-muted-foreground">{c.error_rate > 0 && <span className={errorTone(c.error_rate)}>{percent(c.error_rate)} fail, </span>}p95 {duration(c.p95_ms)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </SheetPart>
  )
}
