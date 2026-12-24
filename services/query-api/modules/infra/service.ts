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
        // A pod whose containers crash again and again is still "Running" to Kubernetes.
        failing: own.filter((p) => p.phase === 'Failed' || p.phase === 'Pending' || p.phase === 'Unknown' || (p.phase === 'Running' && p.ready_containers < p.containers)).length,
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
    const { events } = await this.events(project, w, { kind: 'Node', name })
    // `pods` is the node's count of running pods; the list of them is `pod_list`.
    return { ...node, step, series: usage, pod_list: all.pods.filter((p) => p.node === name && p.cluster === node.cluster), events }
  }

  /** One pod: usage over time per container, and what its apps sent. */
  async pod(project: string, namespace: string, name: string, w: Window, cluster?: string) {
    const all = await this.kubernetes(project, w)
    // redis-0 may be in more than one cluster: the one seen last, unless the cluster is named.
    const pod = all.pods.filter((p) => p.namespace === namespace && p.name === name && (!cluster || p.cluster === cluster)).sort((a, b) => b.seen_at - a.seen_at)[0]
    if (!pod) throw fail(404, 'no such pod in this window')
    const step = stepOf(w)
    const [usage, [services, logs]] = await Promise.all([this.repo.usage(project, w, step, { pod: name, namespace, cluster: pod.cluster }), this.repo.podSignals(project, w, name)])
    const { events } = await this.events(project, w, { kind: 'Pod', name, namespace })
    return { ...pod, step, series: usage, services, logs, events }
  }

  // ---------- hosts ----------

  /** Every machine reporting hostmetrics: CPU, load, memory, the fullest filesystem, network and disk rates. */
  async hosts(project: string, w: Window) {
    const step = stepOf(w)
    const [latest, rates, series] = await Promise.all([this.repo.hostLatest(project, w), this.repo.hostRates(project, w), this.repo.hostSeries(project, w, step)])
    const fresh = latest.filter((r) => r.at >= w.to / 1000 - STALE_SECONDS)
    const times: number[] = []
    for (let t = Math.floor(w.from / 1000 / step) * step; t < w.to / 1000; t += step) times.push(t)
    const names = [...new Set(fresh.map((r) => r.host))].sort()
    const hosts = names.map((name) => {
      const mine = fresh.filter((r) => r.host === name)
      const of = (metric: string) => mine.filter((r) => r.metric === metric)
      const idle = of('system.cpu.utilization').filter((r) => r.state === 'idle')
      const memory = of('system.memory.usage')
      const memoryTotal = memory.reduce((n, r) => n + r.value, 0)
      // The fullest filesystem is the one to watch.
      const filesystems = [...new Set(of('system.filesystem.usage').map((r) => `${r.device}\u0000${r.mountpoint}`))].map((key) => {
        const [device, mountpoint] = key.split('\u0000') as [string, string]
        const rows = of('system.filesystem.usage').filter((r) => r.device === device && r.mountpoint === mountpoint)
        const used = rows.filter((r) => r.state === 'used').reduce((n, r) => n + r.value, 0)
        const total = rows.reduce((n, r) => n + r.value, 0)
        return { device, mountpoint, used, total, utilization: total ? used / total : 0 }
      })
        // One disk bind-mounted in many places (common in containers) is one filesystem: named by its shortest path.
        .sort((a, b) => a.mountpoint.length - b.mountpoint.length)
        .filter((f, i, all) => all.findIndex((g) => g.device === f.device) === i)
        .sort((a, b) => b.utilization - a.utilization)
      const rate = (metric: string, direction: string) => rates.find((r) => r.host === name && r.metric === metric && r.direction === direction)?.rate ?? null
      const at = new Map(series.filter((p) => p.host === name).map((p) => [p.bucket, p]))
      const load = (m: string) => of(m)[0]?.value ?? null
      const first = mine[0]!
      return {
        name,
        os: first.os || undefined,
        arch: first.arch || undefined,
        k8s_node: first.node || undefined,
        cluster: first.cluster || undefined,
        cpus: new Set(of('system.cpu.utilization').map((r) => r.cpu)).size || null,
        cpu: idle.length ? 1 - idle.reduce((n, r) => n + r.value, 0) / idle.length : null,
        load: { m1: load('system.cpu.load_average.1m'), m5: load('system.cpu.load_average.5m'), m15: load('system.cpu.load_average.15m') },
        memory: memory.length ? { used: memory.filter((r) => r.state === 'used').reduce((n, r) => n + r.value, 0), total: memoryTotal } : null,
        filesystem: filesystems[0] ?? null,
        filesystems,
        network: { receive: rate('system.network.io', 'receive'), transmit: rate('system.network.io', 'transmit') },
        disk: { read: rate('system.disk.io', 'read'), write: rate('system.disk.io', 'write') },
        cpu_trend: times.map((t) => at.get(t)?.cpu ?? null),
        memory_trend: times.map((t) => at.get(t)?.memory ?? null),
        seen_at: Math.max(...mine.map((r) => r.at)),
      }
    })
    return { step, times, hosts }
  }

  /** One machine: its figures, and CPU, memory, load, network and disk over time. */
  async host(project: string, name: string, w: Window) {
    const { hosts, step } = await this.hosts(project, w)
    const host = hosts.find((h) => h.name === name)
    if (!host) throw fail(404, 'no such host in this window')
    const [series, io] = await Promise.all([this.repo.hostSeries(project, w, step, name), this.repo.hostIo(project, w, step, name)])
    return { ...host, step, series, io }
  }

  // ---------- events ----------

  /** The cluster's events, newest first, and how many there are of each reason. */
  async events(project: string, w: Window, of: { kind?: string; name?: string; namespace?: string; warnings?: boolean } = {}) {
    const [events, reasons] = await this.repo.events(project, w, of)
    // Kubernetes updates one event as it recurs (BackOff x14, x15...): one row each, at its latest count.
    const seen = new Set<string>()
    const latest = events.filter((e) => !e.uid || (!seen.has(e.uid) && seen.add(e.uid)))
    return { events: latest.map(({ uid: _, ...e }) => ({ ...e, warning: e.level === 'warn' || e.level === 'error' || e.level === 'fatal' })), reasons }
  }
}
