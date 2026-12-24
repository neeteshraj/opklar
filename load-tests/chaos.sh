#!/usr/bin/env bash
# Breaks things under load, then proves that every event arrived exactly once, and that Opklar's own
# metrics (the opklar-self project) recorded each failure, so an alert rule on them would have fired.
set -euo pipefail
cd "$(dirname "$0")/.."
. load-tests/common.sh
run="chaos$(date +%s)"
start=$(date -u +%FT%TZ)
out=$(mktemp)
dc() { docker compose "$@" >/dev/null 2>&1; }
trap 'dc unpause redis || true; dc start clickhouse || true; kill %1 2>/dev/null || true' EXIT
step() { echo "[$(date +%T)] $*"; }
dlq_size() { docker compose exec -T redpanda rpk topic describe telemetry.dlq -p | awk 'NR > 1 {sum += $NF} END {print sum + 0}'; }

dlq_before=$(dlq_size)
step "load: 5000 events/s for 90s"
k6 run --quiet -e OPKLAR_INGEST_PORT="${OPKLAR_INGEST_PORT:-8080}" -e OPKLAR_GRPC_PORT="${OPKLAR_GRPC_PORT:-50051}" -e RUN_ID="$run" -e OUT="$out" load-tests/k6-chaos.js &
sleep 10
step "SIGKILL ClickHouse for 30s"
dc kill clickhouse
sleep 30
dc start clickhouse
step "ClickHouse started"
sleep 10
step "freeze Redis for 5s"
dc pause redis
sleep 5
dc unpause redis
step "storm of 500 malformed events"
for i in $(seq 500); do echo "{\"broken\": $i"; done | docker compose exec -T redpanda rpk topic produce telemetry.events.raw >/dev/null
step "restart the stream worker mid-load"
dc restart stream-worker
wait %1 || { echo "FAIL: clients could not deliver every batch"; exit 1; }
wait_for_drain

generated=$(cat "$out")
stored=$(stored_events "$run")
rows=$(sql "SELECT count() FROM opklar.raw_events FINAL WHERE startsWith(anonymous_id, '${run}_')")
poisoned=$(($(dlq_size) - dlq_before))
step "generated=$generated stored=$stored rows_after_dedupe=$rows dead_lettered=$poisoned"
fail=0
[ "$generated" = "$stored" ] || { echo "FAIL: $((generated - stored)) events lost"; fail=1; }
[ "$rows" = "$generated" ] || { echo "FAIL: duplicates survived"; fail=1; }
[ "$poisoned" -ge 500 ] || { echo "FAIL: poison events missing from the DLQ"; fail=1; }
# Counters are cumulative per process, so any point above zero since the start means it happened.
seen() {
  sql "SELECT max(value) > 0 FROM opklar.metric_points WHERE project_id = 'opklar-self' AND metric = '$1'
       AND timestamp > parseDateTime64BestEffort('$start') AND $2"
}
while read -r what metric where; do
  if [ "$(seen "$metric" "$where")" = 1 ]; then echo "recorded: $what"; else echo "FAIL: Opklar's own metrics did not record $what"; fail=1; fi
done <<'EOF2'
inserts-retried-while-ClickHouse-was-down opklar.worker.events attributes['outcome'] = 'retried'
events-dead-lettered opklar.worker.events attributes['outcome'] = 'dead_lettered' AND attributes['signal'] = 'events'
Redis-fail-open opklar.ingest.redis_fail_open 1
EOF2
[ $fail = 0 ] && echo "PASS"
exit $fail
