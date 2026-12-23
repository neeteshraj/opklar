// Where data can come from, and how to send it: the catalog behind the setup guide. Every step is built
// from this server's own addresses and the project's key, so it can be pasted as it is.
import { FRAMEWORKS } from './replay-frameworks.ts'

export type Signal = 'traces' | 'logs' | 'metrics' | 'events' | 'replay'
export type Category = 'Try it' | 'Languages' | 'Browser' | 'Platforms' | 'Logs' | 'Metrics' | 'Cloud' | 'Product events'
export type Target = { url: string; grpc: string; key: string; consoleUrl: string }
/** `choices`: the same step for each framework, one shown at a time. */
export type Step = { title: string; note?: string; code?: string; choices?: { id: string; label: string; note: string; files: { file: string; code: string }[] }[] }
export type Source = {
  id: string
  label: string
  category: Category
  // Two letters on a coloured tile: recognisable without anyone's logo.
  mark: string
  tint: string
  signals: Signal[]
  blurb: string
  steps: (t: Target) => Step[]
}

const env = (t: Target, service = 'my-service') =>
  [`OTEL_EXPORTER_OTLP_ENDPOINT=${t.url}`, 'OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf', `OTEL_EXPORTER_OTLP_HEADERS=x-api-key=${t.key}`, `OTEL_SERVICE_NAME=${service}`]
const exported = (t: Target) => env(t).map((l) => `export ${l}`).join('\n')
const configure: Step = { title: 'Point it at Opklar', note: 'Every OpenTelemetry SDK reads these variables. Name the service as you want it to appear.' }
const run = (t: Target, cmd: string): Step => ({ ...configure, code: `${exported(t)}\n${cmd}` })


// The end of every collector config here: send to Opklar over OTLP/HTTP with the key.
const exporter = (t: Target, pipeline: string) =>
  `exporters:\n  otlphttp:\n    endpoint: ${t.url}\n    headers: { x-api-key: ${t.key} }\nservice:\n  pipelines:\n    ${pipeline}`
const hostPort = (t: Target) => {
  const u = new URL(t.url)
  return { host: u.hostname, port: u.port || (u.protocol === 'https:' ? '443' : '80'), tls: u.protocol === 'https:' }
}

export const SOURCES: Source[] = [
  {
    id: 'node',
    label: 'Node.js',
    category: 'Languages',
    mark: 'JS',
    tint: '#4c9a3f',
    signals: ['traces', 'logs', 'metrics'],
    blurb: 'Express, Fastify, NestJS, HTTP clients, databases and queues, without code changes.',
    steps: (t) => [
      { title: 'Install the auto-instrumentation', code: 'npm install @opentelemetry/api @opentelemetry/auto-instrumentations-node' },
      run(t, 'node --require @opentelemetry/auto-instrumentations-node/register app.js'),
    ],
  },
  {
    id: 'python',
    label: 'Python',
    category: 'Languages',
    mark: 'Py',
    tint: '#3572a5',
    signals: ['traces', 'logs', 'metrics'],
    blurb: 'Django, Flask, FastAPI, requests, SQLAlchemy and more, through the opentelemetry-instrument wrapper.',
    steps: (t) => [
      { title: 'Install the distro and its instrumentations', code: 'pip install opentelemetry-distro opentelemetry-exporter-otlp\nopentelemetry-bootstrap -a install' },
      run(t, 'opentelemetry-instrument python app.py'),
    ],
  },
  {
    id: 'go',
    label: 'Go',
    category: 'Languages',
    mark: 'Go',
    tint: '#00a7d0',
    signals: ['traces', 'metrics'],
    blurb: 'The OTLP/HTTP exporters read the same variables; wrap handlers and clients with otelhttp.',
    steps: (t) => [
      { title: 'Add the exporter and HTTP instrumentation', code: 'go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp \\\n  go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp' },
      { title: 'Create the exporter at start-up', note: 'With no options it uses the endpoint and headers from the variables below.', code: 'exporter, err := otlptracehttp.New(ctx)\ntp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exporter))\notel.SetTracerProvider(tp)' },
      run(t, 'go run .'),
    ],
  },
  {
    id: 'java',
    label: 'Java',
    category: 'Languages',
    mark: 'Jv',
    tint: '#b07219',
    signals: ['traces', 'logs', 'metrics'],
    blurb: 'The Java agent instruments Spring, servlets, JDBC, Kafka and more at start-up.',
    steps: (t) => [
      { title: 'Download the agent', code: 'curl -sLO https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar' },
      run(t, 'java -javaagent:opentelemetry-javaagent.jar -jar app.jar'),
    ],
  },
  {
    id: 'dotnet',
    label: '.NET',
    category: 'Languages',
    mark: 'C#',
    tint: '#6b3fa0',
    signals: ['traces', 'logs', 'metrics'],
    blurb: 'Automatic instrumentation for ASP.NET Core, HttpClient, SQL clients and more.',
    steps: (t) => [
      { title: 'Install the automatic instrumentation', code: 'curl -sSfL https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/latest/download/otel-dotnet-auto-install.sh | sh' },
      run(t, '. $HOME/.otel-dotnet-auto/instrument.sh && dotnet run'),
    ],
  },
  {
    id: 'ruby',
    label: 'Ruby',
    category: 'Languages',
    mark: 'Rb',
    tint: '#cc342d',
    signals: ['traces'],
    blurb: 'Rails, Sinatra, Net::HTTP, ActiveRecord and Redis, with the instrumentation-all gem.',
    steps: (t) => [
      { title: 'Add the gems', code: 'bundle add opentelemetry-sdk opentelemetry-exporter-otlp opentelemetry-instrumentation-all' },
      { title: 'Configure at boot', note: 'In Rails, config/initializers/opentelemetry.rb.', code: "require 'opentelemetry/sdk'\nrequire 'opentelemetry/exporter/otlp'\nrequire 'opentelemetry/instrumentation/all'\n\nOpenTelemetry::SDK.configure { |c| c.use_all }" },
      run(t, 'bundle exec rails server'),
    ],
  },
  {
    id: 'php',
    label: 'PHP',
    category: 'Languages',
    mark: 'Ph',
    tint: '#4f5d95',
    signals: ['traces'],
    blurb: 'The OpenTelemetry extension and auto-instrumentation packages for Laravel, Symfony and PSR-18 clients.',
    steps: (t) => [
      { title: 'Install the extension and SDK', code: 'pecl install opentelemetry\ncomposer require open-telemetry/sdk open-telemetry/exporter-otlp' },
      { ...configure, code: `export OTEL_PHP_AUTOLOAD_ENABLED=true\n${exported(t)}\nphp -S 0.0.0.0:8000` },
    ],
  },
  {
    id: 'rust',
    label: 'Rust',
    category: 'Languages',
    mark: 'Rs',
    tint: '#a8572e',
    signals: ['traces'],
    blurb: 'opentelemetry-otlp over HTTP, with tracing-opentelemetry for spans from the tracing crate.',
    steps: (t) => [
      { title: 'Add the crates', code: 'cargo add opentelemetry opentelemetry_sdk tracing-opentelemetry\ncargo add opentelemetry-otlp --features http-proto,reqwest-client' },
      { title: 'Build the exporter', note: 'It reads the endpoint and headers from the variables below.', code: 'let exporter = opentelemetry_otlp::SpanExporter::builder().with_http().build()?;' },
      run(t, 'cargo run'),
    ],
  },
  {
    id: 'kubernetes',
    label: 'Kubernetes',
    category: 'Platforms',
    mark: 'K8',
    tint: '#326ce5',
    signals: ['metrics', 'logs', 'traces'],
    blurb: 'Nodes, pods, deployments and cluster events, plus a collector on every node that your apps can send to.',
    steps: (t) => [
      { title: 'Store the ingest key in the cluster', code: `kubectl create namespace observability\nkubectl -n observability create secret generic oriel --from-literal=api-key=${t.key}` },
      {
        title: 'Run the collector',
        note: 'One agent per node (kubelet, host and app telemetry) and one for cluster state and events. Name the cluster as you want it shown.',
        code: `curl -sL ${t.consoleUrl}/setup/kubernetes-collector.yaml \\\n  | sed -e '/hostAliases/d' -e 's#ORIEL_OTLP_URL_VALUE#"${t.url}"#' -e 's#oriel-demo#my-cluster#' \\\n  | kubectl apply -f -`,
      },
      { title: 'Send your apps to the node agent', note: 'In each deployment, instead of Opklar\u2019s address:', code: 'OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-agent.observability.svc.cluster.local:4318' },
    ],
  },
  {
    id: 'docker',
    label: 'Docker',
    category: 'Platforms',
    mark: 'Dk',
    tint: '#2496ed',
    signals: ['traces', 'logs', 'metrics'],
    blurb: 'Pass the variables to any instrumented container, in docker run or Compose.',
    steps: (t) => [
      { title: 'docker run', code: `docker run ${env(t).map((l) => `-e ${l}`).join(' \\\n  ')} \\\n  my-image` },
      { title: 'Or in docker-compose.yml', code: `services:\n  my-service:\n    environment:\n${env(t).map((l) => `      ${l.replace('=', ': ')}`).join('\n')}` },
    ],
  },
  {
    id: 'host',
    label: 'Linux or macOS host',
    category: 'Platforms',
    mark: 'Hs',
    tint: '#5c6370',
    signals: ['metrics'],
    blurb: 'CPU, memory, disks, network and load from the machine itself, with the OpenTelemetry Collector.',
    steps: (t) => [
      {
        title: 'Save this as oriel-host.yaml',
        code: `receivers:\n  hostmetrics:\n    collection_interval: 20s\n    scrapers: { cpu: {}, load: {}, memory: {}, disk: {}, filesystem: {}, network: {} }\nprocessors:\n  resourcedetection: { detectors: [system] }\n  batch: {}\nexporters:\n  otlphttp:\n    endpoint: ${t.url}\n    headers: { x-api-key: ${t.key} }\nservice:\n  pipelines:\n    metrics: { receivers: [hostmetrics], processors: [resourcedetection, batch], exporters: [otlphttp] }`,
      },
      { title: 'Run the collector', note: 'otelcol-contrib from the OpenTelemetry Collector releases, or its Docker image.', code: 'otelcol-contrib --config oriel-host.yaml' },
    ],
  },
  {
    id: 'files',
    label: 'Log files',
    category: 'Logs',
    mark: 'Lg',
    tint: '#8a6d3b',
    signals: ['logs'],
    blurb: 'Tail files on disk with the OpenTelemetry Collector, line by line or as JSON.',
    steps: (t) => [
      {
        title: 'Save this as oriel-logs.yaml',
        code: `receivers:\n  filelog:\n    include: [/var/log/my-app/*.log]\n    start_at: end\nprocessors:\n  resource:\n    attributes: [{ key: service.name, value: my-app, action: upsert }]\n  batch: {}\nexporters:\n  otlphttp:\n    endpoint: ${t.url}\n    headers: { x-api-key: ${t.key} }\nservice:\n  pipelines:\n    logs: { receivers: [filelog], processors: [resource, batch], exporters: [otlphttp] }`,
      },
      { title: 'Run the collector', code: 'otelcol-contrib --config oriel-logs.yaml' },
    ],
  },
  {
    id: 'fluentbit',
    label: 'Fluent Bit',
    category: 'Logs',
    mark: 'FB',
    tint: '#2d8f85',
    signals: ['logs'],
    blurb: 'Keep your Fluent Bit inputs and add an OpenTelemetry output.',
    steps: (t) => {
      const u = new URL(t.url)
      return [
        {
          title: 'Add this output',
          code: `[OUTPUT]\n    Name            opentelemetry\n    Match           *\n    Host            ${u.hostname}\n    Port            ${u.port || (u.protocol === 'https:' ? '443' : '80')}\n    Logs_uri        /v1/logs\n    Header          x-api-key ${t.key}\n    Tls             ${u.protocol === 'https:' ? 'On' : 'Off'}`,
        },
      ]
    },
  },
  {
    id: 'events',
    label: 'Product events',
    category: 'Product events',
    mark: 'Ev',
    tint: '#d23a87',
    signals: ['events'],
    blurb: 'Sign-ups, purchases, feature use: JSON over HTTP from any backend, for funnels and retention.',
    steps: (t) => [
      {
        title: 'Send a batch',
        note: 'Resend the same batch after a timeout: event_id makes it safe. Add user_id or anonymous_id to follow people.',
        code: `curl -X POST ${t.url}/v1/events/batch \\\n  -H 'content-type: application/json' -H 'x-api-key: ${t.key}' \\\n  -d '{"batch_id":"'$(uuidgen)'","sent_at":"'$(date -u +%FT%TZ)'","events":[{"event_id":"'$(uuidgen)'","event_name":"signed_up","timestamp":"'$(date -u +%FT%TZ)'","user_id":"u_1","properties":{"plan":"pro"}}]}'`,
      },
    ],
  },
  {
    id: 'curl',
    label: 'Send a test log',
    category: 'Try it',
    mark: '>_',
    tint: '#6d5efc',
    signals: ['logs'],
    blurb: 'One command, one log line: the quickest way to see data arrive.',
    steps: (t) => [
      {
        title: 'Run this anywhere',
        code: `curl -X POST ${t.url}/v1/logs \\\n  -H 'content-type: application/json' -H 'x-api-key: ${t.key}' \\\n  -d '{"resourceLogs":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"hello"}}]},"scopeLogs":[{"logRecords":[{"severityNumber":9,"body":{"stringValue":"hello from curl"}}]}]}]}'`,
      },
    ],
  },
  {
    id: 'vitals',
    label: 'Web vitals',
    category: 'Browser',
    mark: 'WV',
    tint: '#23955a',
    signals: ['events'],
    blurb: 'How fast each page loads, answers and settles for real visitors: LCP, INP, CLS, FCP and TTFB.',
    steps: (t) => [
      {
        title: 'Add the script to your pages',
        note: 'Four kilobytes, no cookies. Each visit reports its Core Web Vitals once the page is left. Already using session replay? It sends them too: nothing to add.',
        code: `<script src="${t.consoleUrl}/oriel-vitals.js"
        data-key="${t.key}"
        data-endpoint="${t.url}" defer></script>`,
      },
    ],
  },
  {
    id: 'replay',
    label: 'Session replay',
    category: 'Browser',
    mark: 'Rp',
    tint: '#d0304b',
    signals: ['replay'],
    blurb: 'What people saw and did on your web app, played back, with each request linked to its backend trace.',
    steps: (t) => [
      {
        title: 'Add it to your app',
        note: 'Pick what your pages are built with. The key is an ingest key: visitors can read it in the page, and it can only send. These also name the person once they sign in, so their replays show on their page under Product, People.',
        choices: FRAMEWORKS.map((f) => ({ id: f.id, label: f.label, note: f.note, files: f.files({ console: t.consoleUrl.replace(/\/console$/, ''), ingest: t.url, key: t.key }) })),
      },
      {
        title: 'Choose what is hidden',
        note: 'Every form field is masked before anything leaves the browser, and nothing inside class="oriel-block" is recorded. For pages that show health or other personal data, set masking to strict: all text, images, address details and error messages are hidden too. off records what people type, except passwords, card numbers and the like. To hide parts of a page without changing its markup, give CSS selectors: data-mask=".address, .phone" masks their text, data-block=".chat" leaves them out. Console warnings and errors are recorded too, unless masking is strict; data-console="false" turns that off, "all" records every line.',
      },
      {
        title: 'Link requests to backend traces',
        note: 'Requests to your page\u2019s own origin carry a traceparent header, so services instrumented with OpenTelemetry continue the trace and each request in a replay opens its trace. For an API on another origin, list it (and allow the traceparent header in its CORS settings): data-propagate on the tag, or script.dataset.propagate in oriel.ts. A server route that calls your backend with headers of its own must pass traceparent on. If your app sends a Content Security Policy, allow the console\u2019s address in script-src and the ingest address in connect-src. If you also use the OpenTelemetry web SDK, load it after this script: the replay then records the traces it starts.',
        code: `<script src="${t.consoleUrl}/oriel-replay.js"
        data-key="${t.key}"
        data-endpoint="${t.url}"
        data-propagate="https://shop.example.com https://api.example.com" defer></script>`,
      },
    ],
  },
  {
    id: 'browser',
    label: 'Browser apps',
    category: 'Browser',
    mark: 'Wb',
    tint: '#e0701b',
    signals: ['traces'],
    blurb: 'Page loads, clicks, and every fetch and XHR from your web app, joined to the backend traces they start.',
    steps: (t) => [
      {
        title: 'Use a key for the browser',
        note: 'Anything in a web page can be read by its visitors. An ingest key can only send, never read; give the browser one of its own, so it can be revoked without touching your services.',
      },
      { title: 'Install the web SDK', code: 'npm install @opentelemetry/sdk-trace-web @opentelemetry/sdk-trace-base @opentelemetry/exporter-trace-otlp-http \\\n  @opentelemetry/context-zone @opentelemetry/instrumentation @opentelemetry/auto-instrumentations-web @opentelemetry/resources' },
      {
        title: 'Start it before your app',
        note: 'Replace api.example.com with your API\u2019s host: requests to it carry the trace, so a click and the backend work it causes are one trace. Your API must allow the traceparent header in its CORS settings.',
        code: `import { WebTracerProvider } from '@opentelemetry/sdk-trace-web'
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { ZoneContextManager } from '@opentelemetry/context-zone'
import { registerInstrumentations } from '@opentelemetry/instrumentation'
import { getWebAutoInstrumentations } from '@opentelemetry/auto-instrumentations-web'
import { resourceFromAttributes } from '@opentelemetry/resources'

const provider = new WebTracerProvider({
  resource: resourceFromAttributes({ 'service.name': 'web-frontend' }),
  spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({
    url: '${t.url}/v1/traces',
    headers: { 'x-api-key': '${t.key}' },
  }))],
})
provider.register({ contextManager: new ZoneContextManager() })

const api = [/api\\.example\\.com/]
registerInstrumentations({
  instrumentations: [getWebAutoInstrumentations({
    '@opentelemetry/instrumentation-fetch': { propagateTraceHeaderCorsUrls: api },
    '@opentelemetry/instrumentation-xml-http-request': { propagateTraceHeaderCorsUrls: api },
  })],
})`,
      },
    ],
  },
  {
    id: 'filebeat',
    label: 'Filebeat',
    category: 'Logs',
    mark: 'Fb',
    tint: '#00a9a5',
    signals: ['logs'],
    blurb: 'Keep your inputs and processors: Opklar answers Filebeat\u2019s Elasticsearch output.',
    steps: (t) => [
      {
        title: 'In filebeat.yml, replace the output',
        note: 'Opklar takes the _bulk requests and stores each document as a log; message, @timestamp, log.level and service.name are read as Filebeat writes them.',
        code: `output.elasticsearch:\n  hosts: ["${t.url}"]\n  api_key: "oriel:${t.key}"\nsetup.ilm.enabled: false\nsetup.template.enabled: false`,
      },
    ],
  },
  {
    id: 'logstash',
    label: 'Logstash',
    category: 'Logs',
    mark: 'Ls',
    tint: '#d7a531',
    signals: ['logs'],
    blurb: 'Point Logstash\u2019s elasticsearch output at Opklar; filters and inputs stay as they are.',
    steps: (t) => [
      {
        title: 'Change the output',
        code: `output {\n  elasticsearch {\n    hosts => ["${t.url}"]\n    user => "oriel"\n    password => "${t.key}"\n    manage_template => false\n    ilm_enabled => false\n  }\n}`,
      },
    ],
  },
  {
    id: 'vector',
    label: 'Vector',
    category: 'Logs',
    mark: 'Vc',
    tint: '#7a5af8',
    signals: ['logs'],
    blurb: 'An elasticsearch sink pointed at Opklar, for any of Vector\u2019s sources.',
    steps: (t) => [
      {
        title: 'Add a sink',
        code: `[sinks.oriel]\ntype = "elasticsearch"\ninputs = ["my_source"]\nendpoints = ["${t.url}"]\napi_version = "v8"\nauth.strategy = "basic"\nauth.user = "oriel"\nauth.password = "${t.key}"`,
      },
    ],
  },
  {
    id: 'fluentbit-es',
    label: 'Fluent Bit (es output)',
    category: 'Logs',
    mark: 'FE',
    tint: '#2d8f85',
    signals: ['logs'],
    blurb: 'Already sending to Elasticsearch with the es output? Change the host and add the key.',
    steps: (t) => {
      const { host, port, tls } = hostPort(t)
      return [{ title: 'Change the output', code: `[OUTPUT]\n    Name               es\n    Match              *\n    Host               ${host}\n    Port               ${port}\n    HTTP_User          oriel\n    HTTP_Passwd        ${t.key}\n    Suppress_Type_Name On\n    tls                ${tls ? 'On' : 'Off'}` }]
    },
  },
  {
    id: 'syslog',
    label: 'Syslog',
    category: 'Logs',
    mark: 'Sy',
    tint: '#6b7280',
    signals: ['logs'],
    blurb: 'Network devices, appliances and rsyslog: receive syslog with the OpenTelemetry Collector.',
    steps: (t) => [
      {
        title: 'Save this as oriel-syslog.yaml',
        code: `receivers:\n  syslog:\n    tcp: { listen_address: "0.0.0.0:54527" }\n    protocol: rfc5424\nprocessors:\n  batch: {}\n${exporter(t, 'logs: { receivers: [syslog], processors: [batch], exporters: [otlphttp] }')}`,
      },
      { title: 'Run the collector, and send syslog to it on TCP 54527', code: 'otelcol-contrib --config oriel-syslog.yaml\n# rsyslog: *.* @@collector-host:54527;RSYSLOG_SyslogProtocol23Format' },
    ],
  },
  {
    id: 'prometheus',
    label: 'Prometheus',
    category: 'Metrics',
    mark: 'Pr',
    tint: '#e6522c',
    signals: ['metrics'],
    blurb: 'Remote-write from Prometheus, Grafana Agent or Alloy: every series, with its labels.',
    steps: (t) => [
      {
        title: 'In prometheus.yml',
        note: 'Counters, and the parts of histograms and summaries, are stored as cumulative sums; everything else as gauges. job and instance become the service and its instance.',
        code: `remote_write:\n  - url: ${t.url}/api/v1/write\n    authorization:\n      credentials: ${t.key}`,
      },
    ],
  },
  {
    id: 'prometheus-scrape',
    label: 'Prometheus exporters',
    category: 'Metrics',
    mark: 'Ex',
    tint: '#b3401f',
    signals: ['metrics'],
    blurb: 'No Prometheus server? Scrape node_exporter, database exporters or any /metrics endpoint with the Collector.',
    steps: (t) => [
      {
        title: 'Save this as oriel-scrape.yaml',
        code: `receivers:\n  prometheus:\n    config:\n      scrape_configs:\n        - job_name: node\n          scrape_interval: 30s\n          static_configs:\n            - targets: ["localhost:9100"]\nprocessors:\n  batch: {}\n${exporter(t, 'metrics: { receivers: [prometheus], processors: [batch], exporters: [otlphttp] }')}`,
      },
      { title: 'Run the collector', code: 'otelcol-contrib --config oriel-scrape.yaml' },
    ],
  },
  {
    id: 'aws',
    label: 'AWS',
    category: 'Cloud',
    mark: 'AW',
    tint: '#ff9900',
    signals: ['logs', 'traces', 'metrics'],
    blurb: 'CloudWatch Logs from Lambda, ECS and the rest, and apps on AWS through the AWS Distro for OpenTelemetry.',
    steps: (t) => [
      {
        title: 'CloudWatch Logs: save this as oriel-aws.yaml',
        note: 'The collector reads with the usual AWS credentials (an instance role, or AWS_* variables). Narrow the prefix to the log groups you want.',
        code: `receivers:\n  awscloudwatch:\n    region: us-east-1\n    logs:\n      poll_interval: 1m\n      groups:\n        autodiscover:\n          limit: 100\n          prefix: /aws/lambda/\nprocessors:\n  batch: {}\n${exporter(t, 'logs: { receivers: [awscloudwatch], processors: [batch], exporters: [otlphttp] }')}`,
      },
      { title: 'Run the collector', code: 'otelcol-contrib --config oriel-aws.yaml' },
      { title: 'Apps on Lambda, ECS or EC2', note: 'Use the AWS Distro for OpenTelemetry (its Lambda layer or sidecar) with the same variables as any SDK:', code: env(t).join('\n') },
    ],
  },
  {
    id: 'azure',
    label: 'Azure',
    category: 'Cloud',
    mark: 'Az',
    tint: '#0078d4',
    signals: ['metrics'],
    blurb: 'Azure Monitor metrics for your resources: VMs, App Service, databases, storage and more.',
    steps: (t) => [
      {
        title: 'Save this as oriel-azure.yaml',
        note: 'A service principal with the Monitoring Reader role on the subscription.',
        code: `receivers:\n  azuremonitor:\n    subscription_ids: ["<subscription id>"]\n    tenant_id: "<tenant id>"\n    client_id: "<client id>"\n    client_secret: "\${env:AZURE_CLIENT_SECRET}"\n    collection_interval: 60s\nprocessors:\n  batch: {}\n${exporter(t, 'metrics: { receivers: [azuremonitor], processors: [batch], exporters: [otlphttp] }')}`,
      },
      { title: 'Run the collector', code: 'AZURE_CLIENT_SECRET=... otelcol-contrib --config oriel-azure.yaml' },
    ],
  },
  {
    id: 'gcp',
    label: 'Google Cloud',
    category: 'Cloud',
    mark: 'GC',
    tint: '#4285f4',
    signals: ['metrics'],
    blurb: 'Cloud Monitoring metrics for Compute Engine, Cloud SQL, GKE, Cloud Run and the rest.',
    steps: (t) => [
      {
        title: 'Save this as oriel-gcp.yaml',
        note: 'Reads with GOOGLE_APPLICATION_CREDENTIALS, or the identity of the machine it runs on. Add a line per metric you want.',
        code: `receivers:\n  googlecloudmonitoring:\n    project_id: my-project\n    collection_interval: 2m\n    metrics_list:\n      - metric_name: compute.googleapis.com/instance/cpu/utilization\n      - metric_name: cloudsql.googleapis.com/database/cpu/utilization\nprocessors:\n  batch: {}\n${exporter(t, 'metrics: { receivers: [googlecloudmonitoring], processors: [batch], exporters: [otlphttp] }')}`,
      },
      { title: 'Run the collector', code: 'otelcol-contrib --config oriel-gcp.yaml' },
    ],
  },
]


export const CATEGORIES: Category[] = ['Try it', 'Languages', 'Browser', 'Platforms', 'Logs', 'Metrics', 'Cloud', 'Product events']
