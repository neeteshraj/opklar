# 004: Contracts instead of SDKs

**Status:** accepted. Revised by [ADR 010](010-experiments-removed.md): the bucketing vectors went with experiments.

## Context

Clients are written in .NET, Java, Go, Python, TypeScript and Swift. Maintaining an SDK for each would cost more than the engine.

## Decision

`contracts/` is the product's public surface:

- `openapi.yaml` and `oriel.proto` describe the same events. Both transports feed one validator, so they cannot drift apart in behaviour.
- OTLP is accepted too, using the unmodified OpenTelemetry protos in `contracts/otlp`. Services that already emit OpenTelemetry events need no client at all. Their records are mapped to the same events and pass through the same validator.

`examples/` holds one small client per language to copy, not packages to install. CI builds every example.

## Consequences

- Fields may be added to the contracts, but never renamed, renumbered or reused.
