# 001: ClickHouse over Postgres

**Status:** accepted

## Context

Writes are append-only, at 10,000+ rows/s. Reads are aggregates over one event name and a time range, across millions of rows.

## Decision

Store events in ClickHouse.

- Raw events live in a `ReplacingMergeTree`, partitioned by month.
- `/v1/events/stats` aggregates raw events directly, so any property of any event can be queried without declaring it first.
- A materialized view keeps hourly sets of unique people per experiment, variant and event. Experiment results read only those sets. Events outside experiments add nothing to it.

Two choices differ from the obvious ones:

- **The sorting key ends in `event_id`.** `ReplacingMergeTree` treats rows with equal sorting keys as versions of one row. Without `event_id`, two events with the same name and timestamp would silently become one.
- **`uniqExact`, not `uniq`.** `uniq` is approximate. At large sample sizes its error exceeds the natural noise in a 50/50 split, so it could trigger a false sample ratio mismatch.

## Consequences

- Deduplication happens when parts merge. Queries on `raw_events` that need exact rows must use `FINAL`, as the stats endpoint does. If one project's busiest event outgrows its 10-second limit, give that event a rollup. The rollups do not need it, because adding a person to a set twice changes nothing.
- `uniqExact` state grows with the number of people. If an experiment reaches tens of millions, revisit this with `uniqCombined64` at high precision.
- There are no transactions or cheap updates. Deleting one person's data is a heavy `ALTER TABLE … DELETE`.
