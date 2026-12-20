# Specification: SplitStream — High-Throughput A/B Testing & Event Telemetry Engine

**Version:** 1.1.0  
**Status:** Draft  
**License:** MIT  
**Target Core Stack:** Node.js (NestJS / Fastify) or Rust (Axum), Redpanda (Kafka-compatible), ClickHouse, Redis, OpenTelemetry, Grafana, k6  
**Supported Client Stacks:** Language-agnostic (`.NET / C#`, `Java`, `Go`, `Python`, `Node.js / TypeScript`, `Swift`, etc.)

---

## 1. Executive Summary & Goals

**SplitStream** is a self-hosted, open-source, language-agnostic event telemetry and experimentation ingestion engine. It is engineered to decouple high-frequency client tracking bursts from analytical storage while providing real-time observability, strict schema guarantees, cross-language parity, and zero data loss on downstream failures.

### Primary Goals
- **High Throughput & Low Latency:** Ingest 10,000+ batched events/sec on modest commodity hardware with p99 API acknowledgment under 25ms.
- **Tech-Stack Agnostic by Design:** Integrate cleanly with enterprise **.NET (C#)**, **Java (Spring Boot / Quarkus)**, **Go**, **Python**, **Node.js**, and mobile clients via open, protocol-first contracts (OpenAPI 3.1 + gRPC/Protobuf + OTLP).
- **Fault Tolerance & Backpressure:** Decouple ingestion from persistence via Redpanda/Kafka topics with automatic retries and Dead-Letter Queue (DLQ) routing.
- **Analytical Speed:** Store raw events in ClickHouse with materialized views for sub-second A/B conversion rollups and experiment attribution.
- **One-Command Reproducibility:** Boot the entire stack locally via `docker compose up` with pre-provisioned dashboards and reproducible `k6` load tests.
- **Zero-Hype Engineering Rigor:** Include OpenTelemetry distributed tracing, structured JSON logs, Prometheus metrics, and Architecture Decision Records (`docs/adr/`).

### Non-Goals
- No bloated SaaS billing, user authentication UI, or full dashboard frontend (keep the repository strictly focused on the core engine, contracts, and APIs).
- Not a general-purpose CDP (Customer Data Platform) with 200+ third-party integrations.

---

## 2. System Architecture

```text
Any Client Stack (.NET, Java, Go, Python, Node.js, iOS, k6)
        │
        ├── REST/JSON: POST /v1/events/batch (OpenAPI 3.1 + Gzip)
        └── gRPC/Protobuf: SplitStream.IngestBatch (:50051)
        ▼
┌──────────────────────────────────────┐
│  Ingestion API (Stateless)           │
│  - Schema Validation (Zod / Serde)   │
│  - Redis Sliding-Window Rate Limiter │
│  - Idempotency Check (Event UUID)    │
└──────────────────┬───────────────────┘
                   │ Produce (Snappy / LZ4 compressed)
                   ▼
┌──────────────────────────────────────┐
│  Redpanda (Kafka API)                │
│  - Topic: telemetry.events.raw       │
│  - Topic: telemetry.events.retry     │
│  - Topic: telemetry.events.dlq       │
└──────────────────┬───────────────────┘
                   │ Batch Consumer (flush every 1,000 rows or 500ms)
                   ▼
┌──────────────────────────────────────┐
│  Stream Worker Service               │
│  - Cross-session attribution enrich  │
│  - Bulk INSERT to ClickHouse         │
│  - Malformed / poison pill -> DLQ    │
└──────────────────┬───────────────────┘
                   │
                   ▼
┌──────────────────────────────────────┐
│  ClickHouse (OLAP Storage)           │
│  - Table: raw_events (MergeTree)     │
│  - MV: experiment_conversion_rollups │
│  - Query API: GET /v1/experiments/*  │
└──────────────────────────────────────┘