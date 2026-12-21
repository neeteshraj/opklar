# 006: Oriel is an observability platform, not an event pipeline

**Status:** accepted. Supersedes the part of ADR 005 (first revision) that kept observability to Grafana and Jaeger.

## Context

The project began as SplitStream, an event pipeline for A/B tests. It became a general event pipeline, and the goal is now a complete observability platform, comparable to SigNoz and better in each area. It covers traces, logs, metrics, service maps, external and database calls, dashboards, alerts and exceptions, alongside product analytics.

An earlier decision kept SplitStream's own monitoring in Grafana and Jaeger and declined to rebuild them. That was right for an event pipeline's operators. It is wrong for a product whose purpose is observability.

## Decision

- Rename to **Oriel**, and treat OpenTelemetry traces, logs and metrics as first-class signals beside product events.
- Store every signal in ClickHouse, ingested through the same pipeline: the ingestion API, Kafka (Redpanda), then batched writes by the stream worker, with retries and a dead-letter queue.
- Precompute what pages read often. Per-minute request, error and latency figures per service and operation come from a materialised view, so service pages do not scan raw spans.
- Oriel observes itself: its services send their traces and metrics into their own project. (This replaced a development-only export to Grafana, Prometheus and Jaeger; see [ADR 010](010-experiments-removed.md).)
- Experiments were kept as an optional module at first, and later removed ([ADR 010](010-experiments-removed.md)).

## Consequences

- Spans are kept 15 days and the per-minute rollup 30 days, set as table TTLs in `services/setup/schema.sql`.
- The trace and event paths share one worker. The processor is generic over how a signal parses and prepares its rows.
- What distinguishes Oriel is the join between product data and telemetry: the users behind a slow request, and the errors behind a drop in a funnel. Each new signal should keep that join possible: the same people, the same project and comparable time ranges.
