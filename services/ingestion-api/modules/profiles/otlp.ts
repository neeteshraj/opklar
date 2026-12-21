import { loadSync } from '@grpc/proto-loader'
import { fromRoot } from '../../../shared/paths.ts'

export const profilesDefinition = loadSync('opentelemetry/proto/collector/profiles/v1development/profiles_service.proto', {
  includeDirs: [fromRoot('contracts/otlp')],
  longs: String,
  enums: Number,
  bytes: String,
})
const exportMethod = (profilesDefinition['opentelemetry.proto.collector.profiles.v1development.ProfilesService'] as any).Export
export const decodeProfiles = (body: Buffer): unknown => exportMethod.requestDeserialize(body)
export const encodeProfilesResponse = (response: unknown): Buffer => exportMethod.responseSerialize(response)
