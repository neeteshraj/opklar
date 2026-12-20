import Foundation
import SplitStream

struct Vectors: Decodable {
    struct Vector: Decodable { let experiment_id, entity_id: String; let hash: UInt32; let bucket: Int }
    let vectors: [Vector]
}

let file = URL(fileURLWithPath: CommandLine.arguments[1])
let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: file)).vectors
for v in vectors {
    guard murmur3("\(v.experiment_id):\(v.entity_id)") == v.hash,
        bucket(experimentID: v.experiment_id, entityID: v.entity_id) == v.bucket
    else { fatalError("mismatch: \(v)") }
}
print("swift: \(vectors.count) vectors ok")

if let url = ProcessInfo.processInfo.environment["SPLITSTREAM_URL"] {
    let storage = FileManager.default.temporaryDirectory.appendingPathComponent("splitstream-\(UUID()).json")
    // Offline first: the event must survive in storage and be sent by the next client.
    let offline = SplitStreamClient(url: URL(string: "http://localhost:1")!, apiKey: "x", storage: storage)
    await offline.track(Event("example_swift", anonymousId: "example", properties: ["ok": true, "count": 1, "plan": "pro"]))
    guard await !offline.flush() else { fatalError("expected the offline send to fail") }
    let online = SplitStreamClient(url: URL(string: url)!, apiKey: "dev-ingest-key", storage: storage)
    guard await online.flush() else { fatalError("could not send") }
    try? FileManager.default.removeItem(at: storage)
}
