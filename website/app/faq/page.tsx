import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'FAQ · Oriel',
  description: 'Answers about Oriel: no hosted version, no cost, no telemetry, what it needs to run, data retention, and support.',
}

export default function Faq() {
  return (
    <Site>
        <section className="block" id="faq">
          <div className="wrap">
            <div className="head reveal"><h2>Questions.</h2><p>Something missing? Ask on GitHub, where the code and the conversation live.</p></div>
            <div className="faq reveal">
              <details><summary>Is there a hosted or managed version?</summary><p>No. Oriel is only software you run yourself. The project does not operate servers that hold anyone's telemetry, does not sell hosting, and has no plans to. If someone offers "Oriel as a service", they are not the Oriel project.</p></details>
              <details><summary>What does it cost?</summary><p>Nothing. It is MIT licensed. Your only costs are the machines you run it on.</p></details>
              <details><summary>Does Oriel send any data to the project?</summary><p>No. It has no telemetry, update checks or licence server. The only outbound connections it makes are the ones you configure, such as alert notifications to your email server, Slack or webhooks.</p></details>
              <details><summary>What do I need to run it?</summary><p>For a single machine, Docker with about 6 GB of memory. The installer brings ClickHouse, Redpanda and Redis. On Kubernetes, the Helm chart connects to the Kafka (or Redpanda), ClickHouse and Redis you already operate.</p></details>
              <details><summary>How long is data kept?</summary><p>By default traces, logs and exceptions for 15 days, metrics for 30, alert history for 90. Product events are kept until you delete them. It is your ClickHouse, so you can change any of it.</p></details>
              <details><summary>Do I have to change my instrumentation?</summary><p>No. Anything that speaks OpenTelemetry works as it is: set the endpoint and add the <code>x-api-key</code> header. Log shippers that write to Elasticsearch and Prometheus servers with remote write can point at Oriel without changes.</p></details>
              <details><summary>Who gets support?</summary><p>Everyone, in the open: issues and discussions on GitHub. There is no paid support contract and no service level, because there is no service.</p></details>
              <details><summary>Can I use it at work, or modify it?</summary><p>Yes. The MIT licence lets you use, copy, modify, and distribute it, including in commercial settings, as long as the licence notice stays with the code.</p></details>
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
