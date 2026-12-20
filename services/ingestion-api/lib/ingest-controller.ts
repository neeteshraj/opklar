import { BaseController } from '../../shared/layers.ts'
import type { Gatekeeper } from './gatekeeper.ts'

/** A controller of the ingestion API: its handlers run through the gatekeeper, then its service. */
export abstract class IngestController<S extends object> extends BaseController<S> {
  protected readonly gate: Gatekeeper

  constructor(service: S, gate: Gatekeeper) {
    super(service)
    this.gate = gate
  }
}
