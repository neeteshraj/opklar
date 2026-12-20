# 005: The console is a React single-page app, built with Vite

**Status:** accepted. Third revision: plain HTML, then Next.js, now Vite.

## Context

The console is Oriel's main interface: service tables, time-series charts, trace waterfalls, a service map and, later, log and metric explorers over large result sets. Every view keeps its state in the URL. The query API serves the console, so it needs no server of its own.

## Decision

React, built with Vite, routed with TanStack Router. Data comes from TanStack Query; the components are shadcn/ui on Radix and Tailwind; charts are uPlot; the service map is React Flow with a dagre layout.

- **React rather than Angular**, for its visualisation libraries: fast charts, graph layout, virtualised tables. Most observability front ends (Grafana, Jaeger, SigNoz) use React for this reason.
- **Vite rather than Next.js.** We used Next.js only as a static export and so paid for its limits (no rewrites, `basePath` and trailing-slash workarounds, server-oriented APIs) without using its server. Vite builds a plain single-page app.
- **TanStack Router** validates every route's search parameters with zod, so a hand-edited or outdated URL falls back to defaults instead of breaking a page.
- **uPlot** draws tens of thousands of points smoothly, which observability charts need.

The build has no inline scripts, so the query API serves every page with `script-src 'self'`. Any `/console/...` path that is not a file returns the app, which routes itself.

## Consequences

- `npm run build` in `console/` writes `dist/`. The Docker image builds it in its own stage.
- `npm run dev` proxies `/v1` to a local stack, so development needs no CORS setup.
- The service map's graph library is loaded only when the map is opened.
- `tests/console.test.ts` drives every page in headless Chrome and fails on any page error or CSP violation.
