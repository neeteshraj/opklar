// The shopper: stands in for the shop's mobile app. Each visit opens the app, browses products, sometimes
// looks at pricing and checks out, through the gateway. App events go to Oriel with the Swift client, which
// keeps unsent ones on disk the way the app would.
//   GATEWAY_URL=http://localhost:3000 RATE=3 swift run shopper
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Oriel

let env = ProcessInfo.processInfo.environment
let gateway = URL(string: env["GATEWAY_URL"] ?? "http://localhost:3000")!
let rate = Double(env["RATE"] ?? "3") ?? 3
let oriel = OrielClient(
    url: URL(string: env["ORIEL_URL"] ?? "http://localhost:8080")!,
    apiKey: env["ORIEL_API_KEY"] ?? "dev-ingest-key",
    storage: FileManager.default.temporaryDirectory.appendingPathComponent("shopper-events.json"))
let products = ["p1", "p2", "p3", "p4"]
// A small, returning crowd, so funnels and retention have people to follow.
let visitors = (1...300).map { "visitor-\($0)" }

@discardableResult
func send(_ method: String, _ path: String, visitor: String, body: [String: Any]? = nil) async -> Int {
    var request = URLRequest(url: gateway.appendingPathComponent(path))
    request.httpMethod = method
    request.setValue(visitor, forHTTPHeaderField: "x-visitor-id")
    request.timeoutInterval = 10
    if let body {
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
    }
    do {
        let (_, response) = try await URLSession.shared.data(for: request)
        return (response as? HTTPURLResponse)?.statusCode ?? 0
    } catch {
        return 0
    }
}

func visit() async {
    let visitor = visitors.randomElement()!
    await oriel.track(Event("app_opened", anonymousId: visitor, properties: ["platform": "ios", "app_version": "2.4.0"]))
    await send("GET", "api/products", visitor: visitor)
    let product = Double.random(in: 0..<1) < 0.05 ? "p9" : products.randomElement()!  // now and then, a stale link
    await send("GET", "api/products/\(product)", visitor: visitor)
    if Double.random(in: 0..<1) < 0.3 { await send("GET", "api/pricing", visitor: visitor) }
    if Double.random(in: 0..<1) < 0.05 { await send("GET", "api/report", visitor: visitor) }
    if Double.random(in: 0..<1) < 0.55 {
        let status = await send("POST", "api/checkout", visitor: visitor, body: ["product_id": product, "quantity": Int.random(in: 1...3)])
        if status == 201 { await oriel.track(Event("purchase_completed", anonymousId: visitor, properties: ["product_id": .string(product)])) }
    }
}

print("shopper: \(rate) visits a second to \(gateway)")
var sent = 0
while true {
    Task { await visit() }
    sent += 1
    if sent % 50 == 0 { _ = await oriel.flush() }
    try await Task.sleep(nanoseconds: UInt64(1_000_000_000 / rate))
}
