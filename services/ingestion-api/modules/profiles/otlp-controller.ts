import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import type { OtlpProfilesRequest } from '../../../shared/profile.ts'
import { IngestError } from '../../lib/errors.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { decodeOtlp, respondOtlp } from '../../lib/otlp-http.ts'
import { Rpc } from '../../lib/rpc.ts'
import { decodeProfiles, encodeProfilesResponse } from './otlp.ts'
import { ProfileIngestService } from './service.ts'

/** The development version of OTLP profiles read here; a client on a later one must say so, and is refused. */
function checkVersion(v: string | string[] | undefined) {
  if (v === undefined) return
  if (Array.isArray(v) || v.trim() !== '1') throw new IngestError(400, `OTLP-Profiles-Development-Version ${String(v)} is not supported: this server reads version 1`)
}

/** OpenTelemetry profiles (still a development signal), from the Collector or the eBPF profiler. */
@Controller('/v1development/profiles', ProfileIngestService, Gatekeeper)
export class OtlpProfileController extends IngestController<ProfileIngestService> {
  @Post('', { bodyLimit: 16 * 1024 * 1024 })
  async http(req: FastifyRequest, reply: FastifyReply) {
    checkVersion(req.headers['otlp-profiles-development-version'])
    const request = decodeOtlp(req, decodeProfiles, 'ExportProfilesServiceRequest') as OtlpProfilesRequest
    await this.gate.admit('otlp_http', req.headers['x-api-key']?.toString(), (project) => this.service.ingestOtlp(project, request), 'profiles')
    return respondOtlp(req, reply, {}, encodeProfilesResponse)
  }

  @Rpc('opentelemetry.proto.collector.profiles.v1development.ProfilesService', 'export')
  async grpc(request: unknown, apiKey: string | undefined) {
    await this.gate.admit('otlp_grpc', apiKey, (project) => this.service.ingestOtlp(project, request as OtlpProfilesRequest), 'profiles')
    return {}
  }
}
