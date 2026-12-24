// The Opklar gRPC service's messages, mapped to the JSON shape REST clients send.
import { loadSync, type ServiceDefinition } from '@grpc/proto-loader'
import { fromRoot } from '../../../shared/paths.ts'

export const opklarDefinition = loadSync(fromRoot('contracts/opklar.proto'), { keepCase: true, longs: String, enums: String })
/** The same service by its former name, for clients generated from the contract as it was then. */
export const orielDefinition = {
  'oriel.v1.Oriel': Object.fromEntries(Object.entries(opklarDefinition['opklar.v1.Opklar'] as ServiceDefinition).map(([name, method]) => [name, { ...method, path: method.path.replace('opklar.v1.Opklar', 'oriel.v1.Oriel') }])),
}

type PbValue = {
  nullValue?: unknown
  numberValue?: number
  stringValue?: string
  boolValue?: boolean
  structValue?: PbStruct
  listValue?: { values?: PbValue[] }
}
type PbStruct = { fields?: Record<string, PbValue> }
type PbTimestamp = { seconds?: string; nanos?: number }
type PbEvent = { timestamp?: PbTimestamp; properties?: PbStruct; [field: string]: unknown }
export type PbRequest = { batch_id?: string; sent_at?: PbTimestamp; events?: PbEvent[] }

function fromValue(v: PbValue): unknown {
  if (v.structValue) return fromStruct(v.structValue)
  if (v.listValue) return (v.listValue.values ?? []).map(fromValue)
  return v.stringValue ?? v.numberValue ?? v.boolValue ?? null
}
const fromStruct = (s: PbStruct) => Object.fromEntries(Object.entries(s.fields ?? {}).map(([k, v]) => [k, fromValue(v)]))

function fromTimestamp(t: PbTimestamp | undefined) {
  if (!t) return undefined
  const date = new Date(Number(t.seconds ?? 0) * 1000 + (t.nanos ?? 0) / 1e6)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

/** Protobuf request -> the same JSON shape REST clients send, so both go through one validator. */
export const fromProto = (req: PbRequest) => ({
  ...req,
  sent_at: fromTimestamp(req.sent_at),
  events: (req.events ?? []).map(({ properties, ...event }) => ({
    ...event,
    timestamp: fromTimestamp(event.timestamp),
    ...(properties && { properties: fromStruct(properties) }),
  })),
})
