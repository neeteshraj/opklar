import { Service } from '../../../shared/di.ts'
import { fail, type Window } from '../../lib/http.ts'
import { InfraRepository, type Latest } from './repository.ts'

const PHASES = ['', 'Pending', 'Running', 'Succeeded', 'Failed', 'Unknown'] as const
/** About 60 points across the window, never under the collectors' 20 seconds. */
const stepOf = (w: Window) => Math.max(20, Math.round((w.to - w.from) / 1000 / 60 / 20) * 20)
/** Pods and nodes gone longer than this before the window's end are left out: deleted, or moved. */
const STALE_SECONDS = 180

/** A pod's owner when no deployment was attached: the name without its ReplicaSet and pod suffixes. */
export const ownerOf = (pod: string) => pod.replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$/, '').replace(/-[a-z0-9]{5}$/, '')

type Pod = {
  name: string; namespace: string; node: string; cluster: string; deployment: string; phase: string
  cpu: number | null; memory: number | null; cpu_request: number; cpu_limit: number; memory_request: number; memory_limit: number
  restarts: number; containers: number; ready_containers: number; seen_at: number
}

@Service(InfraRepository)
export class InfraService {
  private readonly repo: InfraRepository

  constructor(repo: InfraRepository) {
    this.repo = repo
  }

  /** Every cluster's nodes, pods, deployments and namespaces as the latest metrics in the window have them. */
  async kubernetes(project: string, w: Window) {
    const step = stepOf(w)
    const [latest, trends] = await Promise.all([this.repo.latest(project, w), this.repo.nodeTrends(project, w, step)])
    const fresh = latest.filter((r) => r.at >= w.to / 1000 - STALE_SECONDS)
    const pick = (metric: string) => fresh.filter((r) => r.metric === metric)
    const sumBy = (rows: Latest[], key: (r: Latest) => string) => {
      const m = new Map<string, number>()
      for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + r.value)
      return m
    }
    const podKey = (r: { cluster: string; namespace: string; pod: string }) => `${r.cluster}/${r.namespace}/${r.pod}`

    // Pods: from k8s_cluster (phase, containers) and kubeletstats (usage), joined by namespace and name.
    const pods = new Map<string, Pod>()
    const pod = (r: Latest) => {
      const key = podKey(r)
      let p = pods.get(key)
      if (!p) {
        p = { name: r.pod, namespace: r.namespace, node: r.node, cluster: r.cluster, deployment: r.deployment, phase: '', cpu: null, memory: null, cpu_request: 0, cpu_limit: 0, memory_request: 0, memory_limit: 0, restarts: 0, containers: 0, ready_containers: 0, seen_at: r.at }
        pods.set(key, p)
      }
      p.node ||= r.node
      p.cluster ||= r.cluster
      p.deployment ||= r.deployment
      p.seen_at = Math.max(p.seen_at, r.at)
      return p
    }
    for (const r of fresh.filter((r) => r.pod)) {
      const p = pod(r)
      if (r.metric === 'k8s.pod.phase') p.phase = PHASES[r.value] ?? 'Unknown'
      else if (r.metric === 'k8s.pod.cpu.usage') p.cpu = r.value
      else if (r.metric === 'k8s.pod.memory.working_set') p.memory = r.value
      else if (r.metric === 'k8s.container.restarts') p.restarts += r.value
      else if (r.metric === 'k8s.container.ready') {
        p.containers += 1
        p.ready_containers += r.value
      } else if (r.metric === 'k8s.container.cpu_request') p.cpu_request += r.value
      else if (r.metric === 'k8s.container.cpu_limit') p.cpu_limit += r.value
      else if (r.metric === 'k8s.container.memory_request') p.memory_request += r.value
      else if (r.metric === 'k8s.container.memory_limit') p.memory_limit += r.value
    }
    for (const p of pods.values()) p.deployment ||= ownerOf(p.name)
    // A pod only the kubelet reports is running.
    for (const p of pods.values()) if (!p.phase && p.cpu !== null) p.phase = 'Running'
    const podList = [...pods.values()].sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name))

    // Nodes: kubelet usage against what the API server says each can hold. A node is its cluster and name:
    // two clusters may both have a node-1.
    const nodeId = (r: { cluster: string; node: string }) => `${r.cluster}\u0000${r.node}`
    const nodeIds = new Map(fresh.filter((r) => r.node && r.metric.startsWith('k8s.node.')).map((r) => [nodeId(r), { cluster: r.cluster, name: r.node }]))
    const nodeValue = (metric: string) => new Map(pick(metric).map((r) => [nodeId(r), r.value]))
    const cpu = nodeValue('k8s.node.cpu.usage')
    const memory = nodeValue('k8s.node.memory.working_set')
    const allocCpu = nodeValue('k8s.node.allocatable_cpu')
    const allocMemory = nodeValue('k8s.node.allocatable_memory')
    const allocPods = nodeValue('k8s.node.allocatable_pods')
    const ready = nodeValue('k8s.node.condition_ready')
    const memoryPressure = nodeValue('k8s.node.condition_memory_pressure')
    const diskPressure = nodeValue('k8s.node.condition_disk_pressure')
    const fsUsed = nodeValue('k8s.node.filesystem.usage')
    const fsCapacity = nodeValue('k8s.node.filesystem.capacity')
    const times: number[] = []
    for (let t = Math.floor(w.from / 1000 / step) * step; t < w.to / 1000; t += step) times.push(t)
    const trend = (id: string, metric: string) => {
      const at = new Map(trends.filter((t) => nodeId(t) === id && t.metric === metric).map((t) => [t.bucket, t.value]))
      return times.map((t) => at.get(t) ?? null)
    }
    const nodes = [...nodeIds].sort(([a], [b]) => a.localeCompare(b)).map(([id, { cluster, name }]) => {
      const here = podList.filter((p) => p.node === name && p.cluster === cluster)
      return {
        name,
        cluster,
        ready: ready.has(id) ? ready.get(id) === 1 : null,
        memory_pressure: memoryPressure.get(id) === 1,
        disk_pressure: diskPressure.get(id) === 1,
        cpu: cpu.get(id) ?? null,
        cpu_allocatable: allocCpu.get(id) ?? null,
        memory: memory.get(id) ?? null,
        memory_allocatable: allocMemory.get(id) ?? null,
        filesystem: fsUsed.has(id) ? { used: fsUsed.get(id)!, capacity: fsCapacity.get(id) ?? null } : null,
        pods: here.filter((p) => p.phase === 'Running').length,
        pods_allocatable: allocPods.get(id) ?? null,
        cpu_requests: here.reduce((n, p) => n + p.cpu_request, 0),
        memory_requests: here.reduce((n, p) => n + p.memory_request, 0),
        cpu_trend: trend(id, 'k8s.node.cpu.usage'),
        memory_trend: trend(id, 'k8s.node.memory.working_set'),
      }
    })

    // Deployments: wanted against available, from k8s_cluster, with their pods' usage.
    const deploymentKey = (r: { cluster: string; namespace: string; deployment: string }) => `${r.cluster}/${r.namespace}/${r.deployment}`
    const desired = sumBy(pick('k8s.deployment.desired'), deploymentKey)
    const available = sumBy(pick('k8s.deployment.available'), deploymentKey)
    const deploymentKeys = new Set([...desired.keys(), ...podList.map(deploymentKey)])
    const deployments = [...deploymentKeys].sort().map((key) => {
      const [cluster, namespace, name] = key.split('/') as [string, string, string]
      const own = podList.filter((p) => p.cluster === cluster && p.namespace === namespace && p.deployment === name)
      return {
        name, namespace, cluster,
        desired: desired.get(key) ?? null, available: available.get(key) ?? null,
        pods: own.length, running: own.filter((p) => p.phase === 'Running').length,
        cpu: own.reduce((n, p) => n + (p.cpu ?? 0), 0), memory: own.reduce((n, p) => n + (p.memory ?? 0), 0),
        restarts: own.reduce((n, p) => n + p.restarts, 0),
      }
    })

    const namespaces = [...new Set(podList.map((p) => `${p.cluster}/${p.namespace}`))].sort().map((key) => {
      const [cluster, name] = key.split('/') as [string, string]
      const own = podList.filter((p) => p.cluster === cluster && p.namespace === name)
      return {
        name, cluster, pods: own.length, running: own.filter((p) => p.phase === 'Running').length,
        failing: own.filter((p) => p.phase === 'Failed' || p.phase === 'Pending' || p.phase === 'Unknown').length,
        deployments: deployments.filter((d) => d.cluster === cluster && d.namespace === name).length,
        cpu: own.reduce((n, p) => n + (p.cpu ?? 0), 0), memory: own.reduce((n, p) => n + (p.memory ?? 0), 0),
        restarts: own.reduce((n, p) => n + p.restarts, 0),
      }
    })

    return { step, times, clusters: [...new Set(fresh.map((r) => r.cluster).filter(Boolean))].sort(), nodes, pods: podList, deployments, namespaces }
  }

  /** One node: usage over time, and the pods on it now. */
  async node(project: string, name: string, w: Window, cluster?: string) {
    const all = await this.kubernetes(project, w)
    // A node name may be in more than one cluster: the busiest one, unless the cluster is named.
    const node = all.nodes.filter((n) => n.name === name && (!cluster || n.cluster === cluster)).sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0))[0]
    if (!node) throw fail(404, 'no such node in this window')
    const step = stepOf(w)
    const usage = await this.repo.usage(project, w, step, { node: name, cluster: node.cluster })
    return { ...node, step, series: usage, pods: all.pods.filter((p) => p.node === name && p.cluster === node.cluster) }
  }

  /** One pod: usage over time per container, and what its apps sent. */
  async pod(project: string, namespace: string, name: string, w: Window) {
    const all = await this.kubernetes(project, w)
    const pod = all.pods.filter((p) => p.namespace === namespace && p.name === name).sort((a, b) => b.seen_at - a.seen_at)[0]
    if (!pod) throw fail(404, 'no such pod in this window')
    const step = stepOf(w)
    const [usage, [services, logs]] = await Promise.all([this.repo.usage(project, w, step, { pod: name, namespace, cluster: pod.cluster }), this.repo.podSignals(project, w, name)])
    return { ...pod, step, series: usage, services, logs }
  }
}
