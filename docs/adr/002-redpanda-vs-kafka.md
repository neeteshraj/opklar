# 002: Redpanda over Apache Kafka

**Status:** accepted

## Context

Ingestion must keep working while ClickHouse is down, so a durable log sits between them. The whole stack must also start on a laptop with one command.

## Decision

Run Redpanda, and use only the standard Kafka protocol. It is a single process with no JVM, starts in seconds, and exports consumer lag to Prometheus itself.

The client is `@confluentinc/kafka-javascript` (librdkafka). KafkaJS is no longer maintained.

## Consequences

- Any Kafka-compatible broker works: change `KAFKA_BROKERS`.
- Redpanda is licensed under the BSL, not an OSI-approved licence. That is fine for self-hosting, but not for reselling it as a service.
- The Compose file for development runs one broker in `dev-container` mode, which skips fsync. **Acknowledged events can be lost if the host crashes.** The one in `deploy/` does not use that mode, but it is still one copy on one disk. Production needs three brokers, replication factor 3 and production mode.
