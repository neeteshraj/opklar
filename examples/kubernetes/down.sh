#!/usr/bin/env bash
# Removes the demo cluster that up.sh started.
cd "$(dirname "$0")"
# Started before the rename, it is called oriel.
docker rm -f {opklar,oriel}-k8s-{server,agent-1,agent-2} >/dev/null 2>&1
docker network rm {opklar,oriel}-k8s >/dev/null 2>&1
rm -f .kubeconfig
echo "removed"
