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
    experiment_id LowCardinality(String), -- exactly as the client sent them
    variant       LowCardinality(String),
    properties    String CODEC(ZSTD),     -- JSON, read with JSONExtract*
    -- Empty unless experiments are used. Every experiment this event counts towards, resolved by the stream worker.
    attributions  Array(Tuple(experiment_id String, variant String, subject String))
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(timestamp)
-- Matches how events are queried: one name, over a time range. event_id must be in the key, or two
-- events with the same timestamp would merge into one. Redelivered copies share all four and collapse.
ORDER BY (project_id, event_name, timestamp, event_id);

-- Unique people, not row counts, so redelivered events cannot inflate the numbers.
-- uniqExact, not uniq: an approximate count's error is large enough to fake a sample ratio mismatch.
CREATE TABLE IF NOT EXISTS oriel.experiment_conversion_rollups
(
    project_id    LowCardinality(String),
    experiment_id String,
    variant       LowCardinality(String),
    event_name    LowCardinality(String),
    hour          DateTime('UTC'),
    subjects      AggregateFunction(uniqExact, String)
)
ENGINE = AggregatingMergeTree
PARTITION BY toYYYYMM(hour)
ORDER BY (project_id, experiment_id, event_name, variant, hour);

CREATE MATERIALIZED VIEW IF NOT EXISTS oriel.experiment_conversion_rollups_mv
TO oriel.experiment_conversion_rollups AS
SELECT
    project_id,
    a.experiment_id AS experiment_id,
    a.variant AS variant,
    event_name,
    toStartOfHour(toDateTime(timestamp, 'UTC')) AS hour,
    uniqExactState(a.subject) AS subjects
FROM (SELECT project_id, event_name, timestamp, arrayJoin(attributions) AS a FROM oriel.raw_events)
GROUP BY project_id, experiment_id, variant, event_name, hour;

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
