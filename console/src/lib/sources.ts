// Where data can come from, and how to send it: the catalog behind the setup guide. Every step is built
// from this server's own addresses and the project's key, so it can be pasted as it is.

export type Signal = 'traces' | 'logs' | 'metrics' | 'events'
export type Category = 'Languages' | 'Platforms' | 'Logs' | 'Product events' | 'Try it'
export type Target = { url: string; grpc: string; key: string; consoleUrl: string }
export type Step = { title: string; note?: string; code?: string }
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
const configure: Step = { title: 'Point it at Oriel', note: 'Every OpenTelemetry SDK reads these variables. Name the service as you want it to appear.' }
const run = (t: Target, cmd: string): Step => ({ ...configure, code: `${exported(t)}\n${cmd}` })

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
      { title: 'Send your apps to the node agent', note: 'In each deployment, instead of Oriel\u2019s address:', code: 'OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-agent.observability.svc.cluster.local:4318' },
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
]

export const CATEGORIES: Category[] = ['Try it', 'Languages', 'Platforms', 'Logs', 'Product events']
