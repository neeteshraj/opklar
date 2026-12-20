#!/usr/bin/env bash
# Installs the chart on a throwaway k3s cluster in Docker and sends an event through it.
# Uses its own kubeconfig: it never touches your current kubectl context. KEEP=1 leaves the cluster running.
set -euo pipefail
cd "$(dirname "$0")/../.."
NAME=splitstream-k3s
K3S=rancher/k3s:${K3S_VERSION:-v1.34.1-k3s1}
export KUBECONFIG=$(mktemp)
k() { command kubectl --kubeconfig "$KUBECONFIG" "$@"; }
h() { helm --kubeconfig "$KUBECONFIG" "$@"; }
cleanup() {
  kill %1 %2 2>/dev/null || true
  if [ "${KEEP:-}" = 1 ]; then echo "cluster kept; kubeconfig: $KUBECONFIG"; else docker rm -f $NAME >/dev/null 2>&1 || true; rm -f "$KUBECONFIG"; fi
}
trap cleanup EXIT
# A failing install prints why, from the pods themselves.
trap 'k get pods; k logs -l app.kubernetes.io/instance=ss --all-containers --tail=20 --prefix || true' ERR
step() { echo "[$(date +%T)] $*"; }

step "start k3s"
docker rm -f $NAME >/dev/null 2>&1 || true
docker run -d --name $NAME --privileged -p 127.0.0.1:16443:6443 "$K3S" server --disable=traefik --disable=metrics-server >/dev/null
until docker exec $NAME kubectl get --raw /readyz >/dev/null 2>&1; do sleep 2; done
docker exec $NAME cat /etc/rancher/k3s/k3s.yaml | sed 's#127.0.0.1:6443#127.0.0.1:16443#' > "$KUBECONFIG"

step "load images into the cluster"
docker build -q -f docker/Dockerfile -t splitstream:chart-test . >/dev/null
for image in splitstream:chart-test redpandadata/redpanda:v26.3.2 clickhouse/clickhouse-server:26.11 redis:8-alpine; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
  docker save "$image" | docker exec -i $NAME ctr images import - >/dev/null
done

step "start Redpanda, ClickHouse and Redis"
until k get serviceaccount default >/dev/null 2>&1; do sleep 1; done
k apply -f charts/test/deps.yaml >/dev/null
k wait --for=condition=Ready pod/redpanda pod/clickhouse pod/redis --timeout=180s >/dev/null

step "helm install"
h install ss charts/splitstream --wait --timeout 5m \
  --set image.repository=splitstream,image.tag=chart-test,image.pullPolicy=Never \
  --set kafka.brokers=redpanda:9092,kafka.partitions=3,kafka.replicationFactor=1 \
  --set clickhouse.url=http://splitstream:splitstream@clickhouse:8123/splitstream,redis.url=redis://redis:6379 \
  --set apiKeys='ingest:test-ingest:k8s\,query:test-query:k8s' \
  --set ingestionApi.replicas=2,streamWorker.replicas=2 >/dev/null
k get pods -o wide

step "send events over REST and OTLP, read them back"
k port-forward svc/ss-splitstream-ingestion-api 18080:8080 >/dev/null &
k port-forward svc/ss-splitstream-query-api 18081:8081 >/dev/null &
sleep 3
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -sf localhost:18080/v1/events/batch -H 'x-api-key: test-ingest' -H 'content-type: application/json' -d '{
  "batch_id": "6f9619ff-8b86-4011-b42d-00c04fc964ff", "sent_at": "'$now'",
  "events": [{"event_id": "'"$(node -p 'crypto.randomUUID()')"'", "event_name": "chart_test", "timestamp": "'$now'", "properties": {"via": "rest"}}]}' >/dev/null
nanos=$(($(date +%s) * 1000000000))
curl -sf localhost:18080/v1/logs -H 'x-api-key: test-ingest' -H 'content-type: application/json' -d '{
  "resourceLogs": [{"scopeLogs": [{"logRecords": [{"timeUnixNano": "'$nanos'", "eventName": "chart_test", "attributes": [{"key": "via", "value": {"stringValue": "otlp"}}]}]}]}]}' >/dev/null
for _ in $(seq 30); do
  rows=$(curl -s 'localhost:18081/v1/events/stats?event_name=chart_test&group_by=via' -H 'x-api-key: test-query')
  if echo "$rows" | grep -q '"otlp"' && echo "$rows" | grep -q '"rest"'; then echo "$rows"; step "PASS"; exit 0; fi
  sleep 2
done
echo "FAIL: $rows"; k logs -l app.kubernetes.io/component=stream-worker --tail=30; exit 1
