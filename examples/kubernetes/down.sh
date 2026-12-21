#!/usr/bin/env bash
# Removes the demo cluster that up.sh started.
cd "$(dirname "$0")"
docker rm -f oriel-k8s-server oriel-k8s-agent-1 oriel-k8s-agent-2 >/dev/null 2>&1
docker network rm oriel-k8s >/dev/null 2>&1
rm -f .kubeconfig
echo "removed"
