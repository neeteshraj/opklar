# SplitStream console

The web console, served by the query API at `/console/`. Next.js 16, Tailwind CSS 4 and shadcn/ui, built as a static export: there is no Next.js server to run.

## Develop

Against a running stack (`make up` at the repository root):

```sh
# Let the dev server call the query API from another origin, then restart it.
CORS_ORIGIN=http://localhost:3000 docker compose up -d query-api
NEXT_PUBLIC_API_URL=http://localhost:8081 npm run dev
```

Open http://localhost:3000/console/ and sign in with a query key (`dev-query-key` locally).

## Build

`npm run build` writes the site to `out/`. The Docker image builds it in its own stage. Each HTML page is served with a content security policy that allows only that page's inline scripts, by hash (see `services/query-api/console-csp.ts`).

## Where things are

| Path | What |
|---|---|
| `app/` | One folder per page. State lives in the URL, so every view can be shared. |
| `components/kit.tsx` | Panels, KPI cards, sparklines, the segmented control. |
| `components/time-chart.tsx`, `funnel-chart.tsx`, `retention-grid.tsx` | The charts. |
| `components/ui/` | shadcn/ui components, added with `npx shadcn add`. |
| `lib/api.ts` | The API client and response types. |
