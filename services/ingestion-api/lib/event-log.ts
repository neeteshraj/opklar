import type { KafkaJS } from '@confluentinc/kafka-javascript'
import { Repository } from '../../shared/di.ts'
import { PRODUCER } from '../../shared/tokens.ts'
import { IngestError } from './errors.ts'

export type Message = { key: string; value: string; headers?: Record<string, string> }

/** Kafka, where everything received is written before it is acknowledged. */
@Repository(PRODUCER)
export class EventLog {
  private readonly producer: KafkaJS.Producer

  constructor(producer: KafkaJS.Producer) {
    this.producer = producer
  }

  /** Resolves once every replica has the messages (acks=all); a failure asks the client to retry. */
  async send(topic: string, messages: Message[]) {
    try {
      await this.producer.send({ topic, messages })
    } catch (err) {
      throw new IngestError(503, 'event log unavailable, retry the request', err)
    }
  }
}
