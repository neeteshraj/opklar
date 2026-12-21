# Examples: a shop in five languages

Each example is one service of a small shop. They call each other over HTTP and are traced with OpenTelemetry, so one request is one trace across languages. Oriel draws the system on its service map, with the gateway, the databases, the Redis cache and the card network outside.

```
shopper (Swift) ──> gateway (Node) ──> catalog (Python) ──> Redis, catalog-db
                                  └──> orders (.NET) ──> catalog (Python)
                                                     ├──> payments (Java) ──> card-network (outside)
                                                     └──> orders-db
```

| Service | Directory | Instrumented with | Product events |
| --- | --- | --- | --- |
| gateway | [node-server](node-server) | OpenTelemetry Node SDK, loaded with `--import` | `product_viewed`, `checkout_started` via [typescript-node](typescript-node) |
| catalog | [python-fastapi](python-fastapi) | Zero-code: `opentelemetry-instrument` (FastAPI, Redis, logging) | `$exposure` for the pricing experiment |
| orders | [dotnet-aspnet](dotnet-aspnet) | OpenTelemetry .NET (ASP.NET Core, HttpClient, logs) | `order_placed` |
| payments | [java-spring-boot](java-spring-boot) | OpenTelemetry Java agent, no code changes | `payment_declined` |
| shopper | [swift-ios](swift-ios) | Stands in for the mobile app and drives traffic | `app_opened`, `purchase_completed` |

What you will see: traces through four services, `PaymentDeclined` exceptions from Java, stock lock timeouts from Python, slow card network calls, a cache in front of the catalog's database, logs tied to their traces in every language, and HTTP and runtime metrics from each.

## Run it

Start Oriel first (`make up` in the repository root), then take an ingest key from Settings → API keys:

```sh
ORIEL_API_KEY=<your ingest key> docker compose -f examples/docker-compose.yml up -d --build
```

`RATE=10` sends more visits a second (3 by default). The gateway is on http://localhost:3000. Stop with `docker compose -f examples/docker-compose.yml down`.

Every service reads only the standard variables (`OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_SERVICE_NAME`), so the same setup sends to any OTLP backend.

## The event clients

The `oriel` files in each directory are small clients for Oriel's product event API: they batch in the background, resend on failure and compute experiment buckets the same way in every language. `sh examples/verify.sh` checks each against the shared vectors in `contracts/`.
