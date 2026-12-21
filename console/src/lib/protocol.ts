// What a span spoke, from its attributes: a broker (event-driven), gRPC or another RPC system, a database,
// or HTTP. The server reads the same attributes for the service map and the traces filter.

export type SpanProtocol = 'http' | 'grpc' | 'rpc' | 'messaging' | 'db'

const BROKERS: Record<string, string> = {
  kafka: 'Kafka', rabbitmq: 'RabbitMQ', nats: 'NATS', pulsar: 'Pulsar', activemq: 'ActiveMQ', aws_sqs: 'SQS', 'aws.sqs': 'SQS', aws_sns: 'SNS',
  gcp_pubsub: 'Pub/Sub', servicebus: 'Service Bus', eventhubs: 'Event Hubs', rocketmq: 'RocketMQ', jms: 'JMS', mqtt: 'MQTT', aws_kinesis: 'Kinesis',
}
const RPC: Record<string, string> = { grpc: 'gRPC', connect_rpc: 'Connect', apache_dubbo: 'Dubbo', dubbo: 'Dubbo', java_rmi: 'Java RMI', dotnet_wcf: 'WCF', jsonrpc: 'JSON-RPC', thrift: 'Thrift' }
const DATABASES: Record<string, string> = {
  postgresql: 'PostgreSQL', mysql: 'MySQL', mariadb: 'MariaDB', mssql: 'SQL Server', 'microsoft.sql_server': 'SQL Server', oracle: 'Oracle', sqlite: 'SQLite',
  mongodb: 'MongoDB', redis: 'Redis', memcached: 'Memcached', cassandra: 'Cassandra', elasticsearch: 'Elasticsearch', opensearch: 'OpenSearch',
  dynamodb: 'DynamoDB', clickhouse: 'ClickHouse', cosmosdb: 'Cosmos DB', couchbase: 'Couchbase', neo4j: 'Neo4j', valkey: 'Valkey',
}

/** The protocol of a span, its name as people say it, and what it was about (topic, RPC method, database). */
export function spanProtocol(a: Record<string, string>): { protocol: SpanProtocol; label: string; detail?: string } | null {
  const messaging = a['messaging.system']
  if (messaging) return { protocol: 'messaging', label: BROKERS[messaging] ?? messaging, detail: a['messaging.destination.name'] || a['messaging.source.name'] }
  const rpc = a['rpc.system']
  if (rpc) return { protocol: rpc === 'grpc' ? 'grpc' : 'rpc', label: RPC[rpc] ?? rpc, detail: [a['rpc.service'], a['rpc.method']].filter(Boolean).join('/') || undefined }
  const db = a['db.system.name'] || a['db.system']
  if (db) return { protocol: 'db', label: DATABASES[db] ?? db, detail: a['db.collection.name'] || a['db.namespace'] || a['db.name'] || undefined }
  if (a['http.request.method'] || a['http.method']) return { protocol: 'http', label: 'HTTP' }
  return null
}

/** The same, for search results, which carry the protocol and system the server read. */
export function listedProtocol(protocol: string, system: string): { protocol: SpanProtocol; label: string } | null {
  if (protocol === 'messaging') return { protocol, label: BROKERS[system] ?? system }
  if (protocol === 'grpc') return { protocol, label: 'gRPC' }
  if (protocol === 'rpc') return { protocol, label: RPC[system] ?? system }
  if (protocol === 'db') return { protocol, label: DATABASES[system] ?? system }
  if (protocol === 'http') return { protocol, label: 'HTTP' }
  return null
}

/** The colour each protocol is drawn in, everywhere: the map's lines and pills, badges on spans. */
export const PROTOCOL_COLOR: Record<SpanProtocol, string> = { http: 'var(--faint)', grpc: 'var(--s4)', rpc: 'var(--s4)', messaging: 'var(--s6)', db: 'var(--s3)' }

/** What a metric is about, from the semantic conventions' namespaces: HTTP, gRPC, messaging, databases... */
const METRIC_AREAS: [RegExp, string][] = [
  [/^http\./, 'HTTP'],
  [/^rpc\./, 'RPC · gRPC'],
  [/^messaging\./, 'Messaging'],
  [/^(db|redis|mongodb)\./, 'Database'],
  [/^(k8s|kube)\./, 'Kubernetes'],
  [/^container\./, 'Container'],
  [/^system\./, 'Host'],
  [/^(process|jvm|dotnet|nodejs|v8js|go|python|cpython|ruby|php|runtime)\./, 'Runtime'],
  [/^(faas|aws\.lambda)\./, 'Serverless'],
]
export const metricArea = (metric: string) => METRIC_AREAS.find(([re]) => re.test(metric))?.[1]
