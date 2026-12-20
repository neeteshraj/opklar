import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { Shell } from '@/components/shell'
import type { PanelQuery } from '@/lib/api'
import { timeSearch } from '@/lib/time'
import { AlertPage, AlertsPage } from '@/pages/alerts'
import { SloPage, SlosPage } from '@/pages/slos'
import { DashboardPage, DashboardsPage } from '@/pages/dashboards'
import { ExceptionPage, ExceptionsPage } from '@/pages/exceptions'
import { DeadLettersPage } from '@/pages/dead-letters'
import { EventsPage } from '@/pages/events'
import { ExperimentPage, ExperimentsPage } from '@/pages/experiments'
import { FunnelsPage } from '@/pages/funnels'
import { LivePage } from '@/pages/live'
import { LogsPage } from '@/pages/logs'
import { MetricsPage } from '@/pages/metrics'
import { OverviewPage } from '@/pages/overview'
import { RetentionPage } from '@/pages/retention'
import { ServicePage } from '@/pages/service'
import { SettingsPage } from '@/pages/settings'
import { ServicesPage } from '@/pages/services'
import { TracePage } from '@/pages/trace'
import { TracesPage } from '@/pages/traces'

// Every page keeps its state in the URL. Invalid values fall back to defaults instead of failing.
const str = z.string().optional().catch(undefined)
const list = z.array(z.string()).optional().catch(undefined)

const root = createRootRoute({ component: Shell })
const index = createRoute({ getParentRoute: () => root, path: '/', beforeLoad: () => redirect({ to: '/overview' }) })
const overview = createRoute({ getParentRoute: () => root, path: '/overview', component: OverviewPage, validateSearch: timeSearch })
const services = createRoute({ getParentRoute: () => root, path: '/services', component: ServicesPage, validateSearch: timeSearch.extend({ q: str }) })
export const serviceRoute = createRoute({
  getParentRoute: () => root,
  path: '/services/$service',
  component: ServicePage,
  validateSearch: timeSearch.extend({ tab: z.enum(['overview', 'operations', 'runtime', 'dependencies', 'versions', 'logs', 'exceptions']).optional().catch(undefined) }),
})
export const tracesRoute = createRoute({
  getParentRoute: () => root,
  path: '/traces',
  component: TracesPage,
  validateSearch: timeSearch.extend({
    service: list,
    operation: str,
    status: z.enum(['error', 'ok']).optional().catch(undefined),
    min_ms: z.coerce.number().optional().catch(undefined),
    max_ms: z.coerce.number().optional().catch(undefined),
    where: list,
    all: z.boolean().optional().catch(undefined),
  }),
})
export const logsRoute = createRoute({
  getParentRoute: () => root,
  path: '/logs',
  component: LogsPage,
  validateSearch: timeSearch.extend({
    service: list,
    level: list,
    q: str,
    where: list,
    trace_id: str,
    span_id: str,
    live: z.boolean().optional().catch(undefined),
    view: z.enum(['patterns']).optional().catch(undefined),
  }),
})
export const metricsRoute = createRoute({
  getParentRoute: () => root,
  path: '/metrics',
  component: MetricsPage,
  validateSearch: timeSearch.extend({ metric: str, agg: str, group_by: list, where: list }),
})
const dashboards = createRoute({ getParentRoute: () => root, path: '/dashboards', component: DashboardsPage, validateSearch: timeSearch })
const dashboard = createRoute({ getParentRoute: () => root, path: '/dashboards/$id', component: DashboardPage, validateSearch: timeSearch.extend({ service: str }) })
export const alertsRoute = createRoute({
  getParentRoute: () => root,
  path: '/alerts',
  component: AlertsPage,
  // create=true opens the rule editor, filled in from the rest (the Metrics explorer links here).
  validateSearch: z.object({
    create: z.boolean().optional().catch(undefined),
    // A whole query, from a dashboard panel; the metric fields below come from the Metrics explorer.
    query: z.custom<PanelQuery>((v) => typeof v === 'object' && v !== null && ['metrics', 'traces', 'logs', 'exceptions'].includes((v as { source?: string }).source ?? '')).optional().catch(undefined),
    name: str,
    metric: str,
    agg: str,
    group_by: list,
    where: list,
  }),
})
const slos = createRoute({ getParentRoute: () => root, path: '/slos', component: SlosPage })
const slo = createRoute({ getParentRoute: () => root, path: '/slos/$id', component: SloPage })
const alert = createRoute({ getParentRoute: () => root, path: '/alerts/$id', component: AlertPage, validateSearch: timeSearch })
export const exceptionsRoute = createRoute({
  getParentRoute: () => root,
  path: '/exceptions',
  component: ExceptionsPage,
  validateSearch: timeSearch.extend({
    status: z.enum(['open', 'resolved', 'ignored', 'all']).optional().catch(undefined),
    origin: z.boolean().optional().catch(undefined),
    q: str,
    service: list,
    trace_id: str,
  }),
})
const exception = createRoute({ getParentRoute: () => root, path: '/exceptions/$fingerprint', component: ExceptionPage, validateSearch: timeSearch })
export const traceRoute = createRoute({ getParentRoute: () => root, path: '/traces/$traceId', component: TracePage, validateSearch: z.object({ span: str }) })
const serviceMap = createRoute({ getParentRoute: () => root, path: '/service-map', // The graph library is the heaviest dependency: loaded only when the map is opened.
  component: lazyRouteComponent(() => import('@/pages/service-map'), 'ServiceMapPage'), validateSearch: timeSearch })
export const eventsRoute = createRoute({
  getParentRoute: () => root,
  path: '/events',
  component: EventsPage,
  validateSearch: timeSearch.extend({ event: str, measure: str, property: str, group: str, where: list }),
})
export const funnelsRoute = createRoute({
  getParentRoute: () => root,
  path: '/funnels',
  component: FunnelsPage,
  validateSearch: timeSearch.extend({ steps: list, window: str }),
})
export const retentionRoute = createRoute({
  getParentRoute: () => root,
  path: '/retention',
  component: RetentionPage,
  validateSearch: z.object({ start: str, back: str, unit: z.enum(['day', 'week', 'month']).optional().catch(undefined), periods: z.coerce.number().optional().catch(undefined) }),
})
const experiments = createRoute({ getParentRoute: () => root, path: '/experiments', component: ExperimentsPage })
export const experimentRoute = createRoute({
  getParentRoute: () => root,
  path: '/experiments/$id',
  component: ExperimentPage,
  validateSearch: z.object({ metric: str, control: str, split: str }),
})
export const liveRoute = createRoute({ getParentRoute: () => root, path: '/live', component: LivePage, validateSearch: z.object({ event: str }) })
const settings = createRoute({ getParentRoute: () => root, path: '/settings', component: SettingsPage, validateSearch: z.object({ welcome: z.boolean().optional().catch(undefined) }) })
const deadLetters = createRoute({ getParentRoute: () => root, path: '/dead-letters', component: DeadLettersPage })

const routeTree = root.addChildren([index, overview, services, serviceRoute, tracesRoute, traceRoute, logsRoute, metricsRoute, dashboards, dashboard, alertsRoute, alert, slos, slo, exceptionsRoute, exception, serviceMap, eventsRoute, funnelsRoute, retentionRoute, experiments, experimentRoute, liveRoute, deadLetters, settings])

export const router = createRouter({ routeTree, basepath: '/console', defaultPreload: 'intent', scrollRestoration: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
