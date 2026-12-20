# 004: Contracts instead of SDKs

**Status:** accepted

## Context

Clients are written in .NET, Java, Go, Python, TypeScript and Swift. Maintaining an SDK for each would cost more than the engine.

## Decision

`contracts/` is the product's public surface:

- `openapi.yaml` and `splitstream.proto` describe the same events. Both transports feed one validator, so they cannot drift apart in behaviour.
- OTLP is accepted too, using the unmodified OpenTelemetry protos in `contracts/otlp`. Services that already emit OpenTelemetry events need no client at all. Their records are mapped to the same events and pass through the same validator.
- `bucketing-vectors.json` fixes variant assignment: `MurmurHash3_x86_32("{experiment_id}:{entity_id}", seed 0) % 10000`, over UTF-8 bytes. A client that passes all 60 vectors assigns the same variants as every other one, with no network call.

`examples/` holds one small client per language to copy, not packages to install. CI runs each against the vectors.

## Consequences

- The vectors target the usual porting mistakes: signed integers, tails of 1 to 3 bytes, non-ASCII text and empty ids.
- Ids are hashed as raw bytes. `é` as one code point and as two gives different buckets, so normalise ids before use.
- The bucket depends only on the experiment and the person. Changing the split mid-experiment moves people between variants; attribution keeps the first variant each person saw.
- Fields may be added to the contracts, but never renamed, renumbered or reused.
