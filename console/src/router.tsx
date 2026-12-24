import { createRootRoute, createRoute, createRouter, lazyRouteComponent } from '@tanstack/react-router'
import { z } from 'zod'
import { NotFound } from '@/components/not-found'
import { Shell } from '@/components/shell'
import type { PanelQuery } from '@/lib/api'
import { timeSearch } from '@/lib/time'

// Each page's code loads when it is first opened, so the first screen does not wait for all of them.
const page = lazyRouteComponent

// Every page keeps its state in the URL. Invalid values fall back to defaults instead of failing.
const str = z.string().optional().catch(undefined)
const list = z.array(z.string()).optional().catch(undefined)

const root = createRootRoute({ component: Shell })
// / opens the person's chosen start page, or the overview.
const index = createRoute({ getParentRoute: () => root, path: '/', component: page(() => import('@/components/home'), 'Home') })
const overview = createRoute({ getParentRoute: () => root, path: '/overview', component: page(() => import('@/pages/overview'), 'OverviewPage'), validateSearch: timeSearch.extend({ matter: str }) })
const services = createRoute({ getParentRoute: () => root, path: '/services', component: page(() => import('@/pages/services'), 'ServicesPage'), validateSearch: timeSearch.extend({ q: str }) })
export const serviceRoute = createRoute({
  getParentRoute: () => root,
  path: '/services/$service',
  component: page(() => import('@/pages/service'), 'ServicePage'),
  validateSearch: timeSearch.extend({ tab: z.enum(['overview', 'operations', 'runtime', 'dependencies', 'versions', 'logs', 'exceptions']).optional().catch(undefined) }),
})
export const tracesRoute = createRoute({
  getParentRoute: () => root,
  path: '/traces',
  component: page(() => import('@/pages/traces'), 'TracesPage'),
  validateSearch: timeSearch.extend({
    service: list,
    operation: str,
    status: z.enum(['error', 'ok']).optional().catch(undefined),
    protocol: z.enum(['http', 'grpc', 'rpc', 'messaging', 'db']).optional().catch(undefined),
    min_ms: z.coerce.number().optional().catch(undefined),
    max_ms: z.coerce.number().optional().catch(undefined),
    where: list,
    all: z.boolean().optional().catch(undefined),
  }),
})
export const logsRoute = createRoute({
  getParentRoute: () => root,
  path: '/logs',
  component: page(() => import('@/pages/logs'), 'LogsPage'),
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
  component: page(() => import('@/pages/metrics'), 'MetricsPage'),
  validateSearch: timeSearch.extend({ metric: str, agg: str, group_by: list, where: list, compare: z.boolean().optional().catch(undefined) }),
})
const dashboards = createRoute({ getParentRoute: () => root, path: '/dashboards', component: page(() => import('@/pages/dashboards'), 'DashboardsPage'), validateSearch: timeSearch })
const dashboard = createRoute({ getParentRoute: () => root, path: '/dashboards/$id', component: page(() => import('@/pages/dashboards'), 'DashboardPage'), validateSearch: timeSearch.extend({ service: str, vars: z.record(z.string(), z.string()).optional().catch(undefined) }) })
export const alertsRoute = createRoute({
  getParentRoute: () => root,
  path: '/alerts',
  component: page(() => import('@/pages/alerts'), 'AlertsPage'),
  // create=true opens the rule editor, filled in from the rest (the Metrics explorer links here).
  validateSearch: z.object({
    create: z.boolean().optional().catch(undefined),
    // A whole query, from a dashboard panel; the metric fields below come from the Metrics explorer.
    query: z.custom<PanelQuery>((v) => typeof v === 'object' && v !== null && ['metrics', 'traces', 'logs', 'exceptions', 'vitals', 'profiles', 'uptime', 'replays'].includes((v as { source?: string }).source ?? '')).optional().catch(undefined),
    name: str,
    // From the Deployments page: alert when a deploy makes things worse.
    deploy: z.boolean().optional().catch(undefined),
    metric: str,
    agg: str,
    group_by: list,
    where: list,
  }),
})
const slos = createRoute({ getParentRoute: () => root, path: '/slos', component: page(() => import('@/pages/slos'), 'SlosPage') })
const slo = createRoute({ getParentRoute: () => root, path: '/slos/$id', component: page(() => import('@/pages/slos'), 'SloPage') })
const incidents = createRoute({ getParentRoute: () => root, path: '/incidents', component: page(() => import('@/pages/incidents'), 'IncidentsPage'), validateSearch: timeSearch.extend({ view: z.enum(['actions', 'noise']).optional().catch(undefined), status: z.enum(['open', 'done', 'all']).optional().catch(undefined), days: z.coerce.number().int().optional().catch(undefined) }) })
const incident = createRoute({ getParentRoute: () => root, path: '/incidents/$id', component: page(() => import('@/pages/incidents'), 'IncidentPage') })
const alert = createRoute({ getParentRoute: () => root, path: '/alerts/$id', component: page(() => import('@/pages/alerts'), 'AlertPage'), validateSearch: timeSearch })
export const exceptionsRoute = createRoute({
  getParentRoute: () => root,
  path: '/exceptions',
  component: page(() => import('@/pages/exceptions'), 'ExceptionsPage'),
  validateSearch: timeSearch.extend({
    status: z.enum(['open', 'resolved', 'ignored', 'all']).optional().catch(undefined),
    origin: z.boolean().optional().catch(undefined),
    q: str,
    service: list,
    trace_id: str,
  }),
})
const exception = createRoute({ getParentRoute: () => root, path: '/exceptions/$fingerprint', component: page(() => import('@/pages/exceptions'), 'ExceptionPage'), validateSearch: timeSearch })
export const traceRoute = createRoute({ getParentRoute: () => root, path: '/traces/$traceId', component: page(() => import('@/pages/trace'), 'TracePage'), validateSearch: z.object({ span: str }) })
const serviceMap = createRoute({ getParentRoute: () => root, path: '/service-map', // The graph library is the heaviest dependency: loaded only when the map is opened.
  component: page(() => import('@/pages/service-map'), 'ServiceMapPage'), validateSearch: timeSearch })
export const eventsRoute = createRoute({
  getParentRoute: () => root,
  path: '/events',
  component: page(() => import('@/pages/events'), 'EventsPage'),
  validateSearch: timeSearch.extend({ event: str, measure: str, property: str, group: str, where: list }),
})
export const funnelsRoute = createRoute({
  getParentRoute: () => root,
  path: '/funnels',
  component: page(() => import('@/pages/funnels'), 'FunnelsPage'),
  validateSearch: timeSearch.extend({ steps: list, window: str }),
})
export const retentionRoute = createRoute({
  getParentRoute: () => root,
  path: '/retention',
  component: page(() => import('@/pages/retention'), 'RetentionPage'),
  validateSearch: z.object({ start: str, back: str, unit: z.enum(['day', 'week', 'month']).optional().catch(undefined), periods: z.coerce.number().optional().catch(undefined) }),
})
export const liveRoute = createRoute({ getParentRoute: () => root, path: '/live', component: page(() => import('@/pages/live'), 'LivePage'), validateSearch: z.object({ event: str }) })
const llm = createRoute({ getParentRoute: () => root, path: '/llm', component: page(() => import('@/pages/llm'), 'LlmPage'), validateSearch: timeSearch })
const welcome = createRoute({ getParentRoute: () => root, path: '/welcome', component: page(() => import('@/pages/welcome'), 'WelcomePage') })
const preferences = createRoute({ getParentRoute: () => root, path: '/preferences', component: page(() => import('@/pages/preferences'), 'PreferencesPage') })
const settings = createRoute({ getParentRoute: () => root, path: '/settings', component: page(() => import('@/pages/settings'), 'SettingsPage'), validateSearch: z.object({ welcome: z.boolean().optional().catch(undefined), section: z.enum(['overview', 'connect', 'keys', 'members', 'roles', 'sourcemaps', 'secrets', 'report', 'setup', 'history', 'audit', 'retention', 'security', 'provisioning', 'account', 'projects']).optional().catch(undefined) }) })
const datastore = createRoute({ getParentRoute: () => root, path: '/datastores/$target', component: page(() => import('@/pages/external'), 'DatastorePage'), validateSearch: timeSearch })
const infrastructure = createRoute({
  getParentRoute: () => root,
  path: '/infrastructure',
  component: page(() => import('@/pages/infrastructure'), 'InfrastructurePage'),
  validateSearch: timeSearch.extend({
    section: z.enum(['hosts']).optional().catch(undefined),
    view: z.enum(['pods', 'deployments', 'namespaces', 'events']).optional().catch(undefined),
    cluster: str,
    namespace: str,
    q: str,
    warnings: z.boolean().optional().catch(undefined),
  }),
})
const infraNode = createRoute({ getParentRoute: () => root, path: '/infrastructure/nodes/$node', component: page(() => import('@/pages/infrastructure'), 'InfraNodePage'), validateSearch: timeSearch })
const infraHost = createRoute({ getParentRoute: () => root, path: '/infrastructure/hosts/$host', component: page(() => import('@/pages/infrastructure'), 'InfraHostPage'), validateSearch: timeSearch })
const infraPod = createRoute({ getParentRoute: () => root, path: '/infrastructure/pods/$namespace/$pod', component: page(() => import('@/pages/infrastructure'), 'InfraPodPage'), validateSearch: timeSearch })
const external = createRoute({ getParentRoute: () => root, path: '/external', component: page(() => import('@/pages/external'), 'ExternalApisPage'), validateSearch: timeSearch.extend({ show: z.enum(['internal', 'all']).optional().catch(undefined) }) })
const externalApi = createRoute({ getParentRoute: () => root, path: '/external/$target', component: page(() => import('@/pages/external'), 'ExternalApiPage'), validateSearch: timeSearch })
const usage = createRoute({ getParentRoute: () => root, path: '/usage', component: page(() => import('@/pages/usage'), 'UsagePage') })
// Signed out, the console shows sign-in at any address and moves here; signed in, this address goes on to `next`.
const signIn = createRoute({
  getParentRoute: () => root,
  path: '/sign-in',
  validateSearch: z.object({ next: z.string().max(2000).optional().catch(undefined) }),
  component: page(() => import('@/components/signed-in-redirect'), 'SignedInRedirect'),
})
const deployments = createRoute({ getParentRoute: () => root, path: '/deployments', component: page(() => import('@/pages/deployments'), 'DeploymentsPage'), validateSearch: timeSearch.extend({ service: str }) })
const webVitals = createRoute({ getParentRoute: () => root, path: '/web-vitals', component: page(() => import('@/pages/web-vitals'), 'WebVitalsPage'), validateSearch: timeSearch.extend({ device: z.enum(['mobile', 'tablet', 'desktop']).optional().catch(undefined), host: str }) })
const profiles = createRoute({ getParentRoute: () => root, path: '/profiles', component: page(() => import('@/pages/profiles'), 'ProfilesPage'), validateSearch: timeSearch.extend({ service: str, type: str, spans: str, trace: str, base_from: str, base_to: str }) })
const replays = createRoute({ getParentRoute: () => root, path: '/replays', component: page(() => import('@/pages/replays'), 'ReplaysPage'), validateSearch: timeSearch.extend({ person: str, errors: z.boolean().optional().catch(undefined), frustrated: z.boolean().optional().catch(undefined), view: z.enum(['sessions', 'frustration', 'releases']).optional().catch(undefined) }) })
const replay = createRoute({ getParentRoute: () => root, path: '/replays/$id', component: page(() => import('@/pages/replay'), 'ReplayPage'), validateSearch: z.object({ at: str }) })
const people = createRoute({ getParentRoute: () => root, path: '/people', component: page(() => import('@/pages/people'), 'PeoplePage'), validateSearch: timeSearch })
const person = createRoute({ getParentRoute: () => root, path: '/people/$id', component: page(() => import('@/pages/people'), 'PersonPage'), validateSearch: timeSearch })
const uptime = createRoute({ getParentRoute: () => root, path: '/uptime', component: page(() => import('@/pages/uptime'), 'UptimePage'), validateSearch: z.object({ q: str, tag: str }) })
const uptimeCheck = createRoute({ getParentRoute: () => root, path: '/uptime/$id', component: page(() => import('@/pages/uptime'), 'CheckPage') })
const oncall = createRoute({ getParentRoute: () => root, path: '/oncall', component: page(() => import('@/pages/oncall'), 'OncallPage') })
const pipelines = createRoute({ getParentRoute: () => root, path: '/pipelines', component: page(() => import('@/pages/pipelines'), 'PipelinesPage'), validateSearch: z.object({ edit: z.string().max(64).optional() }) })
const deadLetters = createRoute({ getParentRoute: () => root, path: '/dead-letters', component: page(() => import('@/pages/dead-letters'), 'DeadLettersPage') })

const routeTree = root.addChildren([index, overview, services, serviceRoute, tracesRoute, traceRoute, logsRoute, metricsRoute, dashboards, dashboard, alertsRoute, alert, incidents, incident, oncall, uptime, uptimeCheck, slos, slo, exceptionsRoute, exception, serviceMap, external, externalApi, datastore, infrastructure, infraNode, infraHost, infraPod, eventsRoute, funnelsRoute, retentionRoute, people, person, replays, replay, profiles, webVitals, deployments, liveRoute, pipelines, deadLetters, usage, preferences, welcome, signIn, llm, settings])

export const router = createRouter({ routeTree, basepath: '/console', defaultPreload: 'intent', scrollRestoration: true, scrollToTopSelectors: ['#main'], defaultNotFoundComponent: NotFound })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
