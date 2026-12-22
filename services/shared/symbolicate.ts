// Minified JavaScript stack frames, mapped back to the source they were built from with the release's source maps.
import { originalPositionFor, sourceContentFor, TraceMap } from '@jridgewell/trace-mapping'

export type Frame = { raw: string; fn: string; url: string; line: number; column: number }
export type Resolved = Frame & {
  /** The original name of the function this frame is in, when the maps say. */
  function: string | null
  /** The file the map is stored under: the script's name plus .map. */
  map: string
  original: { source: string; line: number; column: number; name: string | null; context: { first: number; lines: string[] } | null } | null
}

// Chrome, Edge and Node: "    at fn (https://x/app.js:1:2)" or "    at https://x/app.js:1:2".
const V8 = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/
// Firefox and Safari: "fn@https://x/app.js:1:2", or "@https://x/app.js:1:2".
const GECKO = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/

/** The frames of a JavaScript stack trace that point at a script with a line and column. */
export function parseFrames(stack: string): Frame[] {
  const out: Frame[] = []
  for (const raw of stack.split('\n')) {
    const m = V8.exec(raw) ?? GECKO.exec(raw)
    // Scripts only: a .js file or a URL. Runtime frames (node:internal/..., native code) have no map.
    if (!m || !/\.[mc]?js(?:[?#].*)?$|:\/\//.test(m[2]!)) continue
    out.push({ raw: raw.trim(), fn: m[1] ?? '', url: m[2]!, line: Number(m[3]), column: Number(m[4]) })
  }
  return out
}

/** The name a script's map is uploaded under: its file name, without the path or query, plus .map. */
export const mapName = (url: string) => `${url.split(/[?#]/)[0]!.split('/').pop()}.map`

/** Lines around the original line, for reading the code where it failed. */
function context(map: TraceMap, source: string, line: number) {
  const text = sourceContentFor(map, source)
  if (!text) return null
  const lines = text.split('\n')
  const first = Math.max(1, line - 3)
  return { first, lines: lines.slice(first - 1, line + 2).map((l) => l.slice(0, 300)) }
}

/**
 * Resolves each frame through the map named after its script, when there is one. A frame without a map, or a
 * position the map does not cover, keeps `original: null`.
 */
export function symbolicate(stack: string, maps: Map<string, TraceMap>): Resolved[] {
  const frames = parseFrames(stack).map((f): Omit<Resolved, 'function'> => {
    const name = mapName(f.url)
    const map = maps.get(name)
    if (!map) return { ...f, map: name, original: null }
    // Stack columns count from 1; the map's from 0.
    const pos = originalPositionFor(map, { line: f.line, column: Math.max(0, f.column - 1) })
    if (pos.source === null || pos.line === null) return { ...f, map: name, original: null }
    return { ...f, map: name, original: { source: pos.source, line: pos.line, column: (pos.column ?? 0) + 1, name: pos.name, context: context(map, pos.source, pos.line) } }
  })
  // A map names the token at a position: in a call, the function called. So the function a frame is in is
  // named at its caller's position, the next frame down.
  return frames.map((f, i) => ({ ...f, function: frames[i + 1]?.original?.name ?? null }))
}


type Loaded = { map: TraceMap | null; size: number; at: number }
/** Kept parsed, by the length of their text: a large map costs more to parse than to read. */
const MAX_KEPT = 64_000_000
const FRESH_MS = 10 * 60_000
/** A map not there yet is asked for again sooner: it may be uploaded at any moment. */
const MISSING_MS = 30_000

/** Source maps read from where they are stored and kept parsed, the last ones used. */
export class MapCache {
  private readonly kept = new Map<string, Loaded>()
  private readonly load: (project: string, release: string, files: string[]) => Promise<{ file: string; map: string }[]>

  constructor(load: MapCache['load']) {
    this.load = load
  }

  private key = (project: string, release: string, file: string) => `${project}\0${release}\0${file}`

  forget(project: string, release: string, file: string) {
    this.kept.delete(this.key(project, release, file))
  }

  /** The release's maps for the scripts in a stack, those there are. */
  private async mapsFor(project: string, release: string, stack: string) {
    const maps = new Map<string, TraceMap>()
    if (!release) return maps
    const missing: string[] = []
    for (const file of [...new Set(parseFrames(stack).map((f) => mapName(f.url)))].slice(0, 50)) {
      const key = this.key(project, release, file)
      const hit = this.kept.get(key)
      if (!hit || Date.now() - hit.at > (hit.map ? FRESH_MS : MISSING_MS)) {
        missing.push(file)
        continue
      }
      // Used again: the last to go.
      this.kept.delete(key)
      this.kept.set(key, hit)
      if (hit.map) maps.set(file, hit.map)
    }
    if (!missing.length) return maps
    const rows = new Map((await this.load(project, release, missing)).map((r) => [r.file, r.map]))
    for (const file of missing) {
      const text = rows.get(file)
      let map: TraceMap | null = null
      try {
        if (text) map = new TraceMap(text)
      } catch {
        // A map that no longer parses resolves nothing; the frame stays minified.
      }
      if (map) maps.set(file, map)
      const key = this.key(project, release, file)
      this.kept.delete(key)
      this.kept.set(key, { map, size: 100 + (text?.length ?? 0), at: Date.now() })
    }
    let size = [...this.kept.values()].reduce((n, l) => n + l.size, 0)
    for (const [key, l] of this.kept) {
      if (size <= MAX_KEPT) break
      this.kept.delete(key)
      size -= l.size
    }
    return maps
  }

  async resolve(project: string, release: string, stack: string) {
    const maps = await this.mapsFor(project, release, stack)
    const frames = symbolicate(stack, maps)
    return { frames, missing: [...new Set(frames.filter((f) => !maps.has(f.map)).map((f) => f.map))] }
  }
}

export { TraceMap }
