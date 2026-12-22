import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { MapCache } from '../../../shared/symbolicate.ts'
import { SourceMapRepository } from './repository.ts'

@Service(SourceMapRepository)
export class SourceMapService extends BaseService<SourceMapRepository> {
  private readonly maps = new MapCache((project, release, files) => this.repo.maps(project, release, files))

  async upload(project: string, release: string, file: string, body: unknown) {
    const map = body as { version?: unknown; mappings?: unknown; sources?: unknown }
    if (map?.version !== 3 || typeof map.mappings !== 'string' || !Array.isArray(map.sources)) throw fail(400, 'not a source map: expected version 3 with sources and mappings')
    const text = JSON.stringify(body)
    await this.repo.save(project, release, file, text)
    this.maps.forget(project, release, file)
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
    for (const f of files) this.maps.forget(project, release, f.file)
  }

  /** A stack trace's frames, mapped back to source with the release's maps where there are any. */
  async resolve(project: string, release: string, stack: string) {
    const { frames, missing } = await this.maps.resolve(project, release, stack)
    return { release, frames, resolved: frames.filter((f) => f.original).length, missing_maps: missing }
  }
}
