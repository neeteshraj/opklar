.DEFAULT_GOAL := help
COMPOSE := docker compose
# Host ports from .env, when set (by their former names too), for the load tests and the demo; only these lines are read.
$(foreach v,$(shell sed -nE 's/^(OPKLAR|ORIEL)_((INGEST|GRPC)_PORT=[0-9]+)$$/OPKLAR_\2/p' .env 2>/dev/null),$(eval export $(v)))

help: ## List the targets
	@grep -hE '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-14s %s\n", $$1, $$2}'

up: ## Start the stack and the console (localhost:8081)
	$(COMPOSE) up -d --build --wait --remove-orphans

down: ## Stop the stack, keep its data
	$(COMPOSE) down

clean: ## Stop the stack and DELETE its data
	$(COMPOSE) down -v

logs: ## Follow the service logs
	$(COMPOSE) logs -f ingestion-api stream-worker query-api

test: node_modules console/node_modules ## Lint, typecheck, build and unit tests
	npm run lint && npm run typecheck && npm test

check: node_modules console/node_modules ## Everything CI checks, on this machine, at once (needs Docker, helm, jq and trivy)
	bash scripts/release.sh check

release: node_modules console/node_modules ## The checks, then the image for amd64 and arm64: PUSH=1 publishes it to ghcr.io
	bash scripts/release.sh release

e2e: node_modules console/node_modules ## End-to-end tests (needs `make up`)
	npm run build --prefix console
	npm run e2e

demo: node_modules ## Send demo traffic (traces from six services, plus events) until Ctrl-C: make demo RATE=20
	node load-tests/demo.ts $(or $(RATE),20)

bench: ## Sustained 10k events/s over REST, then gRPC (DURATION=5m)
	sh load-tests/bench.sh

burst: ## Traffic spike past the rate limit
	k6 run -e OPKLAR_INGEST_PORT=$(or $(OPKLAR_INGEST_PORT),8080) load-tests/k6-burst.js

helm-test: ## Install the Helm chart on a throwaway k3s cluster in Docker and send events through it
	bash charts/test/run.sh

chaos: ## Kill ClickHouse, stall Redis, inject poison; verify nothing is lost and Opklar recorded each failure
	$(MAKE) up
	bash load-tests/chaos.sh

# `make replay-dlq -- --since=1h`: make reads --since=1h as a variable, hence MAKEOVERRIDES,
# and --dry-run as a goal, hence MAKECMDGOALS.
replay-dlq: ## Re-enqueue dead letters: make replay-dlq -- --since=1h --error=TEXT --dry-run
	@$(COMPOSE) exec -T stream-worker node dist/services/stream-worker/replay-dlq.js $(MAKEOVERRIDES) $(filter --%,$(MAKECMDGOALS))

--%:
	@:

node_modules: package-lock.json
	npm ci
	@touch $@

console/node_modules: console/package-lock.json
	npm ci --prefix console
	@touch $@

.PHONY: help up demo down clean logs test check release e2e bench burst chaos replay-dlq helm-test
