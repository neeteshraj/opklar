import type { FastifyReply, FastifyRequest } from 'fastify'
import { IngestError } from './errors.ts'

// OTLP/HTTP sends protobuf or JSON to the same path; each route decodes its own message type.
export const isProtobuf = (req: FastifyRequest) => String(req.headers['content-type'] ?? '').startsWith('application/x-protobuf')

/** The request body as an OTLP request: decoded from protobuf, or the parsed JSON as it is. */
export function decodeOtlp(req: FastifyRequest, decode: (body: Buffer) => unknown, message: string) {
  if (!isProtobuf(req)) return req.body ?? {}
  try {
    return decode(req.body as Buffer)
  } catch {
    throw new IngestError(400, `body is not an OTLP ${message}`)
  }
}

/** Answers in the encoding the client used. */
export const respondOtlp = (req: FastifyRequest, reply: FastifyReply, result: unknown, encode: (response: unknown) => Buffer) =>
  isProtobuf(req) ? reply.type('application/x-protobuf').send(encode(result)) : reply.send(result)
