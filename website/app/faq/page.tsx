import type { Metadata } from 'next'
import Link from 'next/link'

import { NAME } from '@/components/brand'
import { GITHUB } from '@/components/links'
import { Icon } from '@/components/mac'
import { Side } from '@/components/side'
import { End, Site, Top } from '@/components/site'

export const metadata: Metadata = {
  title: `FAQ · ${NAME}`,
  description: `Answers about ${NAME}: no hosted version, no cost, no telemetry, what it needs to run, upgrades and backups, retention, permissions, integrations and support.`,
}

const GROUPS: { id: string; title: string; items: [string, React.ReactNode][] }[] = [
  {
    id: 'hosting',
    title: 'Hosting',
    items: [
      ['Is there a hosted or managed version?', `No. It is only software you run yourself. The project does not operate servers that hold anyone’s telemetry, does not sell hosting, and has no plans to. If someone offers “${NAME} as a service”, they are not the project.`],
      ['Where does my data live?', 'On your servers. Telemetry is queued in Redpanda (or your Kafka), stored in your ClickHouse, and Redis holds accounts, projects, members, API keys and sessions. Nothing leaves your network unless you send it somewhere, such as an alert to Slack.'],
      ['Can I run it on Kubernetes?', <>Yes. The Helm chart in <code>charts/opklar</code> runs the three services against the Kafka (or Redpanda), ClickHouse and Redis you already operate. Each pod first runs an idempotent setup step, so there is no install order to manage.</>],
    ],
  },
  {
    id: 'cost',
    title: 'Cost and licence',
    items: [
      ['What does it cost?', 'Nothing. Your only costs are the machines you run it on.'],
      ['Is there a paid or enterprise edition?', 'No. Every feature is in the public repository under the MIT licence. Nothing is held back, and there is no licence key.'],
      ['Can I try it first?', <>There is no public demo, but the same script runs on a laptop, and the example shop in the repository fills it with data. <code>docker compose down -v</code> in its folder removes it again, with everything it stored.</>],
      ['Can I use it at work, or modify it?', 'Yes. The MIT licence lets you use, copy, modify and distribute it, commercially too, as long as the licence notice stays with the code.'],
    ],
  },
  {
    id: 'data',
    title: 'Data and privacy',
    items: [
      ['Does it send anything to the project?', 'No. It has no telemetry, update checks or licence server. The only outbound connections it makes are the ones you configure: alert emails, Slack messages and webhooks.'],
      ['How long is data kept?', 'By default, traces, logs, exceptions and profiles for 15 days, metrics and session replays for 30, alert history for 90 and the audit trail for 400. Product events are kept until you delete them. The owner of the server changes traces, logs, exceptions, metrics and events under Settings, Data retention.'],
      ['Is it HIPAA compliant, or SOC 2 certified?', <>Neither, and no software can be: both describe how an organisation runs its systems. It is built to help you meet them, with two-factor sign-in, automatic sign-out, an audit trail, least-privilege roles, retention, masking and erasure. <Link href="/security">Security and compliance</Link> maps them to both. The project never sees your data, so there is no business associate agreement to sign with it.</>],
      ['How do I keep personal data out?', 'At the source first: send only what you need. Then log pipelines can mask matches (emails, tokens, card numbers) in messages and attributes, remove fields, or drop logs entirely before they are stored.'],
    ],
  },
  {
    id: 'running',
    title: 'Running it',
    items: [
      ['What do I need?', 'For one machine, Docker with about 6 GB of memory. The installer brings ClickHouse, Redpanda and Redis, checks the ports it needs, and prints the console’s address when everything is healthy.'],
      ['How much disk will it use?', 'Less than you might expect, because ClickHouse compresses telemetry well. On a real system we measured about 60 bytes on disk for a log line, 80 for a span and 9 for a metric point. Ten million log lines and ten million spans a day, kept for the default 15 days, come to about 21\u00a0GB. The Usage page shows how much you send each day.'],
      ['How do I upgrade?', <>Run the installer again: it keeps your settings and data. Or pin <code>OPKLAR_VERSION</code> to a release, change it, and run <code>docker compose up -d</code>. The schema migrates on start.</>],
      ['How do I back it up?', 'Back up both stores. ClickHouse holds the telemetry and your dashboards, alerts, SLOs and pipelines: use its own backup tools. Redis holds accounts, projects, members and API keys: keep its persistence on and copy its snapshots. Losing Redis means signing everyone up again and issuing new keys.'],
      ['Who can see and change what?', 'Everyone in a project reads everything in it. Roles decide who may change things: viewers change nothing, editors work with dashboards, alerts, SLOs and service settings, admins manage keys, members and roles. You can define your own roles.'],
      ['Does it watch itself?', `Yes. Its own services send their traces and metrics to a project called “${NAME} (this server)”, including retried inserts and dead letters, which you can alert on.`],
    ],
  },
  {
    id: 'integrations',
    title: 'Integrations',
    items: [
      ['Do I have to change my instrumentation?', <>No. Anything that speaks OpenTelemetry works: set the endpoint and add the <code>x-api-key</code> header. Prometheus remote write and Elasticsearch bulk shippers (Filebeat, Logstash, Vector, Fluent Bit) point at it unchanged.</>],
      ['I use Datadog or New Relic. What moves over?', 'What already speaks OpenTelemetry moves by changing an address and a key, and so do Prometheus and your log shippers. Datadog’s and New Relic’s own agents are replaced by OpenTelemetry’s, which need no code changes for Node.js, Python, Java and .NET. Dashboards, alerts and old data stay behind. An OpenTelemetry Collector can send to both while you compare.'],
      ['Which languages are supported?', 'Every language with an OpenTelemetry SDK. The console shows the exact setup for 28 languages, frameworks and tools, with your server and key filled in.'],
      ['Where can alerts go?', 'Email, Slack, PagerDuty, Opsgenie, Microsoft Teams, Discord, Telegram and webhooks. PagerDuty and Opsgenie incidents resolve themselves when the alert does. Rules can watch metrics, traces, logs and exceptions, with thresholds, anomalies, new exceptions and regressions, and can be silenced for a while.'],
      ['Can it replace an uptime monitor?', 'For most teams, yes. Uptime checks cover web addresses and APIs (several steps, with assertions and secrets), TCP ports, DNS records, heartbeats from scheduled jobs, and browser checks in a real Chrome that you run beside it. Probe agents check from other places, and status pages show the result, on your own domain if you like. Checks run from machines you operate, so there is no global network of probe locations unless you place agents there.'],
      ['Can I see real code in browser stack traces?', 'Yes. Upload your source maps in your build under the release your app reports; exceptions from that release show the original file, function, line and surrounding code.'],
    ],
  },
  {
    id: 'support',
    title: 'The project',
    items: [
      ['How old is it?', 'It is new. The first release is from 20 December 2026, and version 0.6.0 is the first meant for running in earnest. If the project stopped, what you run would keep running: the code is MIT and the data is in your own ClickHouse.'],
      ['Who gets support?', 'Everyone, in the open: issues and discussions on GitHub. There is no paid support contract and no service level, because there is no service.'],
      ['How do I report a security problem?', 'Privately, through the repository’s private vulnerability reporting, not in a public issue. Give the maintainers time to fix it before you disclose it.'],
      ['Can I contribute?', 'Please do. Contributions are accepted under the same MIT licence. Open an issue first for anything large, so the work fits where the project is going.'],
      ['What does the name mean?', `${NAME} comes from the Danish “opklare”: to clear something up, the way a detective clears up a case. Say it OP-klar. The logo is ∵, the sign for “because”, made of a window’s three lights.`],
      ['What was Oriel?', <>The name of {NAME} in versions 0.3 to 0.6.0. What was set up under it goes on working: its data, settings, keys and script addresses. <Link href="/docs/install#oriel">What to leave as it is</Link> when you upgrade.</>],
    ],
  },
]

const TOPICS = [{ items: GROUPS.map((g) => ({ href: `#${g.id}`, title: g.title })) }]

export default function Faq() {
  return (
    <Site list>
      <div className="wrap beside">
        <Top title="Frequently asked questions">
          What it is, what it is not, and what running it takes. Something missing? <a href={`${GITHUB}/issues`} rel="noopener">Ask on GitHub</a>.
        </Top>
        <Side label="Topics" groups={TOPICS} />
        <div id="content">
          {GROUPS.map((g) => (
            <section key={g.id} id={g.id} className="topic">
              <h2>{g.title}</h2>
              <div className="group">
                {g.items.map(([q, a]) => (
                  <details key={q}>
                    <summary>{q}<Icon name="caret-down-bold" /></summary>
                    <p>{a}</p>
                  </details>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      <End>See it with your own data.</End>
    </Site>
  )
}
