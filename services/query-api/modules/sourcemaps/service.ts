import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { mapName, parseFrames, symbolicate, TraceMap } from '../../lib/symbolicate.ts'
import { Service } from '../../../shared/di.ts'
import { SourceMapRepository } from './repository.ts'

/** Parsed maps, newest used last: parsing a large map costs more than reading it. */
const parsed = new Map<string, TraceMap>()
const CACHE = 30

@Service(SourceMapRepository)
export class SourceMapService extends BaseService<SourceMapRepository> {
  async upload(project: string, release: string, file: string, body: unknown) {
    const map = body as { version?: unknown; mappings?: unknown; sources?: unknown }
    if (map?.version !== 3 || typeof map.mappings !== 'string' || !Array.isArray(map.sources)) throw fail(400, 'not a source map: expected version 3 with sources and mappings')
    const text = JSON.stringify(body)
    await this.repo.save(project, release, file, text)
    parsed.delete(`${project}\u0000${release}\u0000${file}`)
    return { release, file, bytes: Buffer.byteLength(text), sources: map.sources.length }
  }

  /** Releases, newest first, with their files. */
  async list(project: string) {
    const rows = await this.repo.list(project)
    const releases = new Map<string, { release: string; uploaded_at: string; files: { file: string; bytes: number }[] }>()
    for (const r of rows) {
      const entry = releases.get(r.release) ?? { release: r.release, uploaded_at: r.uploaded_at, files: [] }
      entry.files.push({ file: r.file, bytes: Number(r.bytes) })
      releases.set(r.release, entry)
    }
    return [...releases.values()]
  }

  async remove(project: string, release: string) {
    const files = (await this.repo.list(project)).filter((r) => r.release === release)
    if (!files.length) throw fail(404, 'no source maps for this release')
    await Promise.all(files.map((f) => this.repo.save(project, release, f.file, '', true)))
    for (const f of files) parsed.delete(`${project}\u0000${release}\u0000${f.file}`)
  }

  /** A stack trace's frames, mapped back to source with the release's maps where there are any. */
  async resolve(project: string, release: string, stack: string) {
    const wanted = [...new Set(parseFrames(stack).map((f) => mapName(f.url)))].slice(0, 50)
    const maps = new Map<string, TraceMap>()
    const missing = wanted.filter((file) => {
      const hit = parsed.get(`${project}\u0000${release}\u0000${file}`)
      if (hit) maps.set(file, hit)
      return !hit
    })
    if (missing.length && release) {
      for (const row of await this.repo.maps(project, release, missing)) {
        try {
          const map = new TraceMap(row.map)
          maps.set(row.file, map)
          parsed.set(`${project}\u0000${release}\u0000${row.file}`, map)
          if (parsed.size > CACHE) parsed.delete(parsed.keys().next().value!)
        } catch {
          // A map that no longer parses resolves nothing; the frame stays minified.
        }
      }
    }
    const frames = symbolicate(stack, maps)
    return { release, frames, resolved: frames.filter((f) => f.original).length, missing_maps: [...new Set(frames.filter((f) => !maps.has(f.map)).map((f) => f.map))] }
  }
}
