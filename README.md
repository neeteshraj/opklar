# SplitStream

A self-hosted event pipeline for any application. Web and mobile apps, backend services, jobs and devices send events over REST, gRPC or OpenTelemetry (OTLP). SplitStream queues them in Redpanda, stores them in ClickHouse, and answers questions about them over HTTP.

Use it for product analytics, operational events, audit trails or usage metering. A/B testing is built in, and optional.

![Clients send events to the ingestion API, which queues them in Redpanda. The stream worker writes them to ClickHouse, and the query API reads the results.](docs/architecture.png)

## Quick start

You need Docker with about 6 GB of memory.

```sh
make up
```

Send an event. The name and properties are yours to choose; there is nothing to declare first:

```sh
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -s localhost:8080/v1/events/batch -H 'x-api-key: dev-ingest-key' -H 'content-type: application/json' -d '{
  "batch_id": "'$(uuidgen)'", "sent_at": "'$now'",
  "events": [{"event_id": "'$(uuidgen)'", "event_name": "invoice_paid", "timestamp": "'$now'",
              "properties": {"amount": 149.5, "region": "eu"}}]}'
```

A second later, query it:

```sh
curl -s 'localhost:8081/v1/events/stats?event_name=invoice_paid&measure=sum&property=amount&group_by=region' -H 'x-api-key: dev-query-key'
```

| What | Where |
|---|---|
| Ingestion | `localhost:8080` (REST, OTLP/HTTP), `localhost:50051` (gRPC, OTLP/gRPC) |
| Console | [localhost:8081](http://localhost:8081), sign in with `dev-query-key` |
| Query API | `localhost:8081/v1/…` |

With `make up OBSERVABILITY=1` you also get SplitStream's own health: Grafana at [localhost:3000](http://localhost:3000), traces in Jaeger at [localhost:16686](http://localhost:16686) (10% sampled; set `TRACE_SAMPLE_RATIO`) and alerts in Prometheus at [localhost:9090/alerts](http://localhost:9090/alerts).

`make help` lists every command.

## How it behaves

**Sending events.** The contracts are [openapi.yaml](contracts/openapi.yaml) and [splitstream.proto](contracts/splitstream.proto). A 202 means the events are in the log. After a timeout, 429 or 503, resend the same batch: `event_id` makes that safe. Invalid events are listed in the response by position and do not block the valid ones.

**Who did it.** Add `anonymous_id` (a browser or device), `user_id`, or neither. Events with the same id are processed in order.

**Querying.** `/v1/events/stats` takes any event and can:

- count events or unique people, or compute the sum, average, min, max or percentiles of a property
- split by a property (`group_by=region`) and filter (`where=region:eu`)
- return a time series (`interval=minute|hour|day`)

Only top-level properties can be queried, so keep the ones you care about out of nested objects.

**Separate applications.** Each API key belongs to a project, and projects never see each other's events.

**When things fail.** Temporary storage errors go through a retry topic with backoff. Events that can never be stored go to a dead-letter topic. To inspect them, fix the cause and replay them:

```sh
make replay-dlq -- --since=1h --error=SchemaError --dry-run
make replay-dlq -- --since=1h --error=SchemaError
```

## Console

The query API serves a web console at [localhost:8081](http://localhost:8081). It is a Next.js and Tailwind app, built to static files, so there is no extra service to run. Sign in with a query key.

- **Overview:** events and people with change against the previous period, activity, top events, a live feed and experiments.
- **Events:** count any event or measure a property (sum, average, percentiles), split by a property, filter, from 1 hour to 30 days.
- **Funnels:** up to 10 steps in order within a time window, with conversion and drop-off at each step.
- **Retention:** cohorts by first sign-up (or any event), as a heatmap and a curve, by day, week or month.
- **Experiments:** conversion, lift and a 95% interval for each variant, with a warning when traffic does not match the planned split.
- **Live events** and **Dead letters:** what just arrived, and what could not be stored and why.

Funnels and retention follow people across login: an anonymous visitor who signs up and then buys counts as one person. To work on the console, see [console/README.md](console/README.md).

## From OpenTelemetry

Services already instrumented with OpenTelemetry can send events without a SplitStream client. Point an OTLP logs exporter, or an OpenTelemetry Collector, at the ingestion API:

```sh
OTEL_LOGS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=http://localhost:8080/v1/logs   # gRPC: http://localhost:50051
OTEL_EXPORTER_OTLP_LOGS_HEADERS=x-api-key=dev-ingest-key
```

HTTP/protobuf, HTTP/JSON and gRPC all work. Each log record with an event name becomes an event; plain log lines are not events and are reported back as rejected.

| OpenTelemetry | SplitStream |
|---|---|
| `eventName`, or the `event.name` attribute | `event_name` |
| `user.id` attribute | `user_id` |
| `anonymous.id` attribute, else the `device.id` resource attribute | `anonymous_id` |
| `feature_flag.evaluation` event: `feature_flag.key`, `feature_flag.result.variant` | `$exposure`: `experiment_id`, `variant` |
| A UUID `event.id` attribute, else a hash of the event | `event_id` |
| Resource attributes, record attributes and the body | `properties` |

Because the id is derived from the content, an exporter that resends a request does not create duplicates.

## Kubernetes

The Helm chart in [charts/splitstream](charts/splitstream) runs the three services against the Kafka (or Redpanda), ClickHouse and Redis you already operate. It does not install them.

```sh
helm install splitstream charts/splitstream \
  --set kafka.brokers=redpanda:9092 \
  --set clickhouse.url=http://user:password@clickhouse:8123/splitstream \
  --set redis.url=redis://redis:6379 \
  --set apiKeys='ingest:CHANGE-ME:my_project\,query:CHANGE-ME-TOO:my_project'
```

Each pod first runs an idempotent setup step that creates the topics, the ClickHouse schema and the API keys, so there is no install order to manage. [values.yaml](charts/splitstream/values.yaml) lists every option, including `existingSecret` for credentials you manage yourself. The image is published to `ghcr.io/neeteshraj/splitstream` by the release workflow.

`make helm-test` installs the chart on a throwaway k3s cluster in Docker and sends events through it. It uses its own kubeconfig and leaves your kubectl context alone.

## Experiments (optional)

**Attribution.** When you show someone a variant, send a `$exposure` event with `experiment_id` and `variant`. Everything the person does later counts towards that experiment, in any session. `$identify`, with both ids, links an anonymous visitor to a user, so a pre-login exposure is credited with a post-login purchase. The first variant a person sees is the one that counts.

**Results.** `/v1/experiments/{id}/results?metric=purchase` gives, for each variant, unique visitors, unique converters, rate, lift over control, 95% confidence interval and p-value (chi-squared). `sample_ratio.mismatch` warns when traffic does not match the configured split. Pass the split if it is not equal: `&split=control:90,variant_b:10`.

**Choosing variants.** Clients hash `experiment_id:entity_id` into 10,000 buckets and need no network call. [60 test vectors](contracts/bucketing-vectors.json) keep every language in agreement.

## Client examples

Small files to copy into your project: [TypeScript](examples/typescript-node), [Python](examples/python-fastapi), [.NET](examples/dotnet-aspnet), [Java](examples/java-spring-boot), [Swift](examples/swift-ios). Each batches in the background, resends on failure and computes buckets. The Swift client also keeps unsent events on disk.

## Benchmarks

`make bench` sends 10,000 events/s for 5 minutes over REST, then gRPC, then checks that every accepted event was stored. `make chaos` breaks things under load.

Measured on an Apple M5 Pro (Docker: 15 CPUs, 7.7 GiB), with k6 on the same machine and the stack as in `docker-compose.yml`:

| Protocol | Events/s for 5 min | Accepted and stored | p50 | p95 | p99 | Max | Failed batches |
|---|---|---|---|---|---|---|---|
| REST | 10,000 | 3,000,050 | 6.7 ms | 8.1 ms | 9.8 ms | 50.9 ms | 0% |
| gRPC | 10,000 | 3,000,050 | 8.0 ms | 11.0 ms | 13.0 ms | 77.0 ms | 0% |

Latency is the time to acknowledge a batch of 50 events. After the load stops, storage catches up in 3 seconds. Draining a backlog, the worker stores about 50,000 events/s.

**Failure recovery.** At 5,000 events/s, `make chaos` kills ClickHouse for 30 s, freezes Redis for 5 s, injects 500 malformed events and restarts the worker. Clients resend unacknowledged batches. Result: 450,050 events generated, and 450,050 stored exactly once. All 500 malformed events went to the dead-letter topic, and the three matching alerts fired.

The p99 needs a quiet machine. With a large build running at the same time, it rose to seconds.

## Tests

| Command | Checks |
|---|---|
| `make test` | Lint, types, unit tests |
| `make e2e` | The running stack, from request to result, and every console page in headless Chrome |
| `make vectors` | All five clients against the bucketing vectors |
| `make bench` / `make burst` | Sustained load / a spike past the rate limit (needs [k6](https://k6.io)) |
| `make chaos` | No lost events under failure, and alerts that fire |
| `make helm-test` | The Helm chart, installed on a throwaway Kubernetes cluster |

## Before production

The compose file is for development. For real use you need:

- **TLS** in front of both APIs. They speak plain HTTP and plaintext gRPC.
- **Your own keys.** Delete the `dev-*` keys and create new ones with `make api-key SCOPE=ingest KEY=… PROJECT=…` (and `SCOPE=query`). Ingest keys can ship in apps; query keys must stay private.
- **Replication.** Redpanda runs as one broker without fsync, so a host crash can lose acknowledged events. See [ADR 002](docs/adr/002-redpanda-vs-kafka.md).
- **Persistent Redis.** It holds API keys and 90 days of attribution.
- **A retention policy.** Nothing deletes events from ClickHouse.

Design decisions are recorded in [docs/adr](docs/adr), including how the console is built and served ([005](docs/adr/005-built-in-console.md)).

## License

MIT
