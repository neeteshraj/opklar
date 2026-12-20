#!/bin/sh
# Checks each example against the shared bucketing vectors. Toolchains run in Docker.
#   sh examples/verify.sh [typescript python dotnet java swift]
# With SPLITSTREAM_URL set (http://ingestion-api:8080 inside the compose network), also sends a real event.
set -eu
cd "$(dirname "$0")/.."
V=/repo/contracts/bucketing-vectors.json
run() {
  image=$1; shift
  docker run --rm -v "$PWD:/repo:ro" ${NETWORK:+--network "$NETWORK"} ${SPLITSTREAM_URL:+-e SPLITSTREAM_URL="$SPLITSTREAM_URL"} "$image" sh -euc "$*"
}
for lang in ${@:-typescript python dotnet java swift}; do
  case $lang in
    typescript) run node:24-slim "node /repo/examples/typescript-node/verify.ts" ;;
    python) run python:3.13-slim "pip install -q --root-user-action=ignore -r /repo/examples/python-fastapi/requirements.txt && PYTHONDONTWRITEBYTECODE=1 python /repo/examples/python-fastapi/verify.py" ;;
    dotnet) run mcr.microsoft.com/dotnet/sdk:9.0 "cp -r /repo/examples/dotnet-aspnet /tmp/app && cd /tmp/app && dotnet run -- --verify $V" ;;
    java) run maven:3-eclipse-temurin-21 "cp -r /repo/examples/java-spring-boot /tmp/app && cd /tmp/app && mvn -q -ntp package && java -jar target/splitstream-example-0.1.0.jar --verify $V" ;;
    swift) run swift:6.2 "mkdir /tmp/app && cd /repo/examples/swift-ios && cp -r Package.swift Sources /tmp/app && cd /tmp/app && swift run -q verify $V" ;;
    *) echo "unknown example: $lang"; exit 1 ;;
  esac
done
