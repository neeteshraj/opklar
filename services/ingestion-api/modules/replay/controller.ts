import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import { MAX_CHUNK_BYTES } from '../../../shared/replay.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { ReplayIngestService } from './service.ts'

/** Session replay from web pages, with an ingest key: one gzipped chunk per request. */
@Controller('/v1/replay', ReplayIngestService, Gatekeeper)
export class ReplayController extends IngestController<ReplayIngestService> {
  @Post('', { bodyLimit: MAX_CHUNK_BYTES })
  async chunk(req: FastifyRequest, reply: FastifyReply) {
    const result = await this.gate.admit('http', req.headers['x-api-key']?.toString(), (project) => this.service.ingest(project, req.body, req.headers['user-agent'] ?? ''))
    return reply.code(202).send(result)
  }
}
