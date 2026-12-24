<p align="center"><img src="docs/brand/banner.png" alt="Opklar" width="600"></p>

# Opklar

Open, self-hosted observability for any application. Opklar takes OpenTelemetry traces, logs and metrics, Kubernetes and host data, and product events, keeps them in ClickHouse, and shows you what your services are doing: which are slow, which are failing, what they call, and what your users did.

The name is Danish for “clear it up”. Versions 0.3 to 0.6.0 were called Oriel, and [what was set up then](#set-up-when-it-was-called-oriel) goes on working.

![Your services, Collectors, browsers and apps send to the ingestion API, which checks the key and the limits and queues everything in Redpanda or Kafka. The stream worker runs log pipelines, finds the exceptions and writes to ClickHouse in batches, with retries and a queue for what cannot be read. The query API reads ClickHouse and Redis, serves the console, checks alerts, uptime and SLOs, and tells whoever is on call. Probe agents run uptime checks from other places.](docs/architecture.svg)

## Quick start

You need Docker with about 6 GB of memory.

```sh
make up      # the stack and the console
make demo    # traces from six demo services, plus product events (Ctrl-C to stop)
```

Open the console at [localhost:8081](http://localhost:8081) and **create an account**. You get a project with its own ingest and query keys, and Settings shows how to connect any app, in any language. Everything you see is then your own data. `make demo` sends to a separate `demo` project, read with the key `dev-query-key`.

| What | Where |
|---|---|
| Console | [localhost:8081](http://localhost:8081) |
| Ingestion: OTLP/HTTP (`/v1/traces`, `/v1/logs`, `/v1/metrics`), events (`/v1/events/batch`) | `localhost:8080` |
| Ingestion: OTLP/gRPC and Opklar gRPC | `localhost:50051` |
| Query API | `localhost:8081/v1/…` |

**Beside another stack.** If those ports are taken (a local Kafka, ClickHouse or Redis of your own, say), set others in a `.env` file next to `docker-compose.yml`: `OPKLAR_PORT` (console and query API), `OPKLAR_INGEST_PORT`, `OPKLAR_GRPC_PORT`, `OPKLAR_CLICKHOUSE_PORT`, `OPKLAR_REDIS_PORT`, `OPKLAR_KAFKA_PORT`, `OPKLAR_MAIL_PORT`. The links Opklar shows and the tests follow them.

Opklar watches itself: its services send their own traces and metrics into the **Opklar (this server)** project, which every local account can open. Alert emails are caught by Mailpit at [localhost:8025](http://localhost:8025).

## Send telemetry

Any OpenTelemetry SDK or Collector works. Point its OTLP exporter at the ingestion API and add your key:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8080      # or http://localhost:50051 for gRPC
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=<your ingest key, from Settings>
```

Product events can also be sent directly as JSON or protobuf (see [contracts](contracts)).

## What you get

**Overview.** It opens with what needs a look, worst first: a firing alert, a check that is down, a deployment that made things worse, an SLO running out, a new or returned exception. Each is said in a sentence, with its chart and what the traces found about it. With nothing broken it says so, and it says so only when everything could be checked. Below: requests, error rate, p95 latency, exceptions and error logs for the whole project, each with its trend and its change since the period before, then the services, the slowest and most failing operations, and the latest errors.

**Services.** For every service: request rate, error rate and p50/p90/p95/p99 latency, measured on the requests it receives, with traffic and latency sparklines. Each service has tabs for:

- its signals over time and every operation;
- runtime metrics and database connection pools;
- the **external calls** it makes (other services and third-party APIs, by host) and its **database calls** (by system, operation and table);
- its **versions** side by side (`service.version`), so a canary can be held against the release taking most traffic;
- its logs and exceptions.

**Traces.** Search requests by service, operation, status, duration and any attribute, with a latency distribution you can click to filter. Each listed request shows its trace's size. Each trace opens as a waterfall with every span's attributes, events and exceptions. It also shows **time spent by service** (self time) and the **critical path**: the spans the request actually waited on. **What's different** takes the failed requests, or the slow ones, and finds the attribute values far commoner among them than among the rest, such as one payment provider or one region.

**Logs.** Search by text, level, service, attribute or trace, with live tail. **Patterns** group thousands of lines into the few kinds of message they are: ids, numbers and quoted values are masked, and each pattern shows its share, level and services. Any line can show the lines around it from the same service.

**Metrics.** Every OpenTelemetry metric (gauges, counters, histograms with quantiles), by any attribute.

**Exceptions.** Grouped by cause across messages and deploys, with the service where each failure started, stack traces, affected users and releases, and status (resolve, ignore, and regressions when a resolved one comes back).

**Profiles.** Continuous profiling from the Pyroscope SDKs (Go, Java, Python, Ruby, .NET, Node.js, Rust), sent to the ingestion address at `/pyroscope`, or OpenTelemetry profiles at `/v1development/profiles` (HTTP or gRPC; the eBPF profiler profiles a whole host with no code changes): flame graphs of CPU time, allocations and memory per service, the functions that cost most, and, with span profiles, the profile of one trace from its page. Two periods compare frame by frame, and each deploy links to its profile before and after.

**Dashboards.** Panels over metrics, traces, logs and exceptions, as lines, single numbers or tables. Start from a template: service health, logs and exceptions, or runtime. A service filter narrows every panel at once.

**Alerts.** Start from one-click rules (a failing service, a slow service, a new exception, an error log spike), or write your own on any of the four signals: thresholds, anomalies against the hours before, and new or regressed exceptions. A count of nothing is 0, so a rule that requests fall below a floor also fires when they stop altogether, unless it is split by service: one that sends nothing has no figure. Notifications go by email, Slack or webhook, and again when more series start breaching. A rule can be **silenced** for a while: it is still evaluated, and if it is still firing when the silence ends, it notifies then.

**SLOs.** Promise that a share of a service's requests succeed, or finish within a threshold, or that an uptime check passes, over 1 to 30 days. Each SLO shows the error budget left, the burn rate over the last hour and six hours, and when it is burning fast.

**Service map.** Who calls whom, drawn from the traces: the busier the call, the thicker the line, and red on the way to what is broken. Dots travel along every line the way its requests go, closer together the busier it is. Point at a line for its call volume, p95 and error rate. Pick a part for everything it calls and is called by. Each part says what it is: a service (with its language), a gateway or proxy (Kong, NGINX, Envoy, Istio, Traefik, APISIX, Tyk, HAProxy and others are recognised), a front end, a database with its family (SQL, document, key-value, wide-column, search, graph, time series: PostgreSQL, MySQL, SQL Server, Oracle, MongoDB, Cassandra, DynamoDB, Elasticsearch, Neo4j and many more), a cache, a message broker's topic or queue, or an API outside. Each line says what it spoke: HTTP, gRPC and other RPC (labelled on the line), event-driven through Kafka, RabbitMQ, Pulsar, NATS, SQS, Pub/Sub and others (dashed, producer to topic to consumer), or a database. Traces carry the same: every span shows its protocol, and the traces list filters by it. Group it by Kubernetes namespace or node, draw curved or structured lines, and drag parts where you want them.

**Infrastructure.** Hosts and Kubernetes as the OpenTelemetry Collector reports them. Hosts: CPU, load, memory, the fullest disk and network per machine, each opening to its history and filesystems. Kubernetes: nodes with their CPU, memory and pods against what each can hold, pods with phase, usage against requests and limits, readiness and restarts, deployments with available against desired, and namespaces. A node opens to its usage over time and its pods; a pod to its usage per container and the traces and logs its apps sent. Kubernetes events (scheduling, pulls, kills, back-offs) are listed with warnings marked, and shown on each node's and pod's page. Use the standard collector setup (kubeletstats, hostmetrics and k8sattributes on every node; k8s_cluster and k8s_events once); [examples/kubernetes](examples/kubernetes) has it ready, with a three-node cluster to try it in Docker.

**Databases and caches.** Each one on the service map opens to its operations by table, the services calling it, latency and failures over time, and its slowest statements and recent failures linked to their traces.

**External APIs.** Every API your services call, with rate, failures and latency, who calls it, its endpoints, status codes and recent failures linked to their traces. A call to a language model that names no address goes by its provider. Databases and message brokers are on each service's page and on the map.

**Product analytics.** Count or measure any event over time and split it by any property. Funnels show drop-off at each step, and retention is shown in cohorts. People are followed from anonymous visits to logged-in sessions.

**Pipeline.** A live tail of what is arriving, and the data that was accepted but could not be stored, with its error and original payload.

**Teams.** Each project has its own data, keys, dashboards and alerts. Invite teammates by email with a role: viewer, editor, admin, or one you define by ticking the scopes it allows. Each invitation is a one-use link for that address. New accounts confirm their email address, and forgotten passwords are reset by email. Searches on logs, traces and exceptions can be saved as named views for everyone in the project.

**Everywhere.** Press Cmd+K (Ctrl+K) to jump to any page, service, dashboard or alert, or to paste a trace id. Opklar monitors itself: the `opklar-self` project holds its own services' traces and metrics, open to the first account (every account, locally).

Every view's state lives in the URL, so any view can be bookmarked or shared.

## Roadmap

Opklar aims to cover everything an observability platform should, then go further by joining it with product data.

### Next

**PromQL and Grafana**

- [ ] PromQL in metric panels
- [ ] PromQL in alert rules
- [ ] Prometheus rule files brought over as alert rules
- [ ] Grafana dashboards brought over
- [ ] A Prometheus query API, so that Grafana can read from Opklar

**Console**

- [ ] SLOs edited in the console, not only made and deleted
- [ ] A project deleted with all its data

**Later**

- [ ] Replay of mobile apps (native SDKs)

### Done

**Services and traces**

- [x] Traces and APM
- [x] Service map
- [x] External calls, database calls and LLM calls
- [x] Apdex and key operations
- [x] SLOs with error budgets, on services and on uptime checks
- [x] Deployments judged on their first half hour, marked on charts, with alerts when one makes things worse

**Logs, metrics and infrastructure**

- [x] Logs with live tail and trace links
- [x] Log pipelines
- [x] Metrics: explorer, runtime and database connection pools
- [x] Kubernetes and hosts
- [x] Long retention with object storage

**Dashboards**

- [x] Panels over metrics, traces, logs and exceptions
- [x] Panels on uptime, web vitals, rage clicks, error-free visits and a function's share of CPU or memory
- [x] Variables

**Exceptions**

- [x] Grouped by cause, with the service where each failure started
- [x] Source maps for minified browser stacks
- [x] Errors thrown in the page grouped with the backend's: one group across builds, each with its replay
- [x] Share of visits and people free of errors, per release and against the release before

**Alerts**

- [x] On metrics, traces, logs and exceptions: thresholds, anomalies, new exceptions and regressions
- [x] On uptime, web vitals, rage clicks, error-free visits and a function's share of CPU or memory
- [x] Sent to email, Slack, PagerDuty, Opsgenie, Microsoft Teams, Discord, Telegram and webhooks
- [x] Silences, by hand or planned ahead for chosen services: once, or every day or week
- [x] Any rule replayed on past data before it is saved
- [x] Noisy rules found (flapping, always firing, ignored) and fixed in one step

**On call and incidents**

- [x] On-call schedules with routing and escalation
- [x] Covers for a swap or a day off
- [x] A calendar feed of each schedule
- [x] Incidents with a timeline of alerts, actions, deploys, new exceptions and notes
- [x] Who an incident affected
- [x] Reviews drafted from the timeline, with their action items tracked across incidents
- [x] A weekly reliability report by email

**Uptime**

- [x] HTTP, TCP port and DNS record checks, with TLS certificate expiry
- [x] Heartbeats from scheduled jobs: late, failed, and how long runs take
- [x] Multi-step API checks with assertions, values carried between steps and encrypted secrets
- [x] Browser checks in a real Chrome, with timings, web vitals and a screenshot when they fail
- [x] Journeys through several pages, written or recorded by clicking through the site
- [x] Checks from more than one place, with probe agents that can bring their own browser
- [x] Outages routed to whoever is on call, escalated when nobody acknowledges, and kept as incidents
- [x] Tags to filter checks and pause them together

**Status pages**

- [x] Public pages, on their own domains too
- [x] Incidents and email subscribers
- [x] Maintenance windows, repeating too, that hold uptime alerts and stay out of uptime

**Product analytics and session replay**

- [x] Product events and retention
- [x] Funnels, with the errors and slow requests behind each drop-off
- [x] One person's timeline across events, requests, logs, errors and rage clicks
- [x] Session replay joined to traces, one person to a recording
- [x] Masking in the browser: strict, form fields only, or off
- [x] Rage clicks and dead clicks found in replays, with alerts that link to one to watch
- [x] Replays of the people an exception or an incident touched, on its page
- [x] Core Web Vitals per page from real visits

**Profiling**

- [x] Continuous profiling from the Pyroscope SDKs, with flame graphs
- [x] OpenTelemetry profiles over HTTP and gRPC, so the eBPF profiler too
- [x] JFR from the Java agent
- [x] Each trace's own profile
- [x] Profiles compared before and after a deploy

**Setup**

- [x] A project's whole setup as one file, with a dry run of what an import would change
- [x] Alert rules and uptime checks exported and imported as JSON
- [x] A history of every change, with who made it and the settings before and after
- [x] Any earlier version restored, deleted items included

**Access and privacy**

- [x] Two-factor sign-in and automatic sign-out
- [x] Single sign-on with OpenID Connect and SAML 2.0
- [x] People provisioned with SCIM, and groups as project roles, custom roles included
- [x] Audit trail
- [x] Erasure of one person's data

## Reliability

**Sending events.** The contracts are [openapi.yaml](contracts/openapi.yaml) and [opklar.proto](contracts/opklar.proto). A 202 means the events are in the log. After a timeout, 429 or 503, resend the same batch: `event_id` makes that safe. Invalid events are listed in the response by position and do not block the valid ones.

**Who did it.** Add `anonymous_id` (a browser or device), `user_id`, or neither. Events with the same id are processed in order.

**Querying.** `/v1/events/stats` takes any event and can:

- count events or unique people, or compute the sum, average, min, max or percentiles of a property
- split by a property (`group_by=region`) and filter (`where=region:eu`)
- return a time series (`interval=minute|hour|day`)

Only top-level properties can be queried, so keep the ones you care about out of nested objects.

**Separate applications.** Each API key belongs to a project, and projects never see each other's events.

**When things fail.** Spans, metric points and log records that can never be stored, such as a reading of `NaN` or a trace id of the wrong length, are refused when they arrive: the rest of the request is kept, and OTLP's partial success tells the sender why. Temporary storage errors go through a retry topic with backoff. Whatever else cannot be stored goes to a dead-letter topic. To inspect it, fix the cause and replay it:

```sh
make replay-dlq -- --since=1h --error=SchemaError --dry-run
make replay-dlq -- --since=1h --error=SchemaError
```

## On a server, with Docker Compose

The repository's own `docker-compose.yml` builds from source for development. To run Opklar for real on one machine, take the two files in [deploy/](deploy) instead: they pull the published image, keep every secret in `.env` and run nothing extra.

```sh
mkdir opklar && cd opklar
curl -fsSLO https://raw.githubusercontent.com/neeteshraj/opklar/main/deploy/install.sh && chmod +x install.sh
./install.sh
```

The installer checks Docker and its memory, downloads the compose file, generates the secrets, and checks the three host ports Opklar needs (8081 console, 8080 OTLP/HTTP, 50051 OTLP/gRPC). When one is taken, it names what holds it and suggests free ones, or takes a port you type. It writes your choices to `.env`, starts the stack, waits until every service is healthy, and prints the addresses. If something fails, it shows the failing service's last log lines. Run it again at any time: it keeps your settings and data. `./install.sh --yes` takes every suggestion without asking. Redpanda, ClickHouse and Redis are never published to the host, so they cannot clash with anything already running.

Open `OPKLAR_PUBLIC_URL/console` and sign up: the first account owns the server, and everyone after is invited. Apps send to port 8080 (OTLP/HTTP) or 50051 (OTLP/gRPC) with their project's ingest key in `x-api-key`. Put a TLS proxy (Caddy, nginx, a cloud load balancer) in front of port 8081 and keep `COOKIE_SECURE=true`. For a plain-HTTP trial on localhost, set it to `false`. Pin `OPKLAR_VERSION` to a release, and upgrade by changing it and running `docker compose up -d` again. The setup step migrates the schema on start.

## Kubernetes

The Helm chart in [charts/opklar](charts/opklar) runs the three services against the Kafka (or Redpanda), ClickHouse and Redis you already operate. It does not install them.

```sh
git clone https://github.com/neeteshraj/opklar && cd opklar
helm install opklar charts/opklar \
  --set kafka.brokers=redpanda:9092 \
  --set clickhouse.url=http://user:password@clickhouse:8123/opklar \
  --set redis.url=redis://redis:6379 \
  --set apiKeys='ingest:CHANGE-ME:my_project\,query:CHANGE-ME-TOO:my_project'
```

Each pod first runs an idempotent setup step that creates the topics, the ClickHouse schema and the API keys, so there is no install order to manage. [values.yaml](charts/opklar/values.yaml) lists every option, including `existingSecret` for credentials you manage yourself. The image is published to `ghcr.io/neeteshraj/opklar` by the release workflow.

`make helm-test` installs the chart on a throwaway k3s cluster in Docker and sends events through it. It uses its own kubeconfig and leaves your kubectl context alone.

## Set up when it was called Oriel

An installation made then with the installer or the Helm chart upgrades in place and keeps its data, keys and settings. What was set up around it need not change either: `ORIEL_*` settings, `/console/oriel-replay.js` and `oriel-vitals.js`, `window.oriel`, the classes `oriel-block` and `oriel-mask`, the header `x-oriel-project`, the gRPC service `oriel.v1.Oriel`, the storage policy `oriel_tiered`, and Opklar's dashboards and alerts on `oriel.*` metrics.

- **Leave the `ORIEL_*` names in an existing `.env`, and the database in `CLICKHOUSE_URL`, as they are.** Your containers, volumes and data are found by them. Where this page says `OPKLAR_…`, change the `ORIEL_…` setting there: `ORIEL_VERSION` to upgrade.
- **Upgrade the server before its probe agents.** An older server does not know the new agents.
- **Helm:** `charts/oriel` is now a link to `charts/opklar`; name that one to a tool that does not follow links. `helm upgrade` keeps the names of what is running. Argo CD and `helm template` render the chart without asking the cluster: set `nameOverride: oriel` there, unless the release's own name contains `oriel`.
- **Opklar's own telemetry, where `otel.endpoint` sends it elsewhere,** now arrives as `opklar.*`: metrics and span attributes. Change the dashboards and alerts there.
- **A stack from the repository's own `docker-compose.yml`** (`make up`) is a new one, called `opklar`, and starts empty. Stop the former one first, and the example shop before it: `docker compose -p oriel-examples down --remove-orphans`, then `docker compose -p oriel down` (`-v` deletes its data).

## Examples

[examples/](examples) is a small shop in five languages: a Node gateway, a Python catalog with a Redis cache, a .NET orders service, a Java payments service and a Swift app driving traffic. They call each other and are traced with OpenTelemetry, so Opklar shows traces across languages, the service map with its gateway, databases, cache and an outside API, exceptions, logs and metrics from each:

```sh
OPKLAR_API_KEY=<your ingest key> docker compose -f examples/docker-compose.yml up -d --build
```

Any language works the same way: point its OpenTelemetry SDK at Opklar with `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS=x-api-key=<key>` and `OTEL_SERVICE_NAME`. Settings → Connect data shows them with your own URL and key. Each example also carries a small client for the product event API, which [examples/README.md](examples/README.md) describes.

## Benchmarks

`make bench` sends 10,000 events/s for 5 minutes over REST, then gRPC, then checks that every accepted event was stored. `make chaos` breaks things under load.

Measured on an Apple M5 Pro (Docker: 15 CPUs, 7.7 GiB), with k6 on the same machine and the stack as in `docker-compose.yml`:

| Protocol | Events/s for 5 min | Accepted and stored | p50 | p95 | p99 | Max | Failed batches |
|---|---|---|---|---|---|---|---|
| REST | 10,000 | 3,000,000 | 2.8 ms | 4.6 ms | 7.1 ms | 42.6 ms | 0% |
| gRPC | 10,000 | 3,000,000 | 4.0 ms | 7.0 ms | 10.0 ms | 83.0 ms | 0% |

Latency is the time to acknowledge a batch of 50 events. Every batch is written to all Kafka replicas before it is acknowledged. After the load stops, storage catches up in 4 seconds. Draining a backlog, the worker stores about 50,000 events/s.

**Failure recovery.** At 5,000 events/s, `make chaos` kills ClickHouse for 30 s, freezes Redis for 5 s, injects 500 malformed events and restarts the worker. Clients resend unacknowledged batches. Result: 450,050 events generated, and 450,050 stored exactly once. All 500 malformed events went to the dead-letter topic. The test also checks that Opklar's own metrics (the `opklar-self` project) recorded the retried inserts, the dead letters and Redis failing open, which is what an alert rule on them watches.

The p99 needs a quiet machine. With a large build running at the same time, it rose to seconds.

## Tests

| Command | Checks |
|---|---|
| `make test` | Lint, types, unit tests |
| `make e2e` | The running stack, from request to result, and every console page in headless Chrome |
| `make bench` / `make burst` | Sustained load / a spike past the rate limit (needs [k6](https://k6.io)) |
| `make chaos` | No lost events under failure, and each failure visible in Opklar's own metrics |
| `make helm-test` | The Helm chart, installed on a throwaway Kubernetes cluster |

## Before production

The root `docker-compose.yml` is for development: default passwords, open sign-up, fixed test keys. For real use, start from [deploy/](deploy) (above) or the Helm chart, and also plan for:

- **TLS** in front of the console and both ingestion ports. They speak plain HTTP and plaintext gRPC.
- **Keys.** Each project's keys are made and revoked in Settings. Ingest keys can ship in apps; query keys must stay private.
- **Replication.** Redpanda runs as one broker: one copy of what is waiting, on one disk. Lose that disk and you lose what had not reached ClickHouse yet. Three brokers with a replication factor of 3 keep it. See [ADR 002](docs/adr/002-redpanda-vs-kafka.md).
- **Backups** of ClickHouse (telemetry, dashboards, alert rules, SLOs and saved views) and Redis (accounts, sessions, projects and keys).
- **Retention.** Traces, logs and exceptions are kept 15 days, metrics 30, alert history 90, by default; the server owner changes it in Settings, Data retention. Product events are kept until you delete them.
- **Regulated data.** For HIPAA or SOC 2, follow [docs/compliance.md](docs/compliance.md): two-factor sign-in, automatic sign-out, the audit trail, TLS to every store (including `KAFKA_TLS` and SASL for Kafka), encryption at rest, and what remains yours to do.

Design decisions are recorded in [docs/adr](docs/adr), including how the console is built and served ([005](docs/adr/005-built-in-console.md)).

## License

MIT
