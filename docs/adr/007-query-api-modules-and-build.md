# 007: Class-based modules with decorators, and a build step

**Status:** accepted.

## Context

The query API grew one file per area (traces, logs, metrics, alerts...), each mixing HTTP handling, SQL and business rules, with helpers copied between files. Alert evaluation needed the metric query, which lived inside a route handler.

Services ran as TypeScript directly in Node, which only strips types. That rules out decorators: they are runtime syntax, not types, and Node 26 does not support them yet.

## Decision

- **Modules by domain**, under `services/query-api/modules/<domain>/`, each with the same layers:
  - `repository.ts`: data access only, the SQL (and Redis where a module keeps state there). Extends `BaseRepository`.
  - `service.ts`: the module's rules, combined from one or more repositories. Extends `BaseService`.
  - `controller.ts`: HTTP. Its decorated methods are the module's routes: each validates the request, calls the service and shapes the response. Extends `BaseController`.
  - `schema.ts`: zod schemas and the types derived from them.
- **Standard (TC39) decorators**, defined in `lib/di.ts`, with no framework:
  - `@Controller(prefix, ...deps)`, with `@Get`, `@Post`, `@Put` and `@Delete` on its methods.
  - `@Service(...deps)` and `@Repository(...deps)`.
  - The `deps` are the constructor's arguments, in order: classes, or tokens for values such as `DB` and `REDIS`.
  - A small `Container` builds each class once and shares it; `mount` registers every controller's routes.
- **Configuration is read once**, in `main.ts`, and passed in. Modules do not read `process.env`.
- **A build step.** `npm run build` compiles `services/` to `dist/services/` with `tsc`, targeting ES2024 so decorators are compiled. Docker, compose, the Helm chart, the Makefile and the unit tests run the compiled JavaScript, with source maps so stack traces show TypeScript lines. End-to-end tests, the demo and the examples still run as TypeScript, since they use no decorators.

## Consequences

- **Adding an endpoint:** a method with a route decorator on the module's controller. **Adding a module:** its four files and one line in `app.ts`'s controller list.
- Some services only pass calls through to their repository (catalog, logs). That is the cost of every module having the same shape.
- Decorator dependencies are not type-checked against constructor parameters. A mismatch fails when the container builds the class, at startup, which the end-to-end tests cover.
- Constructor parameter properties (`constructor(private x: X)`) are still not used. The TypeScript run directly elsewhere (tests, demo) is type-stripped, and `erasableSyntaxOnly` stays on for one rule everywhere.
- We do not adopt NestJS: its decorators predate the standard and rely on runtime type metadata. Fastify, explicit dependency lists and about 100 lines of our own code cover what we need.
