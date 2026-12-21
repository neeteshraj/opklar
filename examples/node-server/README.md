# Node service with OpenTelemetry

A small shop API (`server.ts`) instrumented with the standard OpenTelemetry Node SDK (`instrument.ts`). Nothing in it is specific to Oriel: the same variables point it at any OTLP backend.

What it sends:

| Signal | What |
| --- | --- |
| Traces | A server span per request, named by route (`POST /api/checkout`), with client spans for its database queries and its card processor call |
| Exceptions | `PaymentDeclined`, recorded on the request's span with its stack, a few times in a hundred checkouts |
| Logs | Info on each order, warnings for missing products and slow reports, errors for failed checkouts; each carries its trace id |
| Metrics | `http.server.request.duration` from the instrumentation, plus `shop.orders` (counter), `shop.order.value` (histogram) and `shop.stock.items` (gauge) |

## Run it

Needs Node 22.18 or newer (it runs TypeScript directly). Take an ingest key from Settings → API keys in the console.

```sh
npm install
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:8080 \
OTEL_EXPORTER_OTLP_HEADERS="x-api-key=<your ingest key>" \
OTEL_SERVICE_NAME=node-shop \
npm start
```

It serves on port 3000 (`PORT` to change). `TRAFFIC=5` makes it send itself five requests a second, so the Overview, Services, Traces, Logs and Exceptions pages fill in within a minute; `npm run traffic` does the same.

Endpoints: `GET /api/products`, `GET /api/products/:id`, `POST /api/checkout`, `GET /api/report` (slow on purpose), `GET /health`.

## In your own service

Copy `instrument.ts` and load it first: `node --import ./instrument.ts your-app.js`. The `register(...)` line is only needed when the app is ES modules. Add the instrumentations for what you use (Express, pg, Redis...) from `@opentelemetry/auto-instrumentations-node`.
