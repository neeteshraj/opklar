#!/usr/bin/env bash
# A three-node Kubernetes cluster (k3s, in Docker) running the example shop and the OpenTelemetry Collector,
# sending to the Opklar on this machine: what the Infrastructure page shows.
#   OPKLAR_API_KEY=<ingest key> examples/kubernetes/up.sh
# Uses its own kubeconfig (examples/kubernetes/.kubeconfig); your current kubectl context is never touched.
# Remove with examples/kubernetes/down.sh.
set -euo pipefail
cd "$(dirname "$0")"
# The same ports Opklar was started with (its .env), if any.
[ -f ../../.env ] && set -a && . ../../.env && set +a
: "${OPKLAR_API_KEY:?set OPKLAR_API_KEY to an ingest key from Settings}"
K3S=rancher/k3s:${K3S_VERSION:-v1.34.1-k3s1}
COLLECTOR=otel/opentelemetry-collector-contrib:0.140.0
NET=opklar-k8s
TOKEN=opklar-demo-token
export KUBECONFIG=$PWD/.kubeconfig
k() { command kubectl --kubeconfig "$KUBECONFIG" "$@"; }
step() { echo "[$(date +%T)] $*"; }
# On cgroup v2 a nested k3s must first move its processes out of the root cgroup, so the kubelet can enable
# controllers there (what k3d's entrypoint does).
ENTRY='if [ -f /sys/fs/cgroup/cgroup.controllers ]; then mkdir -p /sys/fs/cgroup/init; xargs -rn1 < /sys/fs/cgroup/cgroup.procs > /sys/fs/cgroup/init/cgroup.procs || :; sed -e "s/ / +/g" -e "s/^/+/" < /sys/fs/cgroup/cgroup.controllers > /sys/fs/cgroup/cgroup.subtree_control; fi; exec /bin/k3s "$@"'
k3s() { docker run -d --entrypoint /bin/sh "$@"; }

if [ "$(docker inspect -f '{{.State.Running}}' opklar-k8s-server 2>/dev/null)" = true ] && [ -s "$KUBECONFIG" ] && [ -z "${FRESH:-}" ]; then
  step "cluster already running: reusing it (FRESH=1 to start over)"
else
  step "start a server and two agents"
  docker network create $NET >/dev/null 2>&1 || true
  docker rm -f {opklar,oriel}-k8s-{server,agent-1,agent-2} >/dev/null 2>&1 || true
  k3s --name opklar-k8s-server --hostname k8s-server --network $NET --privileged -p 127.0.0.1:16444:6443 -e K3S_TOKEN=$TOKEN \
    "$K3S" -c "$ENTRY" k3s server --disable=traefik --disable=metrics-server --node-name k8s-server >/dev/null
  until docker exec opklar-k8s-server kubectl get --raw /readyz >/dev/null 2>&1; do sleep 2; done
  for i in 1 2; do
    k3s --name opklar-k8s-agent-$i --hostname k8s-agent-$i --network $NET --privileged -e K3S_URL=https://opklar-k8s-server:6443 -e K3S_TOKEN=$TOKEN \
      "$K3S" -c "$ENTRY" k3s agent --node-name k8s-agent-$i >/dev/null
  done
  docker exec opklar-k8s-server cat /etc/rancher/k3s/k3s.yaml | sed 's#127.0.0.1:6443#127.0.0.1:16444#' > "$KUBECONFIG"
  until [ "$(k get nodes --no-headers 2>/dev/null | grep -c ' Ready')" = 3 ]; do sleep 2; done

fi

step "load images on every node"
images="$COLLECTOR redis:7-alpine alpine:3 opklar-examples-gateway:latest opklar-examples-catalog:latest opklar-examples-orders:latest opklar-examples-payments:latest opklar-examples-shopper:latest"
for image in $images; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
done
for node in opklar-k8s-server opklar-k8s-agent-1 opklar-k8s-agent-2; do
  # Only what the node does not have yet: a rerun takes seconds.
  missing=$(for image in $images; do docker exec $node ctr images ls -q | grep -q "${image%%:*}:${image##*:}\$" || echo "$image"; done)
  # shellcheck disable=SC2086
  [ -z "$missing" ] || docker save $missing | docker exec -i $node ctr images import - >/dev/null &
done
wait

# Pods reach Opklar on this machine through Docker's host gateway, by address: pods do not resolve Docker names.
HOST_IP=$(docker run --rm --network $NET alpine:3 getent ahostsv4 host.docker.internal | awk 'NR==1 {print $1}')
[ -n "$HOST_IP" ] || { echo "could not find this machine's address from the cluster's network" >&2; exit 1; }
URL=${OPKLAR_OTLP_URL:-${ORIEL_OTLP_URL:-http://opklar-ingestion:${OPKLAR_INGEST_PORT:-${ORIEL_INGEST_PORT:-8080}}}}
step "collector and shop, sending to $URL"
until k get serviceaccount default >/dev/null 2>&1; do sleep 1; done
sed -e "s#OPKLAR_OTLP_URL_VALUE#\"$URL\"#" -e "s#OPKLAR_HOST_IP#\"$HOST_IP\"#" collector.yaml | k apply -f - >/dev/null
k -n observability create secret generic opklar --from-literal=api-key="$OPKLAR_API_KEY" --dry-run=client -o yaml | k apply -f - >/dev/null
k apply -f - >/dev/null <<NS
apiVersion: v1
kind: Namespace
metadata: { name: shop }
NS
k -n shop create secret generic opklar --from-literal=api-key="$OPKLAR_API_KEY" --dry-run=client -o yaml | k apply -f - >/dev/null
sed -e "s#OPKLAR_OTLP_URL_VALUE#\"$URL\"#" -e "s#OPKLAR_HOST_IP#\"$HOST_IP\"#" shop.yaml | k apply -f - >/dev/null
k -n observability rollout status ds/otel-agent --timeout=180s >/dev/null
k -n shop wait --for=condition=Available deploy -l 'app notin (report-builder)' --timeout=300s >/dev/null # report-builder fails on purpose
k get pods -A -o wide
step "done: the Infrastructure page fills in within a minute. kubeconfig: $KUBECONFIG"
