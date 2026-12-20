import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A property value. Write plain literals: `["plan": "pro", "seats": 3, "trial": false]`.
public enum Value: Codable, Sendable, ExpressibleByStringLiteral, ExpressibleByFloatLiteral,
    ExpressibleByIntegerLiteral, ExpressibleByBooleanLiteral
{
    case string(String), number(Double), bool(Bool)

    public init(stringLiteral value: String) { self = .string(value) }
    public init(floatLiteral value: Double) { self = .number(value) }
    public init(integerLiteral value: Int) { self = .number(Double(value)) }
    public init(booleanLiteral value: Bool) { self = .bool(value) }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let b = try? c.decode(Bool.self) {
            self = .bool(b)
        } else if let n = try? c.decode(Double.self) {
            self = .number(n)
        } else {
            self = .string(try c.decode(String.self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        }
    }
}

public struct Event: Codable, Sendable {
    public var eventName: String
    public var anonymousId: String?
    public var userId: String?
    public var experimentId: String?
    public var variant: String?
    public var properties: [String: Value]?
    let eventId: UUID
    let timestamp: Date

    public init(
        _ eventName: String, anonymousId: String? = nil, userId: String? = nil,
        experimentId: String? = nil, variant: String? = nil, properties: [String: Value]? = nil
    ) {
        self.eventName = eventName
        self.anonymousId = anonymousId
        self.userId = userId
        self.experimentId = experimentId
        self.variant = variant
        self.properties = properties
        eventId = UUID()
        timestamp = Date()
    }

    // Spelled out because .convertToSnakeCase would also rewrite the keys inside `properties`.
    enum CodingKeys: String, CodingKey {
        case eventName = "event_name", anonymousId = "anonymous_id", userId = "user_id"
        case experimentId = "experiment_id", variant, properties, eventId = "event_id", timestamp
    }
}

/// Batches events and keeps unsent ones on disk, so they survive being offline and app restarts.
///
/// Call `persist()` when the app enters the background. Use one client per `storage` file.
public actor SplitStreamClient {
    private struct Batch: Encodable {
        let batch_id = UUID()
        let sent_at = Date()
        let events: [Event]
    }

    private static let maxBatch = 500
    private static let maxQueue = 10_000

    private let endpoint: URL
    private let apiKey: String
    private let storage: URL
    private let encoder = JSONEncoder()
    private var queue: [Event]
    private var pending: Task<Void, Never>?
    private var sending: Task<Bool, Never>?
    private var failures = 0

    public init(url: URL, apiKey: String, storage: URL) {
        endpoint = url.appendingPathComponent("v1/events/batch")
        self.apiKey = apiKey
        self.storage = storage
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        queue = (try? decoder.decode([Event].self, from: Data(contentsOf: storage))) ?? []
    }

    public func track(_ event: Event) {
        queue.append(event)
        if queue.count > Self.maxQueue { queue.removeFirst(queue.count - Self.maxQueue) }
        schedule()
    }

    /// Sends everything queued. Returns false if the server could not be reached; the events are kept.
    @discardableResult
    public func flush() async -> Bool {
        if let sending { return await sending.value }
        let task = Task { await drain() }
        sending = task
        let sent = await task.value
        sending = nil
        failures = sent ? 0 : min(failures + 1, 10)
        persist()
        if !queue.isEmpty { schedule() }
        return sent
    }

    public func persist() {
        do {
            try encoder.encode(queue).write(to: storage, options: .atomic)
        } catch {
            print("splitstream: could not save the queue: \(error)")
        }
    }

    private func schedule() {
        guard pending == nil else { return }
        let delay = min(1 << failures, 30)
        pending = Task {
            try? await Task.sleep(for: .seconds(delay))
            pending = nil
            await flush()
        }
    }

    private func drain() async -> Bool {
        while !queue.isEmpty {
            let events = Array(queue.prefix(Self.maxBatch))
            guard await send(events) else { return false }
            // By id: track() may have trimmed the front of the queue while we were waiting.
            let sent = Set(events.map(\.eventId))
            queue.removeAll { sent.contains($0.eventId) }
        }
        return true
    }

    /// False means "try again later". The same event_ids are resent, so nothing is counted twice.
    private func send(_ events: [Event]) async -> Bool {
        var request = URLRequest(url: endpoint, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(apiKey, forHTTPHeaderField: "X-API-Key")
        guard let body = try? encoder.encode(Batch(events: events)) else { return true }
        request.httpBody = body
        guard let (data, response) = try? await URLSession.shared.data(for: request),
            let status = (response as? HTTPURLResponse)?.statusCode,
            status != 401, status != 429, status < 500
        else { return false }
        if status != 202 { print("splitstream: batch refused (\(status)): \(String(decoding: data, as: UTF8.self))") }
        return true
    }
}
