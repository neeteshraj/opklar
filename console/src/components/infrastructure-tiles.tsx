// The picture the infrastructure page opens with: every node or machine on a grey tile, how full it is, and its pods.
import { Link } from '@tanstack/react-router'
import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { Meter, State } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { byTone, count, full, fullness, type Host, hostMatters, isTrouble, type K8sNode, keepTime, LOUD, ofBytes, ofCores, type Pod, shareOf, SQUARE, type Stand, standing, standOf, type Tile, tilesOf, upper } from '@/pages/infrastructure-state'

/** A grey tile that opens the page of what it shows. What is wrong with it stands beside its name, else `quiet`; under the pointer `hints`: its name in full, and what its bars stand for. */
function Sheet({ link, name, stand, quiet, hints, children }: { link?: { to: string; params: Record<string, string>; search: unknown }; name: ReactNode; stand?: Stand | null; quiet: string; hints: (string | false | undefined)[]; children: ReactNode }) {
  return (
    <li className="@container relative rounded-xl bg-panel p-4.5 transition-colors has-[h2_a:hover]:bg-fill">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 pb-3">
        <h2 className="max-w-full min-w-0 truncate font-semibold">
          {link ? <Link to={link.to} params={link.params as never} search={link.search as never} title={hints.filter(Boolean).join(', ')} className="outline-none after:absolute after:inset-0 after:rounded-xl after:outline-offset-2 after:outline-ring focus-visible:after:outline-2">{name}</Link> : name}
        </h2>
        {stand && isTrouble(stand) ? <State tone={stand.tone} className="num text-muted-foreground">{stand.words}</State> : <span className="num text-muted-foreground">{quiet}</span>}
      </header>
      {children}
    </li>
  )
}

/** How full something is: its name, a bar and the share. Where nobody says how much there is, only the `amount` in use. */
function Filled({ label, share, amount = '–' }: { label: string; share: number | null; amount?: string }) {
  const tone = fullness(share)
  return (
    <div className="num grid grid-cols-[3.5rem_minmax(0,1fr)_2.25rem] items-center gap-2.5 text-right text-muted-foreground">
      {label}
      {share === null ? <span className="col-span-2 text-left">{amount}</span> : <Meter value={share} tone={tone} />}
      {share !== null && <span className={tone && LOUD[tone]}>{full(share)}</span>}
    </div>
  )
}

/** The first few tiles, and a button for the rest: the table below them has all. */
function Tiles<T>({ of, first, what, min, note, children }: { of: T[]; first: number; what: string; min: string; note?: ReactNode; children: (t: T) => ReactNode }) {
  const [all, setAll] = useState(false)
  return (
    <section aria-label={upper(what)} className="grid grid-cols-[minmax(0,1fr)] gap-3.5">
      <ul className="grid gap-3.5" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}, 100%), 1fr))` }}>{(all ? of : of.slice(0, first)).map(children)}</ul>
      {(note || of.length > first) && (
        <div className="num flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <p>{note}</p>
          {of.length > first && <Button variant="outline" size="sm" onClick={() => setAll(!all)}>{all ? `Show the first ${first}` : `Show all ${what}`}</Button>}
        </div>
      )}
    </section>
  )
}

/** Every node with its pods. `several`: clusters, so each says which it is in. `lit`: only these pods, the others step back. */
export function NodeTiles({ nodes, pods, several, lit }: { nodes: K8sNode[]; pods: Pod[]; several: boolean; lit?: (p: Pod) => boolean }) {
  const tiles = tilesOf(nodes, pods)
  // One size for all of them, so that a node with more pods looks like it.
  const most = Math.max(...tiles.map((t) => t.pods.length))
  const size = most > 100 ? '0.875rem' : most > 40 ? '1.25rem' : '2.25rem'
  const sum = (get: (n: K8sNode) => number | null) => nodes.reduce((n, x) => n + (get(x) ?? 0), 0)
  const [cpus, memory] = [sum((n) => n.cpu_allocatable), sum((n) => n.memory_allocatable)]
  return (
    <Tiles
      of={tiles}
      first={6}
      what="nodes"
      min="20rem"
      note={nodes.length > 1 && cpus > 0 && memory > 0 && `The ${nodes.length} nodes together use ${ofCores(sum((n) => n.cpu), cpus)} and ${ofBytes(sum((n) => n.memory), memory)} of memory.`}
    >
      {({ name, cluster, node, pods: own }: Tile) => (
        <Sheet
          key={`${cluster}/${name}`}
          link={node && { to: '/infrastructure/nodes/$node', params: { node: name }, search: (s: Record<string, unknown>) => ({ ...keepTime(s), cluster: several ? cluster : undefined }) }}
          name={<>{name || 'Waiting for a node'}{several && <span className="pl-2 font-normal text-muted-foreground">{cluster}</span>}</>}
          stand={standing(node ? [node] : [], own, true)}
          quiet={count(own.length, 'pod')}
          hints={[name, node && node.cpu !== null && ofCores(node.cpu, node.cpu_allocatable), node && node.memory !== null && `${ofBytes(node.memory, node.memory_allocatable)} of memory`]}
        >
          <div className="grid gap-x-9 gap-y-4 @3xl:grid-cols-2">
            {node && (
              <div className="grid content-center gap-2">
                <Filled label="CPU" share={shareOf(node.cpu, node.cpu_allocatable)} amount={ofCores(node.cpu)} />
                <Filled label="Memory" share={shareOf(node.memory, node.memory_allocatable)} amount={ofBytes(node.memory)} />
              </div>
            )}
            {own.length > 0 && <Squares pods={own} label={name ? `Pods on ${name}` : 'Pods without a node'} size={size} lit={lit} />}
          </div>
        </Sheet>
      )}
    </Tiles>
  )
}

/** A square for each pod, what needs a look first. One stop for the Tab key: the arrow keys go from square to square. */
function Squares({ pods, label, size, lit }: { pods: Pod[]; label: string; size: string; lit?: (p: Pod) => boolean }) {
  const [at, setAt] = useState(0)
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const all = [...e.currentTarget.querySelectorAll('a')]
    const i = all.indexOf(e.target as HTMLAnchorElement)
    const row = all.filter((a) => a.offsetTop === all[0]!.offsetTop).length
    const to = new Map([['ArrowRight', i + 1], ['ArrowLeft', i - 1], ['ArrowDown', i + row], ['ArrowUp', i - row], ['Home', 0], ['End', all.length - 1]]).get(e.key)
    if (to === undefined || i < 0) return
    e.preventDefault()
    all[to]?.focus()
  }
  return (
    // Between the squares nothing opens: a press that misses one is not a press on the node.
    <ul aria-label={label} onKeyDown={onKeyDown} className="relative grid content-center" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}, 1fr))`, gap: size === '2.25rem' ? 5 : 3 }}>
      {[...pods].sort((a, b) => byTone(standOf(a), standOf(b))).map((p, i) => {
        const { tone, words } = standOf(p)
        return (
          <li key={`${p.namespace}/${p.name}`}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  to="/infrastructure/pods/$namespace/$pod"
                  params={{ namespace: p.namespace, pod: p.name }}
                  search={keepTime}
                  tabIndex={i === Math.min(at, pods.length - 1) ? 0 : -1}
                  onFocus={() => setAt(i)}
                  aria-label={`${p.name}, ${words}`}
                  className={cn('block aspect-[1.3] rounded-[4px] forced-color-adjust-none transition-opacity', SQUARE[tone], lit && !lit(p) && 'opacity-25')}
                />
              </TooltipTrigger>
              <TooltipContent className="num">
                <span className="block font-semibold">{p.name}</span>
                {upper(words)}{p.restarts > 0 && `, ${count(p.restarts, 'restart')}`}
              </TooltipContent>
            </Tooltip>
          </li>
        )
      })}
    </ul>
  )
}

/** Every machine: how busy it is, and how full its memory and its fullest disk. The bars show what is wrong; only a high load needs words. */
export function HostTiles({ hosts }: { hosts: Host[] }) {
  return (
    <Tiles of={hosts} first={10} what="hosts" min="13rem">
      {(h: Host) => (
        <Sheet key={h.name} link={{ to: '/infrastructure/hosts/$host', params: { host: h.name }, search: keepTime }} name={h.name} stand={hostMatters(h).find((m) => m.of === 'load')} quiet={h.cpus ? count(h.cpus, 'CPU') : ''} hints={[h.name, h.memory ? `${ofBytes(h.memory.used, h.memory.total)} of memory` : undefined, h.filesystem ? `${ofBytes(h.filesystem.used, h.filesystem.total)} on ${h.filesystem.mountpoint}` : undefined]}>
          <div className="grid gap-x-9 gap-y-2 @3xl:grid-cols-3">
            <Filled label="CPU" share={h.cpu} />
            <Filled label="Memory" share={shareOf(h.memory?.used, h.memory?.total)} />
            <Filled label="Disk" share={h.filesystem?.utilization ?? null} />
          </div>
        </Sheet>
      )}
    </Tiles>
  )
}
