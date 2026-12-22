import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'FAQ · Oriel',
  description: 'Answers about Oriel: no hosted version, no cost, no telemetry, what it needs to run, upgrades and backups, retention, permissions, integrations and support.',
}

const GROUPS: { id: string; title: string; items: [string, React.ReactNode][] }[] = [
  {
    id: 'hosting',
    title: 'Hosting',
    items: [
      ['Is there a hosted or managed version?', 'No. Oriel is only software you run yourself. The project does not operate servers that hold anyone’s telemetry, does not sell hosting, and has no plans to. If someone offers “Oriel as a service”, they are not the Oriel project.'],
      ['Where does my data live?', 'On your servers. Telemetry is queued in Redpanda (or your Kafka), stored in your ClickHouse, and Redis holds accounts, projects, members, API keys and sessions. Nothing leaves your network unless you send it somewhere, such as an alert to Slack.'],
      ['Can I run it on Kubernetes?', <>Yes. The Helm chart in <code>charts/oriel</code> runs the three services against the Kafka (or Redpanda), ClickHouse and Redis you already operate. Each pod first runs an idempotent setup step, so there is no install order to manage.</>],
    ],
  },
  {
    id: 'cost',
    title: 'Cost and licence',
    items: [
      ['What does it cost?', 'Nothing. Your only costs are the machines you run it on.'],
      ['Is there a paid or enterprise edition?', 'No. Every feature is in the public repository under the MIT licence. Nothing is held back, and there is no licence key.'],
      ['Can I use it at work, or modify it?', 'Yes. The MIT licence lets you use, copy, modify and distribute it, commercially too, as long as the licence notice stays with the code.'],
    ],
  },
  {
    id: 'data',
    title: 'Data and privacy',
    items: [
      ['Does Oriel send anything to the project?', 'No. It has no telemetry, update checks or licence server. The only outbound connections it makes are the ones you configure: alert emails, Slack messages and webhooks.'],
      ['How long is data kept?', 'By default, traces, logs and exceptions for 15 days, metrics for 30, alert history for 90. Product events are kept until you delete them. It is your ClickHouse, so you can change any of it.'],
      ['Is Oriel HIPAA compliant, or SOC 2 certified?', <>Neither, and no software can be: both describe how an organisation runs its systems. Oriel is built to help you meet them, with two-factor sign-in, automatic sign-out, an audit trail, least-privilege roles, retention, masking and erasure. <Link href="/security">Security and compliance</Link> maps them to both. The project never sees your data, so there is no business associate agreement to sign with it.</>],
      ['How do I keep personal data out?', 'At the source first: send only what you need. Then log pipelines can mask matches (emails, tokens, card numbers) in messages and attributes, remove fields, or drop logs entirely before they are stored.'],
    ],
  },
  {
    id: 'running',
    title: 'Running it',
    items: [
      ['What do I need?', 'For one machine, Docker with about 6 GB of memory. The installer brings ClickHouse, Redpanda and Redis, checks the ports it needs, and prints the console’s address when everything is healthy.'],
      ['How do I upgrade?', <>Run the installer again: it keeps your settings and data. Or pin <code>ORIEL_VERSION</code> to a release, change it, and run <code>docker compose up -d</code>. The schema migrates on start.</>],
      ['How do I back it up?', 'Back up both stores. ClickHouse holds the telemetry and your dashboards, alerts, SLOs and pipelines: use its own backup tools. Redis holds accounts, projects, members and API keys: keep its persistence on and copy its snapshots. Losing Redis means signing everyone up again and issuing new keys.'],
      ['Who can see and change what?', 'Everyone in a project reads everything in it. Roles decide who may change things: viewers change nothing, editors work with dashboards, alerts, SLOs and service settings, admins manage keys, members and roles. You can define your own roles.'],
      ['Does Oriel watch itself?', 'Yes. Its own services send their traces and metrics to a project called “Oriel (this server)”, including retried inserts and dead letters, which you can alert on.'],
    ],
  },
  {
    id: 'integrations',
    title: 'Integrations',
    items: [
      ['Do I have to change my instrumentation?', <>No. Anything that speaks OpenTelemetry works: set the endpoint and add the <code>x-api-key</code> header. Prometheus remote write and Elasticsearch bulk shippers (Filebeat, Logstash, Vector, Fluent Bit) point at Oriel unchanged.</>],
      ['Which languages are supported?', 'Every language with an OpenTelemetry SDK. The console shows the exact setup for 26 languages, frameworks and tools, with your server and key filled in.'],
      ['Where can alerts go?', 'Email, Slack, PagerDuty, Opsgenie, Microsoft Teams, Discord, Telegram and webhooks. PagerDuty and Opsgenie incidents resolve themselves when the alert does. Rules can watch metrics, traces, logs and exceptions, with thresholds, anomalies, new exceptions and regressions, and can be silenced for a while.'],
      ['Can it replace an uptime monitor?', 'For most teams, yes. Uptime checks cover web addresses and APIs (several steps, with assertions and secrets), TCP ports, DNS records, heartbeats from scheduled jobs, and browser checks in a real Chrome that you run beside Oriel. Probe agents check from other places, and status pages show the result, on your own domain if you like. Checks run from machines you operate, so there is no global network of probe locations unless you place agents there.'],
      ['Can I see real code in browser stack traces?', 'Yes. Upload your source maps in your build under the release your app reports; exceptions from that release show the original file, function, line and surrounding code.'],
    ],
  },
  {
    id: 'support',
    title: 'Support',
    items: [
      ['Who gets support?', 'Everyone, in the open: issues and discussions on GitHub. There is no paid support contract and no service level, because there is no service.'],
      ['How do I report a security problem?', 'Privately, through the repository’s private vulnerability reporting, not in a public issue. Give the maintainers time to fix it before you disclose it.'],
      ['Can I contribute?', 'Please do. Contributions are accepted under the same MIT licence. Open an issue first for anything large, so the work fits where the project is going.'],
    ],
  },
]

export default function Faq() {
  return (
    <Site>
      <section className="block page-top">
        <div className="wrap faq-layout">
          <aside className="faq-side">
            <div className="eyebrow">FAQ</div>
            <h1>Questions, answered.</h1>
            <p>What Oriel is, what it is not, and what running it takes.</p>
            <nav aria-label="Topics">
              {GROUPS.map((g) => (
                <a key={g.id} href={`#${g.id}`}>{g.title}<span>{g.items.length}</span></a>
              ))}
            </nav>
            <div className="ask">
              <b>Still wondering?</b>
              <p>Ask on GitHub, where the code and the conversation live.</p>
              <a className="btn small" href={`${GITHUB}/issues`} rel="noopener">Open an issue</a>
            </div>
          </aside>
          <div className="faq-groups">
            {GROUPS.map((g) => (
              <section key={g.id} id={g.id} className="faq-group reveal">
                <h2>{g.title}</h2>
                {g.items.map(([q, a]) => (
                  <details key={q}>
                    <summary>{q}</summary>
                    <div className="answer"><p>{a}</p></div>
                  </details>
                ))}
              </section>
            ))}
          </div>
        </div>
      </section>
    </Site>
  )
}
