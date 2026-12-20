import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { decodeOtlp, respondOtlp } from '../../lib/otlp-http.ts'
import { Rpc } from '../../lib/rpc.ts'
import { decodeMetrics, encodeMetricsResponse } from './otlp.ts'
import { MetricIngestService } from './service.ts'

@Controller('/v1/metrics', MetricIngestService, Gatekeeper)
export class MetricController extends IngestController<MetricIngestService> {
  @Post()
  async http(req: FastifyRequest, reply: FastifyReply) {
    const request = decodeOtlp(req, decodeMetrics, 'ExportMetricsServiceRequest')
    const result = await this.gate.admit('otlp_http', req.headers['x-api-key']?.toString(), (project) => this.service.ingest(project, request, 'otlp_http'))
    return respondOtlp(req, reply, result, encodeMetricsResponse)
  }

  @Rpc('opentelemetry.proto.collector.metrics.v1.MetricsService', 'export')
  grpc(request: unknown, apiKey: string | undefined) {
    return this.gate.admit('otlp_grpc', apiKey, (project) => this.service.ingest(project, request, 'otlp_grpc'))
  }
}
