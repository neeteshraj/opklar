import { readFileSync } from 'node:fs'
import { bucket, murmur3, SplitStream } from './splitstream.ts'

const { vectors } = JSON.parse(readFileSync(new URL('../../contracts/bucketing-vectors.json', import.meta.url), 'utf8'))
for (const v of vectors) {
  if (murmur3(`${v.experiment_id}:${v.entity_id}`) !== v.hash || bucket(v.experiment_id, v.entity_id) !== v.bucket) {
    throw new Error(`mismatch: ${JSON.stringify(v)}`)
  }
}
console.log(`typescript: ${vectors.length} vectors ok`)

if (process.env.SPLITSTREAM_URL) {
  const client = new SplitStream(process.env.SPLITSTREAM_URL, 'dev-ingest-key')
  client.track({ event_name: 'example_typescript', anonymous_id: 'example', properties: { ok: true } })
  await client.flush()
}
