import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/links'
import * as Shot from '@/components/feature-shots'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'Features · Oriel',
  description: 'Everything in Oriel, area by area as the console has it: services, traces, logs, metrics, exceptions, profiles and LLM calls; the service map, infrastructure, dependencies and deployments; dashboards, alerts, incidents and on-call, SLOs, uptime and synthetic checks and status pages; product analytics; log pipelines and the event stream.',
}

type Feature = { title: string; text: string; points: string[]; shot: React.ReactNode }
type Area = { name: string; line: string; features: Feature[] }

const AREAS: Area[] = [
  {
    name: 'Observe',
    line: 'What your services are doing, request by request.',
    features: [
      {
        title: 'Services and APM',
        text: 'Every service with its rate, errors and latency, measured on the requests it receives, so a slow dependency shows where callers feel it.',
        points: ['p50, p90, p95 and p99 per service and operation', 'Apdex, with a threshold you set per service', 'Star the key operations to keep them in view', 'Releases compared side by side'],
        shot: <Shot.ServicesShot />,
      },
      {
        title: 'Traces',
        text: 'One request across every service it touched, as a waterfall or a flame graph, with the critical path it waited on.',
        points: ['Zoom into any span; find spans by name, service or id', 'Time spent per service, and each span’s logs beside it', 'Compare what sets slow or failed requests apart', 'Concurrent calls kept on their own rows'],
        shot: <Shot.TraceShot />,
      },
      {
        title: 'Logs',
        text: 'Search, filter and tail logs live. Every line carries its trace, one click from the request that wrote it.',
        points: ['Filter by service, level and any attribute', 'Live tail, as lines land', 'Pipelines shape them before they are stored', 'From Filebeat, Vector, Fluent Bit or OTLP'],
        shot: <Shot.LogsShot />,
      },
      {
        title: 'Metrics',
        text: 'Any metric you send, any aggregation, grouped by any attribute, with runtime and connection-pool views that need no setup.',
        points: ['Gauges, counters and histograms keep their types', 'Group by route, status, pod or anything you tag', 'CPU, memory and pools per service', 'Prometheus remote write, unchanged'],
        shot: <Shot.MetricsShot />,
      },
      {
        title: 'Exceptions',
        text: 'Failures grouped by cause, with the service where each one started and the release that brought it back.',
        points: ['Resolve or ignore; a regression reopens it', 'The service that threw first, not just the one that failed', 'Source maps turn minified frames into your code', 'Errors thrown in the browser too, one group across builds', 'Users affected, first and last seen', 'Replays of the people it happened to, a click away'],
        shot: <Shot.ExceptionShot />,
      },
      {
        title: 'Profiles',
        text: 'Which functions your services spend their CPU and memory on, as flame graphs, from the Pyroscope SDKs or OpenTelemetry profiles, eBPF included.',
        points: ['CPU time, allocations and memory in use', 'Go, Java, Python, Ruby, .NET, Node.js and Rust', 'Click to zoom, search to find a function', 'One trace’s own profile, from its page'],
        shot: <Shot.ProfilesShot />,
      },
      {
        title: 'LLM calls',
        text: 'Every model call your services make, read from the OpenTelemetry GenAI conventions: tokens, latency, failures and cost.',
        points: ['Tokens by model or by kind, with prompt caching', 'Failures by type, and the model they hit', 'Compared with the period before', 'Each call linked to its trace'],
        shot: <Shot.LlmShot />,
      },
    ],
  },
  {
    name: 'Systems',
    line: 'How the pieces fit, and what they run on.',
    features: [
      {
        title: 'Service map',
        text: 'What calls what, drawn from the spans themselves: services, gateways, databases, caches, queues and outside APIs.',
        points: ['Highlight by kind, health or protocol', 'gRPC, Kafka, SQL and HTTP edges, each labelled', 'Rates, errors and latency on every edge', 'Nothing to configure'],
        shot: <Shot.MapShot />,
      },
      {
        title: 'Kubernetes and hosts',
        text: 'Nodes, pods and hosts with CPU, memory, disk and network, linked to the services that run on them.',
        points: ['Pods by node, with phase and restarts', 'Hosts from the Collector’s host metrics', 'From a service to the pods behind it', 'Cluster events alongside'],
        shot: <Shot.InfraShot />,
      },
      {
        title: 'Datastores and external calls',
        text: 'Every database query and outgoing call, by system, operation and table, including third-party APIs that send no spans of their own.',
        points: ['Postgres, MySQL, MongoDB, Redis, ClickHouse and more', 'Kafka and other brokers, by topic', 'Outside APIs by endpoint', 'p50, p95, p99 and error rates'],
        shot: <Shot.DepsShot />,
      },
      {
        title: 'Deployments',
        text: 'Every deploy judged on its first half hour against the half hour before, so a release that made things worse is named before anyone has to guess.',
        points: ['Worse, better or no change, by errors and p95', 'Found on their own from the version services report, or sent from CI', 'Markers on charts at each deploy', 'Alerts when a deploy makes things worse'],
        shot: <Shot.DeploysShot />,
      },
    ],
  },
  {
    name: 'Monitor',
    line: 'Know before your users tell you.',
    features: [
      {
        title: 'Dashboards',
        text: 'Line, bar, stat, pie, top-list and table panels over metrics, traces, logs and exceptions, with variables that filter every panel at once.',
        points: ['Panels on any source, uptime checks and rage clicks included', 'Eight presets to start from', 'A project’s whole setup as one JSON file, for a repository and CI, with a dry run first', 'Variables for environment, service, namespace', 'Live mode, refreshing on its own', 'JSON import and export'],
        shot: <Shot.DashboardShot />,
      },
      {
        title: 'Alerts',
        text: 'Rules on metrics, traces, logs and exceptions, sent where your team already looks.',
        points: ['Thresholds and anomalies', 'New exceptions and regressions', 'Email, Slack, PagerDuty, Opsgenie, Teams, Discord, Telegram', 'Rules on uptime results too: slow checks, failure rates, browser vitals', 'Rules on rage clicks and dead clicks, with a replay to watch in the notification', 'Replay a rule on past data before you save it', 'Silences planned ahead for a migration or a deploy, or every week', 'Rules exported and imported as JSON', 'Who changed a rule, check or dashboard, and what, field by field; any version restored', 'Noisy rules found (flapping, always firing, ignored) and fixed in one step'],
        shot: <Shot.AlertsShot />,
      },
      {
        title: 'Incidents and on-call',
        text: 'Rotations say who answers; routes bring each alert to them by severity and service, and escalate when nobody says they are on it. Every firing, and every uptime outage, becomes an incident with its timeline and review.',
        points: ['Daily or weekly rotations, escalation to the next person, covers for a swap or a day off, and shifts in your own calendar', 'A timeline of alerts, acknowledgements, deploys and new exceptions', 'Reviews drafted from the timeline, action items tracked', 'Replays of the people it touched, picked by what the rule watches', 'A weekly reliability report by email'],
        shot: <Shot.IncidentShot />,
      },
      {
        title: 'Uptime and synthetics',
        text: 'Check your sites, APIs, ports and jobs from your server and from places you choose, and publish their state on status pages.',
        points: [
          'HTTP with TLS certificate warnings, multi-step API checks, TCP ports and DNS records',
          'Browser checks in a real Chrome: journeys you write or record by clicking, with web vitals and a screenshot when they fail',
          'Heartbeats from cron jobs and backups: late, failed, and how long runs take',
          'Probe agents in other regions; secrets kept encrypted; tags to filter and pause together; export and import as JSON',
          'Public status pages, on your own domain too, with incidents, maintenance and email subscribers',
        ],
        shot: <Shot.UptimeShot />,
      },
      {
        title: 'SLOs',
        text: 'Promise that requests succeed, finish in time, or that an uptime check passes, over 1 to 30 days, and see how much room is left.',
        points: ['Availability, latency or uptime-check objectives', 'Error budget left, in time and requests', 'Burn rate over the last hour and six', 'Flagged when it burns fast'],
        shot: <Shot.SloShot />,
      },
    ],
  },
  {
    name: 'Product',
    line: 'What people did, next to what the system did.',
    features: [
      {
        title: 'Events, funnels and retention',
        text: 'Count or measure any event and split it by any property. Funnels show where people drop; retention shows who comes back.',
        points: ['A small HTTP API for any client', 'Anonymous visits joined to signed-in users', 'Drop-off at each step', 'Cohorts, week by week'],
        shot: <Shot.ProductShot2 />,
      },
      {
        title: 'Session replay',
        text: 'Watch what someone saw and did in your web app, with every request they made beside it, each one a click away from its backend trace.',
        points: ['Masking in the browser, before anything is sent: strict, form fields only, or off', 'Breadcrumbs, console, network and errors that follow the playback', 'One person to a recording: signing out begins another', 'Each request carries the trace the backend continues', 'Rage clicks and dead clicks found for you, by element, with alerts and panels on them', 'Clicks in anger and page errors on each person’s timeline, a click from the replay', 'Error-free visits and people for each release, against the one before'],
        shot: <Shot.ReplayShot />,
      },
      {
        title: 'Web vitals',
        text: 'How fast each page loads, answers and settles for the people who use it: Core Web Vitals from real visits, page by page.',
        points: ['LCP, INP, CLS, FCP and TTFB at the 75th percentile', "Judged by Google's own thresholds", 'Per page, with ids folded: /orders/:id', 'Mobile, tablet and desktop apart', 'Browser checks’ own measurements beside real visits'],
        shot: <Shot.VitalsShot />,
      },
    ],
  },
  {
    name: 'Pipeline',
    line: 'What arrives, how it is shaped, and nothing lost.',
    features: [
      {
        title: 'Log pipelines',
        text: 'Rules that run on logs before they are stored: parse, extract, rename, mask or drop, with a preview on your own recent logs.',
        points: ['Parse JSON or a pattern into attributes', 'Take level, message or service from a field', 'Mask emails, tokens and card numbers', 'Drop the noise before it costs space'],
        shot: <Shot.PipelineShot />,
      },
      {
        title: 'Event stream and dead letters',
        text: 'Watch events arrive as they are ingested. Anything that cannot be stored is kept with its reason, never dropped in silence.',
        points: ['Live view of what each project receives', 'Every batch written to all replicas before it is acknowledged', 'Dead letters with the reason they failed', 'Usage per project'],
        shot: <Shot.StreamShot />,
      },
    ],
  },
]

export default function Features() {
  let n = 0
  return (
    <Site>
      <section className="block page-top">
        <div className="wrap">
          <div className="page-head reveal">
            <div className="eyebrow">Features</div>
            <h1>Everything your system says, in one place.</h1>
            <p>Five areas, as the console has them. Each view is joined to the others by trace, service and release, so one question leads straight to the next answer.</p>
          </div>
          <ol className="areas reveal">
            {AREAS.map((a, i) => (
              <li key={a.name}>
                <span className="i">{String(i + 1).padStart(2, '0')}</span>
                <b>{a.name}</b>
                <span>{a.features.map((f) => f.title).join(' · ')}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {AREAS.map((a, i) => (
        <section key={a.name} className="block area">
          <div className="wrap">
            <div className="area-head reveal">
              <span className="i">{String(i + 1).padStart(2, '0')}</span>
              <h2>{a.name}</h2>
              <p>{a.line}</p>
            </div>
            {a.features.map((f) => {
              n += 1
              return (
                <article key={f.title} className={`ft reveal${n % 2 === 0 ? ' flip' : ''}`}>
                  <div className="ft-text">
                    <span className="num">{String(n).padStart(2, '0')}</span>
                    <h3>{f.title}</h3>
                    <p>{f.text}</p>
                    <ul>{f.points.map((p) => <li key={p}>{p}</li>)}</ul>
                  </div>
                  <div className="ft-shot">{f.shot}</div>
                </article>
              )
            })}
          </div>
        </section>
      ))}

      <section className="closing">
        <div className="wrap">
          <h2 className="reveal">All of it, on your servers.</h2>
          <p className="reveal">Every feature here is in the MIT-licensed repository. Nothing is held back for a paid edition, because there is none.</p>
          <div className="ctas reveal">
            <Link className="btn primary" href="/self-host">Self-host Oriel</Link>
            <a className="btn" href={GITHUB} rel="noopener">Read the source</a>
          </div>
        </div>
      </section>
    </Site>
  )
}
