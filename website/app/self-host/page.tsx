import type { Metadata } from 'next'
import { Install, Tail } from '@/components/interactive'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'Self-host · Oriel',
  description: 'Install Oriel on your own servers in five minutes with Docker, or on Kubernetes with the Helm chart. MIT licensed, no hosted version, never phones home.',
}

export default function SelfHost() {
  return (
    <Site>
        <section className="block" id="self-host">
          <div className="wrap">
            <div className="head reveal">
              <h2>Your servers. Five minutes.</h2>
              <p>One script on any machine with Docker, or a Helm chart for the Kafka, ClickHouse and Redis you already run. Every step, setting and source is in the <a href="/docs">documentation</a>.</p>
            </div>
            <div className="install">
              <Install />
              <div className="reveal">
                <ol className="steps">
                  <li><b>Install</b><span>The installer keeps your settings and data when you run it again, so upgrading is the same command.</span></li>
                  <li><b>Sign up on your server</b><span>The first account owns the server. Everyone after is invited. The account lives in your database, not ours.</span></li>
                  <li><b>Point your apps at it</b><span>Set the OTLP endpoint and the project's ingest key. The console shows the exact lines for 26 languages and tools.</span></li>
                </ol>
                <div className="stack"><span className="tag">ClickHouse</span><span className="tag">Redpanda or Kafka</span><span className="tag">Redis</span><span className="tag">Node.js</span><span className="tag">React</span></div>
              </div>
            </div>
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
    </Site>
  )
}
