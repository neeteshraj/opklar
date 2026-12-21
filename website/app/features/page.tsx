import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'What Oriel sees · Oriel',
  description: 'Traces, logs, metrics, exceptions, service maps, dashboards, alerts, SLOs, Kubernetes, LLM calls and product analytics, linked together, in one self-hosted tool.',
}

export default function Features() {
  return (
    <Site>
    <section className="block" id="signals">
          <div className="wrap">
            <div className="head reveal">
              <h2>One place for everything your system says.</h2>
              <p>Every signal is linked to the others: a slow request leads to its logs, a failing span to its exception, an alert to the trace that set it off.</p>
            </div>
            <div className="index">
              <div className="row reveal"><span className="num">01</span><h3>Traces and APM</h3><p>Request rate, error rate and p50 to p99 latency for every service and operation, measured on the requests it receives.</p><div className="tags"><span className="tag">waterfall</span><span className="tag">flame graph</span><span className="tag">critical path</span></div></div>
              <div className="row reveal"><span className="num">02</span><h3>Logs</h3><p>Search, filter and tail logs live. Each line carries its trace, so you go from a log to the request that wrote it in one click.</p><div className="tags"><span className="tag">live tail</span><span className="tag">trace links</span></div></div>
              <div className="row reveal"><span className="num">03</span><h3>Metrics</h3><p>An explorer for any metric you send, plus runtime and database connection-pool views that work with no setup.</p><div className="tags"><span className="tag">gauges</span><span className="tag">counters</span><span className="tag">histograms</span></div></div>
              <div className="row reveal"><span className="num">04</span><h3>Exceptions</h3><p>Failures grouped by cause, with the service where each one started, its first and last sighting, and the traces it broke.</p><div className="tags"><span className="tag">grouping</span><span className="tag">regressions</span></div></div>
              <div className="row reveal"><span className="num">05</span><h3>Service map</h3><p>What calls what, drawn from the spans: services, databases, caches, queues and external APIs, coloured by health.</p><div className="tags"><span className="tag">no config</span><span className="tag">health zones</span></div></div>
              <div className="row reveal"><span className="num">06</span><h3>Dashboards</h3><p>Line, bar, stat, pie, top-list and table panels over metrics, traces, logs and exceptions, with variables and JSON import and export.</p><div className="tags"><span className="tag">8 presets</span><span className="tag">variables</span><span className="tag">live mode</span></div></div>
              <div className="row reveal"><span className="num">07</span><h3>Alerts and SLOs</h3><p>Thresholds, anomalies, new exceptions and regressions, sent to email, Slack or a webhook. SLOs show the error budget left and how fast it burns.</p><div className="tags"><span className="tag">burn rate</span><span className="tag">anomalies</span></div></div>
              <div className="row reveal"><span className="num">08</span><h3>Kubernetes and hosts</h3><p>Nodes, pods and hosts with CPU, memory, disk and network, linked to the services that run on them.</p><div className="tags"><span className="tag">nodes</span><span className="tag">pods</span><span className="tag">hosts</span></div></div>
              <div className="row reveal"><span className="num">09</span><h3>LLM calls</h3><p>Every model call your services make: tokens in and out, latency, failures and cost, read from the OpenTelemetry GenAI conventions.</p><div className="tags"><span className="tag">tokens</span><span className="tag">cost</span><span className="tag">per model</span></div></div>
              <div className="row reveal"><span className="num">10</span><h3>Product analytics</h3><p>Count or measure any event and split it by any property. Funnels show drop-off at each step; retention is shown in cohorts.</p><div className="tags"><span className="tag">funnels</span><span className="tag">retention</span></div></div>
            </div>
          </div>
        </section>
        <section className="closing" id="start">
          <div className="wrap">
            <img className="mark reveal" src="/icon.svg" alt="" width={72} height={72} />
            <h2 className="reveal">Let the light in.</h2>
            <p className="reveal">An oriel is a window that leans out from the wall, so you can see further. Install it on your own machine and look.</p>
            <div className="ctas reveal">
              <Link className="btn primary" href="/self-host">Self-host Oriel</Link>
              <a className="btn" href={GITHUB} rel="noopener">Star on GitHub</a>
            </div>
          </div>
        </section>
    </Site>
  )
}
