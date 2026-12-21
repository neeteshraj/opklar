// A flame graph from stacks: each frame's total (itself and everything it called) and self, merged by path.
// Pure, so it is tested apart from the queries.

export type FlameNode = { name: string; total: number; self: number; children: FlameNode[] }

/** Nodes under this share of the whole are left out (their value still counts in their parent's total). */
const MIN_SHARE = 0.0005

export function flame(stacks: { stack: string[]; value: number }[]): FlameNode {
  const root: FlameNode = { name: 'all', total: 0, self: 0, children: [] }
  const index = new Map<FlameNode, Map<string, FlameNode>>()
  const child = (parent: FlameNode, name: string) => {
    let byName = index.get(parent)
    if (!byName) {
      byName = new Map()
      index.set(parent, byName)
    }
    let node = byName.get(name)
    if (!node) {
      node = { name, total: 0, self: 0, children: [] }
      byName.set(name, node)
      parent.children.push(node)
    }
    return node
  }
  for (const { stack, value } of stacks) {
    if (value <= 0) continue
    let node = root
    root.total += value
    for (const frame of stack) {
      node = child(node, frame)
      node.total += value
    }
    node.self += value
  }
  const min = root.total * MIN_SHARE
  const prune = (n: FlameNode) => {
    n.children = n.children.filter((c) => c.total >= min).sort((a, b) => b.total - a.total)
    n.children.forEach(prune)
  }
  prune(root)
  return root
}

/** A frame in two profiles: its total and self in the baseline and in the target. */
export type DiffNode = { name: string; total: number; self: number; base: number; baseSelf: number; children: DiffNode[] }

/**
 * Two profiles merged by path, to compare: each frame keeps its values from both. They are compared as shares of
 * each profile's whole, so a longer window or a busier hour does not read as a change.
 */
export function diffFlame(base: { stack: string[]; value: number }[], target: { stack: string[]; value: number }[]): DiffNode {
  const root: DiffNode = { name: 'all', total: 0, self: 0, base: 0, baseSelf: 0, children: [] }
  const index = new Map<DiffNode, Map<string, DiffNode>>()
  const child = (parent: DiffNode, name: string) => {
    let byName = index.get(parent)
    if (!byName) {
      byName = new Map()
      index.set(parent, byName)
    }
    let node = byName.get(name)
    if (!node) {
      node = { name, total: 0, self: 0, base: 0, baseSelf: 0, children: [] }
      byName.set(name, node)
      parent.children.push(node)
    }
    return node
  }
  const add = (stacks: { stack: string[]; value: number }[], total: 'total' | 'base', self: 'self' | 'baseSelf') => {
    for (const { stack, value } of stacks) {
      if (value <= 0) continue
      let node = root
      root[total] += value
      for (const frame of stack) {
        node = child(node, frame)
        node[total] += value
      }
      node[self] += value
    }
  }
  add(base, 'base', 'baseSelf')
  add(target, 'total', 'self')
  // A frame stays if it is visible in either profile.
  const [mt, mb] = [root.total * MIN_SHARE, root.base * MIN_SHARE]
  const prune = (n: DiffNode) => {
    n.children = n.children.filter((c) => c.total >= mt || c.base >= mb).sort((a, b) => b.total - a.total || b.base - a.base)
    n.children.forEach(prune)
  }
  prune(root)
  return root
}
