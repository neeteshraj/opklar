#!/usr/bin/env bash
# What GitHub's CI and release workflows do, on this machine: every check at once, then the image for both
# architectures. `make check` runs the checks; `make release` also builds the image; PUSH=1 publishes it.
set -uo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p 'require("./package.json").version')
IMAGE=${IMAGE:-ghcr.io/neeteshraj/opklar}
# Published by the former name as well: Compose files and charts from before the rename pull that one.
FORMER=${IMAGE/%opklar/oriel}
LOGS=$(mktemp -d)

run() {
  local name=$1; shift
  if "$@" > "$LOGS/$name.log" 2>&1; then echo "ok    $name"; else echo "FAIL  $name ($LOGS/$name.log)"; touch "$LOGS/failed"; fi
}
# tar: install-time only and removed from the image (see docker/Dockerfile).
audit() {
  npm audit --json > "$LOGS/audit.json" || true
  jq -e '[.vulnerabilities[] | select(.severity == "high" or .severity == "critical") | .name] - ["tar"] == []' "$LOGS/audit.json"
}
# The chart installs the image of its own version: they must agree, or Helm asks for one that does not exist.
versions() { grep -qx "appVersion: \"$VERSION\"" charts/opklar/Chart.yaml && grep -qx "version: $VERSION" charts/opklar/Chart.yaml; }
scan() { docker build -q -f docker/Dockerfile -t opklar:check . && trivy image --quiet --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 opklar:check; }

run versions versions &
run lint npm run lint &
run typecheck npm run typecheck &
run unit npm test &
run contract npx -y @redocly/cli@2 lint contracts/openapi.yaml &
run chart helm lint charts/opklar --set kafka.brokers=k:9092,clickhouse.url=http://c,redis.url=redis://r &
run dependencies audit &
run image-scan scan &
wait
[ ! -e "$LOGS/failed" ] || exit 1
[ "${1:-check}" = release ] || exit 0

[ -z "$(git status --porcelain)" ] || { echo "Uncommitted changes: the image must match a commit."; exit 1; }
if [ "${PUSH:-}" = 1 ]; then out=(--push -t "$IMAGE:$VERSION" -t "$IMAGE:latest" -t "$FORMER:$VERSION" -t "$FORMER:latest"); else out=(--output type=cacheonly); fi
docker buildx build --platform linux/amd64,linux/arm64 -f docker/Dockerfile "${out[@]}" . || exit 1
[ "${PUSH:-}" = 1 ] && echo "published $IMAGE:$VERSION and :latest, and as $FORMER" || echo "built $VERSION for amd64 and arm64; PUSH=1 publishes it"
