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
