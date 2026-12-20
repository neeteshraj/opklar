# 005: A built-in console, without a framework; Grafana and Jaeger stay, as an option

**Status:** accepted

## Context

There are two kinds of thing to look at, and they have different audiences:

1. **The data**: events, experiments and failed events. Product and engineering teams look at this, and before the console they could only do so through raw API calls.
2. **SplitStream's own health**: latency, consumer lag, errors and traces. The people who operate it look at this.

## Decision

**For the data, build a console into the query API**, served at `/console/` as three static files: HTML, CSS and plain JavaScript. Charts are hand-drawn SVG.

We did not use Next.js or another framework, because:

- they need a build step, a large dependency tree, and for Next.js usually its own server and deployment
- their main strengths (server rendering, search engines, routing across many pages) do not apply to four internal screens backed by an existing JSON API
- with no third-party code on the page, the console runs under a strict content security policy (`script-src 'self'`) while displaying arbitrary user-supplied data, which it inserts as text and never as HTML

**For SplitStream's health, keep standard tools and make them optional.** All three services emit OpenTelemetry, so teams can send it to whatever they already run, such as Grafana, Datadog or Honeycomb. In Docker Compose, Grafana, Prometheus, Jaeger and the Collector start only with `make up OBSERVABILITY=1`. Rebuilding dashboards, alerting and trace storage would take months and add nothing that a team would choose SplitStream for.

## Consequences

- The console has no components, state library or type checking. If it grows into a larger product UI (accounts, many screens, several people building it), move it to React with Vite, built to static files and still served by the query API.
- `tests/console.test.ts` drives every page in headless Chrome and fails on any page error. It is what makes plain JavaScript safe to change.
- Health checks and alerts need the optional profile. `make chaos` turns it on itself.
