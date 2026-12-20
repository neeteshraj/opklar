# 009: Stay on Node for the services, for now

## Status

Accepted, December 2026. Revisit when one of the triggers below is met.

## Context

The services (ingestion API, stream worker, query API) are TypeScript on Node. Porting the hot path to Go or Rust, or going polyglot, was proposed for efficiency. Oriel already works with any language on the client side: applications send OpenTelemetry (OTLP over HTTP or gRPC) or the documented event API, so the language of the services does not limit who can use it.

## Measurements

One minute at 10,000 events/s over REST, in batches of 50, on the `docker-compose.yml` stack (Apple M5 Pro, Docker with 15 CPUs, k6 on the same machine). CPU is the average of eight `docker stats` samples during the load.

| Container | CPU (cores) | Memory |
| --- | --- | --- |
| ClickHouse | 0.64 | 1.6 GiB |
| ingestion-api (Node) | 0.32 | 324 MiB |
| stream-worker (Node) | 0.30 | 560 MiB |
| Redpanda | 0.14 | 748 MiB |
| query-api (Node) | 0.03 | 149 MiB |

Acknowledgement latency was 2.8 ms p50, 4.6 ms p95 and 9.5 ms p99, with no failed batches. The 5-minute benchmark in the README agrees (p99 7.1 ms). Every batch is written to all Kafka replicas before it is acknowledged, so the broker round trip is most of that latency.

## Decision

Keep the services on Node.

- The Node services use about 0.6 of a core for 10,000 events/s together. A Go or Rust ingestion path might save 0.2 to 0.4 of a core at this rate. That is small next to ClickHouse, which uses more than both together and is where storage and query cost really sits.
- Latency is dominated by the replicated Kafka write, which a faster language does not remove.
- One language across the services shares the event, span and log schemas, the validation and the decorators (ADR 007). A port would duplicate them and need contract tests across languages to keep them in agreement.

## Triggers to revisit

Port only the component that crosses one of these, measured with `make bench`, starting with the ingestion API. It has the clearest boundary: HTTP and gRPC in, Kafka out.

- The ingestion API needs more than one core per 20,000 events/s.
- Ingestion p99 passes 25 ms (the benchmark's threshold) at the target rate while Kafka is healthy.
- The stream worker cannot drain a backlog faster than three times the incoming rate. Today it stores about 50,000 events/s against 10,000 coming in.
- Memory per replica limits how densely the services can be packed.

Go would be the first choice for a port: its OTLP and Kafka libraries are mature, and it builds into small static images. Rust is worth its extra cost only for a component that is CPU-bound on parsing.
