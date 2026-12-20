import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { decodeOtlp, respondOtlp } from '../../lib/otlp-http.ts'
import { Rpc } from '../../lib/rpc.ts'
import { decodeRequest, encodeResponse } from './otlp.ts'
import { LogIngestService } from './service.ts'

/** OTLP logs over HTTP (protobuf or JSON) and gRPC: the endpoint an OpenTelemetry Collector exports to. */
@Controller('/v1/logs', LogIngestService, Gatekeeper)
export class LogController extends IngestController<LogIngestService> {
  @Post()
  async http(req: FastifyRequest, reply: FastifyReply) {
    const request = decodeOtlp(req, decodeRequest, 'ExportLogsServiceRequest')
    const result = await this.gate.admit('otlp_http', req.headers['x-api-key']?.toString(), (project) => this.service.ingest(project, request, 'otlp_http'))
    return respondOtlp(req, reply, result, encodeResponse)
  }

  @Rpc('opentelemetry.proto.collector.logs.v1.LogsService', 'export')
  grpc(request: unknown, apiKey: string | undefined) {
    return this.gate.admit('otlp_grpc', apiKey, (project) => this.service.ingest(project, request, 'otlp_grpc'))
  }
}
