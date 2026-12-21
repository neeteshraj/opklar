import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Post } from '../../../shared/di.ts'
import { MAX_PROFILE_BYTES } from '../../../shared/profile.ts'
import { Gatekeeper } from '../../lib/gatekeeper.ts'
import { IngestController } from '../../lib/ingest-controller.ts'
import { ProfileIngestService } from './service.ts'

/** The ingest key, however a Pyroscope SDK was told to send it: x-api-key, a bearer token, or basic auth's password. */
export function profileKey(req: FastifyRequest) {
  const header = req.headers['x-api-key']?.toString()
  if (header) return header
  const [scheme, value] = (req.headers.authorization ?? '').split(' ', 2)
  if (scheme?.toLowerCase() === 'bearer') return value
  if (scheme?.toLowerCase() === 'basic' && value) return Buffer.from(value, 'base64').toString().split(':').slice(1).join(':') || undefined
  return undefined
}

/**
 * Pyroscope's ingest API, so its SDKs (Go, Java, Python, Ruby, .NET, Node, Rust) send here when given this
 * server's address followed by /pyroscope: pprof, raw or as the multipart field "profile", or folded text.
 */
@Controller('/pyroscope', ProfileIngestService, Gatekeeper)
export class ProfileController extends IngestController<ProfileIngestService> {
  @Post('/ingest', { bodyLimit: MAX_PROFILE_BYTES })
  async ingest(req: FastifyRequest, reply: FastifyReply) {
    const q = req.query as Record<string, string | undefined>
    const result = await this.gate.admit(
      'http',
      profileKey(req),
      (project) => this.service.ingest(project, { name: q.name ?? '', from: q.from, until: q.until, format: q.format, contentType: req.headers['content-type'] ?? '', body: req.body as Buffer }),
      'profiles',
    )
    return reply.code(200).send(result)
  }
}
