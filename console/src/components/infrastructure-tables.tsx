// The tables of the infrastructure pages: each name with its light, what needs a look first unless one sorts them.
import { Link, useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Box, Server, Ship } from '@/components/icons'
import { type Column, DataTable, Empty, Lamp, Meter, Sparkline, type Tone } from '@/components/kit'
import { ago, bytes, clock } from '@/lib/format'
import { cn } from '@/lib/utils'
import { byTone, type Deployment, full, fullness, type Host, hostMatters, isTrouble, type K8sEvent, type K8sNode, keepTime, LOUD, type Namespace, nodeMatters, ofBytes, ofCores, perSecond, type Pod, shareOf, SQUARE, standOf, toneOf, upper, worstFirst } from '@/pages/infrastructure-state'

/** Room above and below two lines in a row, less of it where the preferences ask for tight tables. */
const ROOM = 'py-1.5 in-data-[density=compact]:py-0.5'

/** What a row is about: its light, its name, and in one quiet line what it is. */
function Name({ tone, says, name, note }: { tone?: Tone; says?: string; name: string; note?: ReactNode }) {
  return (
    <span className={cn('flex min-w-0 items-baseline gap-3', ROOM)}>
      {tone ? <Lamp tone={tone} says={says} /> : <span className="w-[9px] shrink-0" />}
      <span className="max-w-[36ch] min-w-0">
        <span className="block truncate font-semibold" title={name}>{name}</span>
        {note && <span className="block truncate text-sm font-normal text-muted-foreground">{note}</span>}
      </span>
    </span>
  )
}
const says = (tone: Tone) => (isTrouble({ tone }) ? 'needs a look' : 'working')

/** A figure in the colour of how full it says something is. */
function Full({ share, children }: { share: number | null; children: ReactNode }) {
  const tone = fullness(share)
  return <span className={cn('num', tone && LOUD[tone])}>{children}</span>
}

/** What something uses, on a bar where there is a limit to hold it against, or over time. */
function Used({ used, limit, print, title, trend }: { used: number | null | undefined; limit?: number | null; print: (used: number | null | undefined, of?: number | null) => string; title?: string; trend?: (number | null)[] }) {
  const share = shareOf(used, limit)
  return (
    <span className="flex items-center gap-3" title={title}>
      {trend ? <Sparkline values={trend} height={20} className="w-20" /> : share !== null && <Meter value={share} tone={fullness(share)} className="w-16 shrink-0" />}
      {/* A bar has the colour already. */}
      <Full share={trend ? share : null}>{print(used, limit)}</Full>
    </span>
  )
}
const Restarts = ({ n, bad }: { n: number; bad: boolean }) => <span className={bad && n > 0 ? LOUD.red : undefined}>{n}</span>
/** How many of the pods there should be work, in the colour of the light before the name. */
const Working = ({ n, of, tone, className }: { n: number; of: number; tone: Tone; className?: string }) => <span className={cn('num', n < of && LOUD[tone === 'red' ? 'red' : 'amber'], className)}>{n} of {of}</span>

export function NodesTable({ nodes, several }: { nodes: K8sNode[]; several: boolean }) {
  const navigate = useNavigate()
  const tone = (n: K8sNode): Tone => nodeMatters(n)[0]?.tone ?? (n.ready ? 'green' : 'grey')
  return (
    <DataTable
      rows={[...nodes].sort((a, b) => byTone({ tone: tone(a) }, { tone: tone(b) }))}
      rowKey={(n) => `${n.cluster}/${n.name}`}
      onRowClick={(n) => navigate({ to: '/infrastructure/nodes/$node', params: { node: n.name }, search: ((s: Record<string, unknown>) => ({ ...keepTime(s), cluster: several ? n.cluster : undefined })) as never })}
      empty={<Empty icon={<Server />} title="No node by that name" />}
      columns={[
        { key: 'name', header: 'Node', cell: (n) => <Name tone={tone(n)} name={n.name} note={several && n.cluster} />, sort: (n) => n.name },
        { key: 'state', header: 'State', cell: (n) => upper(nodeMatters(n).map((m) => m.words).join(', ') || (n.ready ? 'ready' : 'not known')), sort: (n) => tone(n) },
        { key: 'cpu', header: 'CPU', cell: (n) => <Used used={n.cpu} limit={n.cpu_allocatable} print={ofCores} trend={n.cpu_trend} />, sort: (n) => shareOf(n.cpu, n.cpu_allocatable) ?? -1 },
        { key: 'memory', header: 'Memory', cell: (n) => <Used used={n.memory} limit={n.memory_allocatable} print={ofBytes} trend={n.memory_trend} />, sort: (n) => shareOf(n.memory, n.memory_allocatable) ?? -1 },
        { key: 'disk', header: 'Disk', align: 'right', cell: (n) => { const share = shareOf(n.filesystem?.used, n.filesystem?.capacity); return <Full share={share}>{full(share)}</Full> }, sort: (n) => shareOf(n.filesystem?.used, n.filesystem?.capacity) ?? -1 },
        { key: 'pods', header: 'Pods running', align: 'right', cell: (n) => `${n.pods}${n.pods_allocatable ? `, room for ${n.pods_allocatable}` : ''}`, sort: (n) => n.pods },
      ]}
    />
  )
}

/** `onNode`: they stand on the page of their node, which need not be named again. */
export function PodsTable({ pods, onNode = false, empty }: { pods: Pod[]; onNode?: boolean; empty: ReactNode }) {
  const navigate = useNavigate()
  const asked = (request: number, print: (v: number) => string) => (request ? `${print(request)} requested` : undefined)
  return (
    <DataTable
      rows={worstFirst(pods)}
      rowKey={(p) => `${p.cluster}/${p.namespace}/${p.name}`}
      onRowClick={(p) => navigate({ to: '/infrastructure/pods/$namespace/$pod', params: { namespace: p.namespace, pod: p.name }, search: keepTime })}
      empty={empty}
      columns={[
        { key: 'name', header: 'Pod', cell: (p) => <Name tone={standOf(p).tone} name={p.name} note={`${p.deployment} in ${p.namespace}`} />, sort: (p) => p.name },
        { key: 'state', header: 'State', cell: (p) => <>{upper(standOf(p).words)}{p.phase === 'Running' && p.ready_containers < p.containers && `, ${p.ready_containers} of ${p.containers} ready`}</>, sort: (p) => standOf(p).words },
        { key: 'cpu', header: 'CPU', cell: (p) => <Used used={p.cpu} limit={p.cpu_limit} print={ofCores} title={asked(p.cpu_request, ofCores)} />, sort: (p) => p.cpu ?? -1 },
        { key: 'memory', header: 'Memory', cell: (p) => <Used used={p.memory} limit={p.memory_limit} print={ofBytes} title={asked(p.memory_request, bytes)} />, sort: (p) => p.memory ?? -1 },
        ...(onNode ? [] : [{ key: 'node', header: 'Node', cell: (p: Pod) => p.node || '–', sort: (p: Pod) => p.node }]),
        { key: 'restarts', header: 'Restarts', align: 'right', cell: (p) => <Restarts n={p.restarts} bad={standOf(p).words === 'restarting'} />, sort: (p) => p.restarts },
      ]}
    />
  )
}

/** The pods of each deployment or namespace, under `cluster/namespace/deployment` or `cluster/namespace`. */
function podsBy(pods: Pod[], key: (p: Pod) => string) {
  const by = new Map<string, Pod[]>()
  for (const p of pods) by.set(key(p), [...(by.get(key(p)) ?? []), p])
  return by
}
const amounts = <T extends { cpu: number; memory: number }>(): Column<T>[] => [
  { key: 'cpu', header: 'CPU', align: 'right', cell: (r) => ofCores(r.cpu), sort: (r) => r.cpu },
  { key: 'memory', header: 'Memory', align: 'right', cell: (r) => bytes(r.memory), sort: (r) => r.memory },
]

export function DeploymentsTable({ deployments, pods, onPick }: { deployments: Deployment[]; pods: Pod[]; onPick: (d: Deployment) => void }) {
  const by = podsBy(pods, (p) => `${p.cluster}/${p.namespace}/${p.deployment}`)
  const rows = deployments.map((d) => {
    const own = [...(by.get(`${d.cluster}/${d.namespace}/${d.name}`) ?? [])].sort((a, b) => byTone(standOf(a), standOf(b)))
    const [have, want] = [d.available ?? d.running, d.desired ?? d.pods]
    return { ...d, own, have, want, tone: toneOf(own, have < want) }
  })
  return (
    <DataTable
      rows={rows.sort((a, b) => byTone(a, b))}
      rowKey={(d) => `${d.cluster}/${d.namespace}/${d.name}`}
      onRowClick={onPick}
      empty={<Empty icon={<Box />} title="No deployments">They come from the collector's <code>k8s_cluster</code> receiver.</Empty>}
      columns={[
        { key: 'name', header: 'Deployment', cell: (d) => <Name tone={d.tone} says={says(d.tone)} name={d.name} note={`in ${d.namespace}`} />, sort: (d) => d.name },
        {
          key: 'available',
          header: 'Pods available',
          cell: (d) => (
            <span className="flex items-center gap-3">
              <Working n={d.have} of={d.want} tone={d.tone} className="min-w-14" />
              <span className="flex gap-[3px]" aria-hidden>{Array.from({ length: Math.min(Math.max(d.want, d.own.length), 12) }, (_, i) => <i key={i} className={cn('h-3 w-4 rounded-[3px] forced-color-adjust-none', d.own[i] ? SQUARE[standOf(d.own[i]).tone] : 'bg-foreground/10')} />)}</span>
            </span>
          ),
          sort: (d) => -d.have / Math.max(1, d.want),
        },
        ...amounts<(typeof rows)[number]>(),
        { key: 'restarts', header: 'Restarts', align: 'right', cell: (d) => <Restarts n={d.restarts} bad={d.tone === 'red'} />, sort: (d) => d.restarts },
      ]}
    />
  )
}

export function NamespacesTable({ namespaces, pods, onPick }: { namespaces: Namespace[]; pods: Pod[]; onPick: (n: Namespace) => void }) {
  const by = podsBy(pods, (p) => `${p.cluster}/${p.namespace}`)
  const rows = namespaces.map((n) => {
    const own = by.get(`${n.cluster}/${n.name}`) ?? []
    return { ...n, tone: toneOf(own), well: own.filter((p) => !isTrouble(standOf(p))).length }
  })
  return (
    <DataTable
      rows={rows.sort((a, b) => byTone(a, b) || b.cpu - a.cpu)}
      rowKey={(n) => `${n.cluster}/${n.name}`}
      onRowClick={onPick}
      empty={<Empty icon={<Box />} title="No namespace by that name" />}
      columns={[
        { key: 'name', header: 'Namespace', cell: (n) => <Name tone={n.tone} says={says(n.tone)} name={n.name} />, sort: (n) => n.name },
        { key: 'pods', header: 'Pods working', align: 'right', cell: (n) => <Working n={n.well} of={n.pods} tone={n.tone} />, sort: (n) => n.pods - n.well },
        { key: 'deployments', header: 'Deployments', align: 'right', cell: (n) => n.deployments, sort: (n) => n.deployments },
        ...amounts<(typeof rows)[number]>(),
        { key: 'restarts', header: 'Restarts', align: 'right', cell: (n) => <Restarts n={n.restarts} bad={n.tone === 'red'} />, sort: (n) => n.restarts },
      ]}
    />
  )
}

/** What happened in the cluster, newest first. `one`: all of it to the thing whose page this is. */
export function EventsTable({ events, one = false, empty = <Empty icon={<Ship />} title="No events">They come from the collector's <code>k8s_events</code> receiver. Kubernetes itself forgets them after an hour.</Empty> }: { events: K8sEvent[]; one?: boolean; empty?: ReactNode }) {
  return (
    <DataTable
      rows={events}
      rowKey={(e) => `${e.time}${e.object}${e.reason}${e.count}`}
      empty={empty}
      columns={[
        { key: 'reason', header: 'What happened', cell: (e) => <Name tone={e.warning ? 'amber' : undefined} says="warning" name={e.reason} note={e.count > 1 && `${e.count} times`} />, sort: (e) => e.reason },
        ...(one ? [] : [{ key: 'object', header: 'To what', cell: (e: K8sEvent) => <About event={e} />, sort: (e: K8sEvent) => e.object }]),
        { key: 'message', header: 'Message', cell: (e) => <div className={cn('max-w-[78ch] min-w-64', ROOM)}><span className="line-clamp-2 whitespace-normal" title={e.message}>{e.message}</span></div> },
        { key: 'time', header: 'When', align: 'right', cell: (e) => <span title={clock(e.time)}>{ago(e.time)}</span>, sort: (e) => e.time },
      ]}
    />
  )
}

/** The thing an event is about, which opens if it has a page here. */
function About({ event: e }: { event: K8sEvent }) {
  const link = 'text-foreground underline decoration-faint underline-offset-3 hover:decoration-current'
  return (
    <span className={cn('grid max-w-[32ch] min-w-40', ROOM)}>
      <span className="truncate" title={e.object}>
        {e.kind === 'Pod' && e.namespace ? (
          <Link to="/infrastructure/pods/$namespace/$pod" params={{ namespace: e.namespace, pod: e.object }} search={keepTime} className={link}>{e.object}</Link>
        ) : e.kind === 'Node' ? (
          <Link to="/infrastructure/nodes/$node" params={{ node: e.object }} search={((s: Record<string, unknown>) => ({ ...keepTime(s), cluster: e.cluster || undefined })) as never} className={link}>{e.object}</Link>
        ) : (
          e.object
        )}
      </span>
      <span className="truncate text-sm">{e.kind}{e.namespace && ` in ${e.namespace}`}</span>
    </span>
  )
}

export function HostsTable({ hosts }: { hosts: Host[] }) {
  const navigate = useNavigate()
  const load = (v: number | null, cpus = Infinity) => <span className={cn('inline-block w-12', (v ?? 0) > cpus && LOUD.amber)}>{v === null ? '–' : v.toFixed(2)}</span>
  return (
    <DataTable
      rows={hosts}
      rowKey={(h) => h.name}
      onRowClick={(h) => navigate({ to: '/infrastructure/hosts/$host', params: { host: h.name }, search: keepTime })}
      empty={<Empty icon={<Server />} title="No host by that name" />}
      columns={[
        {
          key: 'name',
          header: 'Host',
          cell: (h) => {
            const tone = hostMatters(h)[0]?.tone ?? 'green'
            return <Name tone={tone} says={says(tone)} name={h.name} note={[[h.os, h.arch].filter(Boolean).join(' '), h.k8s_node && 'Kubernetes node'].filter(Boolean).join(', ')} />
          },
          sort: (h) => h.name,
        },
        { key: 'cpu', header: 'CPU', cell: (h) => <Used used={h.cpu} limit={1} print={(v) => full(v ?? null)} trend={h.cpu_trend} />, sort: (h) => h.cpu ?? -1 },
        { key: 'load', header: 'Load over 1, 5, 15 min', align: 'right', cell: (h) => <>{load(h.load.m1)}{load(h.load.m5, h.cpus ?? undefined)}{load(h.load.m15)}</>, sort: (h) => h.load.m1 ?? 0 },
        { key: 'memory', header: 'Memory', align: 'right', cell: (h) => <Full share={shareOf(h.memory?.used, h.memory?.total)}>{ofBytes(h.memory?.used, h.memory?.total)}</Full>, sort: (h) => shareOf(h.memory?.used, h.memory?.total) ?? 0 },
        {
          key: 'disk',
          header: 'Fullest disk',
          align: 'right',
          cell: (h) => h.filesystem ? <span className={cn('grid', ROOM)} title={h.filesystem.device}><Full share={h.filesystem.utilization}>{ofBytes(h.filesystem.used, h.filesystem.total)}</Full><code className="font-mono text-xs">{h.filesystem.mountpoint}</code></span> : '–',
          sort: (h) => h.filesystem?.utilization ?? 0,
        },
        { key: 'in', header: 'Network in', align: 'right', cell: (h) => perSecond(h.network.receive), sort: (h) => h.network.receive ?? 0 },
        { key: 'out', header: 'Network out', align: 'right', cell: (h) => perSecond(h.network.transmit), sort: (h) => h.network.transmit ?? 0 },
      ]}
    />
  )
}

/** The disks of a machine, the fullest first. */
export function DisksTable({ disks }: { disks: Host['filesystems'] }) {
  return (
    <DataTable
      rows={disks}
      rowKey={(f) => `${f.device}${f.mountpoint}`}
      empty={<Empty slim title="No disks">They come from the filesystem scraper of the <code>hostmetrics</code> receiver.</Empty>}
      columns={[
        { key: 'mountpoint', header: 'Mounted on', cell: (f) => <code className="font-mono text-sm font-normal">{f.mountpoint}</code>, sort: (f) => f.mountpoint },
        {
          key: 'full',
          header: 'How full',
          width: '46%',
          cell: (f) => (
            <span className="flex items-center gap-3">
              <Meter value={f.utilization} tone={fullness(f.utilization)} className="min-w-32 flex-1" />
              <span className="w-9 text-right"><Full share={f.utilization}>{full(f.utilization)}</Full></span>
            </span>
          ),
          sort: (f) => f.utilization,
        },
        { key: 'used', header: 'Used', align: 'right', cell: (f) => ofBytes(f.used, f.total), sort: (f) => f.used },
        { key: 'left', header: 'Left', align: 'right', cell: (f) => bytes(f.total - f.used), sort: (f) => f.total - f.used },
        { key: 'device', header: 'Device', align: 'right', cell: (f) => <code className="font-mono text-sm">{f.device}</code> },
      ]}
    />
  )
}
