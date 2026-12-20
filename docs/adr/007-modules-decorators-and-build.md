# 007: Class-based modules with decorators, and a build step

**Status:** accepted.

## Context

The query API grew one file per area (traces, logs, metrics, alerts...), each mixing HTTP handling, SQL and business rules, with helpers copied between files. Alert evaluation needed the metric query, which lived inside a route handler.

Services ran as TypeScript directly in Node, which only strips types. That rules out decorators: they are runtime syntax, not types, and Node 26 does not support them yet.

## Decision

- **Modules by domain**, under `services/<service>/modules/<domain>/`, in every service, each with the same layers:
  - `repository.ts`: data access only, the SQL (and Redis where a module keeps state there). Extends `BaseRepository`.
  - `service.ts`: the module's rules, combined from one or more repositories. Extends `BaseService`.
  - `controller.ts`: the module's entry points, as decorated methods. Each validates its input, calls the service and shapes the response. Extends `BaseController` (or `IngestController`, which adds the ingestion API's gatekeeper). In the stream worker, `consumer.ts` plays this part for Kafka.
  - `schema.ts`: zod schemas and the types derived from them.
- **Standard (TC39) decorators**, defined in `services/shared/di.ts`, with no framework:
  - `@Controller(prefix, ...deps)`, with `@Get`, `@Post`, `@Put` and `@Delete` on its methods (HTTP).
  - `@Rpc(service, method)` on the ingestion API's controllers (gRPC), next to their HTTP routes.
  - `@Consumer(...deps)` with `@Subscribe(topic, group)` in the stream worker (Kafka). Each subscription gets its own consumer group, batching and tracing.
  - `@Service(...deps)` and `@Repository(...deps)`.
  - The `deps` are the constructor's arguments, in order: classes, or tokens for values such as `DB`, `REDIS` and `PRODUCER` (`services/shared/tokens.ts`).
  - A small `Container` builds each class once and shares it. `mount`, `mountRpcs` and `startConsumers` register the entry points.
- **Shared base classes:** `BaseService` and `BaseController` in `services/shared/layers.ts`. Each service adds its own where it shares something: the query API's `BaseRepository` (ClickHouse), the ingestion API's `IngestController` (authentication and timing), and the stream worker's abstract `SignalProcessor` (parsing, retries, dead letters and halving batches around a bad row, with each signal supplying `parse`, `prepare` and `insert`).
- **Configuration is read once**, in `main.ts`, and passed in. Modules do not read `process.env`.
- **A build step.** `npm run build` compiles `services/` to `dist/services/` with `tsc`, targeting ES2024 so decorators are compiled. Docker, compose, the Helm chart, the Makefile and the unit tests run the compiled JavaScript, with source maps so stack traces show TypeScript lines. End-to-end tests, the demo and the examples still run as TypeScript, since they use no decorators.

## Consequences

- **Adding an endpoint:** a method with a route, `@Rpc` or `@Subscribe` decorator on the module's controller or consumer. **Adding a module:** its files and one line in the service's list of controllers or consumers.
- **Decorators cost requests nothing.** They run once, when a class is defined, and only record metadata; routes are registered at startup. The 10,000 events/s benchmark gave the same latency before and after the change: REST p50 6.9 ms before, 6.8 ms after.
- Some services only pass calls through to their repository (catalog, logs). That is the cost of every module having the same shape.
- Decorator dependencies are not type-checked against constructor parameters. A mismatch fails when the container builds the class, at startup, which the end-to-end tests cover.
- Constructor parameter properties (`constructor(private x: X)`) are still not used. The TypeScript run directly elsewhere (tests, demo) is type-stripped, and `erasableSyntaxOnly` stays on for one rule everywhere.
- We do not adopt NestJS: its decorators predate the standard and rely on runtime type metadata. Fastify, explicit dependency lists and about 100 lines of our own code cover what we need.

## Addendum: acknowledgement latency

Most of the ingestion API's latency was the Kafka producer waiting up to 5 ms (`linger.ms`) to fill a batch before sending. It now waits 1 ms (`KAFKA_LINGER_MS`). Every acknowledgement still waits for every replica (`acks=all`), so an acknowledged batch is never lost.

At 10,000 events/s over 30 s:

- REST p50 went from 6.9 ms to 2.6 ms, and p99 from 9.9 ms to 5.1 ms.
- gRPC p50 went from 8.0 ms to 4.0 ms, and p99 from 13 ms to 8 ms.

At 18,000 events/s the REST p50 stayed at 2.6 ms, with p99 at 24 ms. In every run, every accepted event was stored.

In the stream worker, spans and the exceptions derived from them are now inserted together rather than one after the other, and the same for logs.
