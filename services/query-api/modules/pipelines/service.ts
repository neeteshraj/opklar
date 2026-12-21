import { applyPipelines, matches, type PipelineSpec } from '../../../shared/log-pipeline.ts'
import type { LogRow } from '../../../shared/log.ts'
import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { PipelineRepository } from './repository.ts'

/** What a preview shows of a record: enough to see what the pipeline changed. */
const shown = (r: LogRow) => ({ time: r.timestamp, service: r.service, level: r.level, body: r.body, attributes: r.attributes })

@Service(PipelineRepository)
export class PipelineService extends BaseService<PipelineRepository> {
  async list(project: string) {
    return (await this.repo.list(project)).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
  }

  async create(project: string, spec: PipelineSpec) {
    const id = crypto.randomUUID()
    // New pipelines run after the existing ones unless placed.
    const position = spec.position || (await this.repo.list(project)).reduce((m, p) => Math.max(m, p.position + 1), 0)
    await this.repo.save(project, id, { ...spec, position })
    return { id, ...spec, position }
  }

  async update(project: string, id: string, spec: PipelineSpec) {
    await this.find(project, id)
    await this.repo.save(project, id, spec)
    return { id, ...spec }
  }

  async remove(project: string, id: string) {
    const { id: _, ...spec } = await this.find(project, id)
    await this.repo.save(project, id, spec, true)
  }

  /**
   * Runs a pipeline, saved or not, on up to 20 recent logs it matches, and shows each before and after.
   * The logs were stored after the pipelines saved at the time, so this shows the change on top of those.
   */
  async preview(project: string, spec: PipelineSpec) {
    const recent = await this.repo.recent(project, spec.filter.services, 2000)
    const picked = recent.filter((r) => matches(r, spec.filter)).slice(0, 20)
    return {
      scanned: recent.length,
      samples: picked.map((r) => {
        const before = shown({ ...r, attributes: { ...r.attributes } })
        const [after] = applyPipelines([r], [{ ...spec, enabled: true, id: 'preview' }])
        return { before, after: after ? shown(after) : null }
      }),
    }
  }

  private async find(project: string, id: string) {
    const p = (await this.repo.list(project)).find((x) => x.id === id)
    if (!p) throw fail(404, 'no pipeline with this id')
    return p
  }
}
