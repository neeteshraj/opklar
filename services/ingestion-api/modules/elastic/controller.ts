import type { FastifyRequest } from 'fastify'
import { Controller, Get, Post } from '../../../shared/di.ts'
import { IngestError } from '../../lib/errors.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { LogIngestService } from '../logs/service.ts'
import { bulkToOtlp, keyFrom } from './bulk.ts'

// What Elasticsearch answers to the probes shippers make on start-up: they check the version, then send.
const INFO = {
  name: 'opklar',
  cluster_name: 'opklar',
  version: { number: '8.11.0', build_flavor: 'default', lucene_version: '9.8.0', minimum_wire_compatibility_version: '7.17.0', minimum_index_compatibility_version: '7.0.0' },
  tagline: 'Opklar accepts Elasticsearch _bulk requests for logs',
}

/**
 * The Elasticsearch _bulk API, for log shippers that speak it: point Filebeat, Logstash, Vector or Fluent
 * Bit's es output at the ingestion port and send as they do now. Documents are stored as logs.
 */
@Controller('', LogIngestService, Gatekeeper)
export class ElasticController extends IngestController<LogIngestService> {
  @Get('/')
  info() {
    return INFO
  }

  @Get('/_license')
  license() {
    return { license: { status: 'active', type: 'basic', uid: 'opklar' } }
  }

  @Post('/_bulk')
  bulk(req: FastifyRequest) {
    return this.ingest(req, undefined)
  }

  @Post('/:index/_bulk')
  bulkTo(req: FastifyRequest<{ Params: { index: string } }>) {
    return this.ingest(req, req.params.index)
  }

  private async ingest(req: FastifyRequest, index: string | undefined) {
    if (typeof req.body !== 'string') throw new IngestError(400, 'a _bulk body is NDJSON: an action line, then a document line')
    const started = Date.now()
    const { request, items } = bulkToOtlp(req.body, index)
    if (request.resourceLogs.length) await this.gate.admit('elastic_bulk', keyFrom(req.headers), (project) => this.service.ingest(project, request, 'elastic_bulk'))
    else await this.gate.admit('elastic_bulk', keyFrom(req.headers), async () => ({}))
    return { took: Date.now() - started, errors: items.some((i) => i.index.status >= 300), items }
  }
}
