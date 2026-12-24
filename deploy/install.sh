#!/usr/bin/env bash
# Installs or upgrades Opklar on this machine with Docker Compose, and says what happened at every step.
#
#   ./install.sh            asks before changing anything it needs to (busy ports, missing settings)
#   ./install.sh --yes      takes every suggestion without asking, for scripts and CI
#
# It checks Docker, picks host ports that are free (suggesting others, or taking yours, when they are not),
# writes them and fresh secrets to .env next to docker-compose.yml, starts the stack and waits until every
# service is healthy. Only the console and the two OTLP ports reach the host: Redpanda, ClickHouse and Redis
# stay on Docker's internal network, so they never clash with anything already running here.
set -uo pipefail

cd "$(dirname "$0")" || exit 1
RAW=${OPKLAR_RAW_URL:-${ORIEL_RAW_URL:-https://raw.githubusercontent.com/neeteshraj/opklar/main/deploy}}
YES=0
[[ ${1:-} == --yes || ${1:-} == -y ]] && YES=1

if [[ -t 1 ]]; then B=$'\e[1m' G=$'\e[32m' Y=$'\e[33m' R=$'\e[31m' D=$'\e[2m' N=$'\e[0m'; else B='' G='' Y='' R='' D='' N=''; fi
step() { printf '\n%s==> %s%s\n' "$B" "$*" "$N"; }
ok() { printf '  %s✓%s %s\n' "$G" "$N" "$*"; }
warn() { printf '  %s!%s %s\n' "$Y" "$N" "$*"; }
fail() { printf '\n%s✗ %s%s\n' "$R" "$*" "$N" >&2; exit 1; }
# Answers come from the terminal even when this script arrives through a pipe (curl ... | bash).
if [[ -r /dev/tty ]] && { : </dev/tty; } 2>/dev/null; then TTY=/dev/tty; else TTY=/dev/stdin; fi
ask() { local reply; printf '  %s ' "$1" >&2; IFS= read -r reply <"$TTY" || reply=''; printf '%s' "$reply"; }

# ---------------------------------------------------------------- prerequisites
step "Checking Docker"
command -v docker >/dev/null || fail "Docker is not installed. Install Docker Engine or Docker Desktop: https://docs.docker.com/get-docker/"
docker info >/dev/null 2>&1 || fail "Docker is installed but not running (or this user may not use it). Start Docker, or add yourself to the docker group, and run this again."
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is missing (the 'docker compose' command). Install the compose plugin: https://docs.docker.com/compose/install/"
ok "$(docker --version | cut -d, -f1), compose $(docker compose version --short)"
MEM=$(docker info --format '{{.MemTotal}}' 2>/dev/null || echo 0)
# A machine sold with 6 GB reports a little less.
if ((MEM > 0 && MEM < 5632 * 1024 * 1024)); then
  warn "Docker has $((MEM / 1024 / 1024)) MB of memory; Opklar wants about 6 GB (ClickHouse takes up to 2.5, Redpanda and Redis up to 1 each)."
else
  ok "memory: $((MEM / 1024 / 1024 / 1024)) GB available to Docker"
fi

step "Getting the files"
# In a folder of another project this would start its containers and write into its settings.
for f in docker-compose.yml .env; do
  if [[ -f $f ]] && ! grep -qE 'OPKLAR_|ORIEL_' "$f"; then
    fail "The $f in $PWD belongs to something else. Give Opklar a folder of its own: mkdir opklar && mv install.sh opklar/ && cd opklar && ./install.sh"
  fi
done
for f in docker-compose.yml .env.example; do
  if [[ -f $f ]]; then ok "$f is here"; continue; fi
  curl -fsSL "$RAW/$f" -o "$f" || fail "Could not download $f from $RAW. Download it by hand next to this script."
  ok "downloaded $f"
done

# ---------------------------------------------------------------- .env
[[ -f .env ]] || { cp .env.example .env && chmod 600 .env && ok "created .env from .env.example"; }
# An installation from when Opklar was called Oriel keeps its names: settings, containers, volumes and database. The
# compose file tells one by this key too.
P=OPKLAR NAME=opklar
grep -q '^ORIEL_SELF_KEY=' .env && P=ORIEL NAME=oriel
PROJECT=${COMPOSE_PROJECT_NAME:-$NAME}
get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
set_env() {
  local tmp; tmp=$(mktemp)
  grep -vE "^$1=" .env >"$tmp"; printf '%s=%s\n' "$1" "$2" >>"$tmp"
  cat "$tmp" >.env; rm -f "$tmp"
}

step "Secrets"
for key in CLICKHOUSE_PASSWORD REDIS_PASSWORD ${P}_SELF_KEY; do
  if [[ -n $(get "$key") ]]; then ok "$key is set"; continue; fi
  # Hex only: these go inside connection URLs, where other characters need escaping.
  set_env "$key" "$(openssl rand -hex 24 2>/dev/null || head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  ok "$key generated"
done

# ---------------------------------------------------------------- ports
# A port is busy when something listens on it, unless it is this stack itself (an upgrade or a re-run).
ours=$(docker ps --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Ports}}' 2>/dev/null)
busy() {
  local p=$1
  grep -qE "(^|[ ,:])$p->" <<<"$ours" && return 1
  if command -v lsof >/dev/null && lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then return 0; fi
  if command -v ss >/dev/null && ss -ltnH "sport = :$p" 2>/dev/null | grep -q .; then return 0; fi
  (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null && return 0
  return 1
}
holder() { command -v lsof >/dev/null && lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | awk 'NR==2 {print $1}'; }
taken=" "
free_near() {
  local p=$1
  for ((i = 0; i < 200; i++)); do
    ((p > 65535)) && p=20000
    if [[ $taken != *" $p "* ]] && ! busy "$p"; then echo "$p"; return; fi
    ((p++))
  done
}
valid() { [[ $1 =~ ^[0-9]+$ ]] && (($1 >= 1 && $1 <= 65535)); }

choose() {
  local var=$1 what=$2 default=$3 current suggestion answer
  current=$(get "$var"); current=${current:-$default}
  if [[ $taken != *" $current "* ]] && ! busy "$current"; then
    ok "$what: $current is free"
    taken+="$current "; set_env "$var" "$current"; return
  fi
  local who; who=$(holder "$current")
  suggestion=$(free_near $((current + 1)))
  [[ -n $suggestion ]] || fail "No free port found near $current for $what. Free one, or set $var in .env."
  warn "$what: port $current is in use${who:+ by $who}. Free ports nearby: $suggestion$(n=$(free_near $((suggestion + 1))); [[ -n $n ]] && echo ", $n")"
  if ((YES)); then answer=$suggestion; else
    while true; do
      answer=$(ask "Use $suggestion? Press Enter to accept, or type another port:")
      answer=${answer:-$suggestion}
      if ! valid "$answer"; then warn "'$answer' is not a port (1-65535)."; continue; fi
      if [[ $taken == *" $answer "* ]]; then warn "$answer is already chosen for another of Opklar's ports."; continue; fi
      if busy "$answer"; then warn "$answer is in use too; pick another."; continue; fi
      ((answer < 1024)) && warn "$answer is below 1024: on Linux that needs root or a Docker configured to allow it."
      break
    done
  fi
  ok "$what: using $answer"
  taken+="$answer "; set_env "$var" "$answer"
}

step "Ports"
choose ${P}_PORT "console and query API" 8081
choose ${P}_INGEST_PORT "OTLP over HTTP" 8080
choose ${P}_GRPC_PORT "OTLP over gRPC" 50051
PORT=$(get ${P}_PORT) INGEST=$(get ${P}_INGEST_PORT) GRPC=$(get ${P}_GRPC_PORT)

# The addresses Opklar shows people follow the ports, unless they were set to a real host name.
step "Addresses"
host_of() { sed -E 's#^[a-z]+://##; s#[:/].*$##' <<<"$1"; }
public=$(get ${P}_PUBLIC_URL)
if [[ -z $public || $(host_of "$public") =~ ^(localhost|127\.0\.0\.1)$ ]]; then
  set_env ${P}_PUBLIC_URL "http://localhost:$PORT"
  set_env ${P}_INGEST_URL "http://localhost:$INGEST"
  set_env ${P}_GRPC_URL "localhost:$GRPC"
  # Plain HTTP on localhost: a Secure cookie would never come back, so sign-in would fail.
  [[ $(get COOKIE_SECURE) == false ]] || { set_env COOKIE_SECURE false; warn "COOKIE_SECURE set to false for plain HTTP on localhost. Behind HTTPS, set ${P}_PUBLIC_URL to the https address and COOKIE_SECURE=true."; }
  ok "console at http://localhost:$PORT"
else
  ok "console at $public (from .env; your proxy forwards to port $PORT)"
fi

# ---------------------------------------------------------------- start
step "Starting Opklar"
docker compose -p "$PROJECT" config -q 2>/tmp/opklar-config.$$ || { cat /tmp/opklar-config.$$ >&2; rm -f /tmp/opklar-config.$$; fail "docker-compose.yml or .env is not valid (above)."; }
rm -f /tmp/opklar-config.$$
printf '  %spulling images (the first time takes a few minutes)%s\n' "$D" "$N"
docker compose -p "$PROJECT" pull --quiet --policy missing || fail "Could not pull the images. If the Opklar image is private, run: docker login ghcr.io"
ok "images ready"
# An upgrade may fill a new rollup from every span kept, before anything else starts: setup gives itself half an hour for it.
if ! docker compose -p "$PROJECT" up -d --wait --wait-timeout 1800; then
  printf '\n%sSome services did not become healthy:%s\n' "$R" "$N" >&2
  docker compose -p "$PROJECT" ps -a --format '  {{.Service}}: {{.Status}}' >&2
  for s in $(docker compose -p "$PROJECT" ps -a --format '{{.Service}} {{.State}} {{.Health}}' | awk '$2 != "running" || ($3 != "" && $3 != "healthy") {print $1}'); do
    [[ $s == setup ]] && [[ $(docker compose -p "$PROJECT" ps -a --format '{{.Service}} {{.ExitCode}}' | awk '$1=="setup"{print $2}') == 0 ]] && continue
    printf '\n%s--- last lines from %s ---%s\n' "$B" "$s" "$N" >&2
    docker compose -p "$PROJECT" logs --no-color --tail 25 "$s" >&2
  done
  fail "Opklar did not start. Fix what the logs above say, then run this script again: it keeps your settings and data."
fi
docker compose -p "$PROJECT" ps --format '  {{.Service}}: {{.Status}}'

curl -fsS "http://localhost:$PORT/healthz" >/dev/null 2>&1 && ok "console answers on port $PORT" || warn "the console did not answer on http://localhost:$PORT/healthz yet"
curl -fsS "http://localhost:$INGEST/healthz" >/dev/null 2>&1 && ok "ingestion answers on port $INGEST" || warn "ingestion did not answer on http://localhost:$INGEST/healthz yet"

public=$(get ${P}_PUBLIC_URL)
printf '\n%s%sOpklar is running.%s\n' "$B" "$G" "$N"
cat <<EOF

  Console       $public/console   (sign up: the first account owns this server)
  OTLP/HTTP     $(get ${P}_INGEST_URL)
  OTLP/gRPC     $(get ${P}_GRPC_URL)

  Send telemetry with your project's ingest key in the x-api-key header (Settings shows it).
  Stop:     docker compose -p $PROJECT down          (data is kept)
  Upgrade:  set ${P}_VERSION in .env, run ./install.sh again
  Logs:     docker compose -p $PROJECT logs -f query-api
EOF
