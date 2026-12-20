# 003: At-least-once delivery, idempotent storage

**Status:** accepted

## Context

Any step can fail after doing its work but before saying so. A system can then lose events, or repeat them and make repeats harmless. We chose to repeat.

## Decision

**Nothing is acknowledged before the next step has it.** The API answers 202 after the broker confirms. The worker commits offsets after ClickHouse confirms.

**Repeats are removed in two places:**

| Where | How | Covers |
|---|---|---|
| API | Redis key per `event_id`, 10 minutes | Ordinary client retries, cheaply |
| ClickHouse | `event_id` in the sorting key; unique sets in rollups | Everything else |

The Redis key is written *after* the broker confirms. Written before, a failed produce followed by a client retry would look like a duplicate and the event would be lost. The key is short-lived because 10,000 events/s kept for a day would be 864 million keys.

**Failures in the worker:**

| Failure | Action |
|---|---|
| Unparseable or invalid payload | DLQ at once |
| ClickHouse rejects a row's data | Split the batch in halves until the row is alone, then DLQ |
| Any other ClickHouse error | Retry topic, backoff from 1 s to 30 s, no attempt limit |
| Redis unavailable | Stop the partition and re-read |

Unknown errors count as temporary. A wrong guess then delays data instead of discarding it, and an alert fires.

Redis failures do not use the retry topic, because order matters there: a purchase that overtakes its exposure would never be attributed.

**If Redis is down, the API keeps accepting events**, without rate limiting or early deduplication. Keys it has seen before keep working; new ones get a 503.

## Consequences

- `load-tests/chaos.sh` checks this: ClickHouse killed, Redis frozen, worker restarted under load, and every event must be stored exactly once.
- Events with the same `anonymous_id`, or else `user_id`, are processed in order. Events with neither have no order.
- The retry topic loses ordering. Attribution is computed before the insert, so it is not affected.
- An outage longer than the 7-day topic retention loses data.
- Attribution is read from and written to Redis without a lock. If two partitions meet the same person for the first time at the same instant, one batch may credit a different variant or id.
