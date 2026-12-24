import type { Metadata } from 'next'

import { NAME } from '@/components/brand'
import { Points } from '@/components/mac'
import * as Shot from '@/components/shots'
import { Side } from '@/components/side'
import { End, Site, Top } from '@/components/site'

export const metadata: Metadata = {
  title: `Features · ${NAME}`,
  description: `Everything in ${NAME}: traces, logs, metrics, exceptions, profiles, LLM calls, alerts, on-call, uptime, SLOs, session replay, web vitals and funnels.`,
}

type Feature = { title: string; short?: string; icon: string; text: string; points: string[]; Shot: () => React.ReactNode }

const AREAS: { name: string; line: string; features: Feature[] }[] = [
  {
    name: 'Observe',
    line: 'What your services are doing, request by request.',
    features: [
      {
        title: 'Services and APM', short: 'Services', icon: 'squares-four', Shot: Shot.Services,
        text: 'Every service with its rate, errors and speed, measured on the requests it receives. A slow dependency shows where callers feel it.',
        points: ['p50, p90, p95 and p99 for each service and operation', 'Apdex, with a threshold you set for each service', 'Star the operations that matter to keep them in view', 'Releases compared side by side'],
      },
      {
        title: 'Traces', icon: 'tree-structure', Shot: Shot.Trace,
        text: 'One request through every service it touched, as a waterfall or a flame graph, with the path it waited on.',
        points: ['Zoom into any span, or find spans by name, service or id', 'Time spent in each service, and the logs of each span', 'What sets slow or failed requests apart from the rest', 'Calls made at the same time kept on their own rows'],
      },
      {
        title: 'Logs', icon: 'text-align-left', Shot: Shot.Logs,
        text: 'Search, filter and follow logs live. Every line carries its trace, one click from the request that wrote it.',
        points: ['Filter by service, level and any attribute', 'Lines that say the same thing folded into one pattern', 'Live tail, as lines land', 'From Filebeat, Logstash, Vector, Fluent Bit or OpenTelemetry'],
      },
      {
        title: 'Metrics', icon: 'chart-line', Shot: Shot.Metrics,
        text: 'Any metric you send, any aggregation, grouped by any attribute. Runtimes and connection pools have views that need no setup.',
        points: ['OpenTelemetry gauges, counters and histograms keep their types', 'Group by route, status, pod or anything you tag', 'CPU, memory and pools of each service', 'Prometheus remote write, unchanged'],
      },
      {
        title: 'Exceptions', icon: 'bug', Shot: Shot.Exceptions,
        text: 'Failures grouped by cause, with the service where each one started and the release that brought it back.',
        points: ['Resolve or ignore; one that comes back opens again', 'The service that threw first, not only the one that failed', 'Source maps turn minified frames into your code', 'Errors thrown in the browser too, one group across builds', 'How many people it hit, first and last seen', 'Replays of the people it happened to, one click away'],
      },
      {
        title: 'Profiles', icon: 'fire', Shot: Shot.Profiles,
        text: 'Which functions use the CPU and memory of your services, as flame graphs, from the Pyroscope SDKs or OpenTelemetry profiles, eBPF included.',
        points: ['CPU time, allocations and memory in use', 'Go, Java, Python, Ruby, .NET, Node.js and Rust', 'Click to zoom, search to find a function', 'The profile of a single trace, from its page'],
      },
      {
        title: 'LLM calls', icon: 'sparkle', Shot: Shot.Llm,
        text: 'Every call your services make to a language model, read from the OpenTelemetry GenAI conventions: tokens, time and failures. Cost too, when your instrumentation reports it, as OpenLIT and OpenLLMetry do.',
        points: ['Tokens by model or by kind, with prompt caching', 'Failures by type, and the model they hit', 'Compared with the period before', 'Each call linked to its trace'],
      },
    ],
  },
  {
    name: 'Systems',
    line: 'How the pieces fit, and what they run on.',
    features: [
      {
        title: 'Service map', icon: 'graph', Shot: Shot.Map,
        text: 'What calls what, drawn from the traces themselves: services, gateways, databases, caches, queues and outside APIs.',
        points: ['Highlight by kind, health or protocol', 'gRPC, Kafka, SQL and HTTP calls, each labelled', 'Rate, errors and latency of every call', 'Nothing to configure'],
      },
      {
        title: 'Kubernetes and hosts', short: 'Kubernetes', icon: 'cube', Shot: Shot.Kubernetes,
        text: 'Nodes, pods and hosts with their CPU, memory, disk and network, linked to the services that run on them.',
        points: ['Pods by node, with phase and restarts', 'Hosts, from the host metrics of the Collector', 'From a service to the pods behind it', 'Cluster events alongside'],
      },
      {
        title: 'Datastores and external calls', short: 'Datastores', icon: 'database', Shot: Shot.Datastores,
        text: 'Every database query and outgoing call, by system, operation and table, including outside APIs that send no traces of their own.',
        points: ['Postgres, MySQL, MongoDB, Redis, ClickHouse and more', 'Kafka and other brokers, by topic', 'Outside APIs, by endpoint', 'p50, p95, p99 and error rates'],
      },
      {
        title: 'Deployments', icon: 'rocket-launch', Shot: Shot.Deployments,
        text: 'Every deployment judged on its first half hour against the half hour before. A release that made things worse is named before anyone has to guess.',
        points: ['Worse, better or the same, by errors and p95', 'Found from the version your services report, or sent from CI', 'Marked on the charts, at the minute it went out', 'An alert when a deployment makes things worse'],
      },
    ],
  },
  {
    name: 'Monitor',
    line: 'Know before your users tell you.',
    features: [
      {
        title: 'Dashboards', icon: 'gauge', Shot: Shot.Dashboards,
        text: 'Line, bar, stat, pie, top-list and table panels over metrics, traces, logs and exceptions, with variables that filter every panel at once.',
        points: ['Panels on uptime checks, rage clicks and error-free visits too', 'Eight presets to start from', 'Variables for environment, service and namespace', 'Live mode, refreshing on its own', 'The whole setup of a project as one JSON file, for a repository and CI', 'A dry run that says what the file would change'],
      },
      {
        title: 'Alerts', icon: 'bell', Shot: Shot.Alerts,
        text: 'Rules on metrics, traces, logs and exceptions, sent where your team already looks.',
        points: ['Thresholds, anomalies, new exceptions and regressions', 'Email, Slack, PagerDuty, Opsgenie, Teams, Discord, Telegram and webhooks', 'Rules on uptime too: slow checks, failure rates, browser vitals', 'Rules on rage clicks, dead clicks and visits free of errors, with a replay in the message', 'Try a rule on past data before you save it', 'Silences planned ahead, once or every week', 'Every change kept, field by field, and any version restored', 'Noisy rules found, and fixed in one step'],
      },
      {
        title: 'Incidents and on-call', short: 'On-call', icon: 'siren', Shot: Shot.Incidents,
        text: 'Rotations say who answers. Routes bring each alert to them by severity and service, and go on to the next person when nobody says they are on it.',
        points: ['Daily or weekly rotations, covers for a day off, and shifts in your own calendar', 'Every firing and every outage becomes an incident', 'A timeline of alerts, acknowledgements, deployments and new exceptions', 'Reviews drafted from the timeline, action items tracked', 'Replays of the people it touched', 'A weekly reliability report by email'],
      },
      {
        title: 'Uptime and synthetics', short: 'Uptime', icon: 'heartbeat', Shot: Shot.Uptime,
        text: 'Check your sites, APIs, ports and jobs from your server and from places you choose, and publish their state on status pages.',
        points: ['HTTP with certificate warnings, API checks in several steps, TCP ports and DNS records', 'Journeys in a real Chrome, written or recorded by clicking, with a screenshot when they fail', 'Heartbeats from cron jobs and backups: late, failed, and how long they take', 'Status pages on your own domain, with incidents, maintenance and email subscribers', 'Probe agents in other regions, and secrets kept encrypted', 'Tags to filter and pause together, import and export as JSON'],
      },
      {
        title: 'SLOs', icon: 'target', Shot: Shot.Slos,
        text: 'Promise that requests succeed, finish in time, or that an uptime check passes, over 1 to 30 days, and see how much room is left.',
        points: ['Availability, latency or uptime checks', 'Error budget left, in time and in requests', 'Burn rate over the last hour and the last six', 'Flagged when it burns fast'],
      },
    ],
  },
  {
    name: 'Product',
    line: 'What people did, next to what the system did.',
    features: [
      {
        title: 'Events, funnels and retention', short: 'Funnels', icon: 'funnel', Shot: Shot.Funnel,
        text: 'Count or measure any event and split it by any property. Funnels show where people drop out, retention shows who comes back.',
        points: ['A small HTTP API for any client', 'Anonymous visits joined to signed-in users', 'Drop-off at each step', 'Cohorts, week by week'],
      },
      {
        title: 'Session replay', icon: 'monitor-play', Shot: Shot.Replay,
        text: 'Watch what someone saw and did in your web app, with every request they made beside it, each one a click away from its trace.',
        points: ['Masked in the browser before anything is sent: strict, form fields only, or off', 'Steps, console, network and errors that follow the playback', 'One person to a recording: signing out begins another', 'Every request carries the trace your backend continues', 'Rage clicks and dead clicks found for you, by element', 'Rage clicks and page errors on the timeline of each person', 'Error-free visits and people for each release, against the one before', 'An alert when the share of error-free visits falls'],
      },
      {
        title: 'Web vitals', icon: 'timer', Shot: Shot.Vitals,
        text: 'How fast each page loads, answers and settles for the people who use it, measured on real visits, page by page.',
        points: ['LCP, INP, CLS, FCP and TTFB at the 75th percentile, judged by Google’s own thresholds', 'By page, with ids folded into one: /orders/:id', 'Mobile, tablet and desktop apart', 'What browser checks measure, beside real visits'],
      },
    ],
  },
  {
    name: 'Pipeline',
    line: 'What arrives, how it is shaped, and what could not be stored.',
    features: [
      {
        title: 'Log pipelines', icon: 'flow-arrow', Shot: Shot.Pipelines,
        text: 'Rules that run on logs before they are stored: parse, extract, rename, mask or drop, with a preview on your own recent logs.',
        points: ['Parse JSON or a pattern into attributes', 'Take level, message or service from a field', 'Mask emails, tokens and card numbers', 'Drop the noise before it costs space'],
      },
      {
        title: 'Event stream and dead letters', short: 'Event stream', icon: 'broadcast', Shot: Shot.Stream,
        text: 'Watch events arrive. Anything that cannot be stored is reported to its sender or kept with its reason, never dropped in silence.',
        points: ['Live view of what each project receives', 'Every batch written to all replicas before it is accepted', 'Dead letters, with the reason they failed', 'Usage of each project'],
      },
    ],
  },
]

const id = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-')

export default function Features() {
  return (
    <Site list>
      <div className="wrap beside">
        <Top title="Everything in one place.">
          Every view leads to the next one by trace, service and release, so one question takes you straight to its answer.
        </Top>
        <Side label="Features" groups={AREAS.map((a) => ({ name: a.name, items: a.features.map((f) => ({ href: `#${id(f.title)}`, title: f.short ?? f.title, icon: f.icon })) }))} />
        <div id="content">
          {AREAS.map((a) => (
            <section key={a.name} className="area">
              <h2>{a.name}</h2>
              <p>{a.line}</p>
              {a.features.map((f) => (
                <article key={f.title} id={id(f.title)} className="feature">
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <div>
                    <f.Shot />
                    <Points of={f.points} />
                  </div>
                </article>
              ))}
            </section>
          ))}
        </div>
      </div>
      <End>See it with your own data.</End>
    </Site>
  )
}
