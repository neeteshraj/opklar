# Examples: a shop in five languages

Each example is one service of a small shop. They call each other over HTTP and are traced with OpenTelemetry, so one request is one trace across languages. Opklar draws the system on its service map, with the gateway, the databases, the Redis cache and the card network outside.

```
shopper (Swift) ──> gateway (Node) ──> catalog (Python) ──> Redis, catalog-db
                                  └──> orders (.NET) ──> catalog (Python)
                                                     ├──> payments (Java) ──> card-network (outside)
                                                     └──> orders-db
```

| Service | Directory | Instrumented with | Product events |
| --- | --- | --- | --- |
| gateway | [node-server](node-server) | OpenTelemetry Node SDK, loaded with `--import` | `product_viewed`, `checkout_started` |
| catalog | [python-fastapi](python-fastapi) | Zero-code: `opentelemetry-instrument` (FastAPI, Redis, logging) | `out_of_stock` |
| orders | [dotnet-aspnet](dotnet-aspnet) | OpenTelemetry .NET (ASP.NET Core, HttpClient, logs) | `order_placed` |
| payments | [java-spring-boot](java-spring-boot) | OpenTelemetry Java agent, no code changes | `payment_declined` |
| shopper | [swift-ios](swift-ios) | Stands in for the mobile app and drives traffic | `app_opened`, `purchase_completed` |

What you will see: traces through four services, `PaymentDeclined` exceptions from Java, stock lock timeouts from Python, slow card network calls, a cache in front of the catalog's database, logs tied to their traces in every language, and HTTP and runtime metrics from each.

## Run it

Start Opklar first (`make up` in the repository root), then take an ingest key from Settings → API keys:

```sh
OPKLAR_API_KEY=<your ingest key> docker compose -f examples/docker-compose.yml up -d --build
```

`RATE=10` sends more visits a second (3 by default). The gateway is on http://localhost:3000. Stop with `docker compose -f examples/docker-compose.yml down`.

Every service reads only the standard variables (`OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_SERVICE_NAME`), so the same setup sends to any OTLP backend.

## On Kubernetes

`examples/kubernetes/up.sh` starts a three-node cluster (k3s, in Docker) and runs the shop in it with the OpenTelemetry Collector, the way a real cluster would: an agent on every node collecting node, pod and container metrics and tagging the apps' telemetry with their pod, deployment, namespace and node, and one collector for what the API server knows (pod phases, restarts, deployments, node readiness and capacity). Opklar's Infrastructure page then shows the cluster.

```sh
docker compose -f examples/docker-compose.yml build   # the images the cluster runs
OPKLAR_API_KEY=<your ingest key> examples/kubernetes/up.sh
examples/kubernetes/down.sh                           # removes the cluster
```

It keeps its own kubeconfig in `examples/kubernetes/.kubeconfig` and never touches your kubectl context. [collector.yaml](kubernetes/collector.yaml) works on any cluster: apply it with your Opklar URL and an ingest key in a Secret named `opklar`.

## The event clients

The `opklar` files in each directory are small clients for Opklar's product event API: they batch in the background and resend on failure with the same event ids, so nothing is counted twice. The Swift client also keeps unsent events on disk, the way a mobile app would.

## Dashboards

[dashboards/](dashboards) holds every dashboard template as JSON: golden signals, Kubernetes, databases and caches, logs and errors, HTTP endpoints, service health, logs and exceptions, runtime. Import one from Dashboards, Import JSON, or start from it there directly. They mix every panel type (figures, stacked bars, donuts, top lists, lines, tables) and come with filters for the environment, cluster or namespace.
