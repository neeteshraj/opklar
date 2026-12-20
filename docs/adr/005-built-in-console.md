# 005: A built-in console; Grafana and Jaeger stay, as an option

**Status:** accepted. Revised: the console moved from plain HTML to Next.js.

## Context

There are two kinds of thing to look at, and they have different audiences:

1. **The data**: events, funnels, retention, experiments and failed events. Product and engineering teams look at this.
2. **SplitStream's own health**: latency, consumer lag, errors and traces. The people who operate it look at this.

## Decision

**For the data, a console built into the query API.** It is a Next.js app with Tailwind CSS and shadcn/ui, exported to static files at build time and served at `/console/`. There is no Next.js server: the Docker image builds the console in its own stage and carries only the output.

The first version was three plain files with no framework. It worked, but it did not look or feel like the analytics products people compare it with, and every new chart or control had to be written from scratch. Next.js with shadcn/ui gives accessible components and a design system. The static export keeps what mattered about the first version: nothing extra to deploy or operate.

Security does not regress. Each HTML page is served with a content security policy that allows that page's own inline scripts by hash and nothing else (`services/query-api/console-csp.ts`). Data from events is always rendered as text.

**For SplitStream's health, keep standard tools and make them optional.** All three services emit OpenTelemetry, so teams can send it to whatever they already run. In Docker Compose, Grafana, Prometheus, Jaeger and the Collector start only with `make up OBSERVABILITY=1`.

## Consequences

- Building the image needs `npm ci` and a Next.js build: about a minute more.
- Next.js features that need a server, such as server actions, rewrites and middleware, are unavailable. Everything the console needs comes from the JSON API.
- `tests/console.test.ts` drives every page in headless Chrome and fails on any page error or CSP violation.
- Health checks and alerts need the optional profile. `make chaos` turns it on itself.
