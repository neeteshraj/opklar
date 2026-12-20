-- Applied by services/setup on every start, so every statement must be idempotent.
CREATE DATABASE IF NOT EXISTS splitstream;

CREATE TABLE IF NOT EXISTS splitstream.raw_events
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
CREATE TABLE IF NOT EXISTS splitstream.experiment_conversion_rollups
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

CREATE MATERIALIZED VIEW IF NOT EXISTS splitstream.experiment_conversion_rollups_mv
TO splitstream.experiment_conversion_rollups AS
SELECT
    project_id,
    a.experiment_id AS experiment_id,
    a.variant AS variant,
    event_name,
    toStartOfHour(toDateTime(timestamp, 'UTC')) AS hour,
    uniqExactState(a.subject) AS subjects
FROM (SELECT project_id, event_name, timestamp, arrayJoin(attributions) AS a FROM splitstream.raw_events)
GROUP BY project_id, experiment_id, variant, event_name, hour;

-- A queryable copy of the DLQ for the console, per project. Kafka's telemetry.events.dlq stays the source
-- of truth and is what make replay-dlq reads. Payloads with no readable project_id are only in Kafka.
CREATE TABLE IF NOT EXISTS splitstream.dead_letters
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
CREATE TABLE IF NOT EXISTS splitstream.identities
(
    project_id   LowCardinality(String),
    anonymous_id String,
    user_id      String,
    seen_at      DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(seen_at)
ORDER BY (project_id, anonymous_id);

CREATE MATERIALIZED VIEW IF NOT EXISTS splitstream.identities_mv TO splitstream.identities AS
SELECT project_id, anonymous_id, user_id, timestamp AS seen_at
FROM splitstream.raw_events
WHERE anonymous_id != '' AND user_id != '';
