import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { ProductShot } from '@/components/product'
import { Scene } from '@/components/scene'
import { Site } from '@/components/site'

const PAGES = [
  { href: '/features', k: '/features', title: 'Ten signals, linked.', text: 'Traces, logs, metrics, exceptions, the service map, dashboards, alerts, on-call and SLOs, uptime and browser checks with status pages, Kubernetes, LLM calls and product analytics.' },
  { href: '/sources', k: '/sources', title: 'Speaks what you send.', text: 'OpenTelemetry, Prometheus remote write, Elasticsearch bulk from Filebeat, Logstash, Vector or Fluent Bit, and the browser.' },
  { href: '/self-host', k: '/self-host', title: 'Running in five minutes.', text: 'One script on any machine with Docker, or a Helm chart for the Kafka, ClickHouse and Redis you already run.' },
]

export default function Home() {
  return (
    <Site
      scene={
        <>
          <section className="hero2">
            <div className="wrap intro">
              <a className="tagline" href={GITHUB} rel="noopener"><b>MIT</b>Open source, self-hosted, all of it</a>
              <h1>See what your software <em>actually</em> does.</h1>
              <p className="lede">Traces, logs, metrics, exceptions, alerts, LLM calls and product analytics in one console, running on your own servers and stored in your own ClickHouse.</p>
              <div className="ctas">
                <Link className="btn primary" href="/self-host">Self-host in five minutes</Link>
                <a className="btn" href={GITHUB} rel="noopener">Read the source</a>
              </div>
              <div className="facts"><span>Never phones home</span><span>OpenTelemetry native</span><span>No account with us</span></div>
            </div>
            <div className="wrap stage-shot">
              <ProductShot />
            </div>
            <p className="caption">An illustration of the console. Figures are invented, and move in your browser.</p>
          </section>
          <Scene />
        </>
      }
    >
        <section className="block" id="proof">
          <div className="wrap">
            <div className="head reveal">
              <h2>Built not to drop your data.</h2>
              <p>Every batch is written to all Kafka replicas before it is acknowledged. When storage fails, clients resend and nothing is stored twice.</p>
            </div>
            <div className="proof reveal">
              <div><b className="count" data-to="10000">10,000</b><span>events per second, sustained for five minutes</span></div>
              <div><b>4.6 ms</b><span>p95 to acknowledge a batch of 50 events over REST</span></div>
              <div><b>0%</b><span>failed batches across 3,000,000 events</span></div>
              <div><b className="count" data-to="450050">450,050</b><span>of 450,050 stored exactly once while ClickHouse was killed and Redis frozen</span></div>
            </div>
            <p className="fine reveal">Measured with <code>make bench</code> and <code>make chaos</code> from the repository, on one Apple M5 Pro (Docker with 15 CPUs and 7.7 GiB), k6 on the same machine. Run them on your hardware; the README has the full table.</p>
          </div>
        </section>
        <section className="block" id="open">
          <div className="wrap">
            <div className="own">
              <div className="reveal"><span className="k">/ licence</span><h3>MIT, all of it.</h3><p>Every feature Oriel has is in the repository under the MIT licence. There is no paid edition and no feature held back.</p></div>
              <div className="reveal"><span className="k">/ hosting</span><h3>Only on your servers.</h3><p>There is no Oriel cloud and no hosted plan. You run it, on a laptop, a VM or your cluster, and nobody else operates it for you.</p></div>
              <div className="reveal"><span className="k">/ data</span><h3>Never phones home.</h3><p>Oriel sends no usage data, no crash reports and no licence checks. Your telemetry goes to your ClickHouse and stays there.</p></div>
            </div>
            <p className="statement reveal">No account with us. No sales call. No limit on hosts, users or events. <span>Just the source, and your servers.</span></p>
          </div>
        </section>
        <section className="block" id="explore">
          <div className="wrap">
            <div className="own pages">
              {PAGES.map((p) => (
                <Link key={p.href} href={p.href} className="reveal">
                  <span className="k">{p.k}</span>
                  <h3>{p.title}</h3>
                  <p>{p.text}</p>
                  <span className="go" aria-hidden="true">→</span>
                </Link>
              ))}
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
