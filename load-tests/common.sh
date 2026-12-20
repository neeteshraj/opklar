# Sourced by bench.sh and chaos.sh, from the repository root.
sql() { docker compose exec -T clickhouse clickhouse-client --user splitstream --password splitstream -q "$1"; }

stored_events() { sql "SELECT uniqExact(event_id) FROM splitstream.raw_events WHERE startsWith(anonymous_id, '$1_')"; }

lag() {
  docker compose exec -T redpanda rpk group describe splitstream-worker splitstream-worker-retry |
    awk '/^TOTAL-LAG/ {sum += $2} END {print sum + 0}'
}

wait_for_drain() {
  start=$(date +%s)
  # Offsets are committed every second, so ask for two quiet readings in a row.
  quiet=0
  while [ "$quiet" -lt 2 ]; do
    if [ "$(lag)" -eq 0 ]; then quiet=$((quiet + 1)); else quiet=0; fi
    if [ $(($(date +%s) - start)) -gt 300 ]; then echo "lag did not drain in 300s: $(lag)"; return 1; fi
    sleep 1
  done
  echo "lag drained $(($(date +%s) - start))s after the load stopped"
}
