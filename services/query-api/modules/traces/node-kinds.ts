// What a node on the service map is: a service, a gateway or proxy in front of others, a browser front end,
// a database, a cache, a message broker, or something outside that sends no spans. Read from the service's
// name, its instrumentation scopes and attributes, and for datastores the db.system of the calls to them.

export type NodeKind = 'service' | 'gateway' | 'frontend' | 'database' | 'cache' | 'queue' | 'external'

/** Gateways and proxies, matched on the service name or an instrumentation scope; the first match names it. */
const GATEWAYS: [RegExp, string][] = [
  [/\bkong\b/i, 'Kong'],
  [/\b(nginx|openresty)\b/i, 'NGINX'],
  [/\bistio|istio-(ingress|egress)gateway/i, 'Istio'],
  [/\benvoy\b/i, 'Envoy'],
  [/\btraefik\b/i, 'Traefik'],
  [/\bapisix\b/i, 'Apache APISIX'],
  [/\btyk\b/i, 'Tyk'],
  [/\bhaproxy\b/i, 'HAProxy'],
  [/\bcaddy\b/i, 'Caddy'],
  [/\bkrakend\b/i, 'KrakenD'],
  [/\bgloo\b/i, 'Gloo'],
  [/\b(ambassador|emissary)\b/i, 'Emissary-ingress'],
  [/\bcontour\b/i, 'Contour'],
  [/\bzuul\b/i, 'Zuul'],
  [/spring[-.]cloud[-.]gateway/i, 'Spring Cloud Gateway'],
  [/\bapigee\b/i, 'Apigee'],
  [/\bocelot\b/i, 'Ocelot'],
  [/\b(yarp|reverseproxy)\b/i, 'YARP'],
  [/\b(aws[-.]?)?api[-_.]?gateway\b/i, 'API gateway'],
  [/\bingress(-nginx|-controller)?\b/i, 'Ingress'],
]
/** Named like one, with no product to tell: the last thing checked. A name ending in -client is a client of one. */
const GENERIC_GATEWAY = /(^|[-_.])(gateway|gw|proxy|edge)([-_.]\w+)?$/i

const DATABASES: Record<string, string> = {
  postgresql: 'PostgreSQL', mysql: 'MySQL', mariadb: 'MariaDB', mssql: 'SQL Server', 'microsoft.sql_server': 'SQL Server', oracle: 'Oracle', 'oracle.db': 'Oracle',
  mongodb: 'MongoDB', cassandra: 'Cassandra', elasticsearch: 'Elasticsearch', opensearch: 'OpenSearch', clickhouse: 'ClickHouse', sqlite: 'SQLite',
  dynamodb: 'DynamoDB', 'aws.dynamodb': 'DynamoDB', cosmosdb: 'Cosmos DB', 'azure.cosmosdb': 'Cosmos DB', couchbase: 'Couchbase', neo4j: 'Neo4j',
  cockroachdb: 'CockroachDB', spanner: 'Spanner', 'gcp.spanner': 'Spanner', firestore: 'Firestore', db2: 'Db2', h2: 'H2', hbase: 'HBase', influxdb: 'InfluxDB',
}
const CACHES: Record<string, string> = { redis: 'Redis', memcached: 'Memcached', valkey: 'Valkey', dragonfly: 'Dragonfly', hazelcast: 'Hazelcast', geode: 'Geode' }
const BROKERS: Record<string, string> = {
  kafka: 'Kafka', rabbitmq: 'RabbitMQ', nats: 'NATS', pulsar: 'Pulsar', activemq: 'ActiveMQ', aws_sqs: 'SQS', 'aws.sqs': 'SQS', aws_sns: 'SNS',
  gcp_pubsub: 'Pub/Sub', servicebus: 'Service Bus', eventhubs: 'Event Hubs', rocketmq: 'RocketMQ', jms: 'JMS',
}
const LANGUAGES: Record<string, string> = {
  nodejs: 'Node.js', python: 'Python', java: 'Java', dotnet: '.NET', go: 'Go', rust: 'Rust', ruby: 'Ruby', php: 'PHP', cpp: 'C++',
  erlang: 'Erlang', swift: 'Swift', webjs: 'Browser', kotlin: 'Kotlin',
}

export const languageLabel = (language: string) => LANGUAGES[language] ?? (language || undefined)

/** A service that sends spans: a gateway, a browser front end, or a plain service. */
export function classifyService(name: string, facts: { language?: string; scopes?: string[]; envoy?: boolean; gatewayKeys?: boolean }): { kind: NodeKind; tech?: string } {
  for (const [pattern, product] of GATEWAYS) {
    if (pattern.test(name) || facts.scopes?.some((s) => pattern.test(s) && !/^(io\.opentelemetry\.|@opentelemetry\/)?(http|net|undici|fetch)/i.test(s))) return { kind: 'gateway', tech: product }
  }
  if (facts.envoy) return { kind: 'gateway', tech: 'Envoy' }
  // A gateway of no known product is the team's own service: its language says what it is built with.
  if (facts.gatewayKeys || (GENERIC_GATEWAY.test(name) && !/client$/i.test(name))) {
    const language = languageLabel(facts.language ?? '')
    return { kind: 'gateway', tech: language ? `Gateway · ${language}` : 'Gateway' }
  }
  if (facts.language === 'webjs') return { kind: 'frontend', tech: 'Browser' }
  return { kind: 'service', tech: languageLabel(facts.language ?? '') }
}

/** A datastore called with db.system: a cache, or a database. */
export function classifyDatastore(system: string): { kind: NodeKind; tech: string } {
  const key = system.toLowerCase()
  if (CACHES[key]) return { kind: 'cache', tech: CACHES[key] }
  return { kind: 'database', tech: DATABASES[key] ?? system }
}

/** Something called that sends no spans: a message broker if messaging.system says so, else an outside API. */
export function classifyOutside(messaging: string): { kind: NodeKind; tech?: string } {
  return messaging ? { kind: 'queue', tech: BROKERS[messaging.toLowerCase()] ?? messaging } : { kind: 'external', tech: 'External API' }
}
