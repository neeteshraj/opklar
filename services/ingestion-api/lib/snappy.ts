// Snappy, block format: what Prometheus remote-write compresses with. Decompression only, from the format
// description (github.com/google/snappy/blob/main/format_description.txt): a varint length, then elements
// that are literals or copies of earlier output.

export function snappyDecompress(input: Uint8Array): Buffer {
  let pos = 0
  let length = 0
  for (let shift = 0; ; shift += 7) {
    if (pos >= input.length || shift > 28) throw new Error('snappy: bad length')
    const b = input[pos++]!
    length |= (b & 0x7f) << shift
    if (b < 0x80) break
  }
  const out = Buffer.allocUnsafe(length)
  let o = 0
  while (pos < input.length) {
    const tag = input[pos++]!
    const kind = tag & 3
    if (kind === 0) {
      // A literal: its length in the tag, or in the 1 to 4 bytes after it.
      let n = tag >>> 2
      if (n >= 60) {
        const bytes = n - 59
        n = 0
        for (let i = 0; i < bytes; i++) n |= input[pos++]! << (8 * i)
      }
      n += 1
      if (pos + n > input.length || o + n > length) throw new Error('snappy: literal out of range')
      out.set(input.subarray(pos, pos + n), o)
      pos += n
      o += n
      continue
    }
    // A copy of `n` bytes from `offset` back in what was written already; it may overlap itself.
    let n: number
    let offset: number
    if (kind === 1) {
      n = ((tag >>> 2) & 7) + 4
      offset = ((tag >>> 5) << 8) | input[pos++]!
    } else if (kind === 2) {
      n = (tag >>> 2) + 1
      offset = input[pos]! | (input[pos + 1]! << 8)
      pos += 2
    } else {
      n = (tag >>> 2) + 1
      offset = (input[pos]! | (input[pos + 1]! << 8) | (input[pos + 2]! << 16) | (input[pos + 3]! << 24)) >>> 0
      pos += 4
    }
    if (offset === 0 || offset > o || o + n > length) throw new Error('snappy: copy out of range')
    for (let i = 0; i < n; i++, o++) out[o] = out[o - offset]!
  }
  if (o !== length) throw new Error('snappy: length mismatch')
  return out
}
