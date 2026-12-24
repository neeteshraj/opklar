# gateway (Node)

The public API of the [example shop](../README.md): a Node service instrumented with the standard OpenTelemetry Node SDK (`instrument.ts`). It answers from the catalog and places orders through the orders service; every call carries the trace on. Run the whole shop with `docker compose -f examples/docker-compose.yml up`.

What it sends:

| Signal | What |
| --- | --- |
| Traces | A server span per request, named by route (`POST /api/checkout`), and a client span for each call to the catalog and orders, which continue the trace |
| Logs | Warnings for slow reports, errors when a service behind it fails; each carries its trace id |
| Metrics | `http.server.request.duration` and `http.client.request.duration` from the instrumentation, plus `gateway.checkouts` |
| Events | `product_viewed` and `checkout_started`, through the small event client in `opklar.ts` |

## In your own service

Copy `instrument.ts` and load it first: `node --import ./instrument.ts your-app.js`, with `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS=x-api-key=<key>` and `OTEL_SERVICE_NAME` set. The `register(...)` line is only needed when the app is ES modules. Add the instrumentations for what you use (Express, pg, Redis...) from `@opentelemetry/auto-instrumentations-node`. Node 22.18 or newer runs the TypeScript directly.
