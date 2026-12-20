.DEFAULT_GOAL := help
COMPOSE := docker compose --profile observability
CORE := ingestion-api stream-worker query-api
# make up OBSERVABILITY=1 adds Grafana, Prometheus, Jaeger and the OpenTelemetry Collector.
ifdef OBSERVABILITY
UP := COMPOSE_PROFILES=observability OTEL_ENDPOINT=http://otel-collector:4318 docker compose up -d --build --wait --remove-orphans $(CORE) otel-collector jaeger prometheus grafana
else
UP := docker compose up -d --build --wait --remove-orphans $(CORE)
endif

help: ## List the targets
	@grep -hE '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-14s %s\n", $$1, $$2}'

up: ## Start the stack and the console (localhost:8081). OBSERVABILITY=1 adds Grafana, Prometheus and Jaeger
	$(UP)

down: ## Stop the stack, keep its data
	$(COMPOSE) down

clean: ## Stop the stack and DELETE its data
	$(COMPOSE) down -v

logs: ## Follow the service logs
	$(COMPOSE) logs -f ingestion-api stream-worker query-api

test: node_modules ## Lint, typecheck, build and unit tests
	npm run lint && npm run typecheck && npm test

e2e: node_modules ## End-to-end tests (needs `make up`)
	npm run e2e

vectors: node_modules ## Check every example client against contracts/bucketing-vectors.json
	sh examples/verify.sh

demo: node_modules ## Send demo traffic (traces from six services, plus events) until Ctrl-C: make demo RATE=20
	node load-tests/demo.ts $(or $(RATE),20)

bench: ## Sustained 10k events/s over REST, then gRPC (DURATION=5m)
	sh load-tests/bench.sh

burst: ## Traffic spike past the rate limit
	k6 run load-tests/k6-burst.js

helm-test: ## Install the Helm chart on a throwaway k3s cluster in Docker and send events through it
	bash charts/test/run.sh

chaos: ## Kill ClickHouse, stall Redis, inject poison; verify nothing is lost and alerts fire
	$(MAKE) up OBSERVABILITY=1
	bash load-tests/chaos.sh

api-key: ## Add a key: make api-key SCOPE=ingest KEY=... PROJECT=...
	@$(COMPOSE) exec -T redis sh -s -- "$(SCOPE)" "$(KEY)" "$(PROJECT)" < docker/add-api-key.sh

# `make replay-dlq -- --since=1h`: make reads --since=1h as a variable, hence MAKEOVERRIDES,
# and --dry-run as a goal, hence MAKECMDGOALS.
replay-dlq: ## Re-enqueue dead letters: make replay-dlq -- --since=1h --error=TEXT --dry-run
	@$(COMPOSE) exec -T stream-worker node dist/services/stream-worker/replay-dlq.js $(MAKEOVERRIDES) $(filter --%,$(MAKECMDGOALS))

--%:
	@:

node_modules: package-lock.json
	npm ci
	@touch $@

.PHONY: help up demo down clean logs test e2e vectors bench burst chaos api-key replay-dlq helm-test
