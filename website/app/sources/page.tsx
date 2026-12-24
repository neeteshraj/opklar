import type { Metadata } from 'next'
import Link from 'next/link'

import { NAME } from '@/components/brand'
import { Dock, type Setup } from '@/components/dock'
import { End, Site, Top } from '@/components/site'
import { Tail } from '@/components/tail'

export const metadata: Metadata = {
  title: `Integrations · ${NAME}`,
  description: `Send OpenTelemetry, Prometheus, Filebeat, Logstash, Vector, Fluent Bit, Kubernetes and product events to your own ${NAME}, without rewriting anything.`,
}

const HOST = 'http://opklar.internal:8080'
const SETUPS: Setup[] = [
  {
    logo: 'opentelemetry', lang: 'env', label: 'OpenTelemetry', file: '.env',
    note: <>Every OpenTelemetry SDK reads these, and <code>service.version</code> tells one release from the next. New to it? <Link href="/docs/opentelemetry#new">Add OpenTelemetry to an app</Link> without changing the code.</>,
    code: `OTEL_EXPORTER_OTLP_ENDPOINT=${HOST}\nOTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf\nOTEL_EXPORTER_OTLP_HEADERS=x-api-key=<ingest key>\nOTEL_SERVICE_NAME=search\nOTEL_RESOURCE_ATTRIBUTES=service.version=3.2.0,deployment.environment.name=production`,
  },
  {
    icon: 'funnel', lang: 'yaml', label: 'Collector', file: 'otel-collector.yaml',
    note: 'Running a Collector already? Add one more exporter. Every receiver you use keeps working.',
    code: `exporters:\n  otlphttp/opklar:\n    endpoint: ${HOST}\n    headers: { x-api-key: "\${env:OPKLAR_INGEST_KEY}" }\n\nservice:\n  pipelines:\n    traces:  { receivers: [otlp], processors: [batch], exporters: [otlphttp/opklar] }\n    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp/opklar] }\n    logs:    { receivers: [otlp], processors: [batch], exporters: [otlphttp/opklar] }`,
  },
  {
    icon: 'globe-simple', lang: 'html', label: 'Browser', file: 'index.html',
    note: 'Session replay, web vitals, errors in the page and the trace behind each request. The key may ship in the page: it can only send. Upload your source maps in the build, and errors show your own code.',
    code: `<script src="https://opklar.example.com/console/opklar-replay.js"\n        data-key="<ingest key>"\n        data-endpoint="https://ingest.example.com"\n        data-release="5.0.0" defer></script>`,
  },
  {
    logo: 'prometheus', lang: 'yaml', label: 'Prometheus', file: 'prometheus.yml',
    note: 'Remote write sends every series Prometheus scrapes, with its labels. Counters stay counters and gauges stay gauges. A histogram arrives as its _bucket, _sum and _count series.',
    code: `remote_write:\n  - url: ${HOST}/api/v1/write\n    authorization:\n      credentials: <ingest key>`,
  },
  {
    logo: 'beats', lang: 'yaml', label: 'Filebeat', file: 'filebeat.yml',
    note: 'It answers the Elasticsearch bulk API, so Filebeat, Logstash, Vector and Fluent Bit send as they would to Elasticsearch.',
    code: `output.elasticsearch:\n  hosts: ["${HOST}"]\n  api_key: "opklar:\${OPKLAR_INGEST_KEY}"\nsetup.ilm.enabled: false\nsetup.template.enabled: false`,
  },
  {
    logo: 'fluentbit', lang: 'conf', label: 'Fluent Bit', file: 'fluent-bit.conf',
    note: 'Its es output works too. Both keep the fields of a record as attributes.',
    code: `[OUTPUT]\n    Name            opentelemetry\n    Match           *\n    Host            opklar.internal\n    Port            8080\n    Logs_uri        /v1/logs\n    Header          x-api-key \${OPKLAR_INGEST_KEY}`,
  },
  {
    logo: 'kubernetes', lang: 'sh', label: 'Kubernetes', file: 'Terminal',
    note: 'An agent on every node reads the kubelet, the host and your apps. One collector reads pods, deployments and events.',
    code: `kubectl create namespace observability\nkubectl -n observability create secret generic opklar --from-literal=api-key=$OPKLAR_INGEST_KEY\n\ncurl -sL https://opklar.example.com/console/setup/kubernetes.yaml \\\n  | sed -e '/hostAliases/d' -e 's#OPKLAR_OTLP_URL_VALUE#"${HOST}"#' -e 's#opklar-demo#my-cluster#' \\\n  | kubectl apply -f -`,
  },
  {
    icon: 'cursor-click', lang: 'sh', label: 'Events', file: 'Terminal',
    note: 'Any program can send what people did. Sending the same event_id again is safe, so try again after a timeout, a 429 or a 503.',
    code: `curl -X POST ${HOST}/v1/events/batch \\\n  -H "x-api-key: $OPKLAR_INGEST_KEY" -H 'content-type: application/json' \\\n  -d '{"batch_id":"'$(uuidgen)'","sent_at":"'$(date -u +%FT%TZ)'","events":[\n        {"event_id":"'$(uuidgen)'","event_name":"ticket_bought",\n         "timestamp":"'$(date -u +%FT%TZ)'","user_id":"u_42","properties":{"total":1198}}]}'`,
  },
]

const FACTS: [string, string][] = [
  ['4.6 ms', 'to accept a batch of 50, 95 times out of 100'],
  ['10,000', 'events a second on one Apple M5 Pro, every one stored'],
  ['0', 'lost while the database was down for 30 seconds'],
]

export default function Sources() {
  return (
    <Site>
      <Top title="Keep sending what you send.">
        It speaks OpenTelemetry, Prometheus and the formats of your log shippers. Change the address, add a key, and it arrives.
      </Top>
      <section>
        <div className="wrap narrow">
          <Dock setups={SETUPS} />
          <p className="after">Your console shows these with your own address and key filled in, for 28 languages and tools.</p>
        </div>
      </section>

      <section className="split">
        <div className="wrap">
          <div className="say rise">
            <h2>On your screen in seconds</h2>
            <p>A batch is accepted once it is written to every replica of the queue. Seconds later it is in the database, and beside the trace it belongs to.</p>
          </div>
          <div className="rise"><Tail /></div>
        </div>
      </section>

      <section className="facts">
        <div className="wrap rise">
          {FACTS.map(([n, what]) => <p key={n}><b>{n}</b>{what}</p>)}
        </div>
      </section>

      <End>See it with your own data.</End>
    </Site>
  )
}
