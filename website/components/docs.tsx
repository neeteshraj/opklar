// The documentation: every page's title, group and body, in reading order. app/docs renders them.
import Link from 'next/link'
import { GITHUB } from './links'
import { FRAMEWORKS } from '@/lib/replay-frameworks'
import { Code } from './code'
import { FrameworkTabs } from './framework-tabs'
import { NAME } from './brand'

export type Doc = { slug: string; group: string; title: string; lead: string; body: React.ReactNode }

/** A section heading with an anchor of its own, for links into the middle of a page. */
function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id}>
      <a href={`#${id}`}>{children}</a>
    </h2>
  )
}
function Note({ children }: { children: React.ReactNode }) {
  return <div className="doc-note">{children}</div>
}
/** A table of settings: name, default, what it does. Other tables name their own columns, and without a second head there is no second column. */
function Settings({ rows, heads = ['Setting', 'Default', 'What it does'] }: { rows: [string, string, React.ReactNode][]; heads?: [string, string, string] }) {
  return (
    <div className="doc-table">
      <table>
        <thead>
          <tr>{heads.map((h) => h && <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([name, value, what]) => (
            <tr key={name}>
              <td>
                <code>{name}</code>
              </td>
              {heads[1] && <td data-head={heads[1]}>{value ? <code>{value}</code> : <span className="dim">none</span>}</td>}
              <td>{what}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const INGEST = 'https://ingest.example.com'
const CONSOLE = 'https://opklar.example.com'
const NEXT_COMPONENT = FRAMEWORKS.find((f) => f.id === 'nextjs')!.files({ console: CONSOLE, ingest: INGEST, key: '<ingest key>' }).at(-1)!.code

export const DOCS: Doc[] = [
  // ---------- Getting started ----------
  {
    slug: '',
    group: 'Getting started',
    title: 'Introduction',
    lead: `${NAME} is open-source observability you run yourself: traces, logs, metrics, exceptions, uptime, session replay and product analytics, in one place, on your servers.`,
    body: (
      <>
        <p>
          Everything you send goes to your own ClickHouse, through your own Kafka (or Redpanda) and Redis. There is no hosted {NAME}, no telemetry sent to the project and no licence key: every feature is in the{' '}
          <a href={GITHUB}>repository</a> under the MIT licence.
        </p>
        <H2 id="how-it-fits">How it fits together</H2>
        <ul>
          <li>
            <strong>Ingestion API</strong> (ports 8080 for HTTP, 50051 for gRPC) takes OpenTelemetry traces, logs and metrics, product events, session replay, Prometheus remote write and Elasticsearch-style bulk logs. It checks the key, applies rate limits and queues everything in Kafka.
          </li>
          <li>
            <strong>Stream worker</strong> reads the queues and writes to ClickHouse in batches, with retries and a dead-letter topic: nothing is dropped in silence.
          </li>
          <li>
            <strong>Query API</strong> (port 8081) serves the console, answers its queries, evaluates alerts and uptime checks, and sends notifications.
          </li>
        </ul>
        <H2 id="where-next">Where next</H2>
        <ul>
          <li>
            <Link href="/docs/install">Install with Docker</Link> on one machine, or <Link href="/docs/kubernetes">on Kubernetes</Link> with the Helm chart.
          </li>
          <li>
            <Link href="/docs/first-steps">First steps</Link>: the first account, projects, keys and people.
          </li>
          <li>
            <Link href="/docs/opentelemetry">Send data</Link> from your services, your <Link href="/docs/browser">web app</Link> and your log shippers.
          </li>
        </ul>
      </>
    ),
  },
  {
    slug: 'install',
    group: 'Getting started',
    title: 'Install with Docker',
    lead: `One machine with Docker and about 6 GB of memory runs all of ${NAME}: the three services, ClickHouse, Redpanda and Redis.`,
    body: (
      <>
        <Code lang="sh">{`
mkdir opklar && cd opklar
curl -fsSLO https://raw.githubusercontent.com/neeteshraj/opklar/main/deploy/install.sh
chmod +x install.sh
./install.sh
`}</Code>
        <p>
          The installer checks Docker and its memory, downloads the compose file, generates every secret into <code>.env</code>, and checks the three ports {NAME} publishes: 8081 (console and query API), 8080 (OTLP/HTTP and events) and 50051 (OTLP/gRPC). When one is taken it names what holds it and suggests a free one. It then starts the stack, waits until every service is healthy and prints the console’s address. If something fails, it shows that service’s last log lines.
        </p>
        <p>
          Run it again at any time: it keeps your settings and data. <code>./install.sh --yes</code> takes every suggestion without asking. ClickHouse, Redpanda and Redis are never published to the host.
        </p>
        <H2 id="https">Put HTTPS in front</H2>
        <p>
          Serve the console over HTTPS with any reverse proxy (Caddy, nginx, a cloud load balancer) in front of port 8081, and keep <code>COOKIE_SECURE=true</code>. Only for a plain-HTTP trial on localhost, set it to <code>false</code>. Set <code>OPKLAR_PUBLIC_URL</code> to the address people open: links in emails use it.
        </p>
        <p>
          Do the same for the ports your apps send to, 8080 and 50051, and give those addresses as <code>OPKLAR_INGEST_URL</code> and <code>OPKLAR_GRPC_URL</code>. The console shows them in every setup guide. Web pages served over HTTPS can only send to an HTTPS address.
        </p>
        <Code lang="env" file=".env">{`
OPKLAR_PUBLIC_URL=https://opklar.example.com
OPKLAR_INGEST_URL=https://ingest.example.com
OPKLAR_GRPC_URL=ingest.example.com:50051
COOKIE_SECURE=true
OPKLAR_VERSION=latest
`}</Code>
        <H2 id="upgrade">Upgrade</H2>
        <p>
          Pin <code>OPKLAR_VERSION</code> to a release, change it to upgrade, and run <code>docker compose up -d</code>. Each service runs an idempotent setup step on start that creates topics, migrates the ClickHouse schema and adds keys, so there is no migration to run by hand.
        </p>
        <H2 id="oriel">Set up when it was called Oriel</H2>
        <p>
          Versions 0.3 to 0.6.0 were called Oriel. An installation made then with the installer or the Helm chart upgrades in place and keeps its data, keys and settings. What was set up around it need not change either: <code>ORIEL_*</code> settings, the image <code>ghcr.io/neeteshraj/oriel</code>, <code>/console/oriel-replay.js</code> and <code>oriel-vitals.js</code>, <code>window.oriel</code>, the classes <code>oriel-block</code> and <code>oriel-mask</code>, the header <code>x-oriel-project</code>, the gRPC service <code>oriel.v1.Oriel</code>, the storage policy <code>oriel_tiered</code>, and {NAME}’s dashboards and alerts on <code>oriel.*</code> metrics.
        </p>
        <ul>
          <li>
            Leave the <code>ORIEL_*</code> names in an existing <code>.env</code>, and the database in <code>CLICKHOUSE_URL</code>, as they are. Your containers, volumes and data are found by them. Where these pages say <code>OPKLAR_…</code>, change the <code>ORIEL_…</code> setting there: <code>ORIEL_VERSION</code> to upgrade.
          </li>
          <li>Upgrade the server before its probe agents. An older server does not know the new agents.</li>
          <li>
            For a Helm release, see <Link href="/docs/kubernetes#oriel">Kubernetes</Link>.
          </li>
          <li>
            A stack started from the repository’s own <code>docker-compose.yml</code>, with <code>make up</code>, is a new one and starts empty. Stop the former one first: <code>docker compose -p oriel down</code>.
          </li>
        </ul>
        <H2 id="outgrow">When one machine is not enough</H2>
        <p>
          On one machine the queue keeps one copy of what is waiting, on one disk. If that disk is lost, so is whatever had not reached the database yet. For production, run {NAME} on <Link href="/docs/kubernetes">Kubernetes</Link> with a queue of three brokers.
        </p>
      </>
    ),
  },
  {
    slug: 'kubernetes',
    group: 'Getting started',
    title: 'Kubernetes',
    lead: 'The Helm chart runs the three services against the Kafka (or Redpanda), ClickHouse and Redis you already operate.',
    body: (
      <>
        <Code lang="sh">{`
git clone https://github.com/neeteshraj/opklar && cd opklar
helm install opklar charts/opklar \\
  --set kafka.brokers=redpanda:9092 \\
  --set clickhouse.url=http://user:password@clickhouse:8123/opklar \\
  --set redis.url=redis://:password@redis-master:6379
`}</Code>
        <p>
          The chart does not install Kafka, ClickHouse or Redis. Credentials go into a Secret; set <code>existingSecret</code> to manage it yourself, with the keys <code>CLICKHOUSE_URL</code>, <code>REDIS_URL</code> and, as you need them, <code>API_KEYS</code>, <code>SMTP_URL</code>, <code>KAFKA_SASL_PASSWORD</code> and <code>OIDC_CLIENT_SECRET</code>.
        </p>
        <H2 id="values">Values worth knowing</H2>
        <Settings
          rows={[
            ['kafka.brokers', '', 'Required. Comma-separated, e.g. redpanda-0.redpanda:9092.'],
            ['kafka.partitions', '6', 'Partitions for the topics setup creates; stream-worker replicas beyond this sit idle.'],
            ['kafka.replicationFactor', '3', 'Replication of those topics.'],
            ['kafka.tls / kafka.caFile', 'false', 'Encrypt connections to the brokers; a CA bundle for a private CA.'],
            ['kafka.sasl.mechanism', '', 'plain, scram-sha-256 or scram-sha-512, with kafka.sasl.username and kafka.sasl.password.'],
            ['oidc.*', '', <>Single sign-on: see <Link href="/docs/security#sso">Security</Link>.</>],
            ['smtpUrl', '', 'For alert, invitation and status page emails: smtp://user:password@host:587 or smtps://…:465.'],
            ['otel.endpoint', '', `Where ${NAME} sends its own traces and metrics, if anywhere.`],
          ]}
        />
        <p>
          <a href={`${GITHUB}/blob/main/charts/opklar/values.yaml`}>values.yaml</a> lists every option.
        </p>
        <H2 id="oriel">A release from when it was called Oriel</H2>
        <p>
          <code>charts/oriel</code> is now a link to <code>charts/opklar</code>; name that one to a tool that does not follow links. <code>helm upgrade</code> keeps the names of what is running. Argo CD and <code>helm template</code> render the chart without asking the cluster: set <code>nameOverride: oriel</code> there, unless the release’s own name contains <code>oriel</code>.
        </p>
        <p>
          Where <code>otel.endpoint</code> sends {NAME}’s own telemetry elsewhere, its metrics and span attributes now arrive as <code>opklar.*</code>: change the dashboards and alerts there. The rest is as <Link href="/docs/install#oriel">with Docker</Link>.
        </p>
      </>
    ),
  },
  {
    slug: 'first-steps',
    group: 'Getting started',
    title: 'First steps',
    lead: 'The first account owns the server. Everyone after is invited into projects, with a role.',
    body: (
      <>
        <H2 id="first-account">The first account</H2>
        <p>
          Open <code>{CONSOLE}/console</code> and sign up. That account owns the server: it alone changes server-wide settings such as retention and security. By default, sign-up then closes (<code>SIGNUP=first</code>) and everyone else is invited.
        </p>
        <H2 id="projects">Projects and keys</H2>
        <p>
          A project keeps its own data, keys, dashboards, alerts and people. Make one per product or environment. Each project has two kinds of API key, made and revoked under Settings, API keys:
        </p>
        <ul>
          <li>
            <strong>Ingest keys</strong> only send data. They can ship inside apps and web pages.
          </li>
          <li>
            <strong>Query keys</strong> use the whole API for their project, changes included. Keep them private.
          </li>
        </ul>
        <p>A key is shown once, when it is made, and only its hash is stored. Revoking one takes effect within ten seconds everywhere.</p>
        <H2 id="people">People and roles</H2>
        <p>
          Invite people by email under Settings, Members. Everyone in a project reads everything in it; the role says what else they may change. <strong>Viewers</strong> change nothing; <strong>editors</strong> also build dashboards, alerts, SLOs and views, triage exceptions and upload source maps; <strong>admins</strong> also manage keys, members, roles and the audit trail. Projects can define their own roles from named permissions.
        </p>
        <H2 id="connect">Connect your first source</H2>
        <p>
          The console’s Connect data page has a guide for 28 languages, platforms and tools, with your server’s address and an ingest key filled in. The rest of these docs explain each one.
        </p>
      </>
    ),
  },

  // ---------- Sending data ----------
  {
    slug: 'opentelemetry',
    group: 'Sending data',
    title: 'OpenTelemetry',
    lead: `Any OpenTelemetry SDK or Collector works unchanged: point its OTLP exporter at ${NAME} and add your ingest key.`,
    body: (
      <>
        <Code lang="env">{`
OTEL_EXPORTER_OTLP_ENDPOINT=${INGEST}
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=<your ingest key>
OTEL_SERVICE_NAME=checkout
`}</Code>
        <p>
          Every SDK reads these variables. Traces go to <code>/v1/traces</code>, logs to <code>/v1/logs</code> and metrics to <code>/v1/metrics</code> over HTTP (port 8080), or the same over gRPC on port 50051. Protobuf and JSON are both accepted, gzipped or not.
        </p>
        <H2 id="new">An app without OpenTelemetry</H2>
        <p>These add it to an app as it is, with no change to its code. Set the variables above in the app’s environment, then start it like this.</p>
        <Code lang="sh" file="Node.js">{`
npm install @opentelemetry/api @opentelemetry/auto-instrumentations-node
node --require @opentelemetry/auto-instrumentations-node/register app.js
`}</Code>
        <Code lang="sh" file="Python">{`
pip install opentelemetry-distro opentelemetry-exporter-otlp
opentelemetry-bootstrap -a install
opentelemetry-instrument python app.py
`}</Code>
        <Code lang="sh" file="Java">{`
curl -sLO https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar
java -javaagent:opentelemetry-javaagent.jar -jar app.jar
`}</Code>
        <p>The console has the steps for Go, .NET, Ruby, PHP and Rust as well, with your address and key filled in.</p>
        <H2 id="collector">With a Collector</H2>
        <Code lang="yaml" file="collector.yaml">{`
exporters:
  otlphttp:
    endpoint: ${INGEST}
    headers: { x-api-key: <your ingest key> }
service:
  pipelines:
    traces: { receivers: [otlp], exporters: [otlphttp] }
    logs: { receivers: [otlp], exporters: [otlphttp] }
    metrics: { receivers: [otlp], exporters: [otlphttp] }
`}</Code>
        <H2 id="refused">What cannot be stored</H2>
        <p>
          A reading that is not a number, or a span whose trace id has the wrong length, is refused as it arrives, and the rest of its request is kept. The answer says how many were refused and why the first one was (OTLP’s partial success), which the Collector and most SDKs write to their own log.
        </p>
        <H2 id="people">Naming the person</H2>
        <p>
          Set <code>enduser.id</code> (or <code>user.id</code>) on spans and logs, and {NAME} joins them to that person’s product events, replays and errors: their timeline under Product, People, and the people an incident affected.
        </p>
        <Note>
          LLM calls described with the OpenTelemetry GenAI conventions appear under Observe, LLM calls, with tokens, latency and failures, and with cost when the instrumentation reports it.
        </Note>
      </>
    ),
  },
  {
    slug: 'browser',
    group: 'Sending data',
    title: 'Web apps',
    lead: 'Two small scripts for your own pages: session replay (which also reports web vitals), and web vitals alone. Both send with an ingest key.',
    body: (
      <>
        <H2 id="replay">Session replay</H2>
        <Code lang="html">{`
<script src="${CONSOLE}/console/opklar-replay.js"
        data-key="<ingest key>"
        data-endpoint="${INGEST}" defer></script>
`}</Code>
        <p>
          The script records what the page shows (with rrweb) and the requests it makes, and sends both every few seconds, compressed.
        </p>
        <H2 id="masking">Masking</H2>
        <p>
          You choose how much is hidden, with <code>data-masking</code> on the script tag. It happens in the browser, before anything is sent.
        </p>
        <ul>
          <li>
            <code>strict</code>, for pages that show health or other personal data: all text, form fields and choices, images and media, custom attributes, query strings, ids in addresses, and error messages. Console lines are not recorded unless you ask for them.
          </li>
          <li>
            <code>fields</code>, the default: form fields and choices, rich text editors included.
          </li>
          <li>
            <code>off</code>: people’s input is recorded as typed. Passwords, card numbers, one-time codes and similar fields stay masked, recognised by their type, <code>autocomplete</code> and name.
          </li>
        </ul>
        <p>
          <code>true</code> and <code>on</code> also mean strict, and <code>false</code> means off. An empty value is the default and an unknown one is strict, so it can come from an environment variable. See <Link href="/docs/frameworks">Frontend frameworks</Link> for Next.js, React, Vue, Nuxt, Angular, SvelteKit, Solid, Astro and others.
        </p>
        <p>In every mode you can hide more:</p>
        <ul>
          <li>
            Nothing inside an element with <code>class=&quot;opklar-block&quot;</code> is recorded, and text inside <code>opklar-mask</code> is masked.
          </li>
          <li>
            <code>data-mask</code> and <code>data-block</code> on the script tag do the same by CSS selector, with no change to your markup: <code>data-mask=&quot;.address, .phone&quot;</code>. If a selector is not valid, nothing is recorded.
          </li>
          <li>
            Console warnings and errors are recorded, unless masking is strict. <code>data-console</code> changes that: <code>all</code>, <code>errors</code> or <code>false</code>.
          </li>
        </ul>
        <p>
          Strict still records host names, words in address paths, element ids and class names, where people click, and the user id you give to <code>identify</code>. Keep personal data out of those. In the other modes, addresses, error messages and images are recorded as they are.
        </p>
        <p>Name the person on every page once you know who is signed in, so their replays show on their page, and say when nobody is:</p>
        <Code lang="ts">{`window.opklar.replay.identify(user?.id ?? '')`}</Code>
        <p>
          A recording is about one person. Signing in keeps the recording, so what led up to it stays; signing out, or someone else signing in, ends it and begins another, with a new anonymous id, so nothing that follows shows under the person who left. Coming back to a tab left alone for half an hour begins another too. Call it once the page no longer shows their data: the new recording opens with the page as it is then. After a sign-out that loads a new page, call it as early as you can, because until then the page still counts as the person before: if you call within 5 seconds, what it recorded so far is dropped; later than that, some of it has already been sent under them.
        </p>
        <H2 id="errors">Errors in the page</H2>
        <p>
          Errors nobody caught, and promises rejected without a handler, are listed under Exceptions with your services’ own: the browser, the page, who it happened to, and a replay opened at that moment. Tell the script your app’s version, and upload its <Link href="/docs/exceptions#source-maps">source maps</Link> under the same one:
        </p>
        <Code lang="html">{`
<script src="${CONSOLE}/console/opklar-replay.js"
        data-key="<ingest key>"
        data-endpoint="${INGEST}"
        data-release="1.4.2" data-service="shop-web" defer></script>
`}</Code>
        <ul>
          <li>
            With source maps, errors are grouped by the original code, so one bug stays one group from build to build. Upload the maps before the build goes live: errors that arrive earlier are grouped without them. Maps over 20 MB show the original code but are not used for grouping.
          </li>
          <li>
            Without maps, errors are grouped by type and message. Strict masking hides messages, so then there is one group for each type: upload maps to tell them apart.
          </li>
          <li>
            <code>data-service</code> is the name they are listed under; without it, the page’s host. In a framework, set <code>script.dataset.release</code> and <code>script.dataset.service</code> where the script is added.
          </li>
          <li>
            An error your framework catches (a React error boundary, a Vue error handler) is not counted unless it is thrown again or passed to <code>reportError(error)</code>. Failures inside browser extensions are left out, and so is anything past 50 errors in one part of a recording.
          </li>
          <li>
            Browsers hide the details of errors in scripts from another origin (“Script error.”). Add <code>crossorigin</code> to those script tags, and serve them with CORS headers.
          </li>
        </ul>
        <p>
          With <code>data-release</code> set, <strong>Replays, Releases</strong> shows the share of visits and of people that met no error in each version, and how that compares with the version before it once both have 20 visits. <strong>Alert me</strong>, beside a version, starts a rule that tells you when one of that app’s versions breaks: see <Link href="/docs/alerts#error-free">Visits free of errors</Link>.
        </p>
        <H2 id="traces">Linking requests to traces</H2>
        <p>
          Requests to the page’s own origin carry a W3C <code>traceparent</code> header, so services instrumented with OpenTelemetry continue the trace, and each request in a replay opens its backend trace. For an API on another origin, list it (and allow the <code>traceparent</code> header in its CORS settings):
        </p>
        <Code lang="html">{`
<script src="${CONSOLE}/console/opklar-replay.js"
        data-key="<ingest key>"
        data-endpoint="${INGEST}"
        data-propagate="https://shop.example.com https://api.example.com" defer></script>
`}</Code>
        <p>If you also use the OpenTelemetry web SDK, load it after this script: the replay then records the traces it starts.</p>
        <H2 id="vitals">Web vitals</H2>
        <p>
          The replay script also reports Core Web Vitals (turn that off with <code>data-vitals=&quot;false&quot;</code>). Without replay, use the 4 kB vitals script:
        </p>
        <Code lang="html">{`
<script src="${CONSOLE}/console/opklar-vitals.js"
        data-key="<ingest key>"
        data-endpoint="${INGEST}" defer></script>
`}</Code>
        <p>
          Each visit reports LCP, INP, CLS, FCP and TTFB with its page path (ids folded: <code>/orders/123</code> is <code>/orders/:id</code>), its device class and its host. See <Link href="/docs/web-vitals">Web vitals</Link>.
        </p>
      </>
    ),
  },
  {
    slug: 'frameworks',
    group: 'Sending data',
    title: 'Frontend frameworks',
    lead: 'Session replay, web vitals and linked traces in Next.js, React, React Router and Remix, Vue, Nuxt, Angular, SvelteKit, Solid, Astro, or plain HTML from any server.',
    body: (
      <>
        <H2 id="add">Add it to your app</H2>
        <FrameworkTabs console={CONSOLE} ingest={INGEST} />
        <p>
          Each of these loads the script once, does nothing without an address and a key, and tells {NAME} who is signed in: also when someone signs in later without a page load, and when they sign out, so the next person in that tab is not taken for the last. Moving between pages is recorded with no more code.
        </p>
        <p>
          For another framework that bundles with Vite or webpack, take <code>opklar.ts</code> from the React tab: call <code>startOpklar</code> once in the browser, and <code>identifyUser</code> whenever who is signed in changes.
        </p>
        <H2 id="settings">Settings</H2>
        <ul>
          <li>
            <strong>Address and ingest address</strong>: where the console is, and where data is sent. They are the same if one address serves both.
          </li>
          <li>
            <strong>Key</strong>: an ingest key. Visitors can read it in the page, and it can only send data, never read any. Never put a query key here.
          </li>
          <li>
            <strong>Masking</strong>: <Link href="/docs/browser#masking">strict, fields or off</Link>.
          </li>
        </ul>
        <p>To record on staging and not in production, set the address and key only there.</p>
        <H2 id="traces">Traces and security policy</H2>
        <p>
          Requests to your own origin carry a <code>traceparent</code> header, so each one in a replay opens its backend trace. A server route that calls your backend with headers of its own must pass it on; <Link href="/docs/nextjs#traces">the Next.js page</Link> has an example. For an API on another origin, set <code>script.dataset.propagate</code> in <code>opklar.ts</code> (or <code>data-propagate</code> on the tag) to the origins that accept the header.
        </p>
        <p>
          If your app sends a Content Security Policy, allow the console’s address in <code>script-src</code> and the ingest address in <code>connect-src</code>.
        </p>
      </>
    ),
  },
  {
    slug: 'nextjs',
    group: 'Sending data',
    title: 'Next.js',
    lead: 'Session replay, web vitals and linked traces in a Next.js app (App Router): one client component, a few environment variables, and one header to pass on.',
    body: (
      <>
        <H2 id="variables">Environment variables</H2>
        <Code lang="env" file=".env.production">{`
NEXT_PUBLIC_OPKLAR_URL=${CONSOLE}
NEXT_PUBLIC_OPKLAR_INGEST_URL=${INGEST}
NEXT_PUBLIC_OPKLAR_KEY=<ingest key>
NEXT_PUBLIC_OPKLAR_MASKING=strict
`}</Code>
        <p>
          The first is where the console is, the second where data is sent; they are the same if one address serves both. Use an <strong>ingest key</strong>: visitors can read it in the page, and it can only send data, never read any. Never put a query key here. For masking, see <Link href="/docs/browser#masking">strict, fields and off</Link>.
        </p>
        <p>
          <code>next build</code> writes <code>NEXT_PUBLIC_</code> values into the pages, so changing one means building again. In a Dockerfile, declare each before the build:
        </p>
        <Code lang="conf" file="Dockerfile">{`
ARG NEXT_PUBLIC_OPKLAR_URL
ARG NEXT_PUBLIC_OPKLAR_INGEST_URL
ARG NEXT_PUBLIC_OPKLAR_KEY
ARG NEXT_PUBLIC_OPKLAR_MASKING
ENV NEXT_PUBLIC_OPKLAR_URL=$NEXT_PUBLIC_OPKLAR_URL \\
    NEXT_PUBLIC_OPKLAR_INGEST_URL=$NEXT_PUBLIC_OPKLAR_INGEST_URL \\
    NEXT_PUBLIC_OPKLAR_KEY=$NEXT_PUBLIC_OPKLAR_KEY \\
    NEXT_PUBLIC_OPKLAR_MASKING=$NEXT_PUBLIC_OPKLAR_MASKING
RUN npm run build
`}</Code>
        <H2 id="component">The component</H2>
        <Code lang="ts" file="app/opklar.tsx">{NEXT_COMPONENT}</Code>
        <p>
          Render it once, in the root layout, from a client component inside your auth provider that knows who is signed in: <code>{'<Opklar userId={user?.id ?? null} />'}</code>. Pass <code>undefined</code> while the session is still loading. The script loads after the page is interactive and someone may sign in later without a page load, which is why the effect waits for both. After a sign-out it clears the name, so the next person in that tab is not taken for the last. Moving between pages is recorded without any more code.
        </p>
        <H2 id="environments">In some environments only</H2>
        <p>
          Without the address and the key the component renders nothing and no script is loaded. To record on staging and not in production, set the variables only in the staging build.
        </p>
        <H2 id="traces">Traces through route handlers</H2>
        <p>
          Requests to your own origin carry a <code>traceparent</code> header, so each one in a replay opens its backend trace. A route handler that calls your backend with headers of its own drops it. Pass it on, for every method:
        </p>
        <Code lang="ts" file="app/api/proxy/route.ts">{`
async function forward(request: Request) {
  const headers = new Headers({ accept: 'application/json' })
  const traceparent = request.headers.get('traceparent')
  if (traceparent) headers.set('traceparent', traceparent)
  return fetch(\`\${process.env.API_URL}/orders\`, { method: request.method, headers })
}
export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE }
`}</Code>
        <p>
          For requests straight to an API on another origin, add <code>data-propagate</code> to the script: see <Link href="/docs/browser">Web apps</Link>.
        </p>
        <H2 id="csp">Content Security Policy</H2>
        <p>If your app sends one, allow the script and where it sends. Add these to the sources you already have; the script needs no <code>worker-src</code>.</p>
        <Code lang="conf">{`
script-src  ${CONSOLE}
connect-src ${INGEST}
`}</Code>
        <H2 id="check">Check it works</H2>
        <p>
          Open your app, click around for ten seconds, then look under Product, Replays. If nothing is there, look at the browser’s network tab: <code>opklar-replay.js</code> missing means a variable was not set when the app was built, and a request to <code>/v1/replay</code> answered with 401 means the key is wrong. The browser’s console names anything a Content Security Policy blocked.
        </p>
      </>
    ),
  },
  {
    slug: 'events',
    group: 'Sending data',
    title: 'Product events',
    lead: 'What people did in your product, from any client, as JSON over HTTP (or protobuf over gRPC): the source of funnels, retention and people.',
    body: (
      <>
        <Code lang="sh">{`
curl ${INGEST}/v1/events/batch \\
  -H 'x-api-key: <ingest key>' -H 'content-type: application/json' \\
  -d @batch.json
`}</Code>
        <Code lang="json" file="batch.json">{`
{
  "batch_id": "0d8a7e3c-6f2b-4b8e-9c55-2f1a0b7d4e61",
  "sent_at": "2026-12-21T10:00:05Z",
  "events": [
    {
      "event_id": "7b1f8a52-3c9e-4f6d-8a21-5e0c9d3b2a71",
      "event_name": "checkout_started",
      "timestamp": "2026-12-21T10:00:01Z",
      "anonymous_id": "a_3f9c",
      "user_id": "user-42",
      "properties": { "plan": "pro", "items": 3 }
    }
  ]
}
`}</Code>
        <ul>
          <li>Up to 1,000 events a batch. A resent batch or event (same ids) is stored once.</li>
          <li>Timestamps must be within the last 90 days and at most a day ahead.</li>
          <li>
            Send <code>$identify</code> with both <code>anonymous_id</code> and <code>user_id</code> when someone signs in: their earlier anonymous events join them.
          </li>
        </ul>
        <p>
          The answer says how many were accepted, how many were duplicates, and why any were rejected. The full contract is in <a href={`${GITHUB}/tree/main/contracts`}>contracts/</a>.
        </p>
      </>
    ),
  },
  {
    slug: 'shippers',
    group: 'Sending data',
    title: 'Log and metric shippers',
    lead: `Filebeat, Logstash, Vector and Fluent Bit send logs as if to Elasticsearch; Prometheus sends metrics with remote write. Point them at ${NAME} unchanged.`,
    body: (
      <>
        <H2 id="elastic">Elasticsearch-style shippers</H2>
        <p>
          {NAME} answers the Elasticsearch <code>_bulk</code> API on the ingestion port. Use your ingest key as an API key, a bearer token or a basic-auth password, whichever the shipper offers.
        </p>
        <Code lang="yaml" file="filebeat.yml">{`
output.elasticsearch:
  hosts: ["${INGEST}"]
  api_key: "opklar:<ingest key>"
`}</Code>
        <Code lang="conf" file="fluent-bit.conf">{`
[OUTPUT]
    Name        es
    Match       *
    Host        ingest.example.com
    Port        443
    tls         On
    HTTP_User   opklar
    HTTP_Passwd <ingest key>
`}</Code>
        <H2 id="prometheus">Prometheus remote write</H2>
        <Code lang="yaml" file="prometheus.yml">{`
remote_write:
  - url: ${INGEST}/api/v1/write
    authorization:
      credentials: <ingest key>
`}</Code>
        <p>
          Samples become metric points with their labels as attributes. To scrape <code>/metrics</code> endpoints without a Prometheus server, use the OpenTelemetry Collector’s Prometheus receiver and its OTLP exporter.
        </p>
      </>
    ),
  },

  // ---------- Using it ----------
  {
    slug: 'traces',
    group: 'Using it',
    title: 'Services and traces',
    lead: 'Every service with its rate, errors and latency; every request as a waterfall or flame graph; and what calls what.',
    body: (
      <>
        <ul>
          <li>
            <strong>Services</strong> show requests per second, error rate and p50 to p99 latency, measured on the requests each receives. Set an Apdex threshold per service and star its key operations.
          </li>
          <li>
            <strong>Traces</strong> open as a waterfall or a flame graph: zoom into any span, search by name, service or id, see each span’s logs beside it, and the critical path the request waited on.
          </li>
          <li>
            <strong>Service map</strong>, <strong>datastores</strong> and <strong>external calls</strong> come from the spans themselves: databases, caches, queues and third-party APIs, each with its rate, errors and latency. On the map, dots run along every line from caller to called, closer together the busier it is, and red leads to what is broken. Calls to a language model go by its provider’s name.
          </li>
          <li>
            <strong>Kubernetes and hosts</strong> show nodes, pods and machines from the Collector’s metrics, linked to the services on them.
          </li>
        </ul>
        <p>
          OpenTelemetry has renamed attributes over the years: <code>http.status_code</code> is now <code>http.response.status_code</code>. A filter on either name finds spans and logs that carry the other, so services of different ages can report side by side.
        </p>
        <p>
          A trace that began in a recorded browser session links to its <Link href="/docs/session-replay">replay</Link>.
        </p>
      </>
    ),
  },
  {
    slug: 'logs',
    group: 'Using it',
    title: 'Logs and pipelines',
    lead: 'Search, filter and tail logs live, each one a click from its trace; and shape them before they are stored.',
    body: (
      <>
        <p>
          Filter by service, level and any attribute, search the message, or tail as lines land. Lines with a trace id open their trace; patterns group similar lines.
        </p>
        <H2 id="pipelines">Log pipelines</H2>
        <p>
          Pipeline, Log pipelines holds rules that run on logs before they are stored, in order, previewed on your own recent logs:
        </p>
        <ul>
          <li>Parse JSON, or a pattern, from the message into attributes.</li>
          <li>Take the level, message or service from a field.</li>
          <li>Rename or remove attributes.</li>
          <li>Mask matches (emails, tokens, card numbers) in the message and attributes.</li>
          <li>Drop records you do not want to pay to keep.</li>
        </ul>
        <Note>Masking in a pipeline is the way to keep personal data that shows up inside log messages out of storage.</Note>
      </>
    ),
  },
  {
    slug: 'dashboards',
    group: 'Using it',
    title: 'Metrics and dashboards',
    lead: 'Any metric you send, any aggregation, grouped by any attribute; and dashboards that mix metrics, traces, logs, exceptions and web vitals.',
    body: (
      <>
        <p>
          The metrics explorer keeps each metric’s type (gauge, counter, histogram) and offers the aggregations that fit it. Group by any attribute; save what you find to a dashboard or turn it into an alert.
        </p>
        <p>
          Dashboard panels draw lines, stacked bars, single figures, pies, top lists and tables, from any source: metrics, traces, logs, exceptions, web vitals, profiles, uptime checks, rage and dead clicks, or the share of visits free of errors. Variables (a service, an environment) narrow every panel at once; panels are moved and resized by dragging. A dashboard exports to JSON and imports back.
        </p>
      </>
    ),
  },
  {
    slug: 'exceptions',
    group: 'Using it',
    title: 'Exceptions and source maps',
    lead: 'Failures grouped by cause, with the service where each one started, the release that brought it back, and the people it reached.',
    body: (
      <>
        <p>
          Exceptions come from span events, from logs that carry one, and from <Link href="/docs/browser#errors">errors thrown in your pages</Link>. Groups can be resolved or ignored; a resolved group that happens again reopens as a regression. Each shows its first and last occurrence, its stack, the people affected and what they were doing.
        </p>
        <p>
          <strong>Watch it happen</strong>, on a group’s page, lists the latest 20 session replays that ran into it. An error thrown in the page opens at that moment; a failure in a service opens at the part that made the request, matched by trace, so the replay script must be on your pages and your services must continue its traces: see <Link href="/docs/browser#traces">Linking requests to traces</Link>.
        </p>
        <H2 id="source-maps">Source maps</H2>
        <p>
          Upload your source maps after each build, under the release your app reports as <code>service.version</code>, or gives the replay script as <code>data-release</code>; minified browser stacks then show the original file, function, line and code.
        </p>
        <Code lang="sh">{`
for map in dist/assets/*.js.map; do
  curl -X PUT "${CONSOLE}/v1/sourcemaps/$RELEASE/$(basename $map)" \\
    -H "x-api-key: <query key>" -H 'content-type: application/json' --data-binary @$map
done
`}</Code>
      </>
    ),
  },
  {
    slug: 'alerts',
    group: 'Using it',
    title: 'Alerts and on-call',
    lead: 'Rules on metrics, traces, logs, exceptions, web vitals, profiles, uptime results, rage and dead clicks, and the share of visits free of errors, sent where your team is, to whoever is on call.',
    body: (
      <>
        <H2 id="rules">Rules</H2>
        <ul>
          <li>
            <strong>Threshold</strong>: above or below a value, over a window, by average, maximum, minimum, last or sum.
          </li>
          <li>
            <strong>Anomaly</strong>: outside what the same series usually does, learned from the hours before.
          </li>
          <li>
            <strong>New exception</strong> and <strong>regression</strong>, for exception queries.
          </li>
          <li>
            <strong>Deploy made it worse</strong>, for trace queries: a deploy of the chosen services judged worse half an hour after it went out. See <Link href="/docs/deployments">Deployments</Link>.
          </li>
        </ul>
        <p>
          Counting nothing gives 0: a rule for fewer requests, logs or events than a number you set also fires when they stop altogether. A percentile or a gauge with nothing to read has no data, and fires nothing.
        </p>
        <p>Each rule has a severity (critical, warning, info), can be silenced for a while, and is checked every minute. <strong>Export to a file</strong> and <strong>Import from a file</strong>, in the menu at the top of the Alerts page, move every rule as JSON, as uptime checks do: matched by name, all or none, and a rule that has not changed is left as it is (firing or not). For planned work, <strong>Plan a silence</strong> on the Alerts page sets a window ahead of time (up to 7 days, starting within 90), once or repeating every day or every week (in UTC, until an optional last day), for rules about chosen services, or every rule: they keep evaluating, nobody is told while it lasts, and what still fires at its end is sent then. A preview shows what it would say right now; for a threshold rule, <strong>Replay on the last 14 days</strong> shows how often it would have fired as written, and when, before you save it.</p>
        <H2 id="error-free">Visits free of errors</H2>
        <p>
          A rule or a dashboard panel can watch the share of visits, or of people, that met no error in the page: of every app or one, of every release or one, together, by app or by release. Choose <strong>Replays</strong> as the source, then <strong>Visits free of errors</strong> or <strong>People free of errors</strong>. A rule starts at under 99% over an hour.
        </p>
        <p>
          The window’s visits are judged together, so a quiet minute does not count as much as a busy one. With fewer visits than the number you set (20 to start with), a release has no figure and the rule does not fire on it: one unlucky visit would decide it. When it fires, the notification says which release and how low, and links to a replay opened at the latest error; the incident lists the visits that met one. Replays need <Link href="/docs/browser#replay">the recording script</Link>, with <code>data-release</code> to tell versions apart.
        </p>
        <H2 id="channels">Where alerts go</H2>
        <p>
          Email, Slack, PagerDuty, Opsgenie, Microsoft Teams, Discord, Telegram and plain JSON webhooks. PagerDuty and Opsgenie keep one incident per rule: firing opens it, resolving closes it. Keys and webhook paths are shown only to people who may change alerts.
        </p>
        <H2 id="oncall">On-call</H2>
        <p>
          Rotations (daily or weekly, with a hand-over hour) say who is on call, and <strong>Cover a shift</strong> puts someone else on for a while (a swap, a day off): they are paged instead, until the cover or the shift ends, and the schedule shows who they stand in for; routes send alerts by severity and service to a rotation and channels, and escalate to the next person if nobody acknowledges in time. Uptime checks take the same routes: by their severity, with their tags matched against a route’s services. A down check’s page has <strong>I’m on it</strong>, which stops its escalation until it is up again.
        </p>
        <p>
          <strong>Calendar link</strong>, on a schedule, makes an address to subscribe to from Google Calendar, Outlook, Apple Calendar or any other: every shift from two weeks back to three months ahead, covers included, following changes to the schedule. If you are on the schedule, you also get a link with only your own shifts. The link is shown once, and anyone who has it can see who is on call; make a new one to replace it, or turn it off.
        </p>
        <H2 id="incidents">Incidents</H2>
        <p>
          Monitor, Incidents lists each time a rule started firing, or an uptime check went down, until it resolved, still-firing ones first. An outage’s incident has the same timeline (who said they were on it, who changed or ran the check, deploys and new exceptions around it), notes and review. An incident’s page shows the rule’s chart from an hour before, and a timeline: when it fired and spread, who acknowledged, silenced or changed the rule, deploys in the hour before, kinds of exception first seen from half an hour before, and notes anyone who can edit alerts adds. Changing or deleting a firing rule ends its incident.
        </p>
        <p>
          <strong>Watch it happen</strong>, on the same page, lists the latest 20 session replays of the people it touched, chosen by what the rule watches: sessions with the rage or dead clicks, or with an error in the page, those whose requests ran into the exceptions, those whose requests took longer than a latency rule’s threshold, and otherwise those whose requests failed during it, in the rule’s services when it names any. The panel says which. It needs the replay script on your pages, and requests <Link href="/docs/browser#traces">linked to traces</Link>.
        </p>
        <p>
          Below the timeline is the incident’s review. Until someone saves one, it is a draft from the timeline: when it fired, how long it lasted, how fast it was acknowledged, the deploys and new exceptions just before, and the notes taken. Write the root cause, what went well and badly, and action items with owners; <strong>Copy as Markdown</strong> puts the whole review, timeline included, on the clipboard for Slack, a wiki or a ticket.
        </p>
        <p>
          <strong>Action items</strong>, beside the list of incidents, gathers every review’s action items, open ones first, each with its owner and incident: tick them off there as they are done.
        </p>
        <H2 id="noise">Alert noise</H2>
        <p>
          <strong>Noise</strong>, beside the list of incidents, looks at each rule over the last 7, 30 or 90 days: how often it fired, how many firings were over within ten minutes, how many anyone acknowledged, noted or reviewed, and how much of the time it was firing. Rules that fire most of the time, flap, or go ignored come first, each with what to change: a longer window, its average rather than its maximum, a lower severity or a channel instead of paging, and for threshold rules a threshold from how the measure actually ran (one it crossed about 1% of the time).
        </p>
        <p>
          <strong>Apply this</strong> makes the change in one step, after showing it and, for a threshold rule, how often the rule would have fired over the last 14 days before and after (replayed on its data). A rule changed after its last incident is marked <em>changed since</em> rather than judged again on what its old settings did. Replays of any threshold rule are also open to the API: <code>POST /v1/alerts/backtest</code> with the rule and a number of days.
        </p>
        <H2 id="weekly-report">Weekly report</H2>
        <p>
          Under Settings, Weekly report, choose who gets an email each week, on the day and hour you pick (UTC): the week’s incidents by severity and those still firing, the median time to acknowledge and to resolve, the rules that fired most, deploys that made things worse, and the action items still open, with links into the console. Preview it there, or send it now. It needs email set up on the server (<code>SMTP_URL</code>) and <code>OPKLAR_PUBLIC_URL</code> for its links.
        </p>
      </>
    ),
  },
  {
    slug: 'uptime',
    group: 'Using it',
    title: 'Uptime and status pages',
    lead: 'HTTP, TCP and DNS checks and heartbeats from this server and from places you choose, with TLS certificate warnings, and public status pages with incidents and maintenance.',
    body: (
      <>
        <H2 id="checks">Checks</H2>
        <p>
          Monitor, Uptime checks an address every 30 seconds to every hour: the status (<code>2xx</code>, <code>200-204</code>, lists), text the answer must contain, redirects and a timeout. A check is down after the failures in a row you choose, up again on its first pass, and warns once before its TLS certificate expires. It notifies through the same channels as alerts. Checks of every kind never reach the cloud metadata service or other link-local addresses (169.254.0.0/16, fe80::/10): on a cloud machine, a check there could read its credentials. Private and loopback addresses stay open, for internal services.
        </p>
        <p>
          Give checks tags (a team, an environment, a customer) to find them together: the list filters by tag and by name or address, and the filter is in the address, to share. With a tag chosen, <strong>Pause all</strong> and <strong>Resume all</strong> change every check with it at once, as before a planned move or while a whole environment is down on purpose.
        </p>
        <H2 id="as-json">As JSON</H2>
        <p>
          <strong>Export to a file</strong>, in the menu at the top of the Uptime page, downloads every check’s settings as JSON, to review a change or keep checks in a repository; <strong>Import from a file</strong> reads such a file back, into this project or another. A check with the same name is updated, others are created, and nothing is saved if any check is wrong (each problem is named). Probe locations must exist where you import; secrets are never in the file, and an import names any the checks use that the project lacks (until they are added, a check sends <code>{'{{secret.name}}'}</code> as it is written). Both need permission to change checks, since checks carry their channels.
        </p>
        <H2 id="tcp-dns">TCP ports and DNS</H2>
        <p>
          Not everything worth watching is a web address. A <strong>TCP port</strong> check (<code>tcp://db.example.com:5432</code>) passes when the port accepts a connection in time, and sends nothing: for databases, mail servers, queues and brokers. A <strong>DNS</strong> check (<code>dns://example.com</code>) looks up a record (A, AAAA, CNAME, MX, TXT or NS) and passes when there is an answer, or one containing the text you give, such as the address a name must point to or <code>v=spf1</code> in its TXT. It asks the system resolver, or one you name (<code>1.1.1.1</code>), so a check from several places sees what each place sees. Probe agents run both from version 5.
        </p>
        <H2 id="heartbeats">Heartbeats</H2>
        <p>
          For scheduled jobs (backups, imports, cron), {NAME} probes nothing: the job calls its check. Choose <strong>Heartbeat</strong>, say how often the job runs (every 5 minutes to weekly) and how late a call may be, and the check’s page shows its own address. A GET or POST to it says a run finished; <code>/start</code> as a run begins lets the check show how long runs take; <code>/fail</code>, with the error as the body, says it failed. The check is down when a call is late past its grace, or reports a failure, after the failures in a row you choose, and alerts as any check does. It waits for its first call before it can be late. The address is the only secret: only people who can change checks see it.
        </p>
        <Code lang="sh">{`
curl -fsS -m 10 ${CONSOLE}/v1/heartbeat/<token>/start
if ./backup.sh 2> err.txt; then
  curl -fsS -m 10 --retry 3 ${CONSOLE}/v1/heartbeat/<token>
else
  curl -fsS -m 10 --data-binary @err.txt ${CONSOLE}/v1/heartbeat/<token>/fail
fi
`}</Code>
        <H2 id="api-steps">API steps</H2>
        <p>
          A check can be a sequence of requests instead (<strong>API steps</strong> in its editor): any method, headers and body, each step with the statuses it accepts and assertions on what comes back (a JSON value at a path such as <code>data.items[0].id</code>, a header, the body, how long it took). A step can take values for later ones, from its JSON or a header, used as <code>{'{{name}}'}</code> in URLs, headers and bodies; <code>{'{{$uuid}}'}</code> and <code>{'{{$timestamp}}'}</code> are fresh each run. Every step must pass for the check to be up, and a failure names the step and why. People who cannot change checks see that headers and bodies are sent, not what is in them. Probe agents run API steps from version 2.
        </p>
        <p>
          Keep API keys and passwords as <strong>secrets</strong> (Settings, Secrets) and use them as <code>{'{{secret.name}}'}</code>. A secret is sealed (AES-256-GCM) with the server’s <code>SECRETS_KEY</code>, bound to its project and name, and never shown again; a check gets only the secrets it uses, and their values are masked out of anything it reports. Probe agents get them from version 3. Set <code>SECRETS_KEY</code> to 32 random bytes (<code>openssl rand -base64 32</code>) and keep it unchanged: secrets sealed with one key cannot be opened with another.
        </p>
        <H2 id="browser-checks">Browser checks</H2>
        <p>
          A check can also load its page in a real browser (<strong>Browser</strong> in its editor): it waits for an element (a CSS selector) and text you name, fails on a bad status or a load slower than you allow, and records the time to first byte, page ready, load and largest paint, with how many console errors and failed requests there were. When it fails, a screenshot of the page is kept for a week and shown on the check’s page. {NAME} does not bundle a browser: run a headless Chrome beside it and set <code>BROWSER_URL</code> to its DevTools endpoint. The Docker Compose file has one ready (<code>docker compose --profile browser up -d</code>, then <code>BROWSER_URL=http://chrome:9222</code>). Probe agents can run them too, with a browser of their own (below).
        </p>
        <p>
          After the page loads, a browser check can go through a journey: click, type into a field, press Enter (or Tab, Escape), wait for an element, expect text, go to another address, or pause, in order. Clicks and typing are real mouse and keyboard events, as a person’s would be. Typed values can be secrets (<code>{'{{secret.password}}'}</code>), masked in what is reported; a failing action is named, with a screenshot of the page.
        </p>
        <p>
          Rather than write a journey, record it: <strong>Record by clicking through it</strong> opens the address in the server’s browser and shows it in the console. Click and type on it as a visitor would, add what must show with <strong>Expect</strong>, and the steps are written down with selectors that find the same elements next time (ids, test ids, form field names and labels before anything structural). Typing into a password field is recorded as <code>{'{{secret.password}}'}</code>, never as typed: save the password as a secret named <code>password</code>.
        </p>
        <p>
          Each run also measures the page’s web vitals: time to first byte, largest contentful paint, layout shift (counted through the journey, so a shift after a click shows) and load. A browser check’s page charts them over the week, and the Web vitals page sets each check’s 75th percentile beside real visits to the same path. A check is one browser in one place, so it shows what the page itself costs; when visits are much slower, the difference is your visitors’ networks and devices.
        </p>
        <H2 id="locations">From more than one place</H2>
        <p>
          On the Uptime page, under <strong>Where it is checked from</strong>, choose <strong>Add a place</strong> and run its agent there. It needs to reach {NAME} and the addresses it checks, nothing else:
        </p>
        <Code lang="sh">{`
docker run -d --restart unless-stopped --name opklar-probe \\
  -e OPKLAR_URL=${CONSOLE} \\
  -e OPKLAR_PROBE_TOKEN=<token shown when the location was added> \\
  ghcr.io/neeteshraj/opklar node dist/services/probe-agent/main.js
`}</Code>
        <p>A check is then down when any, most or all of its active locations are failing; a location that stops reporting drops out of the count.</p>
        <p>
          To run browser checks from a location, give its agent a headless Chrome and set <code>BROWSER_URL</code>; its location then reads <strong>with a browser</strong>. Agents without one are not sent browser checks. Timings, web vitals and the screenshot of a failure come back as they would from the server, and the check’s page says where the screenshot was taken.
        </p>
        <Code lang="sh">{`
docker network create opklar-probe
docker run -d --restart unless-stopped --name opklar-chrome --network opklar-probe \\
  --shm-size 1g chromedp/headless-shell
docker run -d --restart unless-stopped --name opklar-probe --network opklar-probe \\
  -e OPKLAR_URL=${CONSOLE} \\
  -e OPKLAR_PROBE_TOKEN=<token shown when the location was added> \\
  -e BROWSER_URL=http://opklar-chrome:9222 \\
  ghcr.io/neeteshraj/opklar node dist/services/probe-agent/main.js
`}</Code>
        <H2 id="uptime-rules">Rules and panels on results</H2>
        <p>
          Uptime is also a source for alert rules and dashboard panels: how long checks take (a page, an API’s steps, a heartbeat’s run), the share of checks that failed, or a browser check’s LCP, TTFB, load and CLS, as an average, p50, p95 or maximum; of every check, one, or those with a tag, together, by check or by place. For example, alert when the p95 of the checkout journey passes 3 s, before it times out. A check’s page has <strong>Alert on time taken</strong> to start one.
        </p>
        <H2 id="uptime-slos">Error budgets</H2>
        <p>
          An SLO can be about an uptime check rather than a service (<strong>New SLO</strong>, measured on <strong>An uptime check</strong>): the share of its checks that pass over 1 to 30 days, outside planned maintenance. A check run from several places counts as failing when it is down by its own rule (any, most or all locations). The budget is shown as downtime too: 99.9% over 30 days at one check a minute allows about 43 minutes down.
        </p>
        <H2 id="status-pages">Status pages</H2>
        <p>
          A public page at <code>/status/&lt;address&gt;</code> shows chosen checks under the names you give them, their state now and 90 days of availability, never their addresses or errors. Post incidents (investigating, identified, monitoring, resolved) and plan maintenance, once or every day or week (a patch night every Tuesday); during a maintenance window its checks read Maintenance, their outages do not page anyone, and their probes stay out of uptime. Visitors can subscribe by email when the server can send it (<code>SMTP_URL</code> and <code>OPKLAR_PUBLIC_URL</code>). A JSON summary is at <code>/status/&lt;address&gt;/summary.json</code>. A page can also have a domain of your own (<code>status.example.com</code>): point it at {NAME} with a CNAME, give it HTTPS where {NAME}’s own address gets it (your proxy or load balancer), and visitors there see the page at the root, its summary at <code>/summary.json</code>, and nothing else of {NAME}. A domain serves one page across the server.
        </p>
      </>
    ),
  },
  {
    slug: 'deployments',
    group: 'Using it',
    title: 'Deployments',
    lead: 'Every deploy, and whether it made things better or worse: its first half hour against the half hour before.',
    body: (
      <>
        <p>
          Systems, Deployments lists each deploy with its error rate and p95 latency before and after, judged <strong>worse</strong> (errors at least 1.5× and a point higher, or p95 at least 25% and 50 ms slower), <strong>better</strong>, <strong>same</strong>, <strong>quiet</strong> when it had too little traffic to say, or <strong>watching</strong> during its first half hour.
        </p>
        <H2 id="detected">Found on their own</H2>
        <p>
          A deploy is found when a service reports a <code>service.version</code> in its traces that it never had before: set it as a resource attribute, as every OpenTelemetry SDK allows.
        </p>
        <Code lang="env">{`OTEL_RESOURCE_ATTRIBUTES=service.version=2026.12.21-3f9c2a1`}</Code>
        <p>
          Going back is found too: an older version that takes over again, after another served at least 20 requests in its place, is listed as a rollback and judged like any deploy. A small canary, or two versions side by side, is not taken for one.
        </p>
        <H2 id="ci">Told by CI</H2>
        <p>Report a deploy from your pipeline, with a query key, to add its commit, a link and the environment, and to place it at the moment it shipped:</p>
        <Code lang="sh">{`
curl -X POST ${CONSOLE}/v1/deployments \\
  -H "x-api-key: $OPKLAR_QUERY_KEY" -H 'content-type: application/json' \\
  -d '{"service":"checkout","version":"'$VERSION'","commit_sha":"'$GIT_SHA'",
       "environment":"production","url":"https://github.com/example/shop/commit/'$GIT_SHA'"}'
`}</Code>
        <p>A service’s Versions tab compares the releases it is running side by side, for canaries.</p>
        <H2 id="markers">On the charts</H2>
        <p>
          Each deploy is a dashed line on its service’s charts, and on dashboard and alert charts of trace data (only the deploys of the services a chart is filtered to, when it is). A deploy judged worse is drawn in red. Hover near the line to see the version.
        </p>
        <H2 id="alerts">Alerts on bad deploys</H2>
        <p>
          <strong>Alert on bad deployments</strong>, on the Deployments page, opens a rule that fires when a deploy is judged worse, naming the service, the version and what got worse. It reaches the same channels and on-call routes as any other alert, and resolves once the deploy is older than the rule’s window.
        </p>
      </>
    ),
  },
  {
    slug: 'session-replay',
    group: 'Using it',
    title: 'Session replay',
    lead: 'Watch what someone saw and did, with every request beside it, each one a click from its backend trace.',
    body: (
      <>
        <p>
          Product, Replays lists recorded sessions: who, the page they entered on, their browser, how long, errors, rage clicks and dead clicks, and how busy each session was. Above the list are the elements people clicked most in vain or in anger, each opening a replay just before it happened.
        </p>
        <H2 id="player">The player</H2>
        <p>
          The page plays back as the person saw it, from half speed to 8×, skipping idle time if you like. Navigation, clicks, failed requests and errors are marked on the timeline. Space plays and pauses, the arrow keys move, and a link can be copied to the exact moment.
        </p>
        <ul>
          <li>
            <strong>Breadcrumbs</strong>: every page, click, failed request and error in order, following the playback. Choose one to go there.
          </li>
          <li>
            <strong>Console</strong> and <strong>Network</strong>: what the page logged, and each request with its status and time. A request links to its backend trace.
          </li>
          <li>
            <strong>Errors</strong>: uncaught errors, at the moment they happened.
          </li>
          <li>
            <strong>Details</strong>: the person, browser and duration, and what this recording hides.
          </li>
        </ul>
        <H2 id="masking">What is masked</H2>
        <p>
          Masking happens in the visitor’s browser, before anything is sent, so hidden text never reaches your server and cannot be shown later. The player says above the page how it was masked, and its Details tab lists what was hidden. Choose strict, form fields only, or off on the script tag: see <Link href="/docs/browser#replay">Web apps</Link>.
        </p>
        <H2 id="frustration">Rage clicks and dead clicks</H2>
        <ul>
          <li>
            <strong>Rage clicks</strong>: three or more clicks within a second, in one spot.
          </li>
          <li>
            <strong>Dead clicks</strong>: a click on something that looks clickable (a link, a button, a pointer cursor) after which nothing changes, scrolls, navigates or makes a request for 1.5 seconds.
          </li>
        </ul>
        <p>The Frustration view ranks the elements people fight with most, by page, each with a replay opened a second before the click.</p>
        <p>
          They are also a source for alert rules and dashboard panels, named <strong>Replays</strong>: how many rage clicks, dead clicks or both, or how many sessions had one, on every page or one, on every element or one, together, by kind, by page or by element. For example, alert when a page gets more than five rage clicks in 15 minutes. In the Frustration view, <strong>Alert me</strong> starts a rule for that element. When it fires, the notification links to a replay, opened just before the latest click, and the rule’s page has one to watch for each page, element or kind that breached. A session counts once, at its first such click in the period.
        </p>
        <p>
          Recordings are kept 30 days. Erasing a person (Product, People) erases their recordings with the rest of their data. Set up: <Link href="/docs/browser#replay">Web apps</Link>.
        </p>
      </>
    ),
  },
  {
    slug: 'profiling',
    group: 'Using it',
    title: 'Continuous profiling',
    lead: 'Which functions your services spend their CPU and memory on, as flame graphs, down to a single trace: from the Pyroscope SDKs or OpenTelemetry profiles.',
    body: (
      <>
        <p>
          Observe, Profiles shows a flame graph per service and profile type (CPU time, allocations, memory in use, and whatever else the profiler reports), with the functions that took most of it beneath. Click a frame to zoom into it; search to light up a function wherever it appears.
        </p>
        <H2 id="send">Sending profiles</H2>
        <p>
          {NAME} accepts the Pyroscope ingest API, so the Pyroscope SDKs for Go, Java, Python, Ruby, .NET, Node.js and Rust send to it unchanged. Give them the ingestion address followed by <code>/pyroscope</code>, and an ingest key as the auth token (or as the basic-auth password, or an <code>x-api-key</code> header). In Go:
        </p>
        <Code lang="ts">{`
pyroscope.Start(pyroscope.Config{
  ApplicationName: "checkout",
  ServerAddress:   "${INGEST}/pyroscope",
  AuthToken:       os.Getenv("OPKLAR_INGEST_KEY"),
  Tags:            map[string]string{"env": "production"},
  ProfileTypes: []pyroscope.ProfileType{
    pyroscope.ProfileCPU, pyroscope.ProfileAllocSpace, pyroscope.ProfileInuseSpace,
  },
})
`}</Code>
        <p>
          Profiles in pprof (raw, gzipped, or as the multipart field <code>profile</code>), JFR (the Java agent’s default: raw, gzipped, or as the multipart field <code>jfr</code>), and folded text (<code>a;b;c 12</code> per line) are read. From JFR, CPU samples become <code>cpu</code>, allocation samples <code>alloc_objects</code> and <code>alloc_space</code>, and monitor waits and parks <code>lock_count</code> and <code>lock_duration</code>; with the agent’s span profiles, each sample’s labels link it to its span.
        </p>
        <H2 id="otel">OpenTelemetry profiles and the eBPF profiler</H2>
        <p>
          {NAME} also takes OpenTelemetry profiles (OTLP, still a development signal) at <code>/v1development/profiles</code> over HTTP and through the OTLP gRPC port, protobuf or JSON. The OpenTelemetry eBPF profiler profiles a whole host with no code changes: run it in a Collector and send its profiles pipeline here. Profiles pipelines need the Collector’s feature gate:
        </p>
        <Code lang="yaml" file="collector.yaml">{`
# run with: --feature-gates=service.profilesSupport
exporters:
  otlp_http/opklar:        # otlphttp in older Collectors
    endpoint: ${INGEST}
    headers:
      x-api-key: \${env:OPKLAR_INGEST_KEY}

service:
  pipelines:
    profiles:
      receivers: [otlp]   # or the eBPF profiler's receiver
      exporters: [otlp_http/opklar]
`}</Code>
        <p>
          Each sample is filed under its resource’s <code>service.name</code>; a whole-host profiler sets none, so its samples are filed under the process they ran in (<code>process.executable.name</code>). Native frames the profiler could not name read as the library and address, such as <code>libc.so.6+0x2a1f0</code>. Samples linked to a span open from the trace like any other. The version read is development version 1; a client that sends a later one in <code>OTLP-Profiles-Development-Version</code> is refused.
        </p>
        <H2 id="compare">Comparing two periods</H2>
        <p>
          <strong>Compare with the period before</strong> sets the profile against the one just before it. Each frame keeps its width from the later period and is coloured by how its share of the whole moved: red where it took more than before, blue where it took less. The functions table then lists what moved most, in points of the whole, so a longer or busier period does not read as a change.
        </p>
        <p>
          On Systems, Deployments, each deploy of a profiled service has <strong>Compare profiles</strong>: its first half hour against the half hour before, to see which code a release made slower.
        </p>
        <H2 id="alerts">Alerts and dashboards</H2>
        <p>
          Profiles are a source for alert rules and dashboard panels, like metrics and traces: a function’s share of a service’s CPU or memory over time, with what it calls or on its own, or the amount itself (CPU time in ms). <strong>Alert</strong> beside a function in the table starts a rule that fires when its share stays above a quarter for ten minutes; change the threshold, or use an anomaly condition to learn what is normal for it.
        </p>
        <H2 id="traces">From a trace to its profile</H2>
        <p>
          With the Pyroscope OpenTelemetry integration (span profiles), samples carry the id of the span they ran under. A trace that has them shows <strong>Profile</strong> on its page, opening the flame graph of just that request.
        </p>
        <p>Profiles are kept 15 days. Each upload keeps its 5,000 heaviest stacks, each to its innermost 256 frames.</p>
      </>
    ),
  },
  {
    slug: 'web-vitals',
    group: 'Using it',
    title: 'Web vitals',
    lead: 'How fast each page loads, answers and settles for the people who use it: Core Web Vitals from real visits.',
    body: (
      <>
        <p>
          Product, Web vitals shows each metric at the 75th percentile (what three in four visits got, or better), judged by Google’s thresholds, against the period before, with its split of good, needs-improvement and poor visits; a trend; and every page side by side. Filter by device and site.
        </p>
        <Settings
          heads={['Metric', 'Good up to / poor past', 'What it measures']}
          rows={[
            ['LCP', '2.5\u00a0s\u00a0/\u00a04\u00a0s', 'Largest Contentful Paint: when the main content has loaded.'],
            ['INP', '200\u00a0ms\u00a0/\u00a0500\u00a0ms', 'Interaction to Next Paint: how quickly the page answers clicks and keys.'],
            ['CLS', '0.1\u00a0/\u00a00.25', 'Cumulative Layout Shift: how much the page jumps while loading.'],
            ['FCP', '1.8\u00a0s\u00a0/\u00a03\u00a0s', 'First Contentful Paint: when anything first appears.'],
            ['TTFB', '800\u00a0ms\u00a0/\u00a01.8\u00a0s', 'Time to First Byte: how long the server takes to start answering.'],
          ]}
        />
        <p>
          Web vitals are a source for alert rules and dashboard panels: for example, alert when the p75 LCP of <code>/checkout</code> on mobile passes 4 s. Set up: <Link href="/docs/browser#vitals">Web apps</Link>.
        </p>
      </>
    ),
  },
  {
    slug: 'product',
    group: 'Using it',
    title: 'Product analytics and people',
    lead: 'What people did, next to what the system did: events, funnels, retention, and one person across everything.',
    body: (
      <>
        <ul>
          <li>
            <strong>Events</strong>: count or measure any event, split by any property.
          </li>
          <li>
            <strong>Funnels</strong>: where people drop between steps, and why: the errors and slow requests that set those who left apart from those who stayed.
          </li>
          <li>
            <strong>Retention</strong>: who comes back, week by week.
          </li>
          <li>
            <strong>People</strong>: one person’s events, requests, logs and exceptions in a single timeline, under every id linked to them, with the rage clicks, dead clicks and page errors from their replays, each opening the replay at that moment.
          </li>
        </ul>
        <H2 id="erasure">Erasing a person</H2>
        <p>
          An admin can erase everything stored about a person (a right-to-erasure request) from their page, or with <code>DELETE /v1/people/&lt;id&gt;</code>: their events and identity links, the spans and logs tagged with them, their exceptions and their recordings. The audit trail keeps only a hash of their id.
        </p>
      </>
    ),
  },

  // ---------- Running it ----------
  {
    slug: 'configuration',
    group: 'Running it',
    title: 'Configuration reference',
    lead: 'Every setting the services read from their environment, with its default.',
    body: (
      <>
        <H2 id="stores">Stores (every service)</H2>
        <Settings
          rows={[
            ['CLICKHOUSE_URL', '', 'Required. http(s)://user:password@host:8123/opklar. Use https:// to encrypt.'],
            ['REDIS_URL', '', 'Required. redis://:password@host:6379, or rediss:// for TLS.'],
            ['KAFKA_BROKERS', '', 'Required. Comma-separated host:port.'],
            ['KAFKA_TLS', 'false', 'Encrypt connections to the brokers.'],
            ['KAFKA_CA_FILE', '', 'A CA bundle for brokers with a private CA.'],
            ['KAFKA_SASL_MECHANISM', '', 'plain, scram-sha-256 or scram-sha-512, with KAFKA_SASL_USERNAME and KAFKA_SASL_PASSWORD.'],
          ]}
        />
        <H2 id="query-api">Query API and console</H2>
        <Settings
          rows={[
            ['PORT', '8081', 'Where the console and query API listen.'],
            ['OPKLAR_PUBLIC_URL', '', 'The address people open; links in emails use it, and only it.'],
            ['OPKLAR_INGEST_URL', 'http://localhost:8080', 'Where the console tells apps to send.'],
            ['OPKLAR_GRPC_URL', 'localhost:50051', 'The same, for gRPC.'],
            ['COOKIE_SECURE', 'true', 'Secure session cookies (HTTPS only). false only for plain-HTTP trials.'],
            ['TRUST_PROXY', 'false', 'Which proxies to believe for the client address: true, or addresses and ranges.'],
            ['TRUSTED_ORIGINS', '', 'Other origins allowed to make cookie-authenticated changes.'],
            ['CORS_ORIGIN', '', 'An origin allowed to call the query API from a browser.'],
            ['SIGNUP', 'first', 'open, first (only the first account) or closed.'],
            ['SIGNINS_PER_MINUTE', '20', 'Sign-in attempts a minute from one address.'],
            ['SIGNUPS_PER_HOUR', '10', 'Sign-ups an hour from one address.'],
            ['SMTP_URL', '', 'smtp://user:password@host:587 (STARTTLS) or smtps://…:465. Without it, no email.'],
            ['ALERT_EMAIL_FROM', `${NAME} alerts <alerts@opklar.localhost>`, 'The sender of every email.'],
            ['ALERT_EVAL_SECONDS', '60', 'How often alert rules are evaluated.'],
            ['SELF_PROJECT', '', `A project id for ${NAME}’s own telemetry; SELF_PROJECT_ACCESS=all shares it with every account.`],
            ['OIDC_*', '', <>Single sign-on: see <Link href="/docs/security#sso">Security</Link>.</>],
          ]}
        />
        <H2 id="ingestion">Ingestion API</H2>
        <Settings
          rows={[
            ['PORT', '8080', 'HTTP: OTLP, events, replay, _bulk and remote write.'],
            ['GRPC_PORT', '50051', `OTLP/gRPC and ${NAME} gRPC.`],
            ['RATE_LIMIT_EVENTS_PER_SEC', '20000', 'Per project.'],
            ['RATE_LIMIT_SPANS_PER_SEC', '100000', 'Per project.'],
            ['RATE_LIMIT_LOGS_PER_SEC', '100000', 'Per project.'],
            ['RATE_LIMIT_METRIC_POINTS_PER_SEC', '100000', 'Per project.'],
            ['RATE_LIMIT_REPLAY_CHUNKS_PER_SEC', '200', 'Session replay chunks, per project.'],
            ['DEDUPE_TTL_SECONDS', '600', 'How long an event id is remembered, to drop resent batches.'],
          ]}
        />
        <H2 id="setup">Setup step</H2>
        <Settings
          rows={[
            ['TOPIC_PARTITIONS', '6', 'Partitions for the topics it creates.'],
            ['TOPIC_REPLICATION_FACTOR', '1', 'Their replication.'],
            ['API_KEYS', '', 'ingest:<key>:<project>,query:<key>:<project>: added or updated on every start, never removed.'],
          ]}
        />
      </>
    ),
  },
  {
    slug: 'security',
    group: 'Running it',
    title: 'Security and access',
    lead: 'Accounts, single sign-on, two-factor sign-in, sessions, the audit trail and erasure.',
    body: (
      <>
        <H2 id="passwords">Passwords and sessions</H2>
        <p>
          Passwords are at least 12 characters and hashed with scrypt. Five failed sign-ins for an email address lock it for 15 minutes. Sessions are random tokens kept only as hashes, in an <code>HttpOnly</code>, <code>SameSite=Strict</code> cookie; people see every browser they are signed in on and can end any of them.
        </p>
        <H2 id="2fa">Two-factor sign-in</H2>
        <p>
          Anyone can turn on a code from an authenticator app under Settings, Account, with ten one-use recovery codes. The server owner can require it for everyone under Settings, Security.
        </p>
        <H2 id="sso">Single sign-on</H2>
        <p>
          Sign in through Okta, Microsoft Entra ID, Google Workspace, Keycloak or any OpenID Connect provider. Register {NAME} there as a web application whose redirect URI is <code>{CONSOLE}/v1/auth/sso/callback</code>, then set:
        </p>
        <Settings
          rows={[
            ['OIDC_ISSUER', '', 'The provider, e.g. https://example.okta.com.'],
            ['OIDC_CLIENT_ID / OIDC_CLIENT_SECRET', '', 'From the provider.'],
            ['OIDC_NAME', 'single sign-on', 'The button says Continue with <name>.'],
            ['OIDC_ALLOWED_DOMAINS', '', 'People at these domains get an account on first sign-in; others must be invited.'],
            ['OIDC_DEFAULT_PROJECT / OIDC_DEFAULT_ROLE', 'viewer', 'Where new accounts join, and as what.'],
            ['OIDC_TRUST_MFA', 'false', "Count the provider’s sign-in as two-factor."],
            ['OIDC_ONLY', 'false', 'Turn off passwords for all but the server owner.'],
          ]}
        />
        <p>
          Or with a SAML 2.0 identity provider (Okta, Entra ID, Google Workspace, ADFS, Keycloak, OneLogin...). Give it this server’s metadata, <code>{CONSOLE}/v1/auth/sso/saml/metadata</code>, or by hand: entity id <code>{CONSOLE}/v1/auth/sso/saml/metadata</code>, assertion consumer service <code>{CONSOLE}/v1/auth/sso/saml</code> (HTTP-POST), name id the person’s email. Then set:
        </p>
        <Settings
          rows={[
            ['SAML_ENTRY_POINT', '', "The provider’s single sign-on URL (HTTP-Redirect binding)."],
            ['SAML_IDP_CERT', '', "The provider’s signing certificate: PEM, or its base64 body. Comma-separated during a rollover."],
            ['SAML_IDP_ENTITY_ID', '', "The provider’s entity id; checked when set."],
            ['SAML_NAME, SAML_ALLOWED_DOMAINS, SAML_DEFAULT_PROJECT, SAML_DEFAULT_ROLE, SAML_TRUST_MFA, SAML_ONLY', '', 'As the OIDC_ settings above.'],
          ]}
        />
        <p>
          Every assertion must be signed by the provider, answer a sign-in this server started, be meant for this server, and arrive once; the sign-in also has to finish in the browser that began it. The email comes from the provider’s email attribute (as Okta, Entra ID and Google name it) or the name id.
        </p>
        <H2 id="scim">Provisioning (SCIM)</H2>
        <p>
          With SCIM 2.0, the identity provider (Okta, Entra ID, OneLogin, JumpCloud...) creates accounts as people are assigned to {NAME}, keeps their names and addresses current, and deactivates or removes them when they leave. A deactivated account cannot sign in, by password or provider, and every session it had ends at once. Set a long random token, then give the provider <code>{CONSOLE}/v1/scim/v2</code> as the SCIM base URL and the token as its bearer token, with <code>userName</code> mapped to the email address.
        </p>
        <Settings
          rows={[
            ['SCIM_TOKEN', '', 'The bearer token the provider sends, e.g. from openssl rand -hex 32. Unset: no SCIM.'],
            ['SCIM_DEFAULT_PROJECT / SCIM_DEFAULT_ROLE', 'viewer', 'Where provisioned accounts join, and as what. Empty: the single sign-on project, or one of their own.'],
            ['SCIM_GROUPS', '', `Groups pushed by the provider, as project roles: ${NAME} Admins=<project id>:admin;Engineers=<project id>:editor,<other id>:viewer. Names match whatever the case; a role is viewer, editor, admin or a role the project made (its id, r_...). Or set them in the console (below).`],
          ]}
        />
        <p>
          The server’s owner can also map groups to roles under Settings, Provisioning, which lists the groups the provider pushed, how many people each holds and what each grants. A mapping saved there replaces the <code>SCIM_GROUPS</code> one for the same group and applies to everyone in it at once.
        </p>
        <p>
          With groups pushed, a person’s role in each project <code>SCIM_GROUPS</code> names is the strongest that any of their groups grants (admin, then whichever role allows more), kept current as they join and leave groups, and as groups are renamed or deleted. Group sync takes people out of a project only if it put them there: someone an admin added by hand follows their groups’ role but stays when no group names them. The server’s owner cannot be deactivated, removed or taken out of a project through SCIM, so there is always a way in. Every SCIM change is in the audit trail.
        </p>
        <H2 id="sign-out">Automatic sign-out</H2>
        <p>Under Settings, Security: sign out a browser left unused (from 15 minutes) and end every sign-in after a lifetime (up to 7 days).</p>
        <H2 id="audit">Audit trail</H2>
        <p>
          Every change, sign-in, failed sign-in and refused request is recorded with who, when, from where and the outcome; reads of data too, when the server asks for them. Field names only, never request bodies. Admins read it under Settings, Audit log, and export it as CSV. Entries are kept 400 days and cannot be changed or deleted through {NAME}.
        </p>
        <Note>
          For HIPAA and SOC 2, the <Link href="/security">security page</Link> and the <a href={`${GITHUB}/blob/main/docs/compliance.md`}>compliance guide</a> map these controls to each requirement.
        </Note>
      </>
    ),
  },
  {
    slug: 'retention',
    group: 'Running it',
    title: 'Retention and backups',
    lead: 'How long each kind of data is kept, moving older data to object storage, and backing it all up.',
    body: (
      <>
        <H2 id="retention">Retention</H2>
        <p>
          The server owner sets it under Settings, Data retention, and ClickHouse applies it. By default traces, logs and exceptions are kept 15 days, metrics 30, product events until deleted. Session replays are kept 30 days, profiles 15, the audit trail 400. A page asked for a longer range shows all there is. To plan the disk, count on about 60 bytes for a log line, 80 for a span and 9 for a metric point, as measured on a real system.
        </p>
        <H2 id="object-storage">Older data in object storage</H2>
        <p>
          Add a storage policy named <code>opklar_tiered</code>, with a volume named <code>cold</code> on an S3-compatible bucket, to ClickHouse; then choose after how many days data moves there. It is still queried, a little slower.
        </p>
        <Code lang="html" file="/etc/clickhouse-server/config.d/opklar-storage.xml">{`
<clickhouse>
  <storage_configuration>
    <disks>
      <cold>
        <type>s3</type>
        <endpoint>https://s3.eu-west-1.amazonaws.com/your-bucket/opklar/</endpoint>
      </cold>
    </disks>
    <policies>
      <opklar_tiered>
        <volumes>
          <hot><disk>default</disk></hot>
          <cold><disk>cold</disk></cold>
        </volumes>
      </opklar_tiered>
    </policies>
  </storage_configuration>
</clickhouse>
`}</Code>
        <H2 id="backups">Backups</H2>
        <ul>
          <li>
            <strong>ClickHouse</strong> holds the telemetry, dashboards, alerts, pipelines, source maps and the audit trail: back it up with <code>BACKUP … TO S3(…)</code> or clickhouse-backup.
          </li>
          <li>
            <strong>Redis</strong> holds accounts, projects, members, keys, sessions and settings: keep its persistence on and copy the snapshots. Losing it means signing everyone up again.
          </li>
          <li>
            <strong>Kafka</strong> holds data in flight only.
          </li>
        </ul>
      </>
    ),
  },
  {
    slug: 'api',
    group: 'Running it',
    title: 'API',
    lead: 'Everything the console does, the API does: with a query key, for one project.',
    body: (
      <>
        <Code lang="sh">{`
curl "${CONSOLE}/v1/services?from=2026-12-21T00:00:00Z" \\
  -H 'x-api-key: <query key>'
`}</Code>
        <p>
          A query key acts for its project and may read and change anything in it, except the audit trail. From a browser, a signed-in session works the same way. Times are ISO 8601; windows are <code>from</code> and <code>to</code>.
        </p>
        <H2 id="setup-as-code">A project’s setup as code</H2>
        <p>
          A project’s dashboards, alert rules, on-call schedules and routes, uptime checks, SLOs and status pages export as one JSON file, and import back into it or another project (Settings, Setup as a file, or the API). Where they point at each other the file names them: a route names its schedule, an SLO or a status page names its uptime checks. Import matches by name (dashboards by title, status pages by address), checks everything first, references too, and saves nothing if anything is wrong; a part already as the file has it is left alone, and a kind the file leaves out is left as it is. Add <code>?dry_run=true</code> to see what would be created, changed and left alone without saving anything; the console shows that before it imports. Keep the file in a repository and import it from CI, checking the dry run in a pull request:
        </p>
        <Code lang="sh">{`
curl -fsS "${CONSOLE}/v1/configuration/export" \\
  -H 'x-api-key: <query key>' > opklar.json
curl -fsS -X POST "${CONSOLE}/v1/configuration/import?dry_run=true" \\
  -H 'x-api-key: <query key>' -H 'content-type: application/json' --data-binary @opklar.json
curl -fsS -X POST "${CONSOLE}/v1/configuration/import" \\
  -H 'x-api-key: <query key>' -H 'content-type: application/json' --data-binary @opklar.json
`}</Code>
        <H2 id="setup-history">Setup history</H2>
        <p>
          Every save of an alert rule, on-call schedule or route, uptime check, dashboard, SLO or status page is kept for 400 days: who made it (a person, an API key, or {NAME} itself for its own runs) and the settings before and after, whether it came from the console, the API, an import or a bulk pause. Settings, Setup history lists them with what changed field by field; a rule’s and a check’s pages show their own. Reading it needs permission to change alerts, since settings carry their channels. <code>GET /v1/history?kind=alert_rule&amp;id=…</code> returns the same, newest first, a page at a time. <strong>Restore this version</strong> on any change saves its settings again, as an edit (checked as any save is, and itself a change in the history); on a deletion, <strong>Bring it back</strong> recreates the item under the id it had, so what pointed at it (a route at its schedule, a status page at its checks) points at it again. <code>POST /v1/history/restore</code> with the change’s kind, id and time does the same.
        </p>
        <H2 id="endpoints">A few endpoints</H2>
        <Settings
          heads={['Endpoint', '', 'What it does']}
          rows={[
            ['GET /v1/services', '', 'Services with rate, errors and latency.'],
            ['GET /v1/traces/:id', '', 'One trace, every span.'],
            ['GET /v1/logs', '', 'Logs, filtered and searched.'],
            ['GET /v1/metrics/:name/query', '', 'A metric, aggregated and grouped.'],
            ['GET /v1/alerts · POST /v1/alerts', '', 'Alert rules.'],
            ['GET /v1/uptime · POST /v1/uptime', '', 'Uptime checks.'],
            ['GET /v1/web-vitals', '', 'Core Web Vitals per metric and page.'],
            ['GET /v1/replays', '', 'Recorded sessions.'],
            ['PUT /v1/sourcemaps/:release/:file', '', 'Upload a source map.'],
            ['DELETE /v1/people/:id', '', 'Erase a person.'],
          ]}
        />
        <p>
          The ingestion contracts (OpenAPI and protobuf) are in <a href={`${GITHUB}/tree/main/contracts`}>contracts/</a>.
        </p>
      </>
    ),
  },
]

export const GROUPS = [...new Set(DOCS.map((d) => d.group))]
export const docBySlug = (slug: string) => DOCS.find((d) => d.slug === slug)
