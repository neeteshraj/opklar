/** A refusal the client is told about: HTTP status, mapped to a gRPC code for gRPC callers. */
export class IngestError extends Error {
  status: 400 | 401 | 429 | 503
  constructor(status: IngestError['status'], message: string, cause?: unknown) {
    super(message, { cause })
    this.status = status
  }
}
