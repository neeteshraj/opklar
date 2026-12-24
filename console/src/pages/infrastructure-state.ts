// What the infrastructure pages show, how each thing stands, in the same words on every page, and how its figures are printed.
import { bytes, isNum } from '../lib/format.ts'
import type { TimeSearch } from '../lib/time.ts'

export type Pod = {
  name: string; namespace: string; node: string; cluster: string; deployment: string; phase: string
  cpu: number | null; memory: number | null; cpu_request: number; cpu_limit: number; memory_request: number; memory_limit: number
  restarts: number; containers: number; ready_containers: number; seen_at: number
}
export type K8sNode = {
  name: string; cluster: string; ready: boolean | null; memory_pressure: boolean; disk_pressure: boolean
  cpu: number | null; cpu_allocatable: number | null; memory: number | null; memory_allocatable: number | null
  filesystem: { used: number; capacity: number | null } | null
  pods: number; pods_allocatable: number | null; cpu_requests: number; memory_requests: number
  cpu_trend: (number | null)[]; memory_trend: (number | null)[]
}
export type Deployment = { name: string; namespace: string; cluster: string; desired: number | null; available: number | null; pods: number; running: number; cpu: number; memory: number; restarts: number }
export type Namespace = { name: string; cluster: string; pods: number; running: number; failing: number; deployments: number; cpu: number; memory: number; restarts: number }
export type Kubernetes = { step: number; times: number[]; clusters: string[]; nodes: K8sNode[]; pods: Pod[]; deployments: Deployment[]; namespaces: Namespace[] }
export type K8sEvent = { time: string; level: string; warning: boolean; reason: string; kind: string; object: string; namespace: string; node: string; message: string; count: number; cluster: string }
export type Events = { events: K8sEvent[]; reasons: { reason: string; level: string; n: number; objects: number }[] }
export type UsagePoint = { metric: string; container: string; bucket: number; value: number }
export type Filesystem = { device: string; mountpoint: string; used: number; total: number; utilization: number }
export type Host = {
  name: string; os?: string; arch?: string; k8s_node?: string; cluster?: string; cpus: number | null; cpu: number | null
  load: { m1: number | null; m5: number | null; m15: number | null }
  memory: { used: number; total: number } | null; filesystem: Filesystem | null; filesystems: Filesystem[]
  network: { receive: number | null; transmit: number | null }; disk: { read: number | null; write: number | null }
  cpu_trend: (number | null)[]; memory_trend: (number | null)[]; seen_at: number
}

/** Moving between the list and a node, a pod or a machine keeps the time range. */
export const keepTime = (s: TimeSearch) => ({ range: s.range, from: s.from, to: s.to })

// ---------- figures ----------

const two = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 })
const three = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 })
/** CPU in cores: 0.033, 0.53, 5.8, 12.4. */
export const cores = (v: number | null | undefined) => (!isNum(v) ? '–' : v > 0 && v < 0.001 ? '<0.001' : (v < 10 ? two : three).format(v))
/** "5.8 of 8 cores", or without a total "0.53 cores". */
export const ofCores = (used: number | null | undefined, total?: number | null) => (!isNum(used) ? '–' : `${cores(used)}${total ? ` of ${cores(total)}` : ''} ${(total || used) === 1 ? 'core' : 'cores'}`)
/** "421 of 512 MB", "96 MB of 4 GB": the unit once, where it is the same. */
export function ofBytes(used: number | null | undefined, total?: number | null) {
  if (!isNum(used) || !total) return bytes(used)
  const [n, unit] = bytes(used).split('\u00a0')
  return `${bytes(total).endsWith(`\u00a0${unit}`) ? n : bytes(used)} of ${bytes(total)}`
}
export const shareOf = (used: number | null | undefined, total: number | null | undefined) => (isNum(used) && total ? used / total : null)
/** Rounded down, so that "80%" is said exactly where its colour begins, and "100%" only of what is full. */
export const full = (share: number | null) => (share === null ? '–' : `${Math.floor(share * 100 + 1e-9)}%`)
/** Red from 90% full, amber from 80%: one rule for the CPU, the memory and the disks of everything here. */
export const fullness = (share: number | null) => (share === null || share < 0.8 ? undefined : share < 0.9 ? 'amber' : 'red')
export const perSecond = (v: number | null | undefined) => (isNum(v) ? `${bytes(v)}/s` : '–')
export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

// ---------- how things stand ----------

type Tone = 'red' | 'amber' | 'green' | 'grey'
/** A light and the words beside it. */
export type Stand = { tone: Tone; words: string }
/** What is wrong with a node or a machine: in a few words, and as the sentence its page opens with. */
export type Matter = Stand & { of: 'node' | 'cpu' | 'memory' | 'disk' | 'load'; says: string }

const RANK = { red: 0, amber: 1, green: 2, grey: 3 }
export const byTone = (a: { tone: Tone }, b: { tone: Tone }) => RANK[a.tone] - RANK[b.tone]
export const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** A pod as a small square, and a figure that is wrong, each in the colour of how it stands. */
export const SQUARE = { red: 'bg-red', amber: 'bg-amber', green: 'bg-green', grey: 'bg-bar' }
export const LOUD = { red: 'font-semibold text-error', amber: 'font-medium text-warn', green: undefined, grey: undefined }

const PHASES: Record<string, Stand> = {
  Pending: { tone: 'amber', words: 'pending' },
  Succeeded: { tone: 'grey', words: 'finished' },
  Failed: { tone: 'red', words: 'failed' },
  Unknown: { tone: 'red', words: 'out of contact' },
}
/** A pod whose containers crash again and again is still "Running" to Kubernetes: what counts is whether they are ready. */
export function standOf(p: Pick<Pod, 'phase' | 'containers' | 'ready_containers' | 'restarts'>): Stand {
  if (p.phase !== 'Running') return PHASES[p.phase] ?? { tone: 'grey', words: 'no state reported' }
  if (p.ready_containers >= p.containers) return { tone: 'green', words: 'running' }
  return p.restarts ? { tone: 'red', words: 'restarting' } : { tone: 'amber', words: 'not ready' }
}
export const isTrouble = ({ tone }: { tone: Tone }) => tone === 'red' || tone === 'amber'

/** What needs a look first, then what restarted most, then the busiest. */
export const worstFirst = (pods: Pod[]) => [...pods].sort((a, b) => byTone(standOf(a), standOf(b)) || b.restarts - a.restarts || (b.cpu ?? 0) - (a.cpu ?? 0))

/** The light of what consists of pods, a deployment or a namespace: that of its worst pod. `short`: some it should have are missing. */
export function toneOf(pods: Pod[], short = false): Tone {
  const worst = pods.map(standOf).sort(byTone)[0]
  return worst && isTrouble(worst) ? worst.tone : short ? 'amber' : (worst?.tone ?? 'grey')
}

function filling(of: 'cpu' | 'memory' | 'disk', share: number | null, name: string, word = 'full'): Matter[] {
  const tone = fullness(share)
  return tone ? [{ of, tone, words: `${of === 'cpu' ? 'CPU' : of} ${full(share)} ${word}`, says: `${name} is ${full(share)} ${word}` }] : []
}

/** What is wrong with a node itself, the worst first. */
export function nodeMatters(n: K8sNode): Matter[] {
  const all: Matter[] = [
    ...(n.ready === false ? [{ of: 'node', tone: 'red', words: 'not ready', says: 'This node is not ready' } as const] : []),
    ...filling('memory', shareOf(n.memory, n.memory_allocatable), 'Memory'),
    ...filling('disk', shareOf(n.filesystem?.used, n.filesystem?.capacity), 'The disk'),
    ...filling('cpu', shareOf(n.cpu, n.cpu_allocatable), 'The CPU', 'busy'),
    ...(n.memory_pressure ? [{ of: 'memory', tone: 'amber', words: 'memory pressure', says: 'This node is short of memory' } as const] : []),
    ...(n.disk_pressure ? [{ of: 'disk', tone: 'amber', words: 'disk pressure', says: 'This node is short of disk space' } as const] : []),
  ]
  return all.sort(byTone)
}

/** What is wrong with a machine, the worst first. */
export function hostMatters(h: Host): Matter[] {
  const { m5 } = h.load
  const all: Matter[] = [
    ...filling('disk', h.filesystem?.utilization ?? null, h.filesystem?.mountpoint ?? ''),
    ...filling('memory', shareOf(h.memory?.used, h.memory?.total), 'Memory'),
    ...filling('cpu', h.cpu, 'The CPU', 'busy'),
    ...(h.cpus && m5 !== null && m5 > h.cpus ? [{ of: 'load', tone: 'amber', words: `load ${m5.toFixed(1)} on ${count(h.cpus, 'CPU')}`, says: `The load is ${m5.toFixed(1)} on ${count(h.cpus, 'CPU')}` } as const] : []),
  ]
  return all.sort(byTone)
}

/**
 * Nodes and pods together, in the few words of a title: "1 pod restarting, 1 pending", "node-b: not ready". `one`: said
 * about a single node where its name already stands.
 */
export function standing(nodes: K8sNode[], pods: Pod[], one = false): Stand | null {
  const sick = nodes.flatMap((n) => nodeMatters(n).slice(0, 1).map((m) => ({ ...m, name: n.name })))
  const kinds = new Map<string, Stand & { n: number }>()
  for (const s of pods.map(standOf).filter(isTrouble)) kinds.set(s.words, { ...s, n: (kinds.get(s.words)?.n ?? 0) + 1 })
  const troubles = [...kinds.values()].sort((a, b) => byTone(a, b) || b.n - a.n)
  const worst = [...sick, ...troubles].sort(byTone)[0]
  if (!worst) {
    if (one && nodes[0]?.ready) return { tone: 'green', words: 'Ready' }
    const running = pods.filter((p) => p.phase === 'Running').length
    if (running) return { tone: 'green', words: running === 1 ? '1 pod running' : `All ${running} pods running` }
    return nodes.length && nodes.every((n) => n.ready) ? { tone: 'green', words: nodes.length === 1 ? 'Ready' : `All ${nodes.length} nodes ready` } : null
  }
  const words = [
    ...(sick.length > 1 ? [`${sick.length} nodes need a look`] : sick.map((m) => (one ? upper(m.words) : `${m.name}: ${m.words}`))),
    ...troubles.map((t, i) => (i ? `${t.n} ${t.words}` : `${count(t.n, 'pod')} ${t.words}`)),
  ]
  if (words.length < 3 || one) return { tone: worst.tone, words: words.slice(0, 2).join(', ') }
  const wrong = `${troubles.reduce((n, t) => n + t.n, 0)} pods need a look`
  return { tone: worst.tone, words: sick.length > 1 ? `${sick.length} nodes and ${wrong}` : sick.length ? `${words[0]}, ${wrong}` : wrong }
}

/** The machines together: "2 of 5 need a look", or what it is, where it is only one. */
export function hostStanding(hosts: Host[]): Stand | null {
  const sick = hosts.flatMap((h) => hostMatters(h).slice(0, 1).map((m) => ({ ...m, name: h.name }))).sort(byTone)
  if (!hosts.length) return null
  if (sick.length > 1) return { tone: sick[0]!.tone, words: `${sick.length} of ${hosts.length} need a look` }
  if (sick[0]) return { tone: sick[0].tone, words: `${sick[0].name}: ${sick[0].words}` }
  return { tone: 'green', words: hosts.length === 1 ? 'Working' : `All ${hosts.length} working` }
}

/** Nothing is said to be well while an answer is missing. */
export const honest = (stand: Stand | null, failed: unknown): Stand | null => (failed && (!stand || !isTrouble(stand)) ? { tone: 'grey', words: 'Not everything could be checked' } : stand)

export type Tile = { name: string; cluster: string; node?: K8sNode; pods: Pod[] }
/** Each node with its pods, what needs a look first, and of that the nodes that are not ready. Nodes that only their pods tell of are there too, and pods no node has taken yet stand under an empty name. */
export function tilesOf(nodes: K8sNode[], pods: Pod[]): Tile[] {
  const key = (cluster: string, name: string) => `${cluster}\u0000${name}`
  const tiles = new Map(nodes.map((node): [string, Tile] => [key(node.cluster, node.name), { name: node.name, cluster: node.cluster, node, pods: [] }]))
  for (const p of pods) {
    const at = key(p.cluster, p.node)
    if (!tiles.has(at)) tiles.set(at, { name: p.node, cluster: p.cluster, pods: [] })
    tiles.get(at)!.pods.push(p)
  }
  const tone = (t: Tile) => standing(t.node ? [t.node] : [], t.pods) ?? { tone: 'grey' as const }
  const ready = (t: Tile) => Number(t.node?.ready !== false)
  return [...tiles.values()].sort((a, b) => byTone(tone(a), tone(b)) || ready(a) - ready(b) || a.name.localeCompare(b.name, undefined, { numeric: true }))
}

// ---------- what is wrong with a pod ----------

const OUT_OF_MEMORY = /out of memory|\boom/i
/**
 * Whether the data says that a pod was stopped for its memory. Its own events or last lines may name it. Kubernetes often
 * notes it only on the node ("Memory cgroup out of memory", without the pod's name): that counts when this pod started
 * again within the five minutes a restart may wait, and had been close to its limit (`peak`, the most it used of it).
 */
export function ranOutOfMemory(events: K8sEvent[], lines: string[], onNode: K8sEvent[], peak: number) {
  const says = (e: K8sEvent) => OUT_OF_MEMORY.test(`${e.reason} ${e.message}`)
  if (events.some(says) || lines.some((l) => OUT_OF_MEMORY.test(l))) return true
  const starts = events.filter((e) => e.reason === 'Started').map((e) => Date.parse(e.time))
  return peak >= 0.9 && onNode.some((e) => says(e) && starts.some((t) => t > Date.parse(e.time) && t - Date.parse(e.time) < 5 * 60_000))
}

const SAYS: Record<string, string> = { pending: 'It has not started yet', 'not ready': 'It runs, but it is not ready', failed: 'It failed', 'out of contact': 'Its node does not answer' }
/** What is wrong with a pod in one sentence, and why, as Kubernetes put it. Nothing for one that is well. */
export function troubleOf(p: Pod, events: K8sEvent[], outOfMemory: boolean): { says: string; why?: string } | null {
  const stand = standOf(p)
  if (!isTrouble(stand)) return null
  if (stand.words === 'restarting') return { says: `Restarted ${p.restarts === 1 ? 'once' : `${p.restarts} times`}${outOfMemory ? ': out of memory' : ''}` }
  const warning = events.find((e) => e.warning && (stand.words !== 'not ready' || e.reason === 'Unhealthy'))
  return { says: warning?.reason === 'FailedScheduling' ? 'No node can take it' : SAYS[stand.words]!, why: warning?.message }
}
