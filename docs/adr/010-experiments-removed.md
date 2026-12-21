# 010: Experiments removed; Oriel watches itself

**Status:** accepted

## Context

Oriel began as SplitStream, an event pipeline for A/B tests, and kept experiments as an optional module after it became an observability platform ([ADR 006](006-observability-platform.md)). The module reached into the event schema, the stream worker (which credited each event to the experiments its person was in, through Redis), two ClickHouse tables, both contracts, a bucketing client in every example language, and a console page. Oriel is not an A/B testing tool, and the module's cost kept growing with every change to events.

The development stack also carried a second way to watch Oriel itself: an OpenTelemetry Collector, Prometheus, Grafana and Jaeger behind `make up OBSERVABILITY=1`. By now Oriel sends its own traces and metrics into its own project, so the second way only duplicated the first.

## Decision

- Remove experiments: the `/v1/experiments` routes, the console page, `experiment_id` and `variant` on events, the `$exposure` event, attribution in the stream worker, the bucketing vectors, and the bucketing code in the examples. Product events, funnels and retention stay.
- Existing installations are migrated by the setup step: it drops the conversion rollups and their view, then the three columns on `raw_events`. The statements are idempotent, like the rest of the schema.
- The protobuf `Event` reserves fields 7 and 8 and their names, so they are never reused.
- Events that still send `experiment_id` or `variant` are rejected as unknown fields, as any unknown field is. A flag evaluation arriving over OTLP is stored as the event `feature_flag.evaluation`, with its key and variant among its properties.
- Remove the Grafana, Prometheus, Jaeger and Collector profile. `make chaos` now checks that Oriel's own metrics recorded each failure it caused.

## Consequences

- The stream worker no longer needs Redis.
- A team that wants experiment results can send exposure and conversion events as ordinary product events and read them with funnels, without statistics.
