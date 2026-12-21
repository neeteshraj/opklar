import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { Tail } from '@/components/interactive'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'Sources · Oriel',
  description: 'Send OpenTelemetry, Prometheus remote write, Elasticsearch bulk, browser and Kubernetes data to your own Oriel. No instrumentation rewrites.',
}

export default function Sources() {
  return (
    <Site>
        <section className="block" id="intake">
          <div className="wrap">
            <div className="head reveal">
              <h2>Speaks what you already send.</h2>
              <p>Point what you run today at Oriel. OpenTelemetry first, and the formats your log shippers and Prometheus already speak, so nothing needs rewriting.</p>
            </div>
            <div className="intake">
              <div className="sources reveal">
                <div><b>OpenTelemetry</b><span>OTLP over HTTP and gRPC, any language</span></div>
                <div><b>Browser apps</b><span>OTLP from the page, CORS built in</span></div>
                <div><b>Prometheus</b><span>remote write, or a collector scrape</span></div>
                <div><b>Elasticsearch bulk</b><span>Filebeat, Logstash, Vector, Fluent Bit</span></div>
                <div><b>Kubernetes</b><span>nodes, pods and their logs</span></div>
                <div><b>Clouds and syslog</b><span>AWS, Azure, GCP via the Collector</span></div>
                <div><b>LLM frameworks</b><span>OpenLIT, OpenLLMetry, OTel GenAI</span></div>
                <div><b>Product events</b><span>a small HTTP API for any client</span></div>
              </div>
              <div className="term reveal" aria-label="An illustration of logs arriving">
                <div className="bar"><i></i><i></i><i></i><span>oriel · logs · live tail</span><span className="live">streaming</span></div>
                <Tail />
                <div className="note">Illustration, generated in your browser. Nothing is sent anywhere.</div>
              </div>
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
