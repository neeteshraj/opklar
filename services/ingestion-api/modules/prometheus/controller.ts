import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import { IngestError } from '../../lib/errors.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { keyFrom } from '../elastic/bulk.ts'
import { MetricIngestService } from '../metrics/service.ts'
import { decodeWrite, writeToOtlp } from './remote-write.ts'

/**
 * Prometheus remote-write, at its usual path: Prometheus, Grafana Agent or any remote-write sender can push
 * metrics here. The key goes in a header, a bearer token or a basic-auth password.
 */
@Controller('/api/v1/write', MetricIngestService, Gatekeeper)
export class PrometheusController extends IngestController<MetricIngestService> {
  @Post()
  async write(req: FastifyRequest, reply: FastifyReply) {
    if (!Buffer.isBuffer(req.body)) throw new IngestError(400, 'remote-write sends snappy-compressed protobuf (content-type application/x-protobuf)')
    let series: ReturnType<typeof decodeWrite>
    try {
      series = decodeWrite(req.body)
    } catch {
      throw new IngestError(400, 'the body is not a snappy-compressed remote-write WriteRequest')
    }
    const { request, points } = writeToOtlp(series)
    await this.gate.admit('prometheus_remote_write', keyFrom(req.headers), (project) => (points ? this.service.ingest(project, request, 'prometheus_remote_write') : Promise.resolve({})))
    return reply.code(204).send()
  }
}
