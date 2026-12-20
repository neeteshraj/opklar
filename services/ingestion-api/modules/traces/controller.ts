import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { decodeOtlp, respondOtlp } from '../../lib/otlp-http.ts'
import { Rpc } from '../../lib/rpc.ts'
import { decodeTraces, encodeTracesResponse } from './otlp.ts'
import { SpanIngestService } from './service.ts'

@Controller('/v1/traces', SpanIngestService, Gatekeeper)
export class TraceController extends IngestController<SpanIngestService> {
  @Post()
  async http(req: FastifyRequest, reply: FastifyReply) {
    const request = decodeOtlp(req, decodeTraces, 'ExportTraceServiceRequest')
    const result = await this.gate.admit('otlp_http', req.headers['x-api-key']?.toString(), (project) => this.service.ingest(project, request, 'otlp_http'), 'traces')
    return respondOtlp(req, reply, result, encodeTracesResponse)
  }

  @Rpc('opentelemetry.proto.collector.trace.v1.TraceService', 'export')
  grpc(request: unknown, apiKey: string | undefined) {
    return this.gate.admit('otlp_grpc', apiKey, (project) => this.service.ingest(project, request, 'otlp_grpc'), 'traces')
  }
}
