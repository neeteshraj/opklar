#!/bin/sh
# Steady 10k events/s over each protocol, then checks that every acknowledged event was stored.
set -eu
cd "$(dirname "$0")/.."
. load-tests/common.sh
DURATION=${DURATION:-5m}
out=$(mktemp)
failed=0

echo "Host:   $(uname -sm), $(sysctl -n machdep.cpu.brand_string 2>/dev/null || grep -m1 'model name' /proc/cpuinfo | cut -d: -f2)"
echo "Docker: $(docker info --format '{{.NCPU}} CPUs, {{.MemTotal}} bytes memory')"
echo "Load:   10000 events/s in batches of 50, $DURATION per protocol, k6 on the same machine"
for protocol in rest grpc; do
  run="bench$(date +%s)"
  k6 run --quiet -e OPKLAR_INGEST_PORT="${OPKLAR_INGEST_PORT:-8080}" -e OPKLAR_GRPC_PORT="${OPKLAR_GRPC_PORT:-50051}" -e PROTOCOL=$protocol -e DURATION="$DURATION" -e RUN_ID="$run" load-tests/k6-steady.js >"$out" || failed=1
  echo
  echo "| protocol | events/s | accepted | p50 | p95 | p99 | max | failed batches |"
  grep '^|' "$out"
  wait_for_drain
  accepted=$(grep '^|' "$out" | awk -F'|' '{print $4 + 0}')
  stored=$(stored_events "$run")
  echo "accepted=$accepted stored=$stored"
  [ "$stored" -ge "$accepted" ] || { echo "LOST EVENTS"; failed=1; }
done
exit $failed
