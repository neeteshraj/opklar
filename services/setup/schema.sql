-- Applied by services/setup on every start, so every statement must be idempotent.
CREATE DATABASE IF NOT EXISTS oriel;

CREATE TABLE IF NOT EXISTS oriel.raw_events
(
    project_id    LowCardinality(String),
    event_id      UUID,
    event_name    LowCardinality(String),
    timestamp     DateTime64(3, 'UTC'),
    received_at   DateTime64(3, 'UTC'),
    ingested_at   DateTime64(3, 'UTC') DEFAULT now64(3),
    anonymous_id  String,
    user_id       String,
    properties    String CODEC(ZSTD)      -- JSON, read with JSONExtract*
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(timestamp)
-- Matches how events are queried: one name, over a time range. event_id must be in the key, or two
-- events with the same timestamp would merge into one. Redelivered copies share all four and collapse.
ORDER BY (project_id, event_name, timestamp, event_id);

-- Removed with the experiments feature: the view goes first, since it reads the columns below.
DROP VIEW IF EXISTS oriel.experiment_conversion_rollups_mv;
DROP TABLE IF EXISTS oriel.experiment_conversion_rollups;
ALTER TABLE oriel.raw_events DROP COLUMN IF EXISTS attributions, DROP COLUMN IF EXISTS variant, DROP COLUMN IF EXISTS experiment_id;

-- A queryable copy of the DLQ for the console, per project. Kafka's telemetry.dlq stays the source
-- of truth and is what make replay-dlq reads. Payloads with no readable project_id are only in Kafka.
CREATE TABLE IF NOT EXISTS oriel.dead_letters
(
    project_id    LowCardinality(String),
    failed_at     DateTime64(3, 'UTC'),
    error_type    LowCardinality(String),
    error_message String,
    stack_hash    String,
    source        String,
    payload       String CODEC(ZSTD)
)
ENGINE = MergeTree
ORDER BY (project_id, failed_at)
TTL toDateTime(failed_at) + INTERVAL 30 DAY;

-- anonymous_id -> user_id, latest link wins, so funnels and retention follow one person across login.
-- Filled as events arrive; events stored before this table existed are not linked.
CREATE TABLE IF NOT EXISTS oriel.identities
(
    project_id   LowCardinality(String),
    anonymous_id String,
    user_id      String,
    seen_at      DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(seen_at)
ORDER BY (project_id, anonymous_id);

CREATE MATERIALIZED VIEW IF NOT EXISTS oriel.identities_mv TO oriel.identities AS
SELECT project_id, anonymous_id, user_id, timestamp AS seen_at
FROM oriel.raw_events
WHERE anonymous_id != '' AND user_id != '';

-- ---------- Traces ----------

CREATE TABLE IF NOT EXISTS oriel.spans
(
    project_id     LowCardinality(String),
    timestamp      DateTime64(9, 'UTC'),
    trace_id       FixedString(32),
    span_id        FixedString(16),
    parent_span_id String,
    service        LowCardinality(String),
    name           LowCardinality(String),
    kind           LowCardinality(String),
    duration_ns    UInt64,
    status_code    UInt8,
    status_message String,
    attributes     Map(LowCardinality(String), String) CODEC(ZSTD),
    resource       Map(LowCardinality(String), String) CODEC(ZSTD),
    events         Array(Tuple(timestamp DateTime64(9, 'UTC'), name String, attributes String)) CODEC(ZSTD),
    links          Array(Tuple(trace_id String, span_id String)),
    -- The attributes people filter on most, as real columns (OpenTelemetry semantic conventions, old and new).
    http_method      LowCardinality(String) MATERIALIZED coalesce(nullIf(attributes['http.request.method'], ''), attributes['http.method']),
    http_route       LowCardinality(String) MATERIALIZED coalesce(nullIf(attributes['http.route'], ''), attributes['http.target']),
    http_status_code UInt16 MATERIALIZED toUInt16OrZero(coalesce(nullIf(attributes['http.response.status_code'], ''), attributes['http.status_code'])),
    db_system        LowCardinality(String) MATERIALIZED coalesce(nullIf(attributes['db.system.name'], ''), attributes['db.system']),
    peer_service     LowCardinality(String) MATERIALIZED attributes['peer.service'],
    has_error        Bool MATERIALIZED status_code = 2,
    INDEX trace_id_bloom trace_id TYPE bloom_filter(0.001) GRANULARITY 1,
    INDEX duration_minmax duration_ns TYPE minmax GRANULARITY 1
)
ENGINE = ReplacingMergeTree
PARTITION BY toDate(timestamp)
ORDER BY (project_id, service, name, timestamp, span_id)
TTL toDateTime(timestamp) + INTERVAL 15 DAY;

-- Requests, errors and latency per service and operation, per minute. Service pages read only this.
CREATE TABLE IF NOT EXISTS oriel.span_metrics_1m
(
    project_id LowCardinality(String),
    service    LowCardinality(String),
    name       LowCardinality(String),
    kind       LowCardinality(String),
    minute     DateTime('UTC'),
    calls      SimpleAggregateFunction(sum, UInt64),
    errors     SimpleAggregateFunction(sum, UInt64),
    duration   AggregateFunction(quantilesTDigest(0.5, 0.9, 0.95, 0.99), UInt64)
)
ENGINE = AggregatingMergeTree
PARTITION BY toDate(minute)
ORDER BY (project_id, service, kind, name, minute)
TTL minute + INTERVAL 30 DAY;

CREATE MATERIALIZED VIEW IF NOT EXISTS oriel.span_metrics_1m_mv TO oriel.span_metrics_1m AS
SELECT project_id, service, name, kind, toStartOfMinute(timestamp) AS minute,
       count() AS calls, countIf(status_code = 2) AS errors,
       quantilesTDigestState(0.5, 0.9, 0.95, 0.99)(duration_ns) AS duration
FROM oriel.spans
GROUP BY project_id, service, name, kind, minute;

-- For latency SLOs: per minute, how many spans finished within each threshold (milliseconds; the same
-- list as LATENCY_THRESHOLDS_MS in the query API's slos module). Quantiles cannot answer "how many under X".
CREATE TABLE IF NOT EXISTS oriel.span_sli_1m
(
    project_id LowCardinality(String),
    service    LowCardinality(String),
    kind       LowCardinality(String),
    minute     DateTime('UTC'),
    calls      SimpleAggregateFunction(sum, UInt64),
    errors     SimpleAggregateFunction(sum, UInt64),
    within     AggregateFunction(sumForEach, Array(UInt64))
)
ENGINE = AggregatingMergeTree
PARTITION BY toDate(minute)
ORDER BY (project_id, service, kind, minute)
TTL minute + INTERVAL 30 DAY;

CREATE MATERIALIZED VIEW IF NOT EXISTS oriel.span_sli_1m_mv TO oriel.span_sli_1m AS
SELECT project_id, service, kind, toStartOfMinute(timestamp) AS minute,
       count() AS calls, countIf(status_code = 2) AS errors,
       sumForEachState(arrayMap(t -> toUInt64(duration_ns <= t * 1000000), [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000])) AS within
FROM oriel.spans
GROUP BY project_id, service, kind, minute;

-- When each version of a service was first and last seen in each environment, apart for entry spans, which are what a
-- deploy is found from: a range of an hour cannot tell since when a version has been running.
CREATE TABLE IF NOT EXISTS oriel.service_versions
(
    project_id  LowCardinality(String),
    service     LowCardinality(String),
    environment LowCardinality(String),
    version     String,
    entry       Bool,
    first_seen  SimpleAggregateFunction(min, DateTime64(9, 'UTC')),
    last_seen   SimpleAggregateFunction(max, DateTime64(9, 'UTC'))
)
ENGINE = AggregatingMergeTree
ORDER BY (project_id, service, environment, version, entry)
TTL toDateTime(last_seen) + INTERVAL 400 DAY;

-- Once, while the table is empty and before the view fills it: the spans still kept.
INSERT INTO oriel.service_versions
SELECT project_id, service, coalesce(nullIf(resource['deployment.environment.name'], ''), resource['deployment.environment']) AS environment,
       resource['service.version'] AS version, kind IN ('server', 'consumer') AS entry, min(timestamp), max(timestamp)
FROM oriel.spans
WHERE (SELECT count() FROM oriel.service_versions) = 0 AND timestamp > now() - INTERVAL 400 DAY
GROUP BY project_id, service, environment, version, entry;

-- A span that is over a day old when it arrives comes from a clock that is behind, or was held up: it says nothing of
-- when its version went out.
CREATE MATERIALIZED VIEW IF NOT EXISTS oriel.service_versions_mv TO oriel.service_versions AS
SELECT project_id, service, coalesce(nullIf(resource['deployment.environment.name'], ''), resource['deployment.environment']) AS environment,
       resource['service.version'] AS version, kind IN ('server', 'consumer') AS entry,
       min(timestamp) AS first_seen, max(timestamp) AS last_seen
FROM oriel.spans
WHERE timestamp > now() - INTERVAL 1 DAY
GROUP BY project_id, service, environment, version, entry;

-- ---------- Logs ----------

CREATE TABLE IF NOT EXISTS oriel.logs
(
    project_id         LowCardinality(String),
    timestamp          DateTime64(9, 'UTC'),
    observed_timestamp DateTime64(9, 'UTC'),
    trace_id           String,
    span_id            String,
    level              LowCardinality(String),
    severity_number    UInt8,
    severity_text      LowCardinality(String),
    service            LowCardinality(String),
    body               String CODEC(ZSTD),
    event_name         LowCardinality(String),
    attributes         Map(LowCardinality(String), String) CODEC(ZSTD),
    resource           Map(LowCardinality(String), String) CODEC(ZSTD),
    scope              LowCardinality(String),
    id                 FixedString(16),
    -- Word search on the message; ids for jumping from a trace to its logs.
    INDEX body_tokens lower(body) TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 1,
    INDEX trace_id_bloom trace_id TYPE bloom_filter(0.001) GRANULARITY 1
)
-- Replacing on id: a resent export carries the same ids, and its copies collapse.
ENGINE = ReplacingMergeTree
PARTITION BY toDate(timestamp)
ORDER BY (project_id, service, timestamp, id)
TTL toDateTime(timestamp) + INTERVAL 15 DAY;

-- ---------- Metrics ----------

CREATE TABLE IF NOT EXISTS oriel.metric_points
(
    project_id      LowCardinality(String),
    metric          LowCardinality(String),
    type            LowCardinality(String),
    temporality     LowCardinality(String),
    is_monotonic    Bool,
    unit            LowCardinality(String),
    description     String,
    service         LowCardinality(String),
    series          FixedString(16),
    timestamp       DateTime64(9, 'UTC'),
    start_timestamp DateTime64(9, 'UTC'),
    attributes      Map(LowCardinality(String), String),
    resource        Map(LowCardinality(String), String) CODEC(ZSTD),
    value           Float64,
    count           UInt64,
    sum             Float64,
    min             Nullable(Float64),
    max             Nullable(Float64),
    bounds          Array(Float64),
    bucket_counts   Array(UInt64),
    quantiles       Array(Float64),
    quantile_values Array(Float64)
)
-- One series' points sit together in time order, which is what rate and delta computations read.
ENGINE = ReplacingMergeTree
PARTITION BY toDate(timestamp)
ORDER BY (project_id, metric, series, timestamp)
TTL toDateTime(timestamp) + INTERVAL 30 DAY;

-- The metrics a project has: for the explorer's picker.
CREATE TABLE IF NOT EXISTS oriel.metric_catalog
(
    project_id   LowCardinality(String),
    metric       LowCardinality(String),
    type         LowCardinality(String),
    temporality  LowCardinality(String),
    is_monotonic Bool,
    unit         LowCardinality(String),
    description  String,
    last_seen    DateTime64(9, 'UTC')
)
ENGINE = ReplacingMergeTree(last_seen)
ORDER BY (project_id, metric)
TTL toDateTime(last_seen) + INTERVAL 30 DAY;

CREATE MATERIALIZED VIEW IF NOT EXISTS oriel.metric_catalog_mv TO oriel.metric_catalog AS
SELECT project_id, metric, any(type) AS type, any(temporality) AS temporality, any(is_monotonic) AS is_monotonic,
       any(unit) AS unit, any(description) AS description, max(timestamp) AS last_seen
FROM oriel.metric_points
GROUP BY project_id, metric;

-- Saved dashboards. Each save inserts the whole dashboard; the latest version wins, and deleting
-- inserts a tombstone. Panels are JSON, validated by the query API.
CREATE TABLE IF NOT EXISTS oriel.dashboards
(
    project_id  LowCardinality(String),
    id          String,
    title       String,
    description String,
    panels      String,
    updated_at  DateTime64(3, 'UTC'),
    deleted     Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, id);
-- Added later: dashboard variables, as JSON. Existing dashboards have none.
ALTER TABLE oriel.dashboards ADD COLUMN IF NOT EXISTS variables String DEFAULT '[]' AFTER panels;

-- Alert rules, stored like dashboards: the latest save wins, deletes are tombstones.
CREATE TABLE IF NOT EXISTS oriel.alert_rules
(
    project_id LowCardinality(String),
    id         String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, id);

-- Saved searches on the console's pages (logs, traces, exceptions), shared within a project.
CREATE TABLE IF NOT EXISTS oriel.saved_views
(
    project_id LowCardinality(String),
    id         String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, id);

-- Service level objectives, stored like alert rules.
CREATE TABLE IF NOT EXISTS oriel.slos
(
    project_id LowCardinality(String),
    id         String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, id);

-- On-call schedules and alert routes, per project, stored like alert rules (spec is JSON).
CREATE TABLE IF NOT EXISTS oriel.oncall
(
    project_id LowCardinality(String),
    kind       LowCardinality(String),
    id         String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, kind, id);

-- Source maps, per project, release (service.version) and script: what turns minified stack frames back into code.
CREATE TABLE IF NOT EXISTS oriel.source_maps
(
    project_id  LowCardinality(String),
    release     String,
    file        String,
    map         String CODEC(ZSTD(3)),
    bytes       UInt64,
    uploaded_at DateTime64(3, 'UTC'),
    deleted     Bool
)
ENGINE = ReplacingMergeTree(uploaded_at)
ORDER BY (project_id, release, file)
TTL toDateTime(uploaded_at) + INTERVAL 365 DAY;

-- Log pipelines: per project, rules the stream worker applies to logs before storing them (spec is JSON).
CREATE TABLE IF NOT EXISTS oriel.log_pipelines
(
    project_id LowCardinality(String),
    id         String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, id);

-- Per service: the Apdex threshold (T, milliseconds) and the operations its owners marked as key.
CREATE TABLE IF NOT EXISTS oriel.service_settings
(
    project_id     LowCardinality(String),
    service        String,
    apdex_ms       UInt32,
    key_operations Array(String),
    updated_at     DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, service);

-- Each time a rule changes state: starts firing, resolves, or loses its data.
CREATE TABLE IF NOT EXISTS oriel.alert_events
(
    project_id LowCardinality(String),
    rule_id    String,
    at         DateTime64(3, 'UTC'),
    state      LowCardinality(String),
    value      Nullable(Float64),
    message    String
)
ENGINE = MergeTree
ORDER BY (project_id, rule_id, at)
TTL toDateTime(at) + INTERVAL 90 DAY;

-- ---------- Exceptions ----------

-- Every exception, from span events and from logs outside a span, with the group (fingerprint) it belongs to.
CREATE TABLE IF NOT EXISTS oriel.exceptions
(
    project_id  LowCardinality(String),
    timestamp   DateTime64(9, 'UTC'),
    fingerprint FixedString(16),
    service     LowCardinality(String),
    type        LowCardinality(String),
    message     String CODEC(ZSTD),
    stacktrace  String CODEC(ZSTD),
    culprit     String,
    operation   LowCardinality(String),
    trace_id    String,
    span_id     String,
    parent_span_id String,
    escaped     Bool,
    source      LowCardinality(String),
    attributes  Map(LowCardinality(String), String),
    resource    Map(LowCardinality(String), String) CODEC(ZSTD),
    INDEX message_tokens lower(message) TYPE tokenbf_v1(8192, 3, 0) GRANULARITY 1
)
-- A group's occurrences sit together; a resent span's copies collapse.
ENGINE = ReplacingMergeTree
PARTITION BY toDate(timestamp)
ORDER BY (project_id, fingerprint, timestamp, span_id)
TTL toDateTime(timestamp) + INTERVAL 15 DAY;

-- What people decided about a group: resolved or ignored. No row means unresolved.
CREATE TABLE IF NOT EXISTS oriel.exception_status
(
    project_id  LowCardinality(String),
    fingerprint FixedString(16),
    status      LowCardinality(String),
    updated_at  DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, fingerprint);

-- ---------- People: finding one person's requests, logs and events quickly ----------

-- Who a span or log was for, by the OpenTelemetry convention (enduser.id) or the common user.id, with a bloom
-- filter so looking up one person skips the parts that cannot hold them.
ALTER TABLE oriel.spans ADD COLUMN IF NOT EXISTS enduser_id String MATERIALIZED coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id']);
ALTER TABLE oriel.spans ADD INDEX IF NOT EXISTS enduser_bloom enduser_id TYPE bloom_filter(0.01) GRANULARITY 1;
ALTER TABLE oriel.logs ADD COLUMN IF NOT EXISTS enduser_id String MATERIALIZED coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id']);
ALTER TABLE oriel.logs ADD INDEX IF NOT EXISTS enduser_bloom enduser_id TYPE bloom_filter(0.01) GRANULARITY 1;
ALTER TABLE oriel.raw_events ADD INDEX IF NOT EXISTS user_bloom user_id TYPE bloom_filter(0.01) GRANULARITY 1;
ALTER TABLE oriel.raw_events ADD INDEX IF NOT EXISTS anonymous_bloom anonymous_id TYPE bloom_filter(0.01) GRANULARITY 1;

-- ---------- The audit trail: who did what, when, from where, and whether it was allowed ----------

-- Every change, sign-in and refusal (and reads of data, when the server records them). Bodies are never kept,
-- only the names of the fields a change set. Opklar has no way to change or delete entries; they age out after
-- about 13 months, longer than the year HIPAA and SOC 2 reviews look back over.
CREATE TABLE IF NOT EXISTS oriel.audit_log
(
    project_id  LowCardinality(String),
    at          DateTime64(3, 'UTC'),
    actor_kind  LowCardinality(String),
    actor_id    String,
    actor_email String,
    action      LowCardinality(String),
    target      String,
    fields      Array(LowCardinality(String)),
    status      UInt16,
    outcome     LowCardinality(String),
    ip          String,
    user_agent  String CODEC(ZSTD)
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(at)
ORDER BY (project_id, at)
TTL toDateTime(at) + INTERVAL 400 DAY;

-- ---------- Uptime checks: HTTP(S) probes run from the server ----------

CREATE TABLE IF NOT EXISTS oriel.uptime_checks
(
    project_id LowCardinality(String),
    id         String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, id);

-- One row per probe: whether it passed, the status, how long it took, why it failed, and when the TLS
-- certificate expires.
CREATE TABLE IF NOT EXISTS oriel.uptime_results
(
    project_id      LowCardinality(String),
    check_id        String,
    at              DateTime64(3, 'UTC'),
    ok              Bool,
    status          UInt16,
    duration_ms     Float32,
    error           String,
    cert_expires_at Nullable(DateTime('UTC'))
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(at)
ORDER BY (project_id, check_id, at)
TTL toDateTime(at) + INTERVAL 90 DAY;

-- Public status pages: chosen uptime checks under public names, at /status/<slug>.
CREATE TABLE IF NOT EXISTS oriel.status_pages
(
    project_id LowCardinality(String),
    id         String,
    slug       String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, id);

-- Incidents and planned maintenance on status pages, each with its dated updates.
CREATE TABLE IF NOT EXISTS oriel.status_notices
(
    project_id LowCardinality(String),
    page_id    String,
    id         String,
    spec       String,
    updated_at DateTime64(3, 'UTC'),
    deleted    Bool
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, page_id, id);
-- Where each probe ran: this server, or a probe agent's location.
ALTER TABLE oriel.uptime_results ADD COLUMN IF NOT EXISTS location LowCardinality(String) DEFAULT 'server';
-- Probes inside planned maintenance: kept, but left out of availability.
ALTER TABLE oriel.uptime_results ADD COLUMN IF NOT EXISTS maintenance Bool DEFAULT false;

-- ---------- Session replay ----------

-- A browser's recording, in chunks as the page sent them (gzipped rrweb events, base64), with what is needed to
-- find them: the session, the person, the page, counts, and the trace ids of the requests made meanwhile.
CREATE TABLE IF NOT EXISTS oriel.replay_chunks
(
    project_id   LowCardinality(String),
    session_id   String,
    chunk        UInt32,
    started_at   DateTime64(3, 'UTC'),
    ended_at     DateTime64(3, 'UTC'),
    url          String,
    user_id      String,
    anonymous_id String,
    user_agent   String,
    clicks       UInt32,
    errors       UInt32,
    requests     UInt32,
    traces       Array(String),
    bytes        UInt32,
    payload      String CODEC(NONE),
    INDEX trace_bloom traces TYPE bloom_filter(0.01) GRANULARITY 1,
    INDEX user_bloom user_id TYPE bloom_filter(0.01) GRANULARITY 1
)
-- A resent chunk replaces the first.
ENGINE = ReplacingMergeTree
PARTITION BY toDate(started_at)
ORDER BY (project_id, session_id, chunk)
TTL toDateTime(started_at) + INTERVAL 30 DAY;
-- Frustration found in the browser: rage clicks and dead clicks, each with its element, text, page and time.
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS rage_clicks UInt32 DEFAULT 0;
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS dead_clicks UInt32 DEFAULT 0;
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS frust_kind Array(LowCardinality(String));
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS frust_target Array(String);
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS frust_text Array(String);
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS frust_url Array(String);
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS frust_at Array(DateTime64(3, 'UTC'));
-- Errors thrown in the page, for the person's timeline: the first few of a chunk, cut short. The rest are in the payload.
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS error_message Array(String);
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS error_at Array(DateTime64(3, 'UTC'));
-- The app and its version, as the page's script tag names them: how many visits of each release ran without an error.
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS service LowCardinality(String);
ALTER TABLE oriel.replay_chunks ADD COLUMN IF NOT EXISTS release LowCardinality(String);

-- Deployments reported by CI: a service's version, when, and where it came from. Deploys are also found from the
-- versions spans report; a reported one adds its commit, link and environment.
CREATE TABLE IF NOT EXISTS oriel.deployments
(
    project_id  LowCardinality(String),
    service     LowCardinality(String),
    version     String,
    at          DateTime64(3, 'UTC'),
    environment LowCardinality(String),
    commit_sha  String,
    url         String,
    description String,
    reported_at DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(reported_at)
ORDER BY (project_id, service, version)
TTL toDateTime(at) + INTERVAL 400 DAY;

-- ---------- Profiles ----------

-- Continuous profiles from Pyroscope SDKs: per upload, each distinct stack (root first) of one profile type with
-- its value (CPU nanoseconds, samples, bytes, objects), and the span it ran under when the SDK labelled it.
CREATE TABLE IF NOT EXISTS oriel.profile_samples
(
    project_id  LowCardinality(String),
    service     LowCardinality(String),
    type        LowCardinality(String),
    unit        LowCardinality(String),
    at          DateTime64(3, 'UTC'),
    duration_ms UInt32,
    stack       Array(LowCardinality(String)),
    value       Int64,
    span_id     String,
    labels      Map(LowCardinality(String), String),
    INDEX span_bloom span_id TYPE bloom_filter(0.01) GRANULARITY 1
)
ENGINE = MergeTree
PARTITION BY toDate(at)
ORDER BY (project_id, service, type, at)
TTL toDateTime(at) + INTERVAL 15 DAY;

-- ---------- Incidents ----------

-- Notes people add to an incident (an alert rule's firing episode, "{rule}~{start ms}"), shown in its timeline.
CREATE TABLE IF NOT EXISTS oriel.incident_notes
(
    project_id   LowCardinality(String),
    incident     String,
    at           DateTime64(3, 'UTC'),
    author_id    String,
    author_email String,
    text         String
)
ENGINE = MergeTree
ORDER BY (project_id, incident, at)
TTL toDateTime(at) + INTERVAL 400 DAY;
-- Incident reviews: what the team wrote after an incident, the latest save of each (body: JSON).
CREATE TABLE IF NOT EXISTS oriel.incident_reviews
(
    project_id   LowCardinality(String),
    incident     String,
    updated_at   DateTime64(3, 'UTC'),
    author_email String,
    body         String
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (project_id, incident);
-- Browser checks' page timings, as web vitals: time to first byte, largest paint, layout shift, load.
ALTER TABLE oriel.uptime_results ADD COLUMN IF NOT EXISTS ttfb_ms Nullable(Float32);
ALTER TABLE oriel.uptime_results ADD COLUMN IF NOT EXISTS lcp_ms Nullable(Float32);
ALTER TABLE oriel.uptime_results ADD COLUMN IF NOT EXISTS cls Nullable(Float32);
ALTER TABLE oriel.uptime_results ADD COLUMN IF NOT EXISTS load_ms Nullable(Float32);

-- The history of each project's setup: every save of an alert rule, on-call schedule or route, uptime check,
-- dashboard, SLO or status page, with who made it and the settings before and after (JSON; empty when created
-- or deleted). Kept 400 days, for a year's reviews.
CREATE TABLE IF NOT EXISTS oriel.setup_changes
(
    project_id LowCardinality(String),
    at         DateTime64(3, 'UTC'),
    kind       LowCardinality(String),
    item_id    String,
    name       String,
    actor      String,
    action     LowCardinality(String),
    before     String CODEC(ZSTD(3)),
    after      String CODEC(ZSTD(3))
)
ENGINE = MergeTree
ORDER BY (project_id, at, kind, item_id)
TTL toDateTime(at) + INTERVAL 400 DAY;
