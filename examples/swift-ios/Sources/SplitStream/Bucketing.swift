/// MurmurHash3_x86_32 with seed 0, over UTF-8.
public func murmur3(_ text: String) -> UInt32 {
    func rotl(_ x: UInt32, _ n: UInt32) -> UInt32 { (x << n) | (x >> (32 - n)) }
    func mix(_ k: UInt32) -> UInt32 { rotl(k &* 0xcc9e_2d51, 15) &* 0x1b87_3593 }
    func littleEndian(_ bytes: ArraySlice<UInt8>) -> UInt32 { bytes.reversed().reduce(0) { $0 << 8 | UInt32($1) } }

    let data = Array(text.utf8)
    let tail = data.count & ~3
    var h: UInt32 = 0
    for i in stride(from: 0, to: tail, by: 4) {
        h = rotl(h ^ mix(littleEndian(data[i..<i + 4])), 13) &* 5 &+ 0xe654_6b64
    }
    h ^= mix(littleEndian(data[tail...]))
    h ^= UInt32(data.count)
    h = (h ^ (h >> 16)) &* 0x85eb_ca6b
    h = (h ^ (h >> 13)) &* 0xc2b2_ae35
    return h ^ (h >> 16)
}

/// Stable bucket 0..9999. For a 50/50 test: `bucket(...) < 5000 ? "control" : "variant_b"`.
public func bucket(experimentID: String, entityID: String) -> Int {
    Int(murmur3("\(experimentID):\(entityID)") % 10_000)
}
