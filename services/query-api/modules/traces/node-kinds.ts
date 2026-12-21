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

/** Databases by db.system (old and new names), each with its family: what kind of store it is. */
const DATABASES: Record<string, [string, string]> = {
  postgresql: ['PostgreSQL', 'SQL'], mysql: ['MySQL', 'SQL'], mariadb: ['MariaDB', 'SQL'], mssql: ['SQL Server', 'SQL'], 'microsoft.sql_server': ['SQL Server', 'SQL'],
  oracle: ['Oracle', 'SQL'], 'oracle.db': ['Oracle', 'SQL'], sqlite: ['SQLite', 'SQL'], db2: ['Db2', 'SQL'], 'ibm.db2': ['Db2', 'SQL'], h2: ['H2', 'SQL'], hsqldb: ['HSQLDB', 'SQL'],
  derby: ['Derby', 'SQL'], cockroachdb: ['CockroachDB', 'SQL'], spanner: ['Spanner', 'SQL'], 'gcp.spanner': ['Spanner', 'SQL'], trino: ['Trino', 'SQL'], presto: ['Presto', 'SQL'],
  snowflake: ['Snowflake', 'SQL'], redshift: ['Redshift', 'SQL'], 'aws.redshift': ['Redshift', 'SQL'], bigquery: ['BigQuery', 'SQL'], hive: ['Hive', 'SQL'], clickhouse: ['ClickHouse', 'SQL'],
  vertica: ['Vertica', 'SQL'], teradata: ['Teradata', 'SQL'], sybase: ['Sybase', 'SQL'], informix: ['Informix', 'SQL'], firebird: ['Firebird', 'SQL'], netezza: ['Netezza', 'SQL'],
  pervasive: ['Pervasive', 'SQL'], intersystems_cache: ['InterSystems Caché', 'SQL'], 'intersystems.cache': ['InterSystems Caché', 'SQL'], adabas: ['Adabas', 'SQL'],
  mongodb: ['MongoDB', 'Document'], couchdb: ['CouchDB', 'Document'], couchbase: ['Couchbase', 'Document'], cosmosdb: ['Cosmos DB', 'Document'], 'azure.cosmosdb': ['Cosmos DB', 'Document'],
  firestore: ['Firestore', 'Document'], 'gcp.firestore': ['Firestore', 'Document'], documentdb: ['DocumentDB', 'Document'], ravendb: ['RavenDB', 'Document'],
  dynamodb: ['DynamoDB', 'Key-value'], 'aws.dynamodb': ['DynamoDB', 'Key-value'], riak: ['Riak', 'Key-value'], etcd: ['etcd', 'Key-value'], aerospike: ['Aerospike', 'Key-value'],
  cassandra: ['Cassandra', 'Wide-column'], scylla: ['ScyllaDB', 'Wide-column'], hbase: ['HBase', 'Wide-column'], bigtable: ['Bigtable', 'Wide-column'], 'gcp.bigtable': ['Bigtable', 'Wide-column'],
  elasticsearch: ['Elasticsearch', 'Search'], opensearch: ['OpenSearch', 'Search'], solr: ['Solr', 'Search'],
  neo4j: ['Neo4j', 'Graph'], neptune: ['Neptune', 'Graph'], janusgraph: ['JanusGraph', 'Graph'], arangodb: ['ArangoDB', 'Graph'],
  influxdb: ['InfluxDB', 'Time series'], prometheus: ['Prometheus', 'Time series'], timescaledb: ['TimescaleDB', 'Time series'], questdb: ['QuestDB', 'Time series'],
  geode: ['Geode', 'In-memory'], hazelcast: ['Hazelcast', 'In-memory'], ignite: ['Ignite', 'In-memory'], coherence: ['Coherence', 'In-memory'],
}
const RPC: Record<string, string> = { grpc: 'gRPC', connect_rpc: 'Connect', apache_dubbo: 'Dubbo', dubbo: 'Dubbo', java_rmi: 'Java RMI', dotnet_wcf: 'WCF', jsonrpc: 'JSON-RPC', thrift: 'Thrift', twirp: 'Twirp' }
const CACHES: Record<string, string> = { redis: 'Redis', memcached: 'Memcached', valkey: 'Valkey', dragonfly: 'Dragonfly', hazelcast: 'Hazelcast', geode: 'Geode' }
const BROKERS: Record<string, string> = {
  kafka: 'Kafka', rabbitmq: 'RabbitMQ', nats: 'NATS', pulsar: 'Pulsar', activemq: 'ActiveMQ', artemis: 'Artemis', aws_sqs: 'SQS', 'aws.sqs': 'SQS', aws_sns: 'SNS', 'aws.sns': 'SNS',
  aws_kinesis: 'Kinesis', 'aws.kinesis': 'Kinesis', gcp_pubsub: 'Pub/Sub', servicebus: 'Service Bus', eventhubs: 'Event Hubs', eventgrid: 'Event Grid', rocketmq: 'RocketMQ', jms: 'JMS',
  redis: 'Redis Streams', zeromq: 'ZeroMQ', mqtt: 'MQTT', ibm_mq: 'IBM MQ', nsq: 'NSQ', kafka_streams: 'Kafka Streams',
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
  if (CACHES[key]) return { kind: 'cache', tech: `Key-value · ${CACHES[key]}` }
  const [name, family] = DATABASES[key] ?? [system, '']
  return { kind: 'database', tech: family ? `${family} · ${name}` : name }
}

/** A line's protocol as people say it: HTTP, gRPC, Kafka, PostgreSQL... */
export function protocolLabel(protocol: string, system: string): string | undefined {
  const key = system.toLowerCase()
  if (protocol === 'messaging') return BROKERS[key] ?? system
  if (protocol === 'grpc') return 'gRPC'
  if (protocol === 'rpc') return RPC[key] ?? system
  if (protocol === 'db') return CACHES[key] ?? DATABASES[key]?.[0] ?? system
  if (protocol === 'http') return 'HTTP'
  return undefined
}

/** Something called that sends no spans: a message broker if messaging.system says so, else an outside API. */
export function classifyOutside(messaging: string): { kind: NodeKind; tech?: string } {
  return messaging ? { kind: 'queue', tech: BROKERS[messaging.toLowerCase()] ?? messaging } : { kind: 'external', tech: 'External API' }
}
