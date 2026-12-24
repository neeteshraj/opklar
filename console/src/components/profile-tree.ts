// A profile as a tree of calls, and what can be read off it. Without React, so that it is tested by itself.

/** A function at one place in the calls: with all it called, and by itself. `base` is the same before, where two periods are compared. */
export type Frame = { name: string; total: number; self: number; base?: number; baseSelf?: number; children: Frame[] }
/** A function wherever it was called from, added up. */
export type Fn = { name: string; total: number; self: number; base: number; baseSelf: number }

/** The name of a function without the folders or packages before it, which Go, Java and native code spell out. "chi/v5.Mux" stays whole. */
export const shortName = (name: string) => name.replace(/^\/?(?:[\w.@~$-]+\/)*?(?=(?:[\w.@~$-]+\/v\d+\.)?[^/[]*(?:\[|$))/, '')

/** Every function of a profile. One that calls itself counts once. */
export function functionsOf(root: Frame): Fn[] {
  const by = new Map<string, Fn>()
  const walk = (n: Frame, above: Set<string>) => {
    const f = by.get(n.name) ?? { name: n.name, total: 0, self: 0, base: 0, baseSelf: 0 }
    by.set(n.name, f)
    f.self += n.self
    f.baseSelf += n.baseSelf ?? 0
    const first = !above.has(n.name)
    if (first) {
      f.total += n.total
      f.base += n.base ?? 0
      above.add(n.name)
    }
    for (const c of n.children) walk(c, above)
    if (first) above.delete(n.name)
  }
  for (const c of root.children) walk(c, new Set())
  return [...by.values()]
}

/** The functions that stand out by themselves: a tenth of everything or more, and at least half as much as the first of them. */
export function heaviest(fns: Fn[], whole: number) {
  const most = fns.reduce((n, f) => Math.max(n, f.self), 0)
  return new Set(fns.filter((f) => f.self >= whole / 10 && f.self >= most / 2).map((f) => f.name))
}

/** The frames that lead to one of these functions, and those themselves. */
export function leadingTo(root: Frame, names: Set<string>) {
  const way = new Set<Frame>()
  const walk = (n: Frame): boolean => {
    const leads = n.children.map(walk).some(Boolean) || (names.has(n.name) && n.self > 0)
    if (leads) way.add(n)
    return leads
  }
  walk(root)
  return way
}

/** How much of `n` is spent under functions with this in their name. One inside another counts once. */
export const under = (n: Frame, needle: string): number => (n.name.toLowerCase().includes(needle) ? n.total : n.children.reduce((sum, c) => sum + under(c, needle), 0))

/** The frames from the whole down to where one zoomed in, or as far as this profile still has them. */
export function follow(root: Frame, path: string[]) {
  const way = [root]
  for (const name of path) {
    const next = way.at(-1)!.children.find((c) => c.name === name)
    if (!next) break
    way.push(next)
  }
  return way
}

/** Where a frame is drawn: how far from the left and how wide, in parts of the graph. Its row is the length of its path. */
export type Placed = { frame: Frame; path: string[]; x: number; w: number }
/** Narrower than this part of the graph, a frame is not drawn. */
const LEAST = 0.002

/** The last frame of `way` over the whole width with all it calls under it, and above it the way there. */
export function layout(way: Frame[]): Placed[] {
  const focus = way.at(-1)!
  const out = way.map((frame, i): Placed => ({ frame, path: way.slice(1, i + 1).map((n) => n.name), x: 0, w: 1 }))
  const walk = (n: Frame, path: string[], from: number) => {
    let x = from
    for (const c of n.children) {
      const w = c.total / focus.total
      const place = { frame: c, path: [...path, c.name], x, w }
      if (w >= LEAST) {
        out.push(place)
        walk(c, place.path, x)
      }
      x += w
    }
  }
  walk(focus, out.at(-1)!.path, 0)
  return out
}
