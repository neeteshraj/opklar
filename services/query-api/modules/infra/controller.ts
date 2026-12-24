import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { windowOf } from '../traces/schema.ts'
import { InfraService } from './service.ts'

/** Infrastructure: Kubernetes clusters, nodes, pods, deployments and namespaces, from the collector's metrics. */
@Controller('/v1/infra', InfraService)
export class InfraController extends BaseController<InfraService> {
  @Get('/kubernetes')
  kubernetes(req: FastifyRequest) {
    return this.service.kubernetes(req.project, this.parse(windowOf(24 * 7), req.query))
  }

  @Get('/kubernetes/nodes/:node')
  node(req: FastifyRequest<{ Params: { node: string } }>) {
    const { cluster, ...window } = req.query as Record<string, string>
    return this.service.node(req.project, req.params.node, this.parse(windowOf(24 * 7), window), cluster)
  }

  @Get('/kubernetes/pods/:namespace/:pod')
  pod(req: FastifyRequest<{ Params: { namespace: string; pod: string } }>) {
    const { cluster, ...window } = req.query as Record<string, string>
    return this.service.pod(req.project, req.params.namespace, req.params.pod, this.parse(windowOf(24 * 7), window), cluster)
  }

  @Get('/kubernetes/events')
  events(req: FastifyRequest) {
    const { kind, name, namespace, warnings, ...window } = req.query as Record<string, string>
    return this.service.events(req.project, this.parse(windowOf(24 * 7), window), { kind, name, namespace, warnings: warnings === 'true' })
  }

  @Get('/hosts')
  hosts(req: FastifyRequest) {
    return this.service.hosts(req.project, this.parse(windowOf(24 * 7), req.query))
  }

  @Get('/hosts/:host')
  host(req: FastifyRequest<{ Params: { host: string } }>) {
    return this.service.host(req.project, req.params.host, this.parse(windowOf(24 * 7), req.query))
  }
}
