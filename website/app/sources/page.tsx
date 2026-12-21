import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { type Config, ConfigTabs } from '@/components/config-tabs'
import { Tail } from '@/components/interactive'
import { IsoFlow } from '@/components/iso-flow'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'Sources · Oriel',
  description: 'Send OpenTelemetry, browser traces, Prometheus remote write, Elasticsearch bulk from Filebeat, Logstash, Vector or Fluent Bit, Kubernetes and product events to your own Oriel. No instrumentation rewrites.',
}

const SOURCES: [string, string][] = [
  ['OpenTelemetry SDKs', 'any language'],
  ['OTel Collector', 'and its receivers'],
  ['Browser apps', 'CORS built in'],
  ['Prometheus', 'remote write'],
  ['Log shippers', 'Elasticsearch bulk'],
  ['Kubernetes', 'nodes, pods, events'],
  ['LLM frameworks', 'GenAI conventions'],
  ['Product events', 'HTTP API'],
]
const ENDPOINTS: [string, string][] = [
  [':8080', '/v1/traces · /v1/logs · /v1/metrics'],
  [':50051', 'OTLP over gRPC'],
  [':8080', '/api/v1/write'],
  [':8080', '/_bulk'],
  [':8080', '/v1/events/batch'],
]
const TABLES = ['spans', 'logs', 'metric_points', 'exceptions', 'events']

const HOST = 'http://oriel.internal:8080'
const CONFIGS: Config[] = [
  {
    id: 'sdk', lang: 'env', label: 'OpenTelemetry SDK', file: '.env',
    note: 'Every OpenTelemetry SDK reads these: Java, Go, Python, Node.js, .NET, Ruby, PHP, Rust. service.version is what source maps and regressions match on.',
    code: `OTEL_EXPORTER_OTLP_ENDPOINT=${HOST}\nOTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf\nOTEL_EXPORTER_OTLP_HEADERS=x-api-key=$ORIEL_INGEST_KEY\nOTEL_SERVICE_NAME=checkout\nOTEL_RESOURCE_ATTRIBUTES=service.version=2026.12.3,deployment.environment.name=production`,
  },
  {
    id: 'collector', lang: 'yaml', label: 'Collector', file: 'otel-collector.yaml',
    note: 'Already running a Collector? Add Oriel as an exporter; every receiver you use keeps working.',
    code: `exporters:\n  otlphttp/oriel:\n    endpoint: ${HOST}\n    headers: { x-api-key: \${env:ORIEL_INGEST_KEY} }\n\nservice:\n  pipelines:\n    traces:  { receivers: [otlp], processors: [batch], exporters: [otlphttp/oriel] }\n    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp/oriel] }\n    logs:    { receivers: [otlp], processors: [batch], exporters: [otlphttp/oriel] }`,
  },
  {
    id: 'browser', lang: 'ts', label: 'Browser', file: 'telemetry.ts',
    note: 'Ingest keys may ship in the page: they can only send. Then upload your source maps in the build to see original code in stack traces.',
    code: `import { WebTracerProvider } from '@opentelemetry/sdk-trace-web'\nimport { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base'\nimport { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'\nimport { resourceFromAttributes } from '@opentelemetry/resources'\n\nnew WebTracerProvider({\n  resource: resourceFromAttributes({ 'service.name': 'web', 'service.version': RELEASE }),\n  spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({\n    url: 'https://oriel.example.com/v1/traces',\n    headers: { 'x-api-key': ORIEL_INGEST_KEY },\n  }))],\n}).register()`,
  },
  {
    id: 'prometheus', lang: 'yaml', label: 'Prometheus', file: 'prometheus.yml',
    note: 'Remote write sends every series Prometheus scrapes. Counters, gauges and histograms keep their types.',
    code: `remote_write:\n  - url: ${HOST}/api/v1/write\n    authorization:\n      credentials: $ORIEL_INGEST_KEY`,
  },
  {
    id: 'filebeat', lang: 'yaml', label: 'Filebeat', file: 'filebeat.yml',
    note: 'Oriel answers the Elasticsearch bulk API, so Filebeat, Logstash, Vector and Fluent Bit send as they would to Elasticsearch.',
    code: `output.elasticsearch:\n  hosts: ["${HOST}"]\n  api_key: "oriel:$ORIEL_INGEST_KEY"\nsetup.ilm.enabled: false\nsetup.template.enabled: false`,
  },
  {
    id: 'fluentbit', lang: 'conf', label: 'Fluent Bit', file: 'fluent-bit.conf',
    note: 'Or point its es output at Oriel. Both keep the record’s fields as attributes.',
    code: `[OUTPUT]\n    Name            opentelemetry\n    Match           *\n    Host            oriel.internal\n    Port            8080\n    Logs_uri        /v1/logs\n    Header          x-api-key \${ORIEL_INGEST_KEY}`,
  },
  {
    id: 'kubernetes', lang: 'sh', label: 'Kubernetes', file: 'examples/kubernetes/collector.yaml',
    note: 'The repository’s manifest runs an agent on every node (kubelet, host and app data) and one cluster collector (pods, deployments, events).',
    code: `kubectl create namespace observability\nkubectl -n observability create secret generic oriel --from-literal=api-key=$ORIEL_INGEST_KEY\n\n# In collector.yaml, set ORIEL_OTLP_URL to ${HOST}, then:\nkubectl apply -f examples/kubernetes/collector.yaml`,
  },
  {
    id: 'events', lang: 'sh', label: 'Product events', file: 'curl',
    note: 'Any client can send events. Resending the same event_id is safe, so retry after any timeout, 429 or 503.',
    code: `curl -X POST ${HOST}/v1/events/batch \\\n  -H "x-api-key: $ORIEL_INGEST_KEY" -H 'content-type: application/json' \\\n  -d '{"batch_id":"'$(uuidgen)'","sent_at":"2026-12-21T10:00:00Z","events":[\n        {"event_id":"'$(uuidgen)'","event_name":"checkout_completed",\n         "timestamp":"2026-12-21T10:00:00Z","user_id":"u_42","properties":{"total":84.2}}]}'`,
  },
]

export default function Sources() {
  return (
    <Site>
      <section className="block page-top">
        <div className="wrap">
          <div className="page-head reveal">
            <div className="eyebrow">Sources</div>
            <h1>Speaks what you already send.</h1>
            <p>OpenTelemetry first, and the formats your log shippers, Prometheus and browsers already speak. Point them at your Oriel; nothing needs rewriting.</p>
          </div>
          <div className="iso-wrap reveal"><IsoFlow /></div>
          <div className="flow reveal" aria-label="Sources send to Oriel's ingestion endpoints, which store everything in your ClickHouse">
            <ul className="flow-in">
              {SOURCES.map(([name, how], i) => (
                <li key={name}>
                  <b>{name}</b>
                  <span>{how}</span>
                  <i className="wire" style={{ animationDelay: `${(i % 4) * 0.45}s` }} />
                </li>
              ))}
            </ul>
            <div className="flow-core">
              <div className="core-head"><img src="/icon.svg" alt="" width={20} height={20} />Oriel ingestion</div>
              <ul>
                {ENDPOINTS.map(([port, path], i) => (
                  <li key={i}><span className="mono port">{port}</span><span className="mono">{path}</span></li>
                ))}
              </ul>
              <div className="core-foot">keys checked · rate limited · queued in Redpanda · retried · never dropped</div>
              <i className="wire out" />
            </div>
            <div className="flow-out">
              <div className="core-head">ClickHouse<span>on your servers</span></div>
              <ul>{TABLES.map((t) => <li key={t} className="mono">{t}</li>)}</ul>
            </div>
          </div>
        </div>
      </section>

      <section className="block">
        <div className="wrap">
          <div className="head reveal">
            <h2>Paste, and it arrives.</h2>
            <p>Each setup sends to your server with the project&apos;s ingest key. Your console shows the same snippets with your address and key filled in, for 26 languages and tools.</p>
          </div>
          <div className="reveal"><ConfigTabs configs={CONFIGS} /></div>
        </div>
      </section>

      <section className="block">
        <div className="wrap intake">
          <div className="reveal">
            <h2 className="side-title">Seconds from your service to your screen.</h2>
            <p className="side-text">A batch is acknowledged once it is written to every Kafka replica. The worker stores it in ClickHouse within seconds; live tail shows it as it lands, linked to its trace.</p>
            <ul className="facts-list">
              <li><b>4.6 ms</b><span>p95 to acknowledge a batch of 50 over REST</span></li>
              <li><b>10,000/s</b><span>sustained on one machine, every event stored</span></li>
              <li><b>0</b><span>events lost while ClickHouse was killed for 30 seconds</span></li>
            </ul>
          </div>
          <div className="term reveal" aria-label="An illustration of logs arriving">
            <div className="bar"><i /><i /><i /><span>oriel · logs · live tail</span><span className="live">streaming</span></div>
            <Tail />
            <div className="note">Illustration, generated in your browser. Nothing is sent anywhere.</div>
          </div>
        </div>
      </section>

      <section className="closing">
        <div className="wrap">
          <h2 className="reveal">Your data has one destination.</h2>
          <p className="reveal">Everything above goes to the Oriel you run, and from there to your ClickHouse. Nothing passes through us.</p>
          <div className="ctas reveal">
            <Link className="btn primary" href="/self-host">Self-host Oriel</Link>
            <a className="btn" href={GITHUB} rel="noopener">Read the source</a>
          </div>
        </div>
      </section>
    </Site>
  )
}
