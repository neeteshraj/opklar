import Link from 'next/link'
import * as Shot from '@/components/feature-shots'
import { Install } from '@/components/interactive'
import { Opening } from '@/components/opening'
import { Signals, type Signal } from '@/components/signals'
import { Site } from '@/components/site'

const SIGNALS: Signal[] = [
  { name: 'Services', href: '/features#services-and-apm', width: 100, shot: <Shot.ServicesShot /> },
  { name: 'Traces', href: '/features#traces', width: 125, shot: <Shot.TraceShot /> },
  { name: 'Logs', href: '/features#logs', width: 75, shot: <Shot.LogsShot /> },
  { name: 'Metrics', href: '/features#metrics', width: 110, shot: <Shot.MetricsShot /> },
  { name: 'Exceptions', href: '/features#exceptions', width: 70, shot: <Shot.ExceptionShot /> },
  { name: 'Session replay', href: '/features#session-replay', width: 100, shot: <Shot.ReplayShot /> },
  { name: 'Web vitals', href: '/features#web-vitals', width: 68, shot: <Shot.VitalsShot /> },
  { name: 'Profiles', href: '/features#profiles', width: 120, shot: <Shot.ProfilesShot /> },
  { name: 'LLM calls', href: '/features#llm-calls', width: 80, shot: <Shot.LlmShot /> },
  { name: 'Service map', href: '/features#service-map', width: 105, shot: <Shot.MapShot /> },
  { name: 'Kubernetes', href: '/features#kubernetes-and-hosts', width: 66, shot: <Shot.InfraShot /> },
  { name: 'Deployments', href: '/features#deployments', width: 90, shot: <Shot.DeploysShot /> },
  { name: 'Dashboards', href: '/features#dashboards', width: 64, shot: <Shot.DashboardShot /> },
  { name: 'Alerts', href: '/features#alerts', width: 125, shot: <Shot.AlertsShot /> },
  { name: 'On-call', href: '/features#incidents-and-on-call', width: 85, shot: <Shot.IncidentShot /> },
  { name: 'Uptime', href: '/features#uptime-and-synthetics', width: 110, shot: <Shot.UptimeShot /> },
  { name: 'SLOs', href: '/features#slos', width: 72, shot: <Shot.SloShot /> },
  { name: 'Funnels', href: '/features#events-funnels-and-retention', width: 100, shot: <Shot.ProductShot2 /> },
]

export default function Home() {
  return (
    <Site scene={<Opening />}>
      <section className="ld-signals" id="explore">
        <div className="wrap">
          <h2>One place to look for all of it</h2>
          <Signals items={SIGNALS} />
        </div>
      </section>

      <section className="ld-kill" id="proof">
        <div className="wrap">
          <h2>We broke the storage while events were arriving.</h2>
          <p className="big"><b>450,050</b> <span>sent</span></p>
          <p className="cut">ClickHouse killed, Redis frozen</p>
          <p className="big"><b>450,050</b> <span>stored, each exactly once</span></p>
          <div className="notes">
            <p>With nothing broken, Oriel took 10,000 events a second for five minutes and none of the 3,000,000 failed. A batch of 50 was acknowledged in 4.6 ms at the 95th percentile.</p>
            <p className="small">Measured with <code>make bench</code> and <code>make chaos</code> from the repository, on one Apple M5 Pro (Docker with 15 CPUs and 7.7 GiB), k6 on the same machine. Run them on your hardware; the README has the full table.</p>
          </div>
        </div>
      </section>

      <section className="ld-not" id="open">
        <div className="wrap">
          <h2>What Oriel doesn’t have</h2>
          <ul>
            {['A sales call', 'Per-host pricing', 'A paid edition', 'Usage data sent home', 'An account with us'].map((t) => <li key={t} className="reveal"><s>{t}</s></li>)}
          </ul>
          <p>It is MIT licensed, every feature included. It runs only on your servers, and your telemetry stays in your own ClickHouse.</p>
        </div>
      </section>

      <section className="ld-run" id="start">
        <div className="wrap">
          <h2>Start it on your own machine</h2>
          <p>Then point your apps at it. Oriel takes OpenTelemetry, Prometheus remote write, the Elasticsearch bulk format that Filebeat, Logstash, Vector and Fluent Bit speak, and events from the browser. <Link href="/sources">See every source</Link></p>
          <Install />
        </div>
      </section>
    </Site>
  )
}
