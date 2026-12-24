import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { Rpc } from '../../lib/rpc.ts'
import { fromProto, type PbRequest } from './proto.ts'
import { EventIngestService } from './service.ts'

@Controller('/v1/events', EventIngestService, Gatekeeper)
export class EventController extends IngestController<EventIngestService> {
  /** 202 when anything was kept (or was already), 400 when every event was rejected. */
  @Post('/batch')
  async batch(req: FastifyRequest, reply: FastifyReply) {
    const result = await this.gate.admit('http', req.headers['x-api-key']?.toString(), (project) => this.service.ingest(project, req.body, 'http'))
    return reply.code(result.accepted + result.duplicates > 0 ? 202 : 400).send(result)
  }

  @Rpc('opklar.v1.Opklar', 'ingestBatch')
  @Rpc('oriel.v1.Oriel', 'ingestBatch')
  grpcBatch(request: unknown, apiKey: string | undefined) {
    return this.gate.admit('grpc', apiKey, (project) => this.service.ingest(project, fromProto(request as PbRequest), 'grpc'))
  }
}
