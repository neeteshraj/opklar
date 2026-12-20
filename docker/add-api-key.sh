#!/bin/sh
# Usage: add-api-key.sh <ingest|query> <key> <project_id>. Only the key's sha256 is stored.
set -eu
digest=$(printf %s "$2" | sha256sum | cut -d' ' -f1)
redis-cli -h "${REDIS_HOST:-localhost}" HSET "apikeys:$1" "$digest" "$3" >/dev/null
echo "$1 key added for project $3"
